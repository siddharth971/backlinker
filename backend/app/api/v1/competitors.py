from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.core.ssrf import SSRFError, normalize_domain_input
from app.db.models.project import Competitor, Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.common import MessageResponse
from app.schemas.project import CompetitorCreateRequest, CompetitorResponse
from app.services.audit import record_audit_log

router = APIRouter(prefix="/competitors", tags=["Competitors"])


async def _ensure_project(db: AsyncSession, org_id: UUID, project_id: UUID) -> Project:
    project = (
        await db.execute(
            select(Project).where(Project.id == project_id, Project.organization_id == org_id)
        )
    ).scalar_one_or_none()
    if project is None:
        raise AppError(
            code="project_not_found",
            message="Project not found in this organization.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return project


@router.get("/{project_id}", response_model=list[CompetitorResponse])
async def list_competitors(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> list[CompetitorResponse]:
    await _ensure_project(db, ctx.organization.id, project_id)
    rows = (
        (
            await db.execute(
                select(Competitor)
                .where(
                    Competitor.project_id == project_id,
                    Competitor.organization_id == ctx.organization.id,
                )
                .order_by(Competitor.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        CompetitorResponse(
            id=c.id,
            project_id=c.project_id,
            domain=c.domain,
            name=c.name,
            status=c.status,
            metadata_json=c.metadata_json,
            last_crawled_at=c.last_crawled_at,
            created_at=c.created_at,
        )
        for c in rows
    ]


@router.post(
    "/{project_id}", response_model=CompetitorResponse, status_code=status.HTTP_201_CREATED
)
async def add_competitor(
    project_id: UUID,
    payload: CompetitorCreateRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CompetitorResponse:
    project = await _ensure_project(db, ctx.organization.id, project_id)
    try:
        comp_domain = normalize_domain_input(payload.domain)
    except SSRFError as exc:
        raise AppError(
            code="invalid_competitor_domain",
            message=str(exc),
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    if comp_domain == project.domain:
        raise AppError(
            code="competitor_matches_project_domain",
            message="Competitor domain cannot match the project's own domain.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    existing = (
        await db.execute(
            select(Competitor.id).where(
                Competitor.project_id == project.id,
                Competitor.domain == comp_domain,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="competitor_already_exists",
            message=f"Competitor '{comp_domain}' is already tracked for this project.",
            status_code=status.HTTP_409_CONFLICT,
        )

    comp = Competitor(
        organization_id=ctx.organization.id,
        project_id=project.id,
        domain=comp_domain,
        name=(payload.name or comp_domain).strip(),
        status="active",
    )
    db.add(comp)
    await record_audit_log(
        db,
        action="competitor.create",
        resource_type="competitor",
        resource_id=comp.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": comp_domain},
    )
    await db.commit()
    await db.refresh(comp)
    return CompetitorResponse(
        id=comp.id,
        project_id=comp.project_id,
        domain=comp.domain,
        name=comp.name,
        status=comp.status,
        metadata_json=comp.metadata_json,
        last_crawled_at=comp.last_crawled_at,
        created_at=comp.created_at,
    )


@router.delete("/{project_id}/{competitor_id}", response_model=MessageResponse)
async def delete_competitor(
    project_id: UUID,
    competitor_id: UUID,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await _ensure_project(db, ctx.organization.id, project_id)
    comp = (
        await db.execute(
            select(Competitor).where(
                Competitor.id == competitor_id,
                Competitor.project_id == project_id,
                Competitor.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if comp is None:
        raise AppError(
            code="competitor_not_found",
            message="Competitor not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    domain = comp.domain
    await db.delete(comp)
    await record_audit_log(
        db,
        action="competitor.delete",
        resource_type="competitor",
        resource_id=competitor_id,
        organization_id=ctx.organization.id,
        project_id=project_id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": domain},
    )
    await db.commit()
    return MessageResponse(message=f"Competitor '{domain}' removed.")
