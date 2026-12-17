from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.db.models.backlink import BacklinkHistory
from app.db.models.project import Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.backlink import (
    BacklinkHistoryResponse,
    MonitoringCheckRequest,
    MonitoringCheckResponse,
)
from app.schemas.common import PaginatedResponse
from app.services.audit import record_audit_log
from app.services.discovery.verifier import verify_project_backlinks

router = APIRouter(prefix="/monitoring", tags=["Backlink Monitoring"])


async def _get_project(db: AsyncSession, org_id: UUID, project_id: UUID) -> Project:
    project = (
        await db.execute(
            select(Project).where(
                Project.id == project_id,
                Project.organization_id == org_id,
            )
        )
    ).scalar_one_or_none()
    if project is None:
        raise AppError(
            code="project_not_found",
            message="Project not found in this organization.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return project


@router.post("/projects/{project_id}/check-now", response_model=MonitoringCheckResponse)
async def check_backlinks_now(
    project_id: UUID,
    request: Request,
    payload: MonitoringCheckRequest | None = None,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
            OrganizationRole.CONTRIBUTOR,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> MonitoringCheckResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    target_id = str(payload.backlink_id) if payload and payload.backlink_id else None
    outcomes = await verify_project_backlinks(
        db,
        project=project,
        backlink_id=target_id,
    )
    await record_audit_log(
        db,
        action="monitoring.check_now",
        resource_type="project",
        resource_id=project.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"checked_count": len(outcomes), "backlink_id": target_id},
    )
    await db.commit()
    return MonitoringCheckResponse(
        checked_count=len(outcomes),
        outcomes=[
            {
                "backlink_id": o.backlink_id,
                "previous_status": o.previous_status,
                "new_status": o.new_status,
                "event_type": o.event_type,
                "source_http_status": o.source_http_status,
                "target_http_status": o.target_http_status,
            }
            for o in outcomes
        ],
    )


@router.get(
    "/projects/{project_id}/events",
    response_model=PaginatedResponse[BacklinkHistoryResponse],
)
async def list_monitoring_events(
    project_id: UUID,
    event_type: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[BacklinkHistoryResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    filters = [
        BacklinkHistory.organization_id == ctx.organization.id,
        BacklinkHistory.project_id == project_id,
    ]
    if event_type:
        filters.append(BacklinkHistory.event_type == event_type)

    total = (await db.execute(select(func.count(BacklinkHistory.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(BacklinkHistory)
                .where(*filters)
                .order_by(desc(BacklinkHistory.checked_at))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[
            BacklinkHistoryResponse(
                id=h.id,
                backlink_id=h.backlink_id,
                event_type=h.event_type,
                status=h.status,
                source_http_status=h.source_http_status,
                target_http_status=h.target_http_status,
                anchor_text=h.anchor_text,
                is_follow=h.is_follow,
                is_sponsored=h.is_sponsored,
                is_ugc=h.is_ugc,
                redirect_destination=h.redirect_destination,
                canonical_url=h.canonical_url,
                diff_json=h.diff_json,
                checked_at=h.checked_at,
                created_at=h.created_at,
            )
            for h in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )
