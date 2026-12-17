from __future__ import annotations

import asyncio
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import urlparse
from uuid import UUID

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.ssrf import SSRFError, safe_http_get, validate_public_url
from app.db.models.crawl import CrawledPage, CrawlJob, PageLink
from app.db.models.project import Project
from app.services.crawler.auditor import (
    detect_cross_page_duplicates,
    detect_page_issues,
)
from app.services.crawler.canonical import normalize_url
from app.services.crawler.parser import ParsedPageData, parse_html_page
from app.services.crawler.robots import RobotsPolicy, fetch_robots_policy
from app.services.crawler.sitemap import SitemapParseResult, discover_sitemap_urls


@dataclass
class CrawledPageOutcome:
    url: str
    canonical_url: str | None
    http_status: int | None
    redirect_chain: list[str]
    crawl_depth: int
    parsed: ParsedPageData | None
    issues: list[dict[str, str]]
    crawled_at: datetime


@dataclass
class CrawlExecutionResult:
    pages: list[CrawledPageOutcome] = field(default_factory=list)
    robots_policy: RobotsPolicy | None = None
    sitemap_result: SitemapParseResult | None = None
    site_issues: list[dict[str, str]] = field(default_factory=list)
    broken_internal_count: int = 0
    broken_external_count: int = 0


