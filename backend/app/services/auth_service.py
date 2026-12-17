from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import Request, status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.security import (
    create_access_token,
    generate_opaque_token,
    hash_password,
    hash_token,
    needs_password_rehash,
    verify_password,
)
from app.db.models.auth import AuthToken, AuthTokenType, RefreshToken, User
from app.db.models.tenant import Organization, OrganizationMember, OrganizationRole
from app.db.session import apply_rls_context
from app.schemas.auth import AuthUserResponse, MembershipSummary, TokenResponse
from app.services.audit import record_audit_log
from app.services.email import email_dispatcher


def slugify_org_name(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-")
    return (base or "organization")[:90]


async def build_unique_org_slug(db: AsyncSession, desired_name_or_slug: str) -> str:
    base = slugify_org_name(desired_name_or_slug)
    candidate = base
    suffix = 1
    while (
        await db.execute(select(Organization.id).where(Organization.slug == candidate))
    ).scalar_one_or_none() is not None:
        suffix += 1
        candidate = f"{base}-{suffix}"
    return candidate


async def load_auth_user_response(db: AsyncSession, user: User) -> AuthUserResponse:
    await apply_rls_context(db, user_id=user.id, is_super_admin=user.is_super_admin)
    stmt = (
        select(OrganizationMember, Organization)
        .join(Organization, OrganizationMember.organization_id == Organization.id)
        .where(OrganizationMember.user_id == user.id)
        .order_by(Organization.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()
    memberships = [
        MembershipSummary(
            organization_id=org.id,
            organization_name=org.name,
            organization_slug=org.slug,
            role=member.role,
        )
        for member, org in rows
    ]
    return AuthUserResponse(
        id=user.id,
        email=user.email,
        full_name=user.full_name,
        is_active=user.is_active,
        is_verified=user.is_verified,
        is_super_admin=user.is_super_admin,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
        memberships=memberships,
    )


async def issue_auth_token(
    db: AsyncSession, *, user_id: UUID, token_type: AuthTokenType, expire_hours: int
) -> str:
    raw = generate_opaque_token()
    token_row = AuthToken(
        user_id=user_id,
        token_type=token_type.value,
        token_hash=hash_token(raw),
        expires_at=datetime.now(UTC) + timedelta(hours=expire_hours),
    )
    db.add(token_row)
    return raw


async def register_user(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    full_name: str,
    organization_name: str | None,
    request: Request,
) -> AuthUserResponse:
    settings = get_settings()
    normalized_email = email.strip().lower()

    existing = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="email_already_registered",
            message="An account with this email already exists.",
            status_code=status.HTTP_409_CONFLICT,
        )

    user = User(
        email=normalized_email,
        password_hash=hash_password(password),
        full_name=full_name.strip(),
        is_active=True,
        is_verified=False,
    )
    db.add(user)
    await db.flush()

    created_org_id: UUID | None = None
    if organization_name:
        slug = await build_unique_org_slug(db, organization_name)
        org = Organization(name=organization_name.strip(), slug=slug)
        db.add(org)
        await db.flush()
        created_org_id = org.id
        await apply_rls_context(
            db,
            organization_id=org.id,
            user_id=user.id,
            is_super_admin=False,
        )
        member = OrganizationMember(
            organization_id=org.id,
            user_id=user.id,
            role=OrganizationRole.ORGANIZATION_OWNER.value,
        )
        db.add(member)

    verification_token = await issue_auth_token(
        db,
        user_id=user.id,
        token_type=AuthTokenType.EMAIL_VERIFICATION,
        expire_hours=settings.email_verification_expire_hours,
    )
    await record_audit_log(
        db,
        action="auth.register",
        resource_type="user",
        resource_id=user.id,
        organization_id=created_org_id,
        actor_user_id=user.id,
        request=request,
        details={"email": normalized_email},
    )
    await db.commit()
    await db.refresh(user)

    await email_dispatcher.send_verification_email(
        to_email=user.email,
        token=verification_token,
    )
    return await load_auth_user_response(db, user)


async def login_user(
    db: AsyncSession,
    *,
    email: str,
    password: str,
    request: Request,
) -> tuple[TokenResponse, str]:
    settings = get_settings()
    normalized_email = email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()

    if user is None or not verify_password(password, user.password_hash):
        raise AppError(
            code="invalid_credentials",
            message="Invalid email or password.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )
    if not user.is_active:
        raise AppError(
            code="account_disabled",
            message="This user account has been disabled.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    if needs_password_rehash(user.password_hash):
        user.password_hash = hash_password(password)

    user.last_login_at = datetime.now(UTC)

    raw_refresh = generate_opaque_token()
    refresh_hash = hash_token(raw_refresh)
    family_id = uuid4()

    db.add(
        RefreshToken(
            user_id=user.id,
            token_family_id=family_id,
            token_hash=refresh_hash,
            expires_at=datetime.now(UTC) + timedelta(days=settings.refresh_token_expire_days),
            user_agent=(request.headers.get("user-agent") or "")[:512] or None,
            ip_address=request.client.host if request.client else None,
        )
    )
    await record_audit_log(
        db,
        action="auth.login",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        request=request,
    )
    await db.commit()

    access_token, expires_at = create_access_token(
        user_id=user.id,
        email=user.email,
        is_super_admin=user.is_super_admin,
    )
    user_payload = await load_auth_user_response(db, user)
    return (
        TokenResponse(
            access_token=access_token,
            expires_at=expires_at,
            user=user_payload,
        ),
        raw_refresh,
    )


async def rotate_refresh_token(
    db: AsyncSession,
    *,
    raw_refresh_token: str,
    request: Request,
) -> tuple[TokenResponse, str]:
    settings = get_settings()
    token_digest = hash_token(raw_refresh_token)
    existing = (
        await db.execute(select(RefreshToken).where(RefreshToken.token_hash == token_digest))
    ).scalar_one_or_none()

    if existing is None:
        raise AppError(
            code="invalid_refresh_token",
            message="Refresh token is invalid.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    now = datetime.now(UTC)
    if existing.revoked_at is not None:
        # Refresh token reuse detected -> revoke entire token family immediately
        await db.execute(
            update(RefreshToken)
            .where(
                RefreshToken.token_family_id == existing.token_family_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        await record_audit_log(
            db,
            action="auth.refresh_reuse_detected",
            resource_type="refresh_token",
            resource_id=existing.id,
            actor_user_id=existing.user_id,
            request=request,
            details={"token_family_id": str(existing.token_family_id)},
        )
        await db.commit()
        raise AppError(
            code="refresh_token_reused",
            message="Refresh token has already been used. Session family revoked.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    if existing.expires_at <= now:
        existing.revoked_at = now
        await db.commit()
        raise AppError(
            code="refresh_token_expired",
            message="Refresh token has expired.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    user = await db.get(User, existing.user_id)
    if user is None or not user.is_active:
        raise AppError(
            code="user_inactive_or_missing",
            message="User account is inactive or missing.",
            status_code=status.HTTP_401_UNAUTHORIZED,
        )

    new_raw = generate_opaque_token()
    new_digest = hash_token(new_raw)

    existing.revoked_at = now
    existing.replaced_by_hash = new_digest
    db.add(
        RefreshToken(
            user_id=user.id,
            token_family_id=existing.token_family_id,
            token_hash=new_digest,
            expires_at=now + timedelta(days=settings.refresh_token_expire_days),
            user_agent=(request.headers.get("user-agent") or "")[:512] or None,
            ip_address=request.client.host if request.client else None,
        )
    )
    await db.commit()

    access_token, expires_at = create_access_token(
        user_id=user.id,
        email=user.email,
        is_super_admin=user.is_super_admin,
    )
    user_payload = await load_auth_user_response(db, user)
    return (
        TokenResponse(
            access_token=access_token,
            expires_at=expires_at,
            user=user_payload,
        ),
        new_raw,
    )


async def revoke_refresh_token(
    db: AsyncSession,
    *,
    raw_refresh_token: str | None,
    request: Request,
) -> None:
    if not raw_refresh_token:
        return
    token_digest = hash_token(raw_refresh_token)
    existing = (
        await db.execute(select(RefreshToken).where(RefreshToken.token_hash == token_digest))
    ).scalar_one_or_none()
    if existing is None:
        return

    now = datetime.now(UTC)
    await db.execute(
        update(RefreshToken)
        .where(
            RefreshToken.token_family_id == existing.token_family_id,
            RefreshToken.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )
    await record_audit_log(
        db,
        action="auth.logout",
        resource_type="user",
        resource_id=existing.user_id,
        actor_user_id=existing.user_id,
        request=request,
    )
    await db.commit()


async def verify_email_token(db: AsyncSession, *, raw_token: str, request: Request) -> None:
    token_digest = hash_token(raw_token)
    now = datetime.now(UTC)
    auth_token = (
        await db.execute(
            select(AuthToken).where(
                AuthToken.token_hash == token_digest,
                AuthToken.token_type == AuthTokenType.EMAIL_VERIFICATION.value,
            )
        )
    ).scalar_one_or_none()

    if auth_token is None or auth_token.used_at is not None or auth_token.expires_at <= now:
        raise AppError(
            code="invalid_verification_token",
            message="Email verification token is invalid or expired.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    user = await db.get(User, auth_token.user_id)
    if user is None:
        raise AppError(
            code="user_not_found",
            message="User account not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    auth_token.used_at = now
    user.is_verified = True
    await record_audit_log(
        db,
        action="auth.verify_email",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        request=request,
    )
    await db.commit()


async def resend_verification_email(db: AsyncSession, *, email: str) -> None:
    settings = get_settings()
    normalized_email = email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    if user is None or user.is_verified:
        return

    token = await issue_auth_token(
        db,
        user_id=user.id,
        token_type=AuthTokenType.EMAIL_VERIFICATION,
        expire_hours=settings.email_verification_expire_hours,
    )
    await db.commit()
    await email_dispatcher.send_verification_email(to_email=user.email, token=token)


async def request_password_reset(db: AsyncSession, *, email: str, request: Request) -> None:
    settings = get_settings()
    normalized_email = email.strip().lower()
    user = (
        await db.execute(select(User).where(User.email == normalized_email))
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        return

    token = await issue_auth_token(
        db,
        user_id=user.id,
        token_type=AuthTokenType.PASSWORD_RESET,
        expire_hours=settings.password_reset_expire_hours,
    )
    await record_audit_log(
        db,
        action="auth.forgot_password",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        request=request,
    )
    await db.commit()
    await email_dispatcher.send_password_reset_email(to_email=user.email, token=token)


async def reset_password_with_token(
    db: AsyncSession,
    *,
    raw_token: str,
    new_password: str,
    request: Request,
) -> None:
    token_digest = hash_token(raw_token)
    now = datetime.now(UTC)
    auth_token = (
        await db.execute(
            select(AuthToken).where(
                AuthToken.token_hash == token_digest,
                AuthToken.token_type == AuthTokenType.PASSWORD_RESET.value,
            )
        )
    ).scalar_one_or_none()

    if auth_token is None or auth_token.used_at is not None or auth_token.expires_at <= now:
        raise AppError(
            code="invalid_reset_token",
            message="Password reset token is invalid or expired.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    user = await db.get(User, auth_token.user_id)
    if user is None:
        raise AppError(
            code="user_not_found",
            message="User account not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    auth_token.used_at = now
    user.password_hash = hash_password(new_password)

    await db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    await record_audit_log(
        db,
        action="auth.reset_password",
        resource_type="user",
        resource_id=user.id,
        actor_user_id=user.id,
        request=request,
    )
    await db.commit()
