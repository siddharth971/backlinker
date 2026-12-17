from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class WeightedFactorResult:
    name: str
    weight: float
    score: float | None  # None means "unknown"
    status: str  # "known" or "unknown"
    explanation: str


@dataclass(frozen=True)
class CompositeScoreResult:
    score: float | None
    known_weight_ratio: float
    factors: list[WeightedFactorResult] = field(default_factory=list)
    unknown_factors: list[str] = field(default_factory=list)

    def to_breakdown_dict(self) -> dict:
        return {
            "score": self.score,
            "known_weight_ratio": self.known_weight_ratio,
            "unknown_factors": self.unknown_factors,
            "factors": [
                {
                    "name": f.name,
                    "weight": f.weight,
                    "score": f.score,
                    "status": f.status,
                    "explanation": f.explanation,
                }
                for f in self.factors
            ],
        }


def aggregate_weighted_factors(factors: list[WeightedFactorResult]) -> CompositeScoreResult:
    """Aggregate weighted factors without treating unknown/missing signals as 0-quality."""
    total_weight = sum(f.weight for f in factors)
    known = [f for f in factors if f.score is not None]
    unknown_names = [f.name for f in factors if f.score is None]

    if not known or total_weight <= 0:
        return CompositeScoreResult(
            score=None,
            known_weight_ratio=0.0,
            factors=factors,
            unknown_factors=unknown_names,
        )

    known_weight = sum(f.weight for f in known)
    weighted_sum = sum((f.score or 0.0) * f.weight for f in known)
    normalized_score = round(max(0.0, min(100.0, weighted_sum / known_weight)), 2)

    return CompositeScoreResult(
        score=normalized_score,
        known_weight_ratio=round(known_weight / total_weight, 4),
        factors=factors,
        unknown_factors=unknown_names,
    )