async def execute_crawl_in_memory(
    *,
    root_url: str,
    max_pages: int = 250,
    max_depth: int = 4,
    concurrency: int = 4,
    delay_seconds: float = 0.5,
    max_response_bytes: int | None = None,
    respect_robots_txt: bool = True,
    max_external_checks: int = 50,
    should_cancel: Callable[[], Awaitable[bool]] | None = None,
    on_progress: Callable[[int, int, int], Awaitable[None]] | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> CrawlExecutionResult:
    """Run an SSRF-safe async website crawl and return parsed pages, links, and SEO issues."""
    settings = get_settings()
    validated_root, _ = await validate_public_url(
        root_url,
        resolver=resolver,
        allow_private_override=allow_private_override,
    )
    site_host = urlparse(validated_root).hostname or ""

    robots_policy = await fetch_robots_policy(
        validated_root,
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )
    effective_delay = max(
        delay_seconds,
        robots_policy.crawl_delay or 0.0,
    )

    sitemap_result = await discover_sitemap_urls(
        validated_root,
        robots_sitemaps=robots_policy.sitemaps,
        max_urls=max_pages,
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )

    site_issues = [*robots_policy.issues, *sitemap_result.issues]

    queue: deque[tuple[str, int]] = deque()
    queued_or_visited: set[str] = set()

    def enqueue(raw_u: str, depth: int) -> None:
        norm = normalize_url(raw_u)
        if norm in queued_or_visited or depth > max_depth:
            return
        if respect_robots_txt and not robots_policy.can_fetch(norm):
            return
        queued_or_visited.add(norm)
        queue.append((norm, depth))

    enqueue(validated_root, 0)
    for sm_url in sitemap_result.urls:
        enqueue(sm_url, 1)

    semaphore = asyncio.Semaphore(max(1, concurrency))
    outcomes: list[CrawledPageOutcome] = []
    status_by_norm_url: dict[str, int | None] = {}
    external_urls_to_check: set[str] = set()

    async def fetch_single(target_url: str, depth: int) -> CrawledPageOutcome:
        async with semaphore:
            now = datetime.now(UTC)
            try:
                res = await safe_http_get(
                    target_url,
                    max_bytes=max_response_bytes or settings.crawler_max_response_bytes,
                    resolver=resolver,
                    transport=transport,
                    allow_private_override=allow_private_override,
                )
            except (SSRFError, httpx.HTTPError, OSError) as exc:
                return CrawledPageOutcome(
                    url=target_url,
                    canonical_url=None,
                    http_status=None,
                    redirect_chain=[],
                    crawl_depth=depth,
                    parsed=None,
                    issues=[
                        {
                            "type": "fetch_error",
                            "severity": "high",
                            "message": f"Failed to crawl {target_url}: {exc}",
                        }
                    ],
                    crawled_at=now,
                )

            content_type = res.headers.get("content-type", "").lower()
            is_html = (
                "text/html" in content_type
                or "application/xhtml" in content_type
                or not content_type
            )
            parsed: ParsedPageData | None = None
            if is_html and res.body_bytes:
                parsed = parse_html_page(
                    page_url=res.final_url,
                    html_bytes=res.body_bytes,
                    header_robots_tag=res.headers.get("x-robots-tag"),
                    site_host=site_host,
                )
                issues = detect_page_issues(
                    parsed=parsed,
                    http_status=res.status_code,
                    redirect_chain=res.redirect_chain,
                    site_host=site_host,
                )
            else:
                issues = []
                if res.status_code >= 400:
                    issues.append(
                        {
                            "type": "http_error_status",
                            "severity": "high",
                            "message": f"Page returned HTTP {res.status_code}.",
                        }
                    )

            return CrawledPageOutcome(
                url=target_url,
                canonical_url=parsed.canonical_url if parsed else None,
                http_status=res.status_code,
                redirect_chain=res.redirect_chain,
                crawl_depth=depth,
                parsed=parsed,
                issues=issues,
                crawled_at=now,
            )

    running_issues_count = len(site_issues)
    while queue and len(outcomes) < max_pages:
        if should_cancel is not None and await should_cancel():
            break

        if effective_delay > 0 and outcomes:
            await asyncio.sleep(min(effective_delay, 2.0))

        batch_size = min(max(1, concurrency), max_pages - len(outcomes), len(queue))
        batch = [queue.popleft() for _ in range(batch_size)]
        results = await asyncio.gather(
            *(fetch_single(u, d) for u, d in batch),
        )

        for outcome in results:
            outcomes.append(outcome)
            running_issues_count += len(outcome.issues)
            status_by_norm_url[normalize_url(outcome.url)] = outcome.http_status
            if outcome.parsed is None:
                continue
            for link in outcome.parsed.links:
                if link.is_internal:
                    if (
                        len(queued_or_visited) < max_pages * 2
                        and outcome.crawl_depth + 1 <= max_depth
                    ):
                        enqueue(link.canonical_target_url, outcome.crawl_depth + 1)
                else:
                    if len(external_urls_to_check) < max_external_checks:
                        external_urls_to_check.add(link.canonical_target_url)

        if on_progress is not None:
            await on_progress(
                len(outcomes),
                min(max_pages, len(outcomes) + len(queue)),
                running_issues_count,
            )

    # Detect duplicate titles & descriptions across crawled pages
    dup_map = detect_cross_page_duplicates(
        [
            (
                o.url,
                o.parsed.title if o.parsed else None,
                o.parsed.meta_description if o.parsed else None,
                o.http_status,
            )
            for o in outcomes
        ]
    )
    for outcome in outcomes:
        if outcome.url in dup_map:
            outcome.issues.extend(dup_map[outcome.url])

    # Check bounded external link targets for broken links safely
    external_status_map: dict[str, int | None] = {}

    async def probe_external(ext_url: str) -> tuple[str, int | None]:
        async with semaphore:
            try:
                res = await safe_http_get(
                    ext_url,
                    max_bytes=256 * 1024,
                    timeout_seconds=8.0,
                    resolver=resolver,
                    transport=transport,
                    allow_private_override=allow_private_override,
                )
                return ext_url, res.status_code
            except (SSRFError, httpx.HTTPError, OSError):
                return ext_url, None

    if external_urls_to_check:
        ext_results = await asyncio.gather(*(probe_external(u) for u in external_urls_to_check))
        external_status_map = dict(ext_results)

    # Attach link status and broken-link issues back onto source pages
    broken_internal_count = 0
    broken_external_count = 0
    for outcome in outcomes:
        if outcome.parsed is None:
            continue
        page_broken_internal = 0
        page_broken_external = 0
        for link in outcome.parsed.links:
            if link.is_internal:
                target_status = status_by_norm_url.get(link.canonical_target_url)
                if target_status is not None and target_status >= 400:
                    page_broken_internal += 1
                    broken_internal_count += 1
            else:
                if link.canonical_target_url in external_status_map:
                    target_status = external_status_map[link.canonical_target_url]
                    if target_status is None or target_status >= 400:
                        page_broken_external += 1
                        broken_external_count += 1
        if page_broken_internal > 0:
            outcome.issues.append(
                {
                    "type": "broken_internal_link",
                    "severity": "high",
                    "message": f"Page links to {page_broken_internal} broken internal URL(s).",
                }
            )
        if page_broken_external > 0:
            outcome.issues.append(
                {
                    "type": "broken_external_link",
                    "severity": "medium",
                    "message": (
                        f"Page links to {page_broken_external} broken or unreachable external "
                        "URL(s)."
                    ),
                }
            )

    # Store link check statuses inside result metadata for persistence
    for outcome in outcomes:
        if outcome.parsed is None:
            continue
        for link in outcome.parsed.links:
            if link.is_internal:
                link_status = status_by_norm_url.get(link.canonical_target_url)
            else:
                link_status = external_status_map.get(link.canonical_target_url)
            object.__setattr__(link, "_resolved_status", link_status)

    return CrawlExecutionResult(
        pages=outcomes,
        robots_policy=robots_policy,
        sitemap_result=sitemap_result,
        site_issues=site_issues,
        broken_internal_count=broken_internal_count,
        broken_external_count=broken_external_count,
    )


async def run_crawl_job_in_db(
    db: AsyncSession,
    *,
    job_id: UUID,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> CrawlJob:
    """Execute a queued CrawlJob against PostgreSQL and persist pages, links, and audit summary."""
    job = await db.get(CrawlJob, job_id)
    if job is None:
        raise ValueError(f"CrawlJob {job_id} not found.")
    if job.status == "cancelled":
        return job

    project = await db.get(Project, job.project_id)
    if project is None:
        raise ValueError(f"Project {job.project_id} not found.")

    job.status = "running"
    job.started_at = datetime.now(UTC)
    await db.commit()

    cfg = {**project.crawl_config_json, **job.config_json}

    async def _should_cancel() -> bool:
        await db.refresh(job)
        return job.status == "cancelled"

    async def _on_progress(pages_crawled: int, pages_queued: int, issues_found: int) -> None:
        job.pages_crawled = pages_crawled
        job.pages_queued = pages_queued
        job.issues_found = issues_found
        await db.commit()

    try:
        result = await execute_crawl_in_memory(
            root_url=project.normalized_root_url,
            max_pages=int(cfg.get("max_pages", 250)),
            max_depth=int(cfg.get("max_depth", 4)),
            concurrency=int(cfg.get("concurrency", 4)),
            delay_seconds=float(cfg.get("delay_seconds", 0.5)),
            max_response_bytes=int(cfg.get("max_response_bytes", 5 * 1024 * 1024)),
            respect_robots_txt=bool(cfg.get("respect_robots_txt", True)),
            should_cancel=_should_cancel,
            on_progress=_on_progress,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    except Exception as exc:
        job.status = "failed"
        job.error_message = str(exc)
        job.completed_at = datetime.now(UTC)
        await db.commit()
        raise

    # Check if cancelled mid-run
    await db.refresh(job)
    if job.status == "cancelled":
        job.completed_at = job.completed_at or datetime.now(UTC)
        await db.commit()
        return job

    issue_counts_by_type: dict[str, int] = {}
    for s_issue in result.site_issues:
        issue_counts_by_type[s_issue["type"]] = issue_counts_by_type.get(s_issue["type"], 0) + 1

    total_issues = len(result.site_issues)
    for outcome in result.pages:
        total_issues += len(outcome.issues)
        for iss in outcome.issues:
            issue_counts_by_type[iss["type"]] = issue_counts_by_type.get(iss["type"], 0) + 1

        parsed = outcome.parsed
        page_row = CrawledPage(
            organization_id=job.organization_id,
            project_id=job.project_id,
            crawl_job_id=job.id,
            url=outcome.url,
            canonical_url=outcome.canonical_url,
            http_status=outcome.http_status,
            redirect_chain_json=outcome.redirect_chain,
            title=parsed.title if parsed else None,
            meta_description=parsed.meta_description if parsed else None,
            h1=parsed.h1 if parsed else None,
            h2_list_json=parsed.h2_list if parsed else [],
            images_missing_alt_json=parsed.images_missing_alt if parsed else [],
            robots_directive=parsed.robots_directive if parsed else None,
            structured_data_json=parsed.structured_data if parsed else [],
            issues_json=outcome.issues,
            word_count=parsed.word_count if parsed else 0,
            crawl_depth=outcome.crawl_depth,
            metadata_json={
                "topic_keywords": parsed.topic_keywords if parsed else [],
                "h1_count": parsed.h1_count if parsed else 0,
            },
            crawled_at=outcome.crawled_at,
        )
        db.add(page_row)
        await db.flush()

        if parsed:
            for link in parsed.links:
                resolved_status = getattr(link, "_resolved_status", None)
                is_broken = (resolved_status is not None and resolved_status >= 400) or (
                    not link.is_internal
                    and hasattr(link, "_resolved_status")
                    and resolved_status is None
                )
                db.add(
                    PageLink(
                        organization_id=job.organization_id,
                        project_id=job.project_id,
                        crawled_page_id=page_row.id,
                        source_url=outcome.url,
                        target_url=link.target_url,
                        target_domain=link.target_domain,
                        is_internal=link.is_internal,
                        anchor_text=link.anchor_text,
                        rel_attributes=link.rel_attributes or None,
                        is_nofollow=link.is_nofollow,
                        is_sponsored=link.is_sponsored,
                        is_ugc=link.is_ugc,
                        target_http_status=resolved_status,
                        is_broken=is_broken,
                    )
                )

    now = datetime.now(UTC)
    job.status = "completed"
    job.pages_crawled = len(result.pages)
    job.pages_queued = len(result.pages)
    job.issues_found = total_issues
    job.completed_at = now
    job.summary_json = {
        "robots_exists": result.robots_policy.exists if result.robots_policy else False,
        "sitemaps_fetched": result.sitemap_result.sitemaps_fetched if result.sitemap_result else [],
        "sitemap_urls_count": len(result.sitemap_result.urls) if result.sitemap_result else 0,
        "site_issues": result.site_issues,
        "issue_counts": issue_counts_by_type,
        "broken_internal_count": result.broken_internal_count,
        "broken_external_count": result.broken_external_count,
    }
    project.last_crawled_at = now
    await db.commit()
    await db.refresh(job)
    return job
