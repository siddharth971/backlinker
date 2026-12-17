from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.exceptions import AppError
from app.core.security import generate_opaque_token, hash_token
from app.db.models.auth import User
from app.db.models.tenant import (
    InvitationStatus,
    Organization,
    OrganizationInvitation,
    OrganizationMember,
    OrganizationRole,
)
from app.db.session import apply_rls_context, get_db
from app.schemas.common import MessageResponse
from app.schemas.organization import (
    MemberRoleUpdateRequest,
    OrganizationCreateRequest,
    OrganizationInvitationResponse,
    OrganizationInviteRequest,
    OrganizationMemberResponse,
    OrganizationResponse,
    OrganizationUpdateRequest,
)
from app.services.audit import record_audit_log
from app.services.auth_service import build_unique_org_slug
from app.services.email import email_dispatcher

router = APIRouter(prefix="/organizations", tags=["Organizations"])


async def _get_org_and_role(
    db: AsyncSession,
    *,
    org_id: UUID,
    user: User,
    allowed_roles: set[str] | None = None,
) -> tuple[Organization, str]:
    org = await db.get(Organization, org_id)
    if org is None:
        raise AppError(
            code="organization_not_found",
            message="Organization not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    await apply_rls_context(
        db,
        organization_id=org.id,
        user_id=user.id,
        is_super_admin=user.is_super_admin,
    )
    member = (
        await db.execute(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == user.id,
            )
        )
    ).scalar_one_or_none()

    if member is None and not user.is_super_admin:
        raise AppError(
            code="organization_access_denied",
            message="You do not belong to this organization.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    effective_role = "super_admin" if user.is_super_admin else member.role
    if (
        allowed_roles is not None
        and not user.is_super_admin
        and effective_role not in allowed_roles
    ):
        raise AppError(
            code="insufficient_permissions",
            message="You do not have permission to manage this organization resource.",
            status_code=status.HTTP_403_FORBIDDEN,
        )
    return org, effective_role


@router.get("", response_model=list[OrganizationResponse])
async def list_organizations(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OrganizationResponse]:
    stmt = (
        select(Organization, OrganizationMember.role)
        .join(OrganizationMember, OrganizationMember.organization_id == Organization.id)
        .where(OrganizationMember.user_id == current_user.id)
        .order_by(Organization.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        OrganizationResponse(
            id=org.id,
            name=org.name,
            slug=org.slug,
            plan_tier=org.plan_tier,
            settings_json=org.settings_json,
            role="super_admin" if current_user.is_super_admin else role,
            created_at=org.created_at,
            updated_at=org.updated_at,
        )
        for org, role in rows
    ]


@router.post("", response_model=OrganizationResponse, status_code=status.HTTP_201_CREATED)
async def create_organization(
    payload: OrganizationCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationResponse:
    if payload.slug:
        existing_slug = (
            await db.execute(select(Organization.id).where(Organization.slug == payload.slug))
        ).scalar_one_or_none()
        if existing_slug is not None:
            raise AppError(
                code="organization_slug_taken",
                message="An organization with this slug already exists.",
                status_code=status.HTTP_409_CONFLICT,
            )
        slug = payload.slug
    else:
        slug = await build_unique_org_slug(db, payload.name)

    org = Organization(name=payload.name.strip(), slug=slug)
    db.add(org)
    await db.flush()

    await apply_rls_context(
        db,
        organization_id=org.id,
        user_id=current_user.id,
        is_super_admin=current_user.is_super_admin,
    )
    member = OrganizationMember(
        organization_id=org.id,
        user_id=current_user.id,
        role=OrganizationRole.ORGANIZATION_OWNER.value,
    )
    db.add(member)
    await record_audit_log(
        db,
        action="organization.create",
        resource_type="organization",
        resource_id=org.id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
        details={"slug": slug},
    )
    await db.commit()
    await db.refresh(org)

    return OrganizationResponse(
        id=org.id,
        name=org.name,
        slug=org.slug,
        plan_tier=org.plan_tier,
        settings_json=org.settings_json,
        role=OrganizationRole.ORGANIZATION_OWNER.value,
        created_at=org.created_at,
        updated_at=org.updated_at,
    )


@router.get("/{org_id}", response_model=OrganizationResponse)
async def get_organization(
    org_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationResponse:
    org, role = await _get_org_and_role(db, org_id=org_id, user=current_user)
    return OrganizationResponse(
        id=org.id,
        name=org.name,
        slug=org.slug,
        plan_tier=org.plan_tier,
        settings_json=org.settings_json,
        role=role,
        created_at=org.created_at,
        updated_at=org.updated_at,
    )


@router.patch("/{org_id}", response_model=OrganizationResponse)
async def update_organization(
    org_id: UUID,
    payload: OrganizationUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationResponse:
    org, role = await _get_org_and_role(
        db,
        org_id=org_id,
        user=current_user,
        allowed_roles={
            OrganizationRole.ORGANIZATION_OWNER.value,
            OrganizationRole.ORGANIZATION_ADMIN.value,
        },
    )
    if payload.name is not None:
        org.name = payload.name.strip()
    if payload.settings_json is not None:
        org.settings_json = payload.settings_json

    await record_audit_log(
        db,
        action="organization.update",
        resource_type="organization",
        resource_id=org.id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
    )
    await db.commit()
    await db.refresh(org)
    return OrganizationResponse(
        id=org.id,
        name=org.name,
        slug=org.slug,
        plan_tier=org.plan_tier,
        settings_json=org.settings_json,
        role=role,
        created_at=org.created_at,
        updated_at=org.updated_at,
    )


@router.get("/{org_id}/members", response_model=list[OrganizationMemberResponse])
async def list_organization_members(
    org_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OrganizationMemberResponse]:
    org, _ = await _get_org_and_role(db, org_id=org_id, user=current_user)
    stmt = (
        select(OrganizationMember, User)
        .join(User, OrganizationMember.user_id == User.id)
        .where(OrganizationMember.organization_id == org.id)
        .order_by(OrganizationMember.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()
    return [
        OrganizationMemberResponse(
            id=member.id,
            user_id=user.id,
            email=user.email,
            full_name=user.full_name,
            role=member.role,
            is_verified=user.is_verified,
            created_at=member.created_at,
        )
        for member, user in rows
    ]


@router.get("/{org_id}/invitations", response_model=list[OrganizationInvitationResponse])
async def list_organization_invitations(
    org_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[OrganizationInvitationResponse]:
    org, _ = await _get_org_and_role(
        db,
        org_id=org_id,
        user=current_user,
        allowed_roles={
            OrganizationRole.ORGANIZATION_OWNER.value,
            OrganizationRole.ORGANIZATION_ADMIN.value,
        },
    )
    rows = (
        (
            await db.execute(
                select(OrganizationInvitation)
                .where(OrganizationInvitation.organization_id == org.id)
                .order_by(OrganizationInvitation.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        OrganizationInvitationResponse(
            id=inv.id,
            organization_id=inv.organization_id,
            email=inv.email,
            role=inv.role,
            status=inv.status,
            expires_at=inv.expires_at,
            created_at=inv.created_at,
        )
        for inv in rows
    ]


@router.post(
    "/{org_id}/invitations",
    response_model=OrganizationInvitationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def invite_member(
    org_id: UUID,
    payload: OrganizationInviteRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationInvitationResponse:
    org, actor_role = await _get_org_and_role(
        db,
        org_id=org_id,
        user=current_user,
        allowed_roles={
            OrganizationRole.ORGANIZATION_OWNER.value,
            OrganizationRole.ORGANIZATION_ADMIN.value,
        },
    )
    if payload.role == OrganizationRole.ORGANIZATION_OWNER and actor_role not in {
        OrganizationRole.ORGANIZATION_OWNER.value,
        "super_admin",
    }:
        raise AppError(
            code="insufficient_permissions",
            message="Only an Organization Owner can invite another owner.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    normalized_email = payload.email.strip().lower()
    existing_member = (
        await db.execute(
            select(OrganizationMember.id)
            .join(User, OrganizationMember.user_id == User.id)
            .where(
                OrganizationMember.organization_id == org.id,
                User.email == normalized_email,
            )
        )
    ).scalar_one_or_none()
    if existing_member is not None:
        raise AppError(
            code="already_organization_member",
            message="This user is already a member of the organization.",
            status_code=status.HTTP_409_CONFLICT,
        )

    raw_token = generate_opaque_token()
    invitation = OrganizationInvitation(
        organization_id=org.id,
        invited_by_user_id=current_user.id,
        email=normalized_email,
        role=payload.role.value,
        token_hash=hash_token(raw_token),
        status=InvitationStatus.PENDING.value,
        expires_at=datetime.now(UTC) + timedelta(days=7),
    )
    db.add(invitation)
    await record_audit_log(
        db,
        action="organization.invite_member",
        resource_type="organization_invitation",
        resource_id=invitation.id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
        details={"email": normalized_email, "role": payload.role.value},
    )
    await db.commit()
    await db.refresh(invitation)

    await email_dispatcher.send_organization_invite(
        to_email=normalized_email,
        organization_name=org.name,
        role=payload.role.value,
        token=raw_token,
    )

    return OrganizationInvitationResponse(
        id=invitation.id,
        organization_id=invitation.organization_id,
        email=invitation.email,
        role=invitation.role,
        status=invitation.status,
        expires_at=invitation.expires_at,
        created_at=invitation.created_at,
    )


@router.post("/invitations/{token}/accept", response_model=OrganizationResponse)
async def accept_invitation(
    token: str,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationResponse:
    token_digest = hash_token(token)
    await apply_rls_context(
        db,
        user_id=current_user.id,
        is_super_admin=current_user.is_super_admin,
        invitation_token_hash=token_digest,
    )
    invitation = (
        await db.execute(
            select(OrganizationInvitation).where(OrganizationInvitation.token_hash == token_digest)
        )
    ).scalar_one_or_none()

    now = datetime.now(UTC)
    if (
        invitation is None
        or invitation.status != InvitationStatus.PENDING.value
        or invitation.expires_at <= now
    ):
        raise AppError(
            code="invalid_invitation_token",
            message="Invitation token is invalid or expired.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    if invitation.email.lower() != current_user.email.lower():
        raise AppError(
            code="invitation_email_mismatch",
            message="This invitation was issued for a different email address.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    org = await db.get(Organization, invitation.organization_id)
    if org is None:
        raise AppError(
            code="organization_not_found",
            message="Target organization no longer exists.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    await apply_rls_context(
        db,
        organization_id=org.id,
        user_id=current_user.id,
        is_super_admin=current_user.is_super_admin,
    )

    existing_member = (
        await db.execute(
            select(OrganizationMember).where(
                OrganizationMember.organization_id == org.id,
                OrganizationMember.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()

    if existing_member is None:
        db.add(
            OrganizationMember(
                organization_id=org.id,
                user_id=current_user.id,
                role=invitation.role,
            )
        )

    invitation.status = InvitationStatus.ACCEPTED.value
    invitation.accepted_at = now
    await record_audit_log(
        db,
        action="organization.accept_invitation",
        resource_type="organization_invitation",
        resource_id=invitation.id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
        details={"role": invitation.role},
    )
    await db.commit()
    await db.refresh(org)

    return OrganizationResponse(
        id=org.id,
        name=org.name,
        slug=org.slug,
        plan_tier=org.plan_tier,
        settings_json=org.settings_json,
        role=invitation.role,
        created_at=org.created_at,
        updated_at=org.updated_at,
    )


@router.patch("/{org_id}/members/{member_id}", response_model=OrganizationMemberResponse)
async def update_member_role(
    org_id: UUID,
    member_id: UUID,
    payload: MemberRoleUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationMemberResponse:
    org, actor_role = await _get_org_and_role(
        db,
        org_id=org_id,
        user=current_user,
        allowed_roles={
            OrganizationRole.ORGANIZATION_OWNER.value,
            OrganizationRole.ORGANIZATION_ADMIN.value,
        },
    )

    member = (
        await db.execute(
            select(OrganizationMember).where(
                OrganizationMember.id == member_id,
                OrganizationMember.organization_id == org.id,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise AppError(
            code="member_not_found",
            message="Organization member not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if actor_role == OrganizationRole.ORGANIZATION_ADMIN.value and (
        member.role == OrganizationRole.ORGANIZATION_OWNER.value
        or payload.role == OrganizationRole.ORGANIZATION_OWNER
    ):
        raise AppError(
            code="insufficient_permissions",
            message="Organization Admins cannot modify or grant Organization Owner roles.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    if (
        member.role == OrganizationRole.ORGANIZATION_OWNER.value
        and payload.role != OrganizationRole.ORGANIZATION_OWNER
    ):
        owner_count = (
            await db.execute(
                select(func.count(OrganizationMember.id)).where(
                    OrganizationMember.organization_id == org.id,
                    OrganizationMember.role == OrganizationRole.ORGANIZATION_OWNER.value,
                )
            )
        ).scalar_one()
        if owner_count <= 1:
            raise AppError(
                code="cannot_demote_last_owner",
                message="Organization must retain at least one Organization Owner.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

    member.role = payload.role.value
    await record_audit_log(
        db,
        action="organization.update_member_role",
        resource_type="organization_member",
        resource_id=member.id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
        details={"new_role": payload.role.value},
    )
    await db.commit()
    target_user = await db.get(User, member.user_id)
    if target_user is None:
        raise AppError(
            code="user_not_found",
            message="Member user record was not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return OrganizationMemberResponse(
        id=member.id,
        user_id=target_user.id,
        email=target_user.email,
        full_name=target_user.full_name,
        role=member.role,
        is_verified=target_user.is_verified,
        created_at=member.created_at,
    )


@router.delete("/{org_id}/members/{member_id}", response_model=MessageResponse)
async def remove_member(
    org_id: UUID,
    member_id: UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    org, actor_role = await _get_org_and_role(
        db,
        org_id=org_id,
        user=current_user,
        allowed_roles={
            OrganizationRole.ORGANIZATION_OWNER.value,
            OrganizationRole.ORGANIZATION_ADMIN.value,
        },
    )

    member = (
        await db.execute(
            select(OrganizationMember).where(
                OrganizationMember.id == member_id,
                OrganizationMember.organization_id == org.id,
            )
        )
    ).scalar_one_or_none()
    if member is None:
        raise AppError(
            code="member_not_found",
            message="Organization member not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    if (
        actor_role == OrganizationRole.ORGANIZATION_ADMIN.value
        and member.role == OrganizationRole.ORGANIZATION_OWNER.value
    ):
        raise AppError(
            code="insufficient_permissions",
            message="Organization Admins cannot remove an Organization Owner.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    if member.role == OrganizationRole.ORGANIZATION_OWNER.value:
        owner_count = (
            await db.execute(
                select(func.count(OrganizationMember.id)).where(
                    OrganizationMember.organization_id == org.id,
                    OrganizationMember.role == OrganizationRole.ORGANIZATION_OWNER.value,
                )
            )
        ).scalar_one()
        if owner_count <= 1:
            raise AppError(
                code="cannot_remove_last_owner",
                message="Organization must retain at least one Organization Owner.",
                status_code=status.HTTP_400_BAD_REQUEST,
            )

    await db.delete(member)
    await record_audit_log(
        db,
        action="organization.remove_member",
        resource_type="organization_member",
        resource_id=member_id,
        organization_id=org.id,
        actor_user_id=current_user.id,
        request=request,
    )
    await db.commit()
    return MessageResponse(message="Member removed from organization.")
