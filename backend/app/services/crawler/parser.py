from __future__ import annotations

import json
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup, Tag

from app.services.crawler.canonical import (
    extract_topic_keywords,
    hosts_match,
    normalize_url,
    parse_rel_flags,
)


@dataclass
class ExtractedLink:
    source_url: str
    target_url: str
    canonical_target_url: str
    target_domain: str
    is_internal: bool
    anchor_text: str | None
    rel_attributes: str
    is_nofollow: bool
    is_sponsored: bool
    is_ugc: bool
    link_placement: str


@dataclass
class ParsedPageData:
    url: str
    title: str | None
    meta_description: str | None
    canonical_url: str | None
    h1: str | None
    h1_count: int
    h2_list: list[str] = field(default_factory=list)
    images_missing_alt: list[str] = field(default_factory=list)
    robots_directive: str | None = None
    structured_data: list[dict] = field(default_factory=list)
    word_count: int = 0
    content_excerpt: str = ""
    topic_keywords: list[str] = field(default_factory=list)
    links: list[ExtractedLink] = field(default_factory=list)


def _detect_link_placement(tag: Tag) -> str:
    for parent in tag.parents:
        if not isinstance(parent, Tag):
            continue
        name = parent.name.lower()
        if name == "footer":
            return "footer"
        if name in {"nav", "header"}:
            return "navigation"
        if name == "aside":
            return "sidebar"
        if name in {"article", "main"}:
            return "editorial_body"
        classes = " ".join(parent.get("class") or []).lower()
        if "footer" in classes:
            return "footer"
        if "sidebar" in classes:
            return "sidebar"
        if "nav" in classes or "menu" in classes:
            return "navigation"
    return "editorial_body"


def parse_html_page(
    *,
    page_url: str,
    html_bytes: bytes,
    header_robots_tag: str | None = None,
    site_host: str | None = None,
) -> ParsedPageData:
    """Extract SEO metadata, headings, images, structured data, and links from HTML."""
    html = html_bytes.decode("utf-8", errors="ignore")
    soup = BeautifulSoup(html, "lxml")

    parsed_page_url = urlparse(page_url)
    base_host = site_host or (parsed_page_url.hostname or "")

    title_tag = soup.find("title")
    title = title_tag.get_text(" ", strip=True) if title_tag else None
    title = title or None

    meta_description: str | None = None
    robots_directives: list[str] = []
    if header_robots_tag:
        robots_directives.append(header_robots_tag.strip())

    for meta in soup.find_all("meta"):
        name = (meta.get("name") or "").strip().lower()
        content = (meta.get("content") or "").strip()
        if not content:
            continue
        if name == "description" and meta_description is None:
            meta_description = content
        elif name in {"robots", "googlebot"}:
            robots_directives.append(content)

    canonical_url: str | None = None
    for link_tag in soup.find_all("link"):
        rels = [r.strip().lower() for r in (link_tag.get("rel") or [])]
        if "canonical" in rels and link_tag.get("href"):
            canonical_url = urljoin(page_url, str(link_tag.get("href")).strip())
            break

    h1_tags = soup.find_all("h1")
    h1_texts = [h.get_text(" ", strip=True) for h in h1_tags if h.get_text(" ", strip=True)]
    h1 = h1_texts[0] if h1_texts else None

    h2_list = [
        h.get_text(" ", strip=True)[:255]
        for h in soup.find_all("h2")
        if h.get_text(" ", strip=True)
    ]

    images_missing_alt: list[str] = []
    for idx, img in enumerate(soup.find_all("img")):
        alt = img.get("alt")
        if alt is None or not str(alt).strip():
            src = str(img.get("src") or f"img#{idx}").strip()
            images_missing_alt.append(src[:300])

    structured_data: list[dict] = []
    for script in soup.find_all("script", attrs={"type": "application/ld+json"}):
        raw_json = script.string or script.get_text()
        if not raw_json or not raw_json.strip():
            continue
        try:
            loaded = json.loads(raw_json)
            if isinstance(loaded, dict):
                structured_data.append(loaded)
            elif isinstance(loaded, list):
                structured_data.extend(item for item in loaded if isinstance(item, dict))
        except json.JSONDecodeError:
            continue

    links: list[ExtractedLink] = []
    for anchor in soup.find_all("a", href=True):
        raw_href = str(anchor.get("href") or "").strip()
        if not raw_href or raw_href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        abs_url = urljoin(page_url, raw_href)
        parsed_target = urlparse(abs_url)
        if parsed_target.scheme not in {"http", "https"} or not parsed_target.hostname:
            continue

        target_domain = parsed_target.hostname.rstrip(".").lower()
        is_internal = bool(base_host) and hosts_match(target_domain, base_host)
        anchor_text = anchor.get_text(" ", strip=True) or None
        rel_str, is_nofollow, is_sponsored, is_ugc = parse_rel_flags(anchor.get("rel"))

        links.append(
            ExtractedLink(
                source_url=page_url,
                target_url=abs_url,
                canonical_target_url=normalize_url(abs_url),
                target_domain=target_domain,
                is_internal=is_internal,
                anchor_text=anchor_text[:500] if anchor_text else None,
                rel_attributes=rel_str,
                is_nofollow=is_nofollow,
                is_sponsored=is_sponsored,
                is_ugc=is_ugc,
                link_placement=_detect_link_placement(anchor),
            )
        )

    # Extract clean visible body text after stripping script/style tags
    for non_content in soup(["script", "style", "noscript"]):
        non_content.decompose()
    visible_text = soup.get_text(" ", strip=True)
    word_count = len(visible_text.split()) if visible_text else 0
    topic_keywords = extract_topic_keywords(
        " ".join(
            filter(None, [title, meta_description, h1, " ".join(h2_list), visible_text[:4000]])
        )
    )

    return ParsedPageData(
        url=page_url,
        title=title[:512] if title else None,
        meta_description=meta_description,
        canonical_url=canonical_url,
        h1=h1[:512] if h1 else None,
        h1_count=len(h1_texts),
        h2_list=h2_list[:50],
        images_missing_alt=images_missing_alt[:50],
        robots_directive=", ".join(dict.fromkeys(robots_directives))[:255] or None,
        structured_data=structured_data[:20],
        word_count=word_count,
        content_excerpt=visible_text[:600],
        topic_keywords=topic_keywords,
        links=links,
    )
