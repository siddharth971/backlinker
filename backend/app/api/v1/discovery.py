from __future__ import annotations

from uuid import UUID

import redis.asyncio as aioredis
from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.config import get_settings
from app.core.exceptions import AppError
from app.db.models.backlink import Backlink
from app.db.models.crawl import CrawlJob
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.project import Project
from app.db.models.tenant import OrganizationRole
from app.db.session import apply_rls_context, get_db, get_session_factory
from app.schemas.backlink import (
    DiscoveryCoverageResponse,
    DiscoveryRunRequest,
    DiscoveryRunResponse,
)
from app.schemas.common import PaginatedResponse
from app.schemas.crawl import CrawlJobResponse
from app.services.audit import record_audit_log
from app.services.discovery.public_crawler import (
    run_autonomous_public_discovery,
    run_public_discovery_job_in_db,
)
from app.workers.celery_app import celery_app
from app.workers.tasks.discovery_tasks import run_public_discovery_task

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


def _serialize_job(job: CrawlJob) -> CrawlJobResponse:
    return CrawlJobResponse(
        id=job.id,
        organization_id=job.organization_id,
        project_id=job.project_id,
        job_type=job.job_type,
        status=job.status,
        celery_task_id=job.celery_task_id,
        pages_queued=job.pages_queued,
        pages_crawled=job.pages_crawled,
        issues_found=job.issues_found,
        config_json=job.config_json,
        summary_json=job.summary_json,
        error_message=job.error_message,
        started_at=job.started_at,
        completed_at=job.completed_at,
        created_at=job.created_at,
    )


async def _run_inline_discovery(job_id: UUID, organization_id: UUID) -> None:
    factory = get_session_factory()
    async with factory() as session:
        await apply_rls_context(session, organization_id=organization_id, is_super_admin=True)
        await run_public_discovery_job_in_db(session, job_id=job_id)


@router.post(
    "/projects/{project_id}/jobs",
    response_model=CrawlJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def enqueue_public_discovery_job(
    project_id: UUID,
    payload: DiscoveryRunRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CrawlJobResponse:
    """Enqueue autonomous multi-source public web discovery (no manual URLs required)."""
    project = await _get_project(db, ctx.organization.id, project_id)
    active_job = (
        await db.execute(
            select(CrawlJob).where(
                CrawlJob.project_id == project.id,
                CrawlJob.job_type == "public_discovery",
                CrawlJob.status.in_(["queued", "running"]),
            )
        )
    ).scalar_one_or_none()
    if active_job is not None:
        raise AppError(
            code="discovery_already_in_progress",
            message="A public discovery job is already queued or running for this project.",
            status_code=status.HTTP_409_CONFLICT,
        )

    config_payload = payload.model_dump()
    job = CrawlJob(
        organization_id=ctx.organization.id,
        project_id=project.id,
        triggered_by_user_id=ctx.user.id,
        job_type="public_discovery",
        status="queued",
        config_json=config_payload,
    )
    db.add(job)
    await db.flush()

    settings = get_settings()
    await record_audit_log(
        db,
        action="discovery.enqueue",
        resource_type="crawl_job",
        resource_id=job.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details=config_payload,
    )
    await db.commit()

    if settings.task_execution_mode == "celery":
        async_res = run_public_discovery_task.delay(
            str(job.id), str(project.id), str(ctx.organization.id)
        )
        job.celery_task_id = async_res.id
        await db.commit()
    else:
        background_tasks.add_task(_run_inline_discovery, job.id, ctx.organization.id)

    await db.refresh(job)
    return _serialize_job(job)


@router.get("/projects/{project_id}/jobs", response_model=PaginatedResponse[CrawlJobResponse])
async def list_discovery_jobs(
    project_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=50),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CrawlJobResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    filters = [
        CrawlJob.organization_id == ctx.organization.id,
        CrawlJob.project_id == project_id,
        CrawlJob.job_type == "public_discovery",
    ]
    total = (await db.execute(select(func.count(CrawlJob.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(CrawlJob)
                .where(*filters)
                .order_by(desc(CrawlJob.created_at))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )
    return PaginatedResponse.create(
        items=[_serialize_job(j) for j in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("/jobs/{job_id}/cancel", response_model=CrawlJobResponse)
async def cancel_discovery_job(
    job_id: UUID,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CrawlJobResponse:
    from datetime import UTC, datetime

    job = (
        await db.execute(
            select(CrawlJob).where(
                CrawlJob.id == job_id,
                CrawlJob.organization_id == ctx.organization.id,
                CrawlJob.job_type == "public_discovery",
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(
            code="discovery_job_not_found",
            message="Discovery job not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if job.status in {"completed", "failed", "cancelled"}:
        return _serialize_job(job)

    job.status = "cancelled"
    job.completed_at = datetime.now(UTC)
    await record_audit_log(
        db,
        action="discovery.cancel",
        resource_type="crawl_job",
        resource_id=job.id,
        organization_id=ctx.organization.id,
        project_id=job.project_id,
        actor_user_id=ctx.user.id,
        request=request,
    )
    await db.commit()

    if job.celery_task_id:
        try:
            import asyncio

            await asyncio.to_thread(
                celery_app.control.revoke,
                job.celery_task_id,
                terminate=True,
                signal="SIGTERM",
            )
        except OSError:
            pass

    try:
        settings = get_settings()
        r_client = aioredis.from_url(settings.redis_url, decode_responses=True)
        await r_client.delete(f"lock:discovery:{job.project_id}")
        await r_client.aclose()
    except (aioredis.RedisError, OSError):
        pass

    await db.refresh(job)
    return _serialize_job(job)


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
    """Synchronous bounded autonomous discovery pass for immediate API callers and tests."""
    project = await _get_project(db, ctx.organization.id, project_id)
    summary = await run_autonomous_public_discovery(
        db,
        project=project,
        public_seed_urls=payload.public_seed_urls,
        include_curated=payload.include_curated,
        include_competitors=payload.include_competitors,
        max_pages=min(payload.max_pages, 15),
        max_hops=min(payload.max_hops, 1),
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
            "opportunities": summary.opportunities_discovered,
            "shared_reused": summary.shared_index_pages_reused,
        },
    )
    await db.commit()
    return DiscoveryRunResponse(
        shared_index_pages_checked=summary.pages_crawled,
        shared_index_pages_reused=summary.shared_index_pages_reused,
        new_backlinks_discovered=summary.new_backlinks_discovered,
        existing_backlinks_updated=0,
        opportunities_discovered=summary.opportunities_discovered,
        competitor_gap_domains=summary.competitor_gap_domains,
        crawled_domains=summary.crawled_domains,
        coverage_note=(
            "Observed links sourced strictly from LinkPilot's shared public-source index, "
            "curated sources, permitted competitor crawls, and autonomous multi-hop public crawls. "
            "No commercial internet-wide backlink index is used."
        ),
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
