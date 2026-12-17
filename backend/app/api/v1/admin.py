from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, require_org_roles, require_super_admin
from app.core.exceptions import AppError
from app.core.ssrf import SSRFError, normalize_domain_input, validate_public_url
from app.db.models.auth import User
from app.db.models.opportunity import CuratedSource
from app.db.models.tenant import AuditLog, OrganizationRole
from app.db.session import get_db
from app.schemas.common import MessageResponse, PaginatedResponse
from app.schemas.opportunity import (
    CuratedSourceCreateRequest,
    CuratedSourceResponse,
    CuratedSourceUpdateRequest,
)
from app.services.audit import record_audit_log
from app.services.opportunities.seed_data import seed_curated_sources_if_needed

router = APIRouter(prefix="/admin", tags=["Administration"])


class AuditLogResponse(BaseModel):
    id: UUID
    organization_id: UUID | None
    project_id: UUID | None
    actor_user_id: UUID | None
    action: str
    resource_type: str
    resource_id: UUID | None
    ip_address: str | None
    details_json: dict[str, Any]
    created_at: datetime


def _serialize_curated(src: CuratedSource) -> CuratedSourceResponse:
    return CuratedSourceResponse(
        id=src.id,
        domain=src.domain,
        website_url=src.website_url,
        category=src.category,
        industry=src.industry,
        submission_url=src.submission_url,
        description=src.description,
        submission_available=src.submission_available,
        verification_status=src.verification_status,
        estimated_cost=src.estimated_cost,
        cost_currency=src.cost_currency,
        automation_permitted=src.automation_permitted,
        is_active=src.is_active,
        last_checked_at=src.last_checked_at,
        created_at=src.created_at,
    )


@router.get("/audit-logs", response_model=PaginatedResponse[AuditLogResponse])
async def list_org_audit_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    action: str | None = Query(default=None),
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[AuditLogResponse]:
    filters = [AuditLog.organization_id == ctx.organization.id]
    if action:
        filters.append(AuditLog.action.ilike(f"%{action.strip()}%"))

    total = (await db.execute(select(func.count(AuditLog.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(AuditLog)
                .where(*filters)
                .order_by(desc(AuditLog.created_at))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[
            AuditLogResponse(
                id=row.id,
                organization_id=row.organization_id,
                project_id=row.project_id,
                actor_user_id=row.actor_user_id,
                action=row.action,
                resource_type=row.resource_type,
                resource_id=row.resource_id,
                ip_address=row.ip_address,
                details_json=row.details_json,
                created_at=row.created_at,
            )
            for row in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/curated-sources", response_model=PaginatedResponse[CuratedSourceResponse])
async def list_curated_sources(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=100),
    category: str | None = Query(default=None),
    industry: str | None = Query(default=None),
    _: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CuratedSourceResponse]:
    filters = []
    if category:
        filters.append(CuratedSource.category == category)
    if industry:
        filters.append(CuratedSource.industry == industry)
    total = (await db.execute(select(func.count(CuratedSource.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(CuratedSource)
                .where(*filters)
                .order_by(CuratedSource.industry.asc(), CuratedSource.domain.asc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )
    return PaginatedResponse.create(
        items=[_serialize_curated(s) for s in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/curated-sources/seed")
async def seed_curated_sources(
    current_user: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> dict:
    inserted = await seed_curated_sources_if_needed(db, force_upsert=True)
    return {"inserted": inserted, "actor": str(current_user.id)}


@router.post(
    "/curated-sources",
    response_model=CuratedSourceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_curated_source(
    payload: CuratedSourceCreateRequest,
    request: Request,
    current_user: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> CuratedSourceResponse:
    try:
        domain = normalize_domain_input(payload.domain)
        website_url, _ = await validate_public_url(payload.website_url)
    except SSRFError as exc:
        raise AppError(
            code="invalid_source_url",
            message=str(exc),
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    existing = (
        await db.execute(select(CuratedSource.id).where(CuratedSource.domain == domain))
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="curated_source_exists",
            message=f"Curated source '{domain}' already exists.",
            status_code=status.HTTP_409_CONFLICT,
        )

    src = CuratedSource(
        domain=domain,
        website_url=website_url,
        category=payload.category.strip(),
        industry=payload.industry.strip(),
        submission_url=payload.submission_url,
        description=payload.description,
        submission_available=bool(payload.submission_url),
        verification_status="unverified",
        estimated_cost=payload.estimated_cost,
        automation_permitted=payload.automation_permitted,
        is_active=payload.is_active,
        created_by_user_id=current_user.id,
    )
    db.add(src)
    await record_audit_log(
        db,
        action="admin.curated_source_create",
        resource_type="curated_source",
        resource_id=src.id,
        actor_user_id=current_user.id,
        request=request,
        details={"domain": domain},
    )
    await db.commit()
    await db.refresh(src)
    return _serialize_curated(src)


@router.patch("/curated-sources/{source_id}", response_model=CuratedSourceResponse)
async def update_curated_source(
    source_id: UUID,
    payload: CuratedSourceUpdateRequest,
    request: Request,
    current_user: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> CuratedSourceResponse:
    src = await db.get(CuratedSource, source_id)
    if src is None:
        raise AppError(
            code="curated_source_not_found",
            message="Curated source not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    for field, value in payload.model_dump(exclude_none=True).items():
        setattr(src, field, value)
    await record_audit_log(
        db,
        action="admin.curated_source_update",
        resource_type="curated_source",
        resource_id=src.id,
        actor_user_id=current_user.id,
        request=request,
    )
    await db.commit()
    await db.refresh(src)
    return _serialize_curated(src)


@router.delete("/curated-sources/{source_id}", response_model=MessageResponse)
async def delete_curated_source(
    source_id: UUID,
    request: Request,
    current_user: User = Depends(require_super_admin),
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    src = await db.get(CuratedSource, source_id)
    if src is None:
        raise AppError(
            code="curated_source_not_found",
            message="Curated source not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    domain = src.domain
    await db.delete(src)
    await record_audit_log(
        db,
        action="admin.curated_source_delete",
        resource_type="curated_source",
        resource_id=source_id,
        actor_user_id=current_user.id,
        request=request,
        details={"domain": domain},
    )
    await db.commit()
    return MessageResponse(message=f"Curated source '{domain}' deleted.")


@router.get("/system-status")
async def super_admin_system_status(
    _: User = Depends(require_super_admin),
) -> dict[str, str]:
    return {"status": "ok", "scope": "super_admin"}
