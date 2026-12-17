from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import asc, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.db.models.opportunity import CuratedSource, Opportunity
from app.db.models.project import Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.common import PaginatedResponse
from app.schemas.opportunity import (
    OpportunityDiscoverRequest,
    OpportunityResponse,
)
from app.services.audit import record_audit_log
from app.services.discovery.public_crawler import run_autonomous_public_discovery
from app.services.opportunities.finder import (
    upsert_project_opportunity_from_verification,
    verify_public_submission_source,
)

router = APIRouter(prefix="/opportunities", tags=["Opportunities"])


def _serialize_opportunity(opp: Opportunity) -> OpportunityResponse:
    return OpportunityResponse(
        id=opp.id,
        organization_id=opp.organization_id,
        project_id=opp.project_id,
        curated_source_id=opp.curated_source_id,
        domain=opp.domain,
        website_url=opp.website_url,
        category=opp.category,
        industry=opp.industry,
        submission_url=opp.submission_url,
        description=opp.description,
        relevance_score=opp.relevance_score,
        opportunity_score=opp.opportunity_score,
        score_breakdown_json=opp.score_breakdown_json,
        submission_available=opp.submission_available,
        verification_status=opp.verification_status,
        estimated_cost=opp.estimated_cost,
        discovery_source=opp.discovery_source,
        metadata_json=opp.metadata_json,
        last_checked_at=opp.last_checked_at,
        created_at=opp.created_at,
    )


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


@router.get("/projects/{project_id}", response_model=PaginatedResponse[OpportunityResponse])
async def list_opportunities(
    project_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    category: str | None = Query(default=None),
    industry: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    submission_available: bool | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="opportunity_score"),
    sort_dir: str = Query(default="desc", pattern="^(asc|desc)$"),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[OpportunityResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    filters = [
        Opportunity.organization_id == ctx.organization.id,
        Opportunity.project_id == project_id,
    ]
    if category:
        filters.append(Opportunity.category == category)
    if industry:
        filters.append(Opportunity.industry == industry)
    if verification_status:
        filters.append(Opportunity.verification_status == verification_status)
    if submission_available is not None:
        filters.append(Opportunity.submission_available == submission_available)
    if search:
        term = f"%{search.strip()}%"
        filters.append(
            or_(
                Opportunity.domain.ilike(term),
                Opportunity.description.ilike(term),
                Opportunity.category.ilike(term),
            )
        )

    total = (await db.execute(select(func.count(Opportunity.id)).where(*filters))).scalar_one()

    sort_map = {
        "opportunity_score": Opportunity.opportunity_score,
        "relevance_score": Opportunity.relevance_score,
        "domain": Opportunity.domain,
        "created_at": Opportunity.created_at,
    }
    col = sort_map.get(sort_by, Opportunity.opportunity_score)
    order_clause = asc(col).nulls_last() if sort_dir == "asc" else desc(col).nulls_last()

    rows = (
        (
            await db.execute(
                select(Opportunity)
                .where(*filters)
                .order_by(order_clause, Opportunity.domain.asc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[_serialize_opportunity(o) for o in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/projects/{project_id}/discover")
async def discover_opportunities(
    project_id: UUID,
    request: Request,
    payload: OpportunityDiscoverRequest | None = None,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Discover and live-verify backlink opportunities from curated & public pages."""
    project = await _get_project(db, ctx.organization.id, project_id)
    req = payload or OpportunityDiscoverRequest()
    res = await run_autonomous_public_discovery(
        db,
        project=project,
        public_seed_urls=req.public_seed_urls,
        include_curated=True,
        include_competitors=True,
        max_pages=min(req.max_pages, 20),
        max_hops=1,
    )
    await record_audit_log(
        db,
        action="opportunities.discover",
        resource_type="project",
        resource_id=project.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={
            "opportunities_discovered": res.opportunities_discovered,
            "pages_crawled": res.pages_crawled,
        },
    )
    await db.commit()
    return {
        "opportunities_discovered": res.opportunities_discovered,
        "new_backlinks_discovered": res.new_backlinks_discovered,
        "pages_crawled": res.pages_crawled,
        "shared_index_pages_reused": res.shared_index_pages_reused,
    }


@router.get("/projects/{project_id}/{opportunity_id}", response_model=OpportunityResponse)
async def get_opportunity_detail(
    project_id: UUID,
    opportunity_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> OpportunityResponse:
    await _get_project(db, ctx.organization.id, project_id)
    opp = (
        await db.execute(
            select(Opportunity).where(
                Opportunity.id == opportunity_id,
                Opportunity.project_id == project_id,
                Opportunity.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if opp is None:
        raise AppError(
            code="opportunity_not_found",
            message="Opportunity not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return _serialize_opportunity(opp)


@router.post(
    "/projects/{project_id}/{opportunity_id}/recheck",
    response_model=OpportunityResponse,
)
async def recheck_opportunity(
    project_id: UUID,
    opportunity_id: UUID,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> OpportunityResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    opp = (
        await db.execute(
            select(Opportunity).where(
                Opportunity.id == opportunity_id,
                Opportunity.project_id == project_id,
                Opportunity.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if opp is None:
        raise AppError(
            code="opportunity_not_found",
            message="Opportunity not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    curated = await db.get(CuratedSource, opp.curated_source_id) if opp.curated_source_id else None
    verif = await verify_public_submission_source(
        website_url=opp.website_url,
        known_submission_url=opp.submission_url,
    )
    updated = await upsert_project_opportunity_from_verification(
        db,
        project=project,
        domain=opp.domain,
        website_url=opp.website_url,
        category=opp.category,
        industry=opp.industry,
        description=opp.description,
        estimated_cost=opp.estimated_cost,
        discovery_source=opp.discovery_source,
        verified_result=verif,
        curated_source=curated,
    )
    await record_audit_log(
        db,
        action="opportunities.recheck",
        resource_type="opportunity",
        resource_id=updated.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"verification_status": updated.verification_status},
    )
    await db.commit()
    await db.refresh(updated)
    return _serialize_opportunity(updated)
