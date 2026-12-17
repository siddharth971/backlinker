from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import pandas as pd
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.audit import compute_seo_health_score
from app.db.models.backlink import Backlink, BacklinkHistory, ReferringDomain
from app.db.models.crawl import CrawledPage, CrawlJob
from app.db.models.discovery_index import PublicSourcePage
from app.db.models.opportunity import Opportunity
from app.db.models.project import Project
from app.db.models.reporting import ScoreSnapshot
from app.services.crawler.canonical import normalize_url
from app.services.scoring.profile import calculate_backlink_profile_score
from app.services.scoring.quality import (
    calculate_backlink_quality_score,
    compute_keyword_overlap_score,
)


async def recalculate_project_scores(
    db: AsyncSession,
    *,
    project: Project,
) -> ScoreSnapshot:
    """Recalculate quality, profile, and SEO health scores and persist a ScoreSnapshot."""
    now = datetime.now(UTC)
    project_keywords = [str(k) for k in (project.target_keywords_json or [])]
    if not project_keywords and project.industry:
        project_keywords = [project.industry]

    backlinks = (
        (await db.execute(select(Backlink).where(Backlink.project_id == project.id)))
        .scalars()
        .all()
    )
    history_rows = (
        (
            await db.execute(
                select(BacklinkHistory)
                .where(BacklinkHistory.project_id == project.id)
                .order_by(BacklinkHistory.checked_at.asc())
            )
        )
        .scalars()
        .all()
    )
    referring_domains = (
        (await db.execute(select(ReferringDomain).where(ReferringDomain.project_id == project.id)))
        .scalars()
        .all()
    )

    # Load latest completed site crawl for SEO Health Score and destination page keywords
    latest_crawl = (
        await db.execute(
            select(CrawlJob)
            .where(CrawlJob.project_id == project.id, CrawlJob.status == "completed")
            .order_by(desc(CrawlJob.completed_at))
            .limit(1)
        )
    ).scalar_one_or_none()
    crawled_pages = (
        (await db.execute(select(CrawledPage).where(CrawledPage.crawl_job_id == latest_crawl.id)))
        .scalars()
        .all()
        if latest_crawl
        else []
    )
    seo_health_score = (
        compute_seo_health_score(
            list(crawled_pages),
            list((latest_crawl.summary_json or {}).get("site_issues", [])),
        )
        if latest_crawl
        else None
    )

    dest_keywords_by_url: dict[str, list[str]] = {
        normalize_url(p.url): list((p.metadata_json or {}).get("topic_keywords", []))
        for p in crawled_pages
    }

    # Load shared public source metadata for backlinks
    source_page_ids = [bl.public_source_page_id for bl in backlinks if bl.public_source_page_id]
    source_pages_by_id: dict[UUID, PublicSourcePage] = {}
    if source_page_ids:
        src_pages = (
            (
                await db.execute(
                    select(PublicSourcePage).where(PublicSourcePage.id.in_(source_page_ids))
                )
            )
            .scalars()
            .all()
        )
        source_pages_by_id = {sp.id: sp for sp in src_pages}

    domain_counts: dict[str, int] = {}
    for bl in backlinks:
        domain_counts[bl.source_domain] = domain_counts.get(bl.source_domain, 0) + 1

    quality_scores: list[float] = []
    domain_relevances: dict[str, list[float]] = {}
    for bl in backlinks:
        sp = source_pages_by_id.get(bl.public_source_page_id) if bl.public_source_page_id else None
        src_keywords = list(sp.topic_keywords_json) if sp else []
        dest_keywords = dest_keywords_by_url.get(bl.canonical_target_url, [])

        q_res = calculate_backlink_quality_score(
            source_keywords=src_keywords,
            project_keywords=project_keywords,
            source_http_status=bl.source_http_status,
            source_outbound_links_count=sp.outbound_links_count if sp else None,
            source_has_canonical=(sp.canonical_url is not None) if sp else None,
            link_placement=bl.link_placement,
            destination_keywords=dest_keywords,
            domain_backlink_count=domain_counts.get(bl.source_domain, 1),
            total_project_backlinks=len(backlinks),
            link_status=bl.status,
            anchor_text=bl.anchor_text,
        )
        bl.quality_score = q_res.score
        bl.score_breakdown_json = q_res.to_breakdown_dict()
        rel_val = compute_keyword_overlap_score(src_keywords, project_keywords)
        bl.source_relevance = rel_val
        if rel_val is not None:
            domain_relevances.setdefault(bl.source_domain, []).append(rel_val)
        if q_res.score is not None:
            quality_scores.append(q_res.score)

    for rd in referring_domains:
        vals = domain_relevances.get(rd.domain)
        if vals:
            rd.relevance_score = round(sum(vals) / len(vals), 2)

    profile_res = calculate_backlink_profile_score(
        backlink_rows=[
            {
                "source_domain": bl.source_domain,
                "source_relevance": bl.source_relevance,
                "status": bl.status,
                "anchor_text": bl.anchor_text,
                "is_follow": bl.is_follow,
            }
            for bl in backlinks
        ],
        history_rows=[
            {
                "event_type": h.event_type,
                "status": h.status,
                "checked_at": h.checked_at,
            }
            for h in history_rows
        ],
    )

    opportunities = (
        (await db.execute(select(Opportunity).where(Opportunity.project_id == project.id)))
        .scalars()
        .all()
    )
    opp_scores = [o.opportunity_score for o in opportunities if o.opportunity_score is not None]

    unknown_factors = list(profile_res.unknown_factors)
    if seo_health_score is None:
        unknown_factors.append("seo_health_score")
    if not opp_scores:
        unknown_factors.append("opportunity_score")

    snapshot = ScoreSnapshot(
        organization_id=project.organization_id,
        project_id=project.id,
        seo_health_score=seo_health_score,
        backlink_profile_score=profile_res.score,
        avg_backlink_quality_score=(
            round(sum(quality_scores) / len(quality_scores), 2) if quality_scores else None
        ),
        avg_opportunity_score=(round(sum(opp_scores) / len(opp_scores), 2) if opp_scores else None),
        total_backlinks=len(backlinks),
        live_backlinks=sum(1 for b in backlinks if b.status == "live"),
        broken_backlinks=sum(1 for b in backlinks if b.status in {"broken", "unavailable"}),
        lost_backlinks=sum(1 for b in backlinks if b.status == "lost"),
        referring_domains_count=len(referring_domains),
        breakdown_json=profile_res.to_breakdown_dict(),
        unknown_factors_json=list(dict.fromkeys(unknown_factors)),
        calculated_at=now,
    )
    db.add(snapshot)
    await db.commit()
    await db.refresh(snapshot)
    return snapshot


