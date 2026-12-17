from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import urlparse
from uuid import UUID

import httpx
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ssrf import SSRFError, safe_http_get, validate_public_url
from app.db.models.backlink import (
    Backlink,
    BacklinkHistory,
    BacklinkStatus,
    DiscoveryMethod,
    ReferringDomain,
)
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.opportunity import CuratedSource
from app.db.models.project import Competitor, Project
from app.services.crawler.canonical import canonical_host, hosts_match, normalize_url
from app.services.crawler.parser import parse_html_page
from app.services.crawler.robots import fetch_robots_policy


@dataclass
class DiscoveryRunSummary:
    shared_index_pages_checked: int
    shared_index_pages_reused: int
    new_backlinks_discovered: int
    existing_backlinks_updated: int
    competitor_gap_domains: list[str]
    coverage_note: str


async def upsert_referring_domain(
    db: AsyncSession,
    *,
    organization_id: UUID,
    project_id: UUID,
    domain: str,
) -> ReferringDomain:
    norm_domain = canonical_host(domain)
    row = (
        await db.execute(
            select(ReferringDomain).where(
                ReferringDomain.project_id == project_id,
                ReferringDomain.domain == norm_domain,
            )
        )
    ).scalar_one_or_none()
    now = datetime.now(UTC)
    if row is None:
        row = ReferringDomain(
            organization_id=organization_id,
            project_id=project_id,
            domain=norm_domain,
            live_links_count=0,
            broken_links_count=0,
            verification_coverage="observed_only",
            first_seen_at=now,
            last_seen_at=now,
        )
        db.add(row)
        await db.flush()
    return row


async def refresh_referring_domain_counts(
    db: AsyncSession,
    *,
    project_id: UUID,
    referring_domain_id: UUID | None,
) -> None:
    if referring_domain_id is None:
        return
    rd = await db.get(ReferringDomain, referring_domain_id)
    if rd is None:
        return
    links = (
        (
            await db.execute(
                select(Backlink).where(
                    Backlink.project_id == project_id,
                    Backlink.referring_domain_id == referring_domain_id,
                )
            )
        )
        .scalars()
        .all()
    )
    rd.live_links_count = sum(1 for b in links if b.status == BacklinkStatus.LIVE.value)
    rd.broken_links_count = sum(
        1
        for b in links
        if b.status
        in {
            BacklinkStatus.BROKEN.value,
            BacklinkStatus.LOST.value,
            BacklinkStatus.UNAVAILABLE.value,
        }
    )
    rd.last_seen_at = datetime.now(UTC)


