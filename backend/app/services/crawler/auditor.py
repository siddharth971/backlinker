from __future__ import annotations

from collections import defaultdict
from urllib.parse import urlparse

from app.services.crawler.canonical import hosts_match, normalize_url
from app.services.crawler.parser import ParsedPageData


def detect_page_issues(
    *,
    parsed: ParsedPageData,
    http_status: int | None,
    redirect_chain: list[str],
    site_host: str,
) -> list[dict[str, str]]:
    """Detect technical SEO issues on a single crawled page."""
    issues: list[dict[str, str]] = []

    if http_status is not None and http_status >= 400:
        issues.append(
            {
                "type": "http_error_status",
                "severity": "high",
                "message": f"Page returned HTTP {http_status}.",
            }
        )

    if len(redirect_chain) >= 2:
        issues.append(
            {
                "type": "redirect_chain",
                "severity": "medium",
                "message": f"Redirect chain of {len(redirect_chain)} hops detected.",
            }
        )

    if http_status is None or http_status < 400:
        if not parsed.title:
            issues.append(
                {
                    "type": "missing_title",
                    "severity": "high",
                    "message": "Page is missing a <title> tag.",
                }
            )
        elif len(parsed.title) > 65:
            issues.append(
                {
                    "type": "title_too_long",
                    "severity": "low",
                    "message": f"Title length is {len(parsed.title)} chars (> 65).",
                }
            )

        if not parsed.meta_description:
            issues.append(
                {
                    "type": "missing_meta_description",
                    "severity": "medium",
                    "message": "Page is missing a meta description.",
                }
            )

        if not parsed.h1:
            issues.append(
                {
                    "type": "missing_h1",
                    "severity": "medium",
                    "message": "Page is missing an <h1> heading.",
                }
            )
        elif parsed.h1_count > 1:
            issues.append(
                {
                    "type": "multiple_h1",
                    "severity": "low",
                    "message": f"Page has {parsed.h1_count} <h1> headings.",
                }
            )

        if parsed.images_missing_alt:
            issues.append(
                {
                    "type": "missing_image_alt",
                    "severity": "medium",
                    "message": f"{len(parsed.images_missing_alt)} image(s) missing alt text.",
                }
            )

        if not parsed.canonical_url:
            issues.append(
                {
                    "type": "canonical_missing",
                    "severity": "low",
                    "message": "Page does not declare a canonical link tag.",
                }
            )
        else:
            canon_host = urlparse(parsed.canonical_url).hostname or ""
            if canon_host and not hosts_match(canon_host, site_host):
                issues.append(
                    {
                        "type": "canonical_cross_domain",
                        "severity": "medium",
                        "message": f"Canonical URL points to external host '{canon_host}'.",
                    }
                )
            elif normalize_url(parsed.canonical_url) != normalize_url(parsed.url):
                issues.append(
                    {
                        "type": "canonical_mismatch",
                        "severity": "low",
                        "message": (
                            f"Canonical URL ({parsed.canonical_url}) differs from fetched URL."
                        ),
                    }
                )

        if parsed.robots_directive and "noindex" in parsed.robots_directive.lower():
            issues.append(
                {
                    "type": "noindex_directive",
                    "severity": "medium",
                    "message": f"Page carries noindex directive ({parsed.robots_directive}).",
                }
            )

    return issues


def detect_cross_page_duplicates(
    pages: list[tuple[str, str | None, str | None, int | None]],
) -> dict[str, list[dict[str, str]]]:
    """Identify duplicate titles and duplicate meta descriptions across healthy pages.

    Input items: (url, title, meta_description, http_status).
    Returns mapping of page_url -> list of duplicate issue dicts.
    """
    title_map: dict[str, list[str]] = defaultdict(list)
    desc_map: dict[str, list[str]] = defaultdict(list)

    for url, title, desc, status_code in pages:
        if status_code is not None and status_code >= 400:
            continue
        if title:
            title_map[title.strip().lower()].append(url)
        if desc:
            desc_map[desc.strip().lower()].append(url)

    extra_issues: dict[str, list[dict[str, str]]] = defaultdict(list)
    for _norm_title, urls in title_map.items():
        if len(urls) > 1:
            for url in urls:
                extra_issues[url].append(
                    {
                        "type": "duplicate_title",
                        "severity": "medium",
                        "message": f"Title is duplicated across {len(urls)} pages.",
                    }
                )

    for _norm_desc, urls in desc_map.items():
        if len(urls) > 1:
            for url in urls:
                extra_issues[url].append(
                    {
                        "type": "duplicate_description",
                        "severity": "medium",
                        "message": f"Meta description is duplicated across {len(urls)} pages.",
                    }
                )

    return dict(extra_issues)
