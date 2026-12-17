from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

import jwt
from fastapi import Depends, Header, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.core.security import decode_access_token
from app.db.models.auth import User
from app.db.models.tenant import Organization, OrganizationMember, OrganizationRole
from app.db.session import apply_rls_context, get_db

bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class OrgContext:
    user: User
    organization: Organization
    role: str
    member: OrganizationMember | None


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AppError(
            code="authentication_required",
            message="Valid Bearer access token is required.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    try:
        payload = decode_access_token(credentials.credentials)
        user_id = UUID(payload["sub"])
    except (jwt.PyJWTError, KeyError, ValueError) as exc:
        raise AppError(
            code="invalid_access_token",
            message="Access token is invalid or expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        ) from exc

    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise AppError(
            code="user_inactive_or_missing",
            message="Authenticated user account was not found or is inactive.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    await apply_rls_context(
        db,
        user_id=user.id,
        is_super_admin=user.is_super_admin,
    )
    return user


async def get_org_context(
    x_organization_id: UUID | None = Header(default=None, alias="X-Organization-Id"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrgContext:
    if x_organization_id is None:
        raise AppError(
            code="organization_header_required",
            message="X-Organization-Id header is required for organization-scoped endpoints.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    org = await db.get(Organization, x_organization_id)
    if org is None:
        raise AppError(
            code="organization_not_found",
            message="Organization not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    await apply_rls_context(
        db,
        organization_id=org.id,
        user_id=current_user.id,
        is_super_admin=current_user.is_super_admin,
    )

    stmt = select(OrganizationMember).where(
        OrganizationMember.organization_id == org.id,
        OrganizationMember.user_id == current_user.id,
    )
    member = (await db.execute(stmt)).scalar_one_or_none()

    if member is None:
        if current_user.is_super_admin:
            return OrgContext(
                user=current_user,
                organization=org,
                role="super_admin",
                member=None,
            )
        raise AppError(
            code="organization_access_denied",
            message="You do not belong to this organization.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    effective_role = "super_admin" if current_user.is_super_admin else member.role
    return OrgContext(
        user=current_user,
        organization=org,
        role=effective_role,
        member=member,
    )


def require_org_roles(*allowed_roles: OrganizationRole):
    allowed_values = {role.value for role in allowed_roles}

    async def _dependency(ctx: OrgContext = Depends(get_org_context)) -> OrgContext:
        if ctx.user.is_super_admin or ctx.role in allowed_values:
            return ctx
        raise AppError(
            code="insufficient_permissions",
            message="You do not have permission to perform this action.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    return _dependency


async def require_super_admin(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_super_admin:
        raise AppError(
            code="super_admin_required",
            message="Super Admin privileges are required.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return current_user
