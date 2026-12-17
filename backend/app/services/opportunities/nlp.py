from __future__ import annotations

import re

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


def _normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-zA-Z0-9\s-]", " ", text.lower())).strip()


def compute_local_tfidf_relevance(
    *,
    project_text: str,
    candidate_text: str,
    project_keywords: list[str] | None = None,
    candidate_industry: str | None = None,
    project_industry: str | None = None,
) -> float | None:
    """Compute local 0-100 topical relevance using scikit-learn TF-IDF cosine similarity.

    Returns None ("unknown") when there is insufficient text on either side.
    Zero remote AI APIs are ever called.
    """
    src_norm = _normalize_text(project_text)
    cand_norm = _normalize_text(candidate_text)
    if not src_norm or not cand_norm:
        return None

    try:
        vectorizer = TfidfVectorizer(
            stop_words="english",
            ngram_range=(1, 2),
            min_df=1,
            max_features=2000,
        )
        matrix = vectorizer.fit_transform([src_norm, cand_norm])
        sim = float(cosine_similarity(matrix[0:1], matrix[1:2])[0][0])
    except ValueError:
        sim = 0.0

    # Combine TF-IDF similarity with explicit keyword hit bonus & industry alignment
    kw_bonus = 0.0
    if project_keywords:
        cleaned_kws = [k.strip().lower() for k in project_keywords if k.strip()]
        if cleaned_kws:
            hits = sum(1 for kw in cleaned_kws if kw in cand_norm)
            kw_bonus = (hits / len(cleaned_kws)) * 35.0

    industry_bonus = 0.0
    if (
        project_industry
        and candidate_industry
        and project_industry.strip().lower() == candidate_industry.strip().lower()
    ):
        industry_bonus = 15.0
    elif candidate_industry and candidate_industry.strip().lower() == "general":
        industry_bonus = 6.0

    # Scale cosine similarity smoothly (typical non-identical docs score 0.05..0.55)
    tfidf_component = min(50.0, sim * 115.0)
    total = min(100.0, max(5.0, tfidf_component + kw_bonus + industry_bonus))
    return round(total, 2)
