from __future__ import annotations

from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from urllib.parse import urlparse
from uuid import UUID

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ssrf import SSRFError, safe_http_get, validate_public_url
from app.db.models.backlink import (
    Backlink,
    BacklinkHistory,
    BacklinkStatus,
    DiscoveryMethod,
    ReferringDomain,
)
from app.db.models.crawl import CrawlJob
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.opportunity import CuratedSource
from app.db.models.project import Competitor, Project
from app.services.crawler.canonical import canonical_host, hosts_match, normalize_url
from app.services.crawler.parser import parse_html_page
from app.services.crawler.robots import fetch_robots_policy
from app.services.crawler.sitemap import discover_sitemap_urls
from app.services.discovery.shared_index import (
    index_public_source_url,
    refresh_referring_domain_counts,
    upsert_referring_domain,
)
from app.services.opportunities.finder import (
    upsert_project_opportunity_from_verification,
    verify_public_submission_source,
)
from app.services.opportunities.seed_data import seed_curated_sources_if_needed

_OPPORTUNITY_LINK_HINTS = (
    "directory",
    "submit",
    "resources",
    "resource",
    "partners",
    "vendor",
    "vendors",
    "listings",
    "listing",
    "write-for-us",
    "guest-post",
    "gift",
    "wedding",
    "blog",
    "press",
)


@dataclass
class AutoDiscoveryResult:
    pages_crawled: int = 0
    shared_index_pages_reused: int = 0
    new_backlinks_discovered: int = 0
    opportunities_discovered: int = 0
    competitor_gap_domains: list[str] = field(default_factory=list)
    crawled_domains: list[str] = field(default_factory=list)


