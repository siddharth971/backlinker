from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from urllib.parse import urlparse

import httpx
from lxml import etree

from app.core.ssrf import SSRFError, safe_http_get
from app.services.crawler.canonical import hosts_match, normalize_url

_SAFE_XML_PARSER = etree.XMLParser(
    resolve_entities=False,
    no_network=True,
    dtd_validation=False,
    load_dtd=False,
    recover=False,
)


@dataclass
class SitemapParseResult:
    urls: list[str] = field(default_factory=list)
    sitemaps_fetched: list[str] = field(default_factory=list)
    issues: list[dict[str, str]] = field(default_factory=list)


def parse_sitemap_xml(
    xml_bytes: bytes,
) -> tuple[list[str], list[str]]:
    """Parse sitemap <urlset> or <sitemapindex> XML safely without entity expansion.

    Returns (child_sitemap_urls, page_urls).
    """
    head_check = xml_bytes[:4096].lower()
    if b"<!doctype" in head_check or b"<!entity" in head_check:
        raise ValueError("Sitemap XML containing DOCTYPE or ENTITY declarations is rejected.")

    root = etree.fromstring(xml_bytes, parser=_SAFE_XML_PARSER)
    local_tag = etree.QName(root.tag).localname.lower()

    child_sitemaps: list[str] = []
    page_urls: list[str] = []

    if local_tag == "sitemapindex":
        for loc in root.xpath(".//*[local-name()='sitemap']/*[local-name()='loc']/text()"):
            cleaned = str(loc).strip()
            if cleaned:
                child_sitemaps.append(cleaned)
    elif local_tag == "urlset":
        for loc in root.xpath(".//*[local-name()='url']/*[local-name()='loc']/text()"):
            cleaned = str(loc).strip()
            if cleaned:
                page_urls.append(cleaned)
    else:
        raise ValueError(f"Unexpected sitemap root tag <{local_tag}>.")

    return child_sitemaps, page_urls


async def discover_sitemap_urls(
    root_url: str,
    *,
    robots_sitemaps: list[str] | None = None,
    max_sitemaps: int = 25,
    max_urls: int = 5000,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> SitemapParseResult:
    """Discover and recursively parse sitemap.xml and sitemapindex files for a domain."""
    target_host = urlparse(root_url).hostname or ""
    candidates = list(robots_sitemaps or [])
    if not candidates:
        base = root_url.rstrip("/")
        candidates = [f"{base}/sitemap.xml", f"{base}/sitemap_index.xml"]

    queue: list[str] = list(dict.fromkeys(candidates))
    visited_sitemaps: set[str] = set()
    discovered_urls: list[str] = []
    seen_urls: set[str] = set()
    issues: list[dict[str, str]] = []
    fetched_any_valid = False

    while queue and len(visited_sitemaps) < max_sitemaps and len(discovered_urls) < max_urls:
        sitemap_url = queue.pop(0)
        if sitemap_url in visited_sitemaps:
            continue
        visited_sitemaps.add(sitemap_url)

        try:
            res = await safe_http_get(
                sitemap_url,
                max_bytes=5 * 1024 * 1024,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
        except (SSRFError, httpx.HTTPError, OSError) as exc:
            issues.append(
                {
                    "type": "sitemap_unreachable",
                    "severity": "medium",
                    "message": f"Failed to fetch sitemap '{sitemap_url}': {exc}",
                }
            )
            continue

        if res.status_code != 200:
            if robots_sitemaps or res.status_code != 404:
                issues.append(
                    {
                        "type": "sitemap_http_error",
                        "severity": "medium",
                        "message": f"Sitemap '{sitemap_url}' returned HTTP {res.status_code}.",
                    }
                )
            continue

        try:
            child_sitemaps, page_urls = parse_sitemap_xml(res.body_bytes)
        except (etree.XMLSyntaxError, ValueError) as exc:
            issues.append(
                {
                    "type": "sitemap_invalid_xml",
                    "severity": "high",
                    "message": f"Sitemap '{sitemap_url}' contains invalid XML: {exc}",
                }
            )
            continue

        fetched_any_valid = True
        for child in child_sitemaps:
            if child not in visited_sitemaps:
                queue.append(child)

        for raw_page in page_urls:
            parsed_page = urlparse(raw_page)
            if parsed_page.scheme not in {"http", "https"} or not parsed_page.hostname:
                continue
            if target_host and not hosts_match(parsed_page.hostname, target_host):
                issues.append(
                    {
                        "type": "sitemap_cross_domain_url",
                        "severity": "low",
                        "message": f"Sitemap '{sitemap_url}' references external URL '{raw_page}'.",
                    }
                )
                continue
            norm = normalize_url(raw_page)
            if norm not in seen_urls:
                seen_urls.add(norm)
                discovered_urls.append(norm)
                if len(discovered_urls) >= max_urls:
                    break

    if not fetched_any_valid:
        issues.append(
            {
                "type": "sitemap_missing",
                "severity": "medium",
                "message": "No valid sitemap.xml or sitemapindex was found.",
            }
        )
    elif not discovered_urls:
        issues.append(
            {
                "type": "sitemap_empty",
                "severity": "medium",
                "message": "Sitemap was parsed successfully but contained zero URLs.",
            }
        )

    return SitemapParseResult(
        urls=discovered_urls,
        sitemaps_fetched=list(visited_sitemaps),
        issues=issues,
    )
