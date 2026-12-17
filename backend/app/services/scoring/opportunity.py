from __future__ import annotations

from app.services.scoring.common import (
    CompositeScoreResult,
    WeightedFactorResult,
    aggregate_weighted_factors,
)

# Section 12 exact weights:
# Business relevance: 30%, Topical relevance: 25%, Editorial quality: 20%,
# Submission accessibility: 15%, Cost: 10%


def calculate_opportunity_score(
    *,
    business_relevance: float | None,
    topical_relevance: float | None,
    editorial_quality: float | None,
    submission_available: bool | None,
    estimated_cost: float | None,
) -> CompositeScoreResult:
    accessibility_score: float | None = (
        None if submission_available is None else (95.0 if submission_available else 25.0)
    )
    if estimated_cost is None:
        cost_score: float | None = None
    elif estimated_cost <= 0:
        cost_score = 100.0
    elif estimated_cost <= 50:
        cost_score = 75.0
    elif estimated_cost <= 200:
        cost_score = 50.0
    else:
        cost_score = 25.0

    return aggregate_weighted_factors(
        [
            WeightedFactorResult(
                name="business_relevance",
                weight=0.30,
                score=business_relevance,
                status="known" if business_relevance is not None else "unknown",
                explanation="Business & industry alignment."
                if business_relevance is not None
                else "Unknown: business relevance not evaluated.",
            ),
            WeightedFactorResult(
                name="topical_relevance",
                weight=0.25,
                score=topical_relevance,
                status="known" if topical_relevance is not None else "unknown",
                explanation="Local TF-IDF / keyword topical similarity."
                if topical_relevance is not None
                else "Unknown: topical similarity not evaluated.",
            ),
            WeightedFactorResult(
                name="editorial_quality",
                weight=0.20,
                score=editorial_quality,
                status="known" if editorial_quality is not None else "unknown",
                explanation="Observed source editorial hygiene."
                if editorial_quality is not None
                else "Unknown: editorial quality not checked.",
            ),
            WeightedFactorResult(
                name="submission_accessibility",
                weight=0.15,
                score=accessibility_score,
                status="known" if accessibility_score is not None else "unknown",
                explanation="Verified public submission availability."
                if accessibility_score is not None
                else "Unknown: submission page availability not checked.",
            ),
            WeightedFactorResult(
                name="cost",
                weight=0.10,
                score=cost_score,
                status="known" if cost_score is not None else "unknown",
                explanation=f"Estimated cost: {estimated_cost}."
                if cost_score is not None
                else "Unknown: submission cost not specified.",
            ),
        ]
    )