async def run_autonomous_public_discovery(
    db: AsyncSession,
    *,
    project: Project,
    public_seed_urls: list[str] | None = None,
    include_curated: bool = True,
    include_competitors: bool = True,
    max_pages: int = 35,
    max_hops: int = 2,
    on_progress: Callable[[int, int, int], Awaitable[None]] | None = None,
    should_cancel: Callable[[], Awaitable[bool]] | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> AutoDiscoveryResult:
    """Autonomously discover public web pages, backlinks, and opportunities without manual URLs.

    Expands from:
    1. Seeded curated_sources matched by project industry & keywords
    2. Configured competitor domains (homepage + sitemap/resource pages + outbound referrers)
    3. Shared public_source_pages already cached in PostgreSQL
    4. Multi-hop public links extracted during the crawl
    """
    await seed_curated_sources_if_needed(db)

    project_host = canonical_host(project.domain)
    project_keywords = [str(k).lower() for k in (project.target_keywords_json or [])]
    project_industry = (project.industry or "general").strip().lower()

    frontier: deque[tuple[str, str, int, CuratedSource | None]] = deque()
    seen_urls: set[str] = set()
    crawled_domains: list[str] = []
    domain_page_counts: dict[str, int] = {}
    max_pages_per_domain = 4

    def enqueue(url: str, src_type: str, hop: int, curated: CuratedSource | None = None) -> None:
        if hop > max_hops:
            return
        try:
            norm = normalize_url(url)
        except ValueError:
            return
        if norm in seen_urls:
            return
        host = canonical_host(urlparse(norm).hostname or "")
        if not host or hosts_match(host, project.domain):
            return
        if domain_page_counts.get(host, 0) >= max_pages_per_domain:
            return
        seen_urls.add(norm)
        frontier.append((norm, src_type, hop, curated))

    # 1. Explicit optional seed URLs
    for raw_url in public_seed_urls or []:
        if raw_url.strip():
            enqueue(raw_url.strip(), "public_web", 0)

    # 2. Curated sources prioritized by industry relevance
    curated_rows: list[CuratedSource] = []
    if include_curated:
        all_curated = (
            (await db.execute(select(CuratedSource).where(CuratedSource.is_active.is_(True))))
            .scalars()
            .all()
        )
        curated_rows = sorted(
            all_curated,
            key=lambda s: (
                0
                if s.industry.lower() == project_industry
                else 1
                if s.industry.lower() == "general"
                else 2,
                s.domain,
            ),
        )
        for src in curated_rows[:18]:
            enqueue(src.website_url, "curated_directory", 0, src)

    # 3. Competitors & their sitemaps/resource links
    competitor_rows = (
        (await db.execute(select(Competitor).where(Competitor.project_id == project.id)))
        .scalars()
        .all()
    )
    if include_competitors:
        for comp in competitor_rows:
            comp_root = f"https://{comp.domain}/"
            enqueue(comp_root, "competitor_page", 0)
            try:
                robots = await fetch_robots_policy(
                    comp_root,
                    resolver=resolver,
                    transport=transport,
                    allow_private_override=allow_private_override,
                )
                sm = await discover_sitemap_urls(
                    comp_root,
                    robots_sitemaps=robots.sitemaps,
                    max_urls=15,
                    resolver=resolver,
                    transport=transport,
                    allow_private_override=allow_private_override,
                )
                for sm_u in sm.urls[:5]:
                    enqueue(sm_u, "competitor_page", 1)
            except (SSRFError, httpx.HTTPError, OSError):
                pass

    pages_crawled = 0
    pages_reused = 0
    opportunities_created = 0
    curated_processed: set[UUID] = set()
    external_opportunity_domains: set[str] = set()

    while frontier and (pages_crawled + pages_reused) < max_pages:
        if should_cancel is not None and await should_cancel():
            break

        target_url, src_type, hop, curated_obj = frontier.popleft()
        host = canonical_host(urlparse(target_url).hostname or "")
        if domain_page_counts.get(host, 0) >= max_pages_per_domain:
            continue

        try:
            validated_url, _ = await validate_public_url(
                target_url,
                resolver=resolver,
                allow_private_override=allow_private_override,
            )
        except SSRFError:
            continue

        domain_page_counts[host] = domain_page_counts.get(host, 0) + 1
        if host not in crawled_domains:
            crawled_domains.append(host)

        # Index into shared public_source_pages (or reuse fresh cached entry)
        try:
            sp, reused = await index_public_source_url(
                db,
                source_url=validated_url,
                source_type=src_type,
                stale_after_hours=24,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
        except SSRFError:
            continue

        if sp is None:
            continue

        if reused:
            pages_reused += 1
        else:
            pages_crawled += 1

        # Verify & save Opportunity when source is a curated directory or resource/listing page
        if curated_obj is not None and curated_obj.id not in curated_processed:
            curated_processed.add(curated_obj.id)
            verif = await verify_public_submission_source(
                website_url=curated_obj.website_url,
                known_submission_url=curated_obj.submission_url,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
            await upsert_project_opportunity_from_verification(
                db,
                project=project,
                domain=curated_obj.domain,
                website_url=curated_obj.website_url,
                category=curated_obj.category,
                industry=curated_obj.industry,
                description=curated_obj.description,
                estimated_cost=curated_obj.estimated_cost,
                discovery_source="curated",
                verified_result=verif,
                curated_source=curated_obj,
            )
            opportunities_created += 1

        # Expand hop-1/hop-2 links from indexed public source page or crawl internal directory pages
        if hop < max_hops:
            if not reused and sp.robots_allowed and sp.http_status == 200:
                try:
                    res = await safe_http_get(
                        validated_url,
                        max_bytes=1536 * 1024,
                        timeout_seconds=10.0,
                        resolver=resolver,
                        transport=transport,
                        allow_private_override=allow_private_override,
                    )
                    parsed = parse_html_page(
                        page_url=res.final_url,
                        html_bytes=res.body_bytes,
                        site_host=host,
                    )
                    for lnk in parsed.links:
                        haystack = f"{lnk.target_url.lower()} {(lnk.anchor_text or '').lower()}"
                        is_relevant_hint = any(
                            h in haystack for h in _OPPORTUNITY_LINK_HINTS
                        ) or any(kw in haystack for kw in project_keywords if len(kw) >= 3)
                        if lnk.is_internal and is_relevant_hint:
                            enqueue(lnk.target_url, src_type, hop + 1, None)
                        elif not lnk.is_internal and not hosts_match(
                            lnk.target_domain, project.domain
                        ):
                            # Follow external directory/resource links to find new sites
                            if is_relevant_hint or src_type == "competitor_page":
                                ext_host = canonical_host(lnk.target_domain)
                                if (
                                    ext_host not in external_opportunity_domains
                                    and len(external_opportunity_domains) < 15
                                ):
                                    external_opportunity_domains.add(ext_host)
                                    enqueue(lnk.target_url, "public_web", hop + 1, None)
                except (SSRFError, httpx.HTTPError, OSError):
                    pass

        if on_progress is not None:
            await on_progress(
                pages_crawled + pages_reused,
                min(max_pages, pages_crawled + pages_reused + len(frontier)),
                opportunities_created,
            )

    # Check newly discovered public web hosts for verified submission opportunities
    for ext_host in list(external_opportunity_domains)[:10]:
        if should_cancel is not None and await should_cancel():
            break
        ext_root = f"https://{ext_host}/"
        verif = await verify_public_submission_source(
            website_url=ext_root,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
        if verif.reachable and verif.submission_available:
            await upsert_project_opportunity_from_verification(
                db,
                project=project,
                domain=ext_host,
                website_url=ext_root,
                category="resource_page",
                industry=project.industry or "general",
                description=verif.description,
                estimated_cost=None,
                discovery_source="public_web_discovery",
                verified_result=verif,
                curated_source=None,
            )
            opportunities_created += 1

    # Match all shared public_source_links pointing to this project's domain
    now = datetime.now(UTC)
    new_backlinks = 0
    matched_links = (
        await db.execute(
            select(PublicSourceLink, PublicSourcePage)
            .join(
                PublicSourcePage,
                PublicSourceLink.public_source_page_id == PublicSourcePage.id,
            )
            .where(PublicSourceLink.target_domain == project_host)
        )
    ).all()

    for link_row, page_row in matched_links:
        if hosts_match(link_row.source_domain, project.domain):
            continue
        norm_source = normalize_url(link_row.source_url)
        norm_target = normalize_url(link_row.target_url)

        existing = (
            await db.execute(
                select(Backlink).where(
                    Backlink.project_id == project.id,
                    Backlink.canonical_source_url == norm_source,
                    Backlink.canonical_target_url == norm_target,
                )
            )
        ).scalar_one_or_none()

        method = (
            DiscoveryMethod.CURATED_SOURCE.value
            if page_row.source_type == "curated_directory"
            else DiscoveryMethod.COMPETITOR_DISCOVERY.value
            if page_row.source_type == "competitor_page"
            else DiscoveryMethod.PUBLIC_CRAWL.value
        )

        ref_domain = await upsert_referring_domain(
            db,
            organization_id=project.organization_id,
            project_id=project.id,
            domain=link_row.source_domain,
        )

        if existing is None:
            bl = Backlink(
                organization_id=project.organization_id,
                project_id=project.id,
                referring_domain_id=ref_domain.id,
                public_source_page_id=page_row.id,
                source_domain=link_row.source_domain,
                source_url=link_row.source_url,
                target_url=link_row.target_url,
                canonical_source_url=norm_source,
                canonical_target_url=norm_target,
                anchor_text=link_row.anchor_text,
                is_follow=link_row.is_follow,
                is_sponsored=link_row.is_sponsored,
                is_ugc=link_row.is_ugc,
                link_placement=link_row.link_placement,
                discovery_method=method,
                status=BacklinkStatus.LIVE.value
                if page_row.http_status == 200
                else BacklinkStatus.PENDING.value,
                source_http_status=page_row.http_status,
                discovered_at=now,
                verified_at=now if page_row.http_status == 200 else None,
                last_checked_at=page_row.last_crawled_at or now,
            )
            db.add(bl)
            await db.flush()
            db.add(
                BacklinkHistory(
                    organization_id=project.organization_id,
                    project_id=project.id,
                    backlink_id=bl.id,
                    event_type="new",
                    status=bl.status,
                    source_http_status=bl.source_http_status,
                    anchor_text=bl.anchor_text,
                    is_follow=bl.is_follow,
                    is_sponsored=bl.is_sponsored,
                    is_ugc=bl.is_ugc,
                    canonical_url=page_row.canonical_url,
                    diff_json={
                        "discovery_method": method,
                        "shared_index_page_id": str(page_row.id),
                    },
                    checked_at=now,
                )
            )
            new_backlinks += 1
        else:
            existing.public_source_page_id = page_row.id
            existing.last_checked_at = now

        await refresh_referring_domain_counts(
            db, project_id=project.id, referring_domain_id=ref_domain.id
        )

    # Competitor gap domains
    comp_domains = [canonical_host(c.domain) for c in competitor_rows]
    project_ref_domains = {
        row.domain
        for row in (
            await db.execute(
                select(ReferringDomain).where(ReferringDomain.project_id == project.id)
            )
        )
        .scalars()
        .all()
    }
    gap_domains: list[str] = []
    if comp_domains:
        comp_links = (
            (
                await db.execute(
                    select(PublicSourceLink.source_domain)
                    .where(PublicSourceLink.target_domain.in_(comp_domains))
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
        gap_domains = sorted(
            {d for d in comp_links if d not in project_ref_domains and d != project_host}
        )

    await db.commit()
    return AutoDiscoveryResult(
        pages_crawled=pages_crawled,
        shared_index_pages_reused=pages_reused,
        new_backlinks_discovered=new_backlinks,
        opportunities_discovered=opportunities_created,
        competitor_gap_domains=gap_domains[:50],
        crawled_domains=crawled_domains,
    )


async def run_public_discovery_job_in_db(
    db: AsyncSession,
    *,
    job_id: UUID,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> CrawlJob:
    """Execute a queued public_discovery CrawlJob and record progress in PostgreSQL."""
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

    cfg = job.config_json or {}

    async def _should_cancel() -> bool:
        await db.refresh(job)
        return job.status == "cancelled"

    async def _on_progress(pages_done: int, pages_queued: int, opps_found: int) -> None:
        job.pages_crawled = pages_done
        job.pages_queued = pages_queued
        job.issues_found = opps_found
        await db.commit()

    try:
        res = await run_autonomous_public_discovery(
            db,
            project=project,
            public_seed_urls=list(cfg.get("public_seed_urls") or []),
            include_curated=bool(cfg.get("include_curated", True)),
            include_competitors=bool(cfg.get("include_competitors", True)),
            max_pages=int(cfg.get("max_pages", 35)),
            max_hops=int(cfg.get("max_hops", 2)),
            on_progress=_on_progress,
            should_cancel=_should_cancel,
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

    await db.refresh(job)
    if job.status == "cancelled":
        job.completed_at = job.completed_at or datetime.now(UTC)
        await db.commit()
        return job

    job.status = "completed"
    job.pages_crawled = res.pages_crawled + res.shared_index_pages_reused
    job.pages_queued = job.pages_crawled
    job.issues_found = res.new_backlinks_discovered + res.opportunities_discovered
    job.completed_at = datetime.now(UTC)
    job.summary_json = {
        "shared_index_pages_checked": res.pages_crawled,
        "shared_index_pages_reused": res.shared_index_pages_reused,
        "new_backlinks_discovered": res.new_backlinks_discovered,
        "opportunities_discovered": res.opportunities_discovered,
        "competitor_gap_domains": res.competitor_gap_domains,
        "crawled_domains": res.crawled_domains,
    }
    await db.commit()
    await db.refresh(job)
    return job
