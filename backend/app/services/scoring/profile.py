from __future__ import annotations

import math

import pandas as pd

from app.services.scoring.common import (
    CompositeScoreResult,
    WeightedFactorResult,
    aggregate_weighted_factors,
)

# Section 12 exact weights:
# Referring domain diversity: 25%, Relevant referring domains: 20%, Verified live links: 15%,
# Natural anchor distribution: 15%, Link attribute distribution: 10%,
# Historical growth: 10%, Broken link health: 5%


def calculate_backlink_profile_score(
    *,
    backlink_rows: list[dict],
    history_rows: list[dict],
) -> CompositeScoreResult:
    if not backlink_rows:
        return aggregate_weighted_factors(
            [
                WeightedFactorResult(
                    name="referring_domain_diversity",
                    weight=0.25,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no observed backlinks recorded yet.",
                ),
                WeightedFactorResult(
                    name="relevant_referring_domains",
                    weight=0.20,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no referring domains evaluated yet.",
                ),
                WeightedFactorResult(
                    name="verified_live_links",
                    weight=0.15,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no verified backlinks yet.",
                ),
                WeightedFactorResult(
                    name="natural_anchor_distribution",
                    weight=0.15,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no anchor text data observed.",
                ),
                WeightedFactorResult(
                    name="link_attribute_distribution",
                    weight=0.10,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no link rel attributes observed.",
                ),
                WeightedFactorResult(
                    name="historical_growth",
                    weight=0.10,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no backlink history snapshots recorded yet.",
                ),
                WeightedFactorResult(
                    name="broken_link_health",
                    weight=0.05,
                    score=None,
                    status="unknown",
                    explanation="Unknown: no verified links checked yet.",
                ),
            ]
        )

    df = pd.DataFrame(backlink_rows)
    total_links = len(df)
    unique_domains = int(df["source_domain"].nunique())

    # 1. Referring domain diversity (25%)
    ratio = unique_domains / total_links
    domain_scale = min(1.0, unique_domains / 20.0)
    div_score = round(min(100.0, ratio * 65.0 + domain_scale * 35.0), 2)
    f_div = WeightedFactorResult(
        name="referring_domain_diversity",
        weight=0.25,
        score=div_score,
        status="known",
        explanation=(
            f"{unique_domains} unique referring domain(s) across {total_links} backlink(s)."
        ),
    )

    # 2. Relevant referring domains (20%)
    rel_series = df["source_relevance"].dropna()
    if rel_series.empty:
        rel_score = None
        rel_exp = "Unknown: source domain relevance has not been evaluated yet."
    else:
        relevant_count = int((rel_series >= 50.0).sum())
        rel_score = round(min(100.0, (relevant_count / len(rel_series)) * 100.0), 2)
        rel_exp = (
            f"{relevant_count}/{len(rel_series)} evaluated links meet topical relevance threshold."
        )
    f_rel = WeightedFactorResult(
        name="relevant_referring_domains",
        weight=0.20,
        score=rel_score,
        status="known" if rel_score is not None else "unknown",
        explanation=rel_exp,
    )

    # 3. Verified live links (15%)
    checked_df = df[df["status"] != "pending"]
    if checked_df.empty:
        live_score = None
        live_exp = "Unknown: all backlinks are pending verification."
    else:
        live_count = int((checked_df["status"] == "live").sum())
        live_score = round((live_count / len(checked_df)) * 100.0, 2)
        live_exp = f"{live_count}/{len(checked_df)} checked backlinks are live."
    f_live = WeightedFactorResult(
        name="verified_live_links",
        weight=0.15,
        score=live_score,
        status="known" if live_score is not None else "unknown",
        explanation=live_exp,
    )

    # 4. Natural anchor distribution (15%)
    anchors = df["anchor_text"].dropna().astype(str).str.strip()
    anchors = anchors[anchors != ""]
    if anchors.empty:
        anchor_score = None
        anchor_exp = "Unknown: no anchor texts observed."
    else:
        counts = anchors.value_counts()
        if len(counts) == 1 and len(anchors) > 2:
            anchor_score = 45.0
        elif len(counts) == 1:
            anchor_score = 80.0
        else:
            probs = counts / counts.sum()
            entropy = float(-sum(p * math.log2(p) for p in probs if p > 0))
            max_entropy = math.log2(len(counts))
            norm_entropy = entropy / max_entropy if max_entropy > 0 else 1.0
            anchor_score = round(min(100.0, 40.0 + norm_entropy * 60.0), 2)
        anchor_exp = f"{len(counts)} distinct anchor text variation(s) observed."
    f_anchor = WeightedFactorResult(
        name="natural_anchor_distribution",
        weight=0.15,
        score=anchor_score,
        status="known" if anchor_score is not None else "unknown",
        explanation=anchor_exp,
    )

    # 5. Link attribute distribution (10%)
    follow_series = df["is_follow"].dropna()
    if follow_series.empty:
        attr_score = None
        attr_exp = "Unknown: follow/nofollow attributes not observed yet."
    else:
        follow_ratio = float(follow_series.astype(bool).mean())
        # Natural profiles usually sit between 40% and 90% follow
        if 0.4 <= follow_ratio <= 0.9:
            attr_score = 95.0
        elif follow_ratio > 0.9:
            attr_score = 80.0
        else:
            attr_score = round(max(40.0, 45.0 + follow_ratio * 80.0), 2)
        attr_exp = (
            f"{round(follow_ratio * 100, 1)}% follow vs "
            f"{round((1 - follow_ratio) * 100, 1)}% nofollow."
        )
    f_attr = WeightedFactorResult(
        name="link_attribute_distribution",
        weight=0.10,
        score=attr_score,
        status="known" if attr_score is not None else "unknown",
        explanation=attr_exp,
    )

    # 6. Historical growth (10%)
    if not history_rows:
        growth_score = None
        growth_exp = "Unknown: insufficient backlink_history events."
    else:
        hdf = pd.DataFrame(history_rows)
        gained = int(hdf["event_type"].isin(["new", "manual_added"]).sum())
        lost = int(hdf["event_type"].isin(["lost", "broken", "unavailable"]).sum())
        net = gained - lost
        if net > 0:
            growth_score = round(min(100.0, 75.0 + min(25.0, net * 5.0)), 2)
        elif net == 0:
            growth_score = 65.0
        else:
            growth_score = round(max(20.0, 65.0 + net * 10.0), 2)
        growth_exp = f"Net backlink delta: +{gained} / -{lost} across recorded history."
    f_growth = WeightedFactorResult(
        name="historical_growth",
        weight=0.10,
        score=growth_score,
        status="known" if growth_score is not None else "unknown",
        explanation=growth_exp,
    )

    # 7. Broken link health (5%)
    if checked_df.empty:
        broken_score = None
        broken_exp = "Unknown: no checked links for broken-link health."
    else:
        unhealthy = int(checked_df["status"].isin(["broken", "lost", "unavailable"]).sum())
        broken_score = round((1.0 - unhealthy / len(checked_df)) * 100.0, 2)
        broken_exp = (
            f"{unhealthy}/{len(checked_df)} checked backlinks are broken, lost, or unavailable."
        )
    f_broken = WeightedFactorResult(
        name="broken_link_health",
        weight=0.05,
        score=broken_score,
        status="known" if broken_score is not None else "unknown",
        explanation=broken_exp,
    )

    return aggregate_weighted_factors([f_div, f_rel, f_live, f_anchor, f_attr, f_growth, f_broken])
