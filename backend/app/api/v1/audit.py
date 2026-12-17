from __future__ import annotations

from uuid import UUID

import networkx as nx
from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context
from app.core.exceptions import AppError
from app.db.models.crawl import CrawledPage, CrawlJob, PageLink
from app.db.models.project import Project
from app.db.session import get_db
from app.schemas.common import PaginatedResponse
from app.schemas.crawl import (
    AuditIssueRow,
    AuditSummaryResponse,
    InternalGraphNodeStat,
    InternalGraphResponse,
)
from app.services.crawler.canonical import normalize_url

router = APIRouter(prefix="/audit", tags=["SEO Audit"])


async def _get_latest_completed_job(
    db: AsyncSession, org_id: UUID, project_id: UUID
) -> tuple[Project, CrawlJob | None]:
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

    latest_job = (
        await db.execute(
            select(CrawlJob)
            .where(
                CrawlJob.project_id == project.id,
                CrawlJob.organization_id == org_id,
                CrawlJob.status == "completed",
            )
            .order_by(desc(CrawlJob.completed_at))
            .limit(1)
        )
    ).scalar_one_or_none()
    return project, latest_job


def compute_seo_health_score(pages: list[CrawledPage], site_issues: list[dict]) -> float | None:
    """Compute transparent deterministic SEO Health Score (0-100) from observed crawl data."""
    if not pages:
        return None

    total_pages = len(pages)
    healthy = sum(1 for p in pages if p.http_status is not None and p.http_status < 400)
    availability_ratio = healthy / total_pages

    high_issues = sum(
        1 for p in pages for iss in p.issues_json if iss.get("severity") == "high"
    ) + sum(1 for iss in site_issues if iss.get("severity") == "high")
    med_issues = sum(
        1 for p in pages for iss in p.issues_json if iss.get("severity") == "medium"
    ) + sum(1 for iss in site_issues if iss.get("severity") == "medium")
    low_issues = sum(
        1 for p in pages for iss in p.issues_json if iss.get("severity") == "low"
    ) + sum(1 for iss in site_issues if iss.get("severity") == "low")

    weighted_penalty = (high_issues * 8.0 + med_issues * 3.5 + low_issues * 1.0) / total_pages
    raw_score = availability_ratio * 100.0 - min(65.0, weighted_penalty)
    return round(max(0.0, min(100.0, raw_score)), 2)


