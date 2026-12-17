from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import UUID

import redis.asyncio as aioredis
from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.config import get_settings
from app.core.exceptions import AppError
from app.db.models.crawl import CrawledPage, CrawlJob, PageLink
from app.db.models.project import Project, VerificationStatus
from app.db.models.tenant import OrganizationRole
from app.db.session import apply_rls_context, get_db, get_session_factory
from app.schemas.common import PaginatedResponse
from app.schemas.crawl import (
    CrawledPageDetailResponse,
    CrawledPageSummary,
    CrawlJobCreateRequest,
    CrawlJobResponse,
    PageLinkResponse,
)
from app.services.audit import record_audit_log
from app.workers.celery_app import celery_app
from app.workers.tasks.crawl_tasks import run_site_crawl_task

router = APIRouter(prefix="/crawl", tags=["SEO Crawler"])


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


async def _run_inline_crawl(job_id: UUID, organization_id: UUID) -> None:
    from app.services.crawler.engine import run_crawl_job_in_db

    factory = get_session_factory()
    async with factory() as session:
        await apply_rls_context(session, organization_id=organization_id, is_super_admin=True)
        await run_crawl_job_in_db(session, job_id=job_id)


async def _get_project_checked(
    db: AsyncSession, organization_id: UUID, project_id: UUID
) -> Project:
    project = (
        await db.execute(
            select(Project).where(
                Project.id == project_id,
                Project.organization_id == organization_id,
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


@router.post(
    "/projects/{project_id}/jobs",
    response_model=CrawlJobResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def trigger_site_crawl(
    project_id: UUID,
    request: Request,
    background_tasks: BackgroundTasks,
    payload: CrawlJobCreateRequest | None = None,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CrawlJobResponse:
    project = await _get_project_checked(db, ctx.organization.id, project_id)
    if project.verification_status != VerificationStatus.VERIFIED.value:
        raise AppError(
            code="domain_verification_required",
            message="Domain ownership must be verified before starting a full site SEO crawl.",
            status_code=status.HTTP_403_FORBIDDEN,
        )

    active_job = (
        await db.execute(
            select(CrawlJob).where(
                CrawlJob.project_id == project.id,
                CrawlJob.status.in_(["queued", "running"]),
            )
        )
    ).scalar_one_or_none()
    if active_job is not None:
        raise AppError(
            code="crawl_already_in_progress",
            message="A crawl job is already queued or running for this project.",
            status_code=status.HTTP_409_CONFLICT,
        )

    overrides = payload.model_dump(exclude_none=True) if payload else {}
    job = CrawlJob(
        organization_id=ctx.organization.id,
        project_id=project.id,
        triggered_by_user_id=ctx.user.id,
        job_type="full_site_crawl",
        status="queued",
        config_json=overrides,
    )
    db.add(job)
    await db.flush()

    settings = get_settings()
    await record_audit_log(
        db,
        action="crawl.trigger",
        resource_type="crawl_job",
        resource_id=job.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"mode": settings.task_execution_mode, "config": overrides},
    )
    # Commit CrawlJob BEFORE enqueueing Celery so workers never read an uncommitted job ID
    await db.commit()

    if settings.task_execution_mode == "celery":
        async_result = run_site_crawl_task.delay(
            str(job.id), str(project.id), str(ctx.organization.id)
        )
        job.celery_task_id = async_result.id
        await db.commit()
    else:
        background_tasks.add_task(_run_inline_crawl, job.id, ctx.organization.id)

    await db.refresh(job)
    return _serialize_job(job)


@router.get("/projects/{project_id}/jobs", response_model=PaginatedResponse[CrawlJobResponse])
async def list_crawl_jobs(
    project_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CrawlJobResponse]:
    await _get_project_checked(db, ctx.organization.id, project_id)
    filters = [
        CrawlJob.organization_id == ctx.organization.id,
        CrawlJob.project_id == project_id,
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


@router.get("/jobs/{job_id}", response_model=CrawlJobResponse)
async def get_crawl_job(
    job_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> CrawlJobResponse:
    job = (
        await db.execute(
            select(CrawlJob).where(
                CrawlJob.id == job_id,
                CrawlJob.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(
            code="crawl_job_not_found",
            message="Crawl job not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return _serialize_job(job)


@router.post("/jobs/{job_id}/cancel", response_model=CrawlJobResponse)
async def cancel_crawl_job(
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
    job = (
        await db.execute(
            select(CrawlJob).where(
                CrawlJob.id == job_id,
                CrawlJob.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(
            code="crawl_job_not_found",
            message="Crawl job not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    if job.status in {"completed", "failed", "cancelled"}:
        return _serialize_job(job)

    job.status = "cancelled"
    job.completed_at = datetime.now(UTC)
    await record_audit_log(
        db,
        action="crawl.cancel",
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
        await r_client.delete(f"lock:crawl:{job.project_id}")
        await r_client.aclose()
    except (aioredis.RedisError, OSError):
        pass

    await db.refresh(job)
    return _serialize_job(job)


@router.get("/projects/{project_id}/pages", response_model=PaginatedResponse[CrawledPageSummary])
async def list_crawled_pages(
    project_id: UUID,
    crawl_job_id: UUID | None = Query(default=None),
    has_issues: bool | None = Query(default=None),
    search: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[CrawledPageSummary]:
    await _get_project_checked(db, ctx.organization.id, project_id)

    effective_job_id = crawl_job_id
    if effective_job_id is None:
        latest_job = (
            await db.execute(
                select(CrawlJob.id)
                .where(
                    CrawlJob.project_id == project_id,
                    CrawlJob.organization_id == ctx.organization.id,
                    CrawlJob.status == "completed",
                )
                .order_by(desc(CrawlJob.completed_at))
                .limit(1)
            )
        ).scalar_one_or_none()
        if latest_job is None:
            return PaginatedResponse.create(items=[], total=0, page=page, page_size=page_size)
        effective_job_id = latest_job

    filters = [
        CrawledPage.organization_id == ctx.organization.id,
        CrawledPage.project_id == project_id,
        CrawledPage.crawl_job_id == effective_job_id,
    ]
    if search:
        filters.append(CrawledPage.url.ilike(f"%{search.strip()}%"))
    if has_issues is True:
        filters.append(func.jsonb_array_length(CrawledPage.issues_json) > 0)
    elif has_issues is False:
        filters.append(func.jsonb_array_length(CrawledPage.issues_json) == 0)

    total = (await db.execute(select(func.count(CrawledPage.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(CrawledPage)
                .where(*filters)
                .order_by(CrawledPage.crawl_depth.asc(), CrawledPage.url.asc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[
            CrawledPageSummary(
                id=p.id,
                crawl_job_id=p.crawl_job_id,
                url=p.url,
                canonical_url=p.canonical_url,
                http_status=p.http_status,
                title=p.title,
                meta_description=p.meta_description,
                h1=p.h1,
                robots_directive=p.robots_directive,
                word_count=p.word_count,
                crawl_depth=p.crawl_depth,
                issues_json=p.issues_json,
                crawled_at=p.crawled_at,
            )
            for p in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/projects/{project_id}/pages/{page_id}", response_model=CrawledPageDetailResponse)
async def get_crawled_page_detail(
    project_id: UUID,
    page_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> CrawledPageDetailResponse:
    await _get_project_checked(db, ctx.organization.id, project_id)
    page_row = (
        await db.execute(
            select(CrawledPage).where(
                CrawledPage.id == page_id,
                CrawledPage.project_id == project_id,
                CrawledPage.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if page_row is None:
        raise AppError(
            code="crawled_page_not_found",
            message="Crawled page not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    links = (
        (await db.execute(select(PageLink).where(PageLink.crawled_page_id == page_row.id)))
        .scalars()
        .all()
    )

    return CrawledPageDetailResponse(
        id=page_row.id,
        crawl_job_id=page_row.crawl_job_id,
        url=page_row.url,
        canonical_url=page_row.canonical_url,
        http_status=page_row.http_status,
        title=page_row.title,
        meta_description=page_row.meta_description,
        h1=page_row.h1,
        robots_directive=page_row.robots_directive,
        word_count=page_row.word_count,
        crawl_depth=page_row.crawl_depth,
        issues_json=page_row.issues_json,
        crawled_at=page_row.crawled_at,
        redirect_chain_json=page_row.redirect_chain_json,
        h2_list_json=page_row.h2_list_json,
        images_missing_alt_json=page_row.images_missing_alt_json,
        structured_data_json=page_row.structured_data_json,
        metadata_json=page_row.metadata_json,
        links=[
            PageLinkResponse(
                id=lnk.id,
                source_url=lnk.source_url,
                target_url=lnk.target_url,
                target_domain=lnk.target_domain,
                is_internal=lnk.is_internal,
                anchor_text=lnk.anchor_text,
                rel_attributes=lnk.rel_attributes,
                is_nofollow=lnk.is_nofollow,
                is_sponsored=lnk.is_sponsored,
                is_ugc=lnk.is_ugc,
                target_http_status=lnk.target_http_status,
                is_broken=lnk.is_broken,
            )
            for lnk in links
        ],
    )
