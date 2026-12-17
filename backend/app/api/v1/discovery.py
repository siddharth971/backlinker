from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.db.models.backlink import Backlink
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.project import Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.backlink import (
    DiscoveryCoverageResponse,
    DiscoveryRunRequest,
    DiscoveryRunResponse,
)
from app.services.audit import record_audit_log
from app.services.discovery.shared_index import discover_backlinks_for_project

router = APIRouter(prefix="/discovery", tags=["Backlink Discovery"])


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


@router.post("/projects/{project_id}/run", response_model=DiscoveryRunResponse)
async def run_discovery(
    project_id: UUID,
    payload: DiscoveryRunRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> DiscoveryRunResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    summary = await discover_backlinks_for_project(
        db,
        project=project,
        public_seed_urls=payload.public_seed_urls,
        include_curated=payload.include_curated,
        include_competitors=payload.include_competitors,
    )
    await record_audit_log(
        db,
        action="discovery.run",
        resource_type="project",
        resource_id=project.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={
            "new_backlinks": summary.new_backlinks_discovered,
            "shared_reused": summary.shared_index_pages_reused,
        },
    )
    await db.commit()
    return DiscoveryRunResponse(
        shared_index_pages_checked=summary.shared_index_pages_checked,
        shared_index_pages_reused=summary.shared_index_pages_reused,
        new_backlinks_discovered=summary.new_backlinks_discovered,
        existing_backlinks_updated=summary.existing_backlinks_updated,
        competitor_gap_domains=summary.competitor_gap_domains,
        coverage_note=summary.coverage_note,
    )


@router.get("/projects/{project_id}/coverage", response_model=DiscoveryCoverageResponse)
async def get_discovery_coverage(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> DiscoveryCoverageResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    pages_count = (await db.execute(select(func.count(PublicSourcePage.id)))).scalar_one()
    links_count = (await db.execute(select(func.count(PublicSourceLink.id)))).scalar_one()
    last_shared_crawl = (
        await db.execute(select(func.max(PublicSourcePage.last_crawled_at)))
    ).scalar_one()
    project_bl_count = (
        await db.execute(select(func.count(Backlink.id)).where(Backlink.project_id == project.id))
    ).scalar_one()
    project_last_checked = (
        await db.execute(
            select(func.max(Backlink.last_checked_at)).where(Backlink.project_id == project.id)
        )
    ).scalar_one()

    return DiscoveryCoverageResponse(
        project_id=project.id,
        shared_public_pages_indexed=pages_count,
        shared_public_links_indexed=links_count,
        last_shared_index_crawl_at=last_shared_crawl,
        project_backlinks_total=project_bl_count,
        project_last_checked_at=project_last_checked,
        coverage_disclaimer=(
            "LinkPilot operates without commercial backlink indexes. "
            "Metrics represent only links observed in the shared public-source index, "
            "curated sources, permitted competitor crawls, and user-submitted URLs."
        ),
    )
