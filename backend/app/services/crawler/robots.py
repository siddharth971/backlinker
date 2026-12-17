from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from urllib.robotparser import RobotFileParser

import httpx

from app.core.config import get_settings
from app.core.ssrf import SSRFError, safe_http_get


@dataclass
class RobotsPolicy:
    robots_url: str
    exists: bool
    status_code: int | None
    sitemaps: list[str] = field(default_factory=list)
    crawl_delay: float | None = None
    issues: list[dict[str, str]] = field(default_factory=list)
    _parser: RobotFileParser | None = None

    def can_fetch(self, url: str, user_agent: str | None = None) -> bool:
        if self._parser is None:
            return True
        ua = user_agent or get_settings().crawler_user_agent
        return self._parser.can_fetch(ua, url)


def parse_robots_txt_content(
    robots_url: str,
    content: str,
    *,
    status_code: int = 200,
    user_agent: str | None = None,
) -> RobotsPolicy:
    ua = user_agent or get_settings().crawler_user_agent
    parser = RobotFileParser()
    parser.set_url(robots_url)
    lines = content.splitlines()
    parser.parse(lines)

    sitemaps: list[str] = []
    for line in lines:
        stripped = line.strip()
        if stripped.lower().startswith("sitemap:"):
            sitemap_val = stripped.split(":", 1)[1].strip()
            if sitemap_val:
                sitemaps.append(sitemap_val)

    delay_val = parser.crawl_delay(ua)
    crawl_delay = float(delay_val) if delay_val is not None else None

    issues: list[dict[str, str]] = []
    root_url = robots_url.rsplit("/", 1)[0] + "/"
    if not parser.can_fetch(ua, root_url):
        issues.append(
            {
                "type": "robots_disallow_all",
                "severity": "high",
                "message": f"robots.txt blocks crawler user-agent '{ua}' from {root_url}.",
            }
        )

    return RobotsPolicy(
        robots_url=robots_url,
        exists=True,
        status_code=status_code,
        sitemaps=list(dict.fromkeys(sitemaps)),
        crawl_delay=crawl_delay,
        issues=issues,
        _parser=parser,
    )


async def fetch_robots_policy(
    root_url: str,
    *,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> RobotsPolicy:
    robots_url = root_url.rstrip("/") + "/robots.txt"
    try:
        res = await safe_http_get(
            robots_url,
            max_bytes=512 * 1024,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    except (SSRFError, httpx.HTTPError, OSError) as exc:
        return RobotsPolicy(
            robots_url=robots_url,
            exists=False,
            status_code=None,
            issues=[
                {
                    "type": "robots_unreachable",
                    "severity": "medium",
                    "message": f"Unable to fetch robots.txt: {exc}",
                }
            ],
        )

    if res.status_code == 404:
        return RobotsPolicy(
            robots_url=robots_url,
            exists=False,
            status_code=404,
            issues=[
                {
                    "type": "robots_missing",
                    "severity": "low",
                    "message": "No robots.txt file found (HTTP 404).",
                }
            ],
        )

    if res.status_code >= 400:
        return RobotsPolicy(
            robots_url=robots_url,
            exists=False,
            status_code=res.status_code,
            issues=[
                {
                    "type": "robots_http_error",
                    "severity": "medium",
                    "message": f"robots.txt returned HTTP {res.status_code}.",
                }
            ],
        )

    text_content = res.body_bytes.decode("utf-8", errors="ignore")
    return parse_robots_txt_content(robots_url, text_content, status_code=res.status_code)
