from __future__ import annotations

import re
from collections import Counter
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

_TRACKING_PARAM_PREFIXES = ("utm_",)
_TRACKING_PARAMS = {
    "fbclid",
    "gclid",
    "dclid",
    "msclkid",
    "mc_cid",
    "mc_eid",
    "ref",
}
_STOPWORDS = {
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "your",
    "you",
    "are",
    "was",
    "were",
    "have",
    "has",
    "had",
    "not",
    "but",
    "can",
    "will",
    "all",
    "about",
    "into",
    "more",
    "our",
    "their",
    "they",
    "which",
    "when",
    "where",
    "what",
    "how",
    "why",
    "who",
    "com",
    "www",
    "http",
    "https",
    "html",
    "page",
}


def canonical_host(host: str) -> str:
    lowered = host.strip().rstrip(".").lower()
    if lowered.startswith("www.") and lowered.count(".") >= 2:
        return lowered[4:]
    return lowered


def hosts_match(host_a: str, host_b: str) -> bool:
    return canonical_host(host_a) == canonical_host(host_b)


def normalize_url(url: str, *, drop_tracking_params: bool = True) -> str:
    """Normalize HTTP/HTTPS URL for deduplication and canonical comparison."""
    parsed = urlparse(url.strip())
    scheme = (parsed.scheme or "https").lower()
    host = (parsed.hostname or "").rstrip(".").lower()
    port = parsed.port

    netloc = host
    if port and not ((scheme == "http" and port == 80) or (scheme == "https" and port == 443)):
        netloc = f"{host}:{port}"

    path = parsed.path or "/"
    if len(path) > 1 and path.endswith("/"):
        path = path.rstrip("/")

    query_pairs = parse_qsl(parsed.query, keep_blank_values=False)
    if drop_tracking_params:
        query_pairs = [
            (k, v)
            for k, v in query_pairs
            if not k.lower().startswith(_TRACKING_PARAM_PREFIXES)
            and k.lower() not in _TRACKING_PARAMS
        ]
    query_pairs.sort(key=lambda pair: (pair[0], pair[1]))
    query = urlencode(query_pairs, doseq=True)

    return urlunparse((scheme, netloc, path, "", query, ""))


def parse_rel_flags(rel_value: str | list[str] | None) -> tuple[str, bool, bool, bool]:
    """Parse anchor rel attribute into normalized string and nofollow/sponsored/ugc flags."""
    if rel_value is None:
        return "", False, False, False
    tokens = (
        [str(item).strip().lower() for item in rel_value]
        if isinstance(rel_value, list)
        else [tok.strip().lower() for tok in rel_value.split()]
    )
    cleaned = [t for t in tokens if t]
    token_set = set(cleaned)
    return (
        " ".join(dict.fromkeys(cleaned)),
        "nofollow" in token_set,
        "sponsored" in token_set,
        "ugc" in token_set,
    )


def extract_topic_keywords(text: str, *, limit: int = 20) -> list[str]:
    """Extract deterministic lowercase keywords from visible page text."""
    tokens = re.findall(r"[a-zA-Z][a-zA-Z0-9-]{2,30}", text.lower())
    filtered = [tok for tok in tokens if tok not in _STOPWORDS]
    counts = Counter(filtered)
    return [word for word, _ in counts.most_common(limit)]