async def index_public_source_url(
    db: AsyncSession,
    *,
    source_url: str,
    source_type: str = "public_web",
    stale_after_hours: int = 24,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> tuple[PublicSourcePage | None, bool]:
    """Fetch a public source URL into the shared index if missing or stale.

    Returns (PublicSourcePage, was_reused_from_cache).
    """
    validated_url, _ = await validate_public_url(
        source_url,
        resolver=resolver,
        allow_private_override=allow_private_override,
    )
    norm_source = normalize_url(validated_url)
    source_domain = canonical_host(urlparse(norm_source).hostname or "")
    now = datetime.now(UTC)

    existing = (
        await db.execute(select(PublicSourcePage).where(PublicSourcePage.source_url == norm_source))
    ).scalar_one_or_none()

    if (
        existing is not None
        and existing.last_crawled_at is not None
        and existing.last_crawled_at >= now - timedelta(hours=stale_after_hours)
    ):
        return existing, True

    root_url = f"{urlparse(norm_source).scheme}://{urlparse(norm_source).netloc}/"
    robots = await fetch_robots_policy(
        root_url,
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )
    if not robots.can_fetch(norm_source):
        if existing is None:
            existing = PublicSourcePage(
                source_domain=source_domain,
                source_url=norm_source,
                source_type=source_type,
                robots_allowed=False,
                last_crawled_at=now,
                next_recheck_at=now + timedelta(hours=stale_after_hours),
            )
            db.add(existing)
            await db.flush()
        else:
            existing.robots_allowed = False
            existing.last_crawled_at = now
        return existing, False

    try:
        res = await safe_http_get(
            validated_url,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    except (SSRFError, httpx.HTTPError, OSError):
        if existing is not None:
            existing.http_status = None
            existing.last_crawled_at = now
        return existing, False

    parsed = parse_html_page(
        page_url=res.final_url,
        html_bytes=res.body_bytes,
        header_robots_tag=res.headers.get("x-robots-tag"),
        site_host=source_domain,
    )
    external_links = [lnk for lnk in parsed.links if not lnk.is_internal]

    if existing is None:
        existing = PublicSourcePage(
            source_domain=source_domain,
            source_url=norm_source,
            canonical_url=parsed.canonical_url,
            source_type=source_type,
            http_status=res.status_code,
            title=parsed.title,
            content_excerpt=parsed.content_excerpt,
            topic_keywords_json=parsed.topic_keywords,
            outbound_links_count=len(external_links),
            robots_allowed=True,
            last_crawled_at=now,
            next_recheck_at=now + timedelta(hours=stale_after_hours),
            metadata_json={"final_url": res.final_url},
        )
        db.add(existing)
        await db.flush()
    else:
        existing.canonical_url = parsed.canonical_url
        existing.http_status = res.status_code
        existing.title = parsed.title
        existing.content_excerpt = parsed.content_excerpt
        existing.topic_keywords_json = parsed.topic_keywords
        existing.outbound_links_count = len(external_links)
        existing.robots_allowed = True
        existing.last_crawled_at = now
        existing.next_recheck_at = now + timedelta(hours=stale_after_hours)
        existing.metadata_json = {"final_url": res.final_url}
        await db.execute(
            delete(PublicSourceLink).where(PublicSourceLink.public_source_page_id == existing.id)
        )

    seen_targets: set[str] = set()
    for lnk in external_links:
        if lnk.canonical_target_url in seen_targets:
            continue
        seen_targets.add(lnk.canonical_target_url)
        db.add(
            PublicSourceLink(
                public_source_page_id=existing.id,
                source_domain=source_domain,
                source_url=norm_source,
                target_domain=canonical_host(lnk.target_domain),
                target_url=lnk.target_url,
                canonical_target_url=lnk.canonical_target_url,
                anchor_text=lnk.anchor_text,
                is_follow=not lnk.is_nofollow,
                is_sponsored=lnk.is_sponsored,
                is_ugc=lnk.is_ugc,
                link_placement=lnk.link_placement,
                first_seen_at=now,
                last_seen_at=now,
            )
        )
    await db.flush()
    return existing, False


async def discover_backlinks_for_project(
    db: AsyncSession,
    *,
    project: Project,
    public_seed_urls: list[str] | None = None,
    include_curated: bool = True,
    include_competitors: bool = True,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> DiscoveryRunSummary:
    """Discover backlinks for a project using the independent shared public-source index."""
    now = datetime.now(UTC)
    pages_checked = 0
    pages_reused = 0
    new_count = 0
    updated_count = 0

    urls_to_index: list[tuple[str, str]] = []
    for raw_url in public_seed_urls or []:
        if raw_url.strip():
            urls_to_index.append((raw_url.strip(), "public_web"))

    if include_curated:
        curated_rows = (
            (
                await db.execute(
                    select(CuratedSource).where(CuratedSource.is_active.is_(True)).limit(50)
                )
            )
            .scalars()
            .all()
        )
        for src in curated_rows:
            urls_to_index.append((src.website_url, "curated_directory"))

    competitor_rows = (
        (await db.execute(select(Competitor).where(Competitor.project_id == project.id)))
        .scalars()
        .all()
    )
    if include_competitors:
        for comp in competitor_rows:
            urls_to_index.append((f"https://{comp.domain}/", "competitor_page"))

    for url, src_type in urls_to_index:
        try:
            page_row, reused = await index_public_source_url(
                db,
                source_url=url,
                source_type=src_type,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
            if page_row is not None:
                if reused:
                    pages_reused += 1
                else:
                    pages_checked += 1
        except SSRFError:
            continue

    project_host = canonical_host(project.domain)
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
                    target_http_status=None,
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
            new_count += 1
        else:
            existing.public_source_page_id = page_row.id
            existing.last_checked_at = now
            updated_count += 1

        await refresh_referring_domain_counts(
            db, project_id=project.id, referring_domain_id=ref_domain.id
        )

    # Identify domains in shared index linking to competitors but not yet to this project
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
        gap_domains = [d for d in comp_links if d not in project_ref_domains and d != project_host]

    await db.commit()
    return DiscoveryRunSummary(
        shared_index_pages_checked=pages_checked,
        shared_index_pages_reused=pages_reused,
        new_backlinks_discovered=new_count,
        existing_backlinks_updated=updated_count,
        competitor_gap_domains=sorted(gap_domains)[:50],
        coverage_note=(
            "Observed links sourced strictly from LinkPilot's shared public-source index, "
            "curated sources, permitted competitor crawls, and user-submitted URLs. "
            "No commercial internet-wide backlink index is used."
        ),
    )