@router.get("/projects/{project_id}/summary", response_model=AuditSummaryResponse)
async def get_audit_summary(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> AuditSummaryResponse:
    project, job = await _get_latest_completed_job(db, ctx.organization.id, project_id)
    if job is None:
        return AuditSummaryResponse(
            project_id=project.id,
            latest_crawl_job_id=None,
            last_crawled_at=project.last_crawled_at,
            total_pages_crawled=0,
            healthy_pages_count=0,
            error_pages_count=0,
            total_issues=0,
            issue_counts_by_type={},
            site_issues=[],
            seo_health_score=None,
            broken_internal_links=0,
            broken_external_links=0,
        )

    pages = (
        (await db.execute(select(CrawledPage).where(CrawledPage.crawl_job_id == job.id)))
        .scalars()
        .all()
    )
    healthy = sum(1 for p in pages if p.http_status is not None and p.http_status < 400)
    errors = sum(1 for p in pages if p.http_status is None or p.http_status >= 400)
    summary = job.summary_json or {}
    site_issues = list(summary.get("site_issues", []))

    return AuditSummaryResponse(
        project_id=project.id,
        latest_crawl_job_id=job.id,
        last_crawled_at=job.completed_at or project.last_crawled_at,
        total_pages_crawled=len(pages),
        healthy_pages_count=healthy,
        error_pages_count=errors,
        total_issues=job.issues_found,
        issue_counts_by_type=dict(summary.get("issue_counts", {})),
        site_issues=site_issues,
        seo_health_score=compute_seo_health_score(list(pages), site_issues),
        broken_internal_links=int(summary.get("broken_internal_count", 0)),
        broken_external_links=int(summary.get("broken_external_count", 0)),
    )


@router.get("/projects/{project_id}/issues", response_model=PaginatedResponse[AuditIssueRow])
async def list_audit_issues(
    project_id: UUID,
    issue_type: str | None = Query(default=None),
    severity: str | None = Query(default=None),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[AuditIssueRow]:
    project, job = await _get_latest_completed_job(db, ctx.organization.id, project_id)
    if job is None:
        return PaginatedResponse.create(items=[], total=0, page=page, page_size=page_size)

    all_rows: list[AuditIssueRow] = []
    for s_issue in (job.summary_json or {}).get("site_issues", []):
        all_rows.append(
            AuditIssueRow(
                page_id=None,
                url=project.normalized_root_url,
                issue_type=str(s_issue.get("type", "site_issue")),
                severity=str(s_issue.get("severity", "medium")),
                message=str(s_issue.get("message", "")),
            )
        )

    pages = (
        (await db.execute(select(CrawledPage).where(CrawledPage.crawl_job_id == job.id)))
        .scalars()
        .all()
    )
    for p in pages:
        for iss in p.issues_json:
            all_rows.append(
                AuditIssueRow(
                    page_id=p.id,
                    url=p.url,
                    issue_type=str(iss.get("type", "page_issue")),
                    severity=str(iss.get("severity", "medium")),
                    message=str(iss.get("message", "")),
                )
            )

    if issue_type:
        all_rows = [r for r in all_rows if r.issue_type == issue_type]
    if severity:
        all_rows = [r for r in all_rows if r.severity == severity]

    total = len(all_rows)
    start = (page - 1) * page_size
    return PaginatedResponse.create(
        items=all_rows[start : start + page_size],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/projects/{project_id}/internal-graph", response_model=InternalGraphResponse)
async def get_internal_link_graph(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> InternalGraphResponse:
    project, job = await _get_latest_completed_job(db, ctx.organization.id, project_id)
    if job is None:
        return InternalGraphResponse(
            crawl_job_id=None,
            node_count=0,
            edge_count=0,
            orphan_pages_count=0,
            orphan_pages=[],
            top_linked_pages=[],
        )

    pages = (
        (await db.execute(select(CrawledPage).where(CrawledPage.crawl_job_id == job.id)))
        .scalars()
        .all()
    )
    page_ids = [p.id for p in pages]
    links = (
        (
            await db.execute(
                select(PageLink).where(
                    PageLink.crawled_page_id.in_(page_ids),
                    PageLink.is_internal.is_(True),
                )
            )
        )
        .scalars()
        .all()
        if page_ids
        else []
    )

    graph = nx.DiGraph()
    depth_map: dict[str, int] = {}
    for p in pages:
        norm = normalize_url(p.url)
        depth_map[norm] = p.crawl_depth
        graph.add_node(norm)

    for lnk in links:
        src = normalize_url(lnk.source_url)
        dst = normalize_url(lnk.target_url)
        if src != dst:
            graph.add_edge(src, dst)

    root_norm = normalize_url(project.normalized_root_url)
    orphan_pages = [
        node
        for node in graph.nodes
        if node != root_norm and graph.in_degree(node) == 0 and node in depth_map
    ]

    ranked_nodes = sorted(
        (
            InternalGraphNodeStat(
                url=node,
                in_degree=graph.in_degree(node),
                out_degree=graph.out_degree(node),
                depth=depth_map.get(node, -1),
            )
            for node in graph.nodes
        ),
        key=lambda item: (-item.in_degree, -item.out_degree, item.url),
    )

    return InternalGraphResponse(
        crawl_job_id=job.id,
        node_count=graph.number_of_nodes(),
        edge_count=graph.number_of_edges(),
        orphan_pages_count=len(orphan_pages),
        orphan_pages=orphan_pages[:50],
        top_linked_pages=ranked_nodes[:20],
    )
