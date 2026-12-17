from __future__ import annotations

from app.services.scoring.common import (
    CompositeScoreResult,
    WeightedFactorResult,
    aggregate_weighted_factors,
)

# Section 12 exact weights:
# Topical relevance: 25%, Source page quality: 20%, Link placement: 15%,
# Destination relevance: 15%, Domain diversity: 10%, Link status: 10%, Anchor naturalness: 5%


def compute_keyword_overlap_score(
    source_keywords: list[str], target_keywords: list[str]
) -> float | None:
    if not source_keywords or not target_keywords:
        return None
    src_set = {k.strip().lower() for k in source_keywords if k.strip()}
    tgt_set = {k.strip().lower() for k in target_keywords if k.strip()}
    if not src_set or not tgt_set:
        return None
    overlap = len(src_set & tgt_set)
    if overlap == 0:
        return 25.0
    ratio = overlap / min(len(src_set), len(tgt_set))
    return round(min(100.0, 35.0 + ratio * 65.0), 2)


def calculate_backlink_quality_score(
    *,
    source_keywords: list[str],
    project_keywords: list[str],
    source_http_status: int | None,
    source_outbound_links_count: int | None,
    source_has_canonical: bool | None,
    link_placement: str,
    destination_keywords: list[str],
    domain_backlink_count: int,
    total_project_backlinks: int,
    link_status: str,
    anchor_text: str | None,
) -> CompositeScoreResult:
    # 1. Topical relevance (25%)
    topical = compute_keyword_overlap_score(source_keywords, project_keywords)
    f_topical = WeightedFactorResult(
        name="topical_relevance",
        weight=0.25,
        score=topical,
        status="known" if topical is not None else "unknown",
        explanation=(
            f"Keyword overlap score {topical}/100 between source page and project keywords."
            if topical is not None
            else "Unknown: source page or project target keywords unavailable."
        ),
    )

    # 2. Source page quality (20%)
    if source_http_status is None:
        src_quality = None
        src_exp = "Unknown: source page HTTP status has not been checked."
    else:
        score_val = 85.0 if source_http_status == 200 else 30.0
        if source_has_canonical is True:
            score_val += 10.0
        if source_outbound_links_count is not None and source_outbound_links_count > 150:
            score_val -= min(35.0, (source_outbound_links_count - 150) * 0.25)
        src_quality = round(max(0.0, min(100.0, score_val)), 2)
        src_exp = (
            f"HTTP {source_http_status}, outbound links={source_outbound_links_count or 'unknown'}."
        )
    f_source_quality = WeightedFactorResult(
        name="source_page_quality",
        weight=0.20,
        score=src_quality,
        status="known" if src_quality is not None else "unknown",
        explanation=src_exp,
    )

    # 3. Link placement (15%)
    placement_map = {
        "editorial_body": 95.0,
        "sidebar": 65.0,
        "navigation": 50.0,
        "footer": 35.0,
    }
    placement_score = placement_map.get(link_placement)
    f_placement = WeightedFactorResult(
        name="link_placement",
        weight=0.15,
        score=placement_score,
        status="known" if placement_score is not None else "unknown",
        explanation=(
            f"Observed link placement: {link_placement}."
            if placement_score is not None
            else "Unknown: link placement could not be determined."
        ),
    )

    # 4. Destination relevance (15%)
    dest_rel = compute_keyword_overlap_score(destination_keywords, project_keywords)
    f_dest = WeightedFactorResult(
        name="destination_relevance",
        weight=0.15,
        score=dest_rel,
        status="known" if dest_rel is not None else "unknown",
        explanation=(
            f"Destination page keyword alignment {dest_rel}/100."
            if dest_rel is not None
            else "Unknown: destination page crawl content or project keywords unavailable."
        ),
    )

    # 5. Domain diversity (10%)
    if total_project_backlinks <= 0 or domain_backlink_count <= 0:
        diversity_score = None
        div_exp = "Unknown: insufficient backlink counts."
    else:
        share = domain_backlink_count / total_project_backlinks
        if domain_backlink_count == 1 or share <= 0.15:
            diversity_score = 100.0
        else:
            diversity_score = round(max(20.0, 100.0 - (share - 0.15) * 90.0), 2)
        div_exp = (
            f"Referring domain holds {domain_backlink_count}/{total_project_backlinks} "
            "observed links."
        )
    f_diversity = WeightedFactorResult(
        name="domain_diversity",
        weight=0.10,
        score=diversity_score,
        status="known" if diversity_score is not None else "unknown",
        explanation=div_exp,
    )

    # 6. Link status (10%)
    status_map = {
        "live": 100.0,
        "redirected": 70.0,
        "broken": 15.0,
        "lost": 10.0,
        "unavailable": 15.0,
    }
    status_score = status_map.get(link_status)
    f_status = WeightedFactorResult(
        name="link_status",
        weight=0.10,
        score=status_score,
        status="known" if status_score is not None else "unknown",
        explanation=(
            f"Current verified status is '{link_status}'."
            if status_score is not None
            else "Unknown: backlink is still pending initial verification."
        ),
    )

    # 7. Anchor naturalness (5%)
    if not anchor_text or not anchor_text.strip():
        anchor_score = None
        anchor_exp = "Unknown: anchor text has not been observed."
    else:
        cleaned = anchor_text.strip()
        words = cleaned.split()
        if len(words) > 10:
            anchor_score = 60.0
        elif cleaned.startswith(("http://", "https://")) or len(words) >= 1:
            anchor_score = 90.0
        else:
            anchor_score = 75.0
        anchor_exp = f"Observed anchor length is {len(words)} word(s)."
    f_anchor = WeightedFactorResult(
        name="anchor_naturalness",
        weight=0.05,
        score=anchor_score,
        status="known" if anchor_score is not None else "unknown",
        explanation=anchor_exp,
    )

    return aggregate_weighted_factors(
        [
            f_topical,
            f_source_quality,
            f_placement,
            f_dest,
            f_diversity,
            f_status,
            f_anchor,
        ]
    )