def build_backlink_analytics_distributions(
    *,
    backlinks: list[Backlink],
    history: list[BacklinkHistory],
) -> dict:
    """Build deterministic Pandas distributions for dashboard Recharts visualizations."""
    if not backlinks:
        return {
            "anchor_distribution": [],
            "follow_distribution": [],
            "status_distribution": [],
            "growth_series": [],
        }

    df = pd.DataFrame(
        [
            {
                "anchor_text": (bl.anchor_text or "").strip() or "(empty/unknown)",
                "follow_label": (
                    "Follow"
                    if bl.is_follow is True
                    else "Nofollow"
                    if bl.is_follow is False
                    else "Unknown"
                ),
                "status": bl.status,
                "source_domain": bl.source_domain,
            }
            for bl in backlinks
        ]
    )

    anchor_counts = df["anchor_text"].value_counts().head(10)
    anchor_distribution = [{"label": str(k), "count": int(v)} for k, v in anchor_counts.items()]

    follow_counts = df["follow_label"].value_counts()
    follow_distribution = [{"label": str(k), "count": int(v)} for k, v in follow_counts.items()]

    status_counts = df["status"].value_counts()
    status_distribution = [{"label": str(k), "count": int(v)} for k, v in status_counts.items()]

    growth_series: list[dict] = []
    if history:
        hdf = pd.DataFrame(
            [
                {
                    "date": h.checked_at.strftime("%Y-%m-%d"),
                    "event_type": h.event_type,
                    "status": h.status,
                }
                for h in history
            ]
        )
        grouped = hdf.groupby("date")
        cumulative_live = 0
        for date_str, group in grouped:
            new_cnt = int(group["event_type"].isin(["new", "manual_added"]).sum())
            lost_cnt = int(group["event_type"].isin(["lost", "broken", "unavailable"]).sum())
            cumulative_live = max(0, cumulative_live + new_cnt - lost_cnt)
            growth_series.append(
                {
                    "date": str(date_str),
                    "new_links": new_cnt,
                    "lost_or_broken": lost_cnt,
                    "net_live": cumulative_live,
                }
            )

    return {
        "anchor_distribution": anchor_distribution,
        "follow_distribution": follow_distribution,
        "status_distribution": status_distribution,
        "growth_series": growth_series,
    }
