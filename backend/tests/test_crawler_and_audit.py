from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import status

from app.api.deps import get_current_user, get_org_context
from app.db.models.project import Project, VerificationStatus
from app.db.models.tenant import Organization, OrganizationRole
from app.db.session import get_db
from app.main import app
from app.services.crawler.canonical import normalize_url
from app.services.crawler.engine import execute_crawl_in_memory
from app.services.crawler.parser import parse_html_page
from app.services.crawler.robots import parse_robots_txt_content
from app.services.crawler.sitemap import parse_sitemap_xml
from tests.test_api_rbac_and_auth import FakeAsyncSession


def _public_resolver(_host: str, _port: int) -> list[str]:
    return ["93.184.216.34"]


def test_robots_txt_parsing_respects_disallow_and_sitemaps():
    policy = parse_robots_txt_content(
        "https://example.com/robots.txt",
        (
            "User-agent: *\n"
            "Disallow: /private/\n"
            "Crawl-delay: 2\n"
            "Sitemap: https://example.com/sitemap_index.xml\n"
        ),
    )
    assert policy.can_fetch("https://example.com/blog") is True
    assert policy.can_fetch("https://example.com/private/secret") is False
    assert policy.crawl_delay == 2.0
    assert policy.sitemaps == ["https://example.com/sitemap_index.xml"]


def test_sitemap_index_and_xxe_safety():
    index_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
    <sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <sitemap><loc>https://example.com/sitemap-posts.xml</loc></sitemap>
    </sitemapindex>"""
    children, urls = parse_sitemap_xml(index_xml)
    assert children == ["https://example.com/sitemap-posts.xml"]
    assert urls == []

    # XXE / DOCTYPE entity payload must be rejected cleanly
    xxe_xml = b"""<?xml version="1.0"?>
    <!DOCTYPE urlset [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
    <urlset><url><loc>&xxe;</loc></url></urlset>"""
    with pytest.raises(ValueError, match="DOCTYPE or ENTITY"):
        parse_sitemap_xml(xxe_xml)


def test_html_parser_extracts_seo_metadata_links_and_placement():
    html = b"""
    <html>
      <head>
        <title>Example SEO Guide</title>
        <meta name="description" content="Complete technical guide." />
        <meta name="robots" content="index,follow" />
        <link rel="canonical" href="https://example.com/guide" />
        <script type="application/ld+json">{"@type": "Article", "headline": "Guide"}</script>
      </head>
      <body>
        <nav><a href="/home">Home</a></nav>
        <main>
          <h1>Main Heading</h1>
          <h2>Subheading One</h2>
          <img src="/hero.png" alt="Hero" />
          <img src="/noalt.png" />
          <p>Read <a href="https://partner.org/ref" rel="nofollow ugc">Partner Reference</a>.</p>
        </main>
        <footer><a href="/privacy">Privacy</a></footer>
      </body>
    </html>
    """
    parsed = parse_html_page(
        page_url="https://example.com/guide",
        html_bytes=html,
        site_host="example.com",
    )
    assert parsed.title == "Example SEO Guide"
    assert parsed.meta_description == "Complete technical guide."
    assert parsed.canonical_url == "https://example.com/guide"
    assert parsed.h1 == "Main Heading"
    assert parsed.h2_list == ["Subheading One"]
    assert parsed.images_missing_alt == ["/noalt.png"]
    assert len(parsed.structured_data) == 1
    assert parsed.word_count > 0

    ext_link = next(lnk for lnk in parsed.links if not lnk.is_internal)
    assert ext_link.target_domain == "partner.org"
    assert ext_link.is_nofollow is True
    assert ext_link.is_ugc is True
    assert ext_link.link_placement == "editorial_body"

    nav_link = next(lnk for lnk in parsed.links if lnk.target_url.endswith("/home"))
    assert nav_link.is_internal is True
    assert nav_link.link_placement == "navigation"


async def test_full_crawl_workflow_detects_duplicates_broken_links_and_respects_robots():
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if request.url.host == "external-broken.org":
            return httpx.Response(404, text="Missing")
        if url.endswith("/robots.txt"):
            return httpx.Response(
                200,
                text=(
                    "User-agent: *\n"
                    "Disallow: /blocked\n"
                    "Sitemap: https://site.example.com/sitemap_index.xml\n"
                ),
            )
        if url.endswith("/sitemap_index.xml"):
            return httpx.Response(
                200,
                text=(
                    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    "<sitemap><loc>https://site.example.com/sitemap-pages.xml</loc></sitemap>"
                    "</sitemapindex>"
                ),
            )
        if url.endswith("/sitemap-pages.xml"):
            return httpx.Response(
                200,
                text=(
                    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    "<url><loc>https://site.example.com/about</loc></url>"
                    "<url><loc>https://site.example.com/blocked</loc></url>"
                    "</urlset>"
                ),
            )
        if url == "https://site.example.com/":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Shared Title</title>"
                    "<meta name='description' content='Shared Desc'>"
                    "<link rel='canonical' href='https://site.example.com/'>"
                    "</head><body><h1>Home</h1>"
                    "<a href='/about'>About</a>"
                    "<a href='/missing-page'>Broken Internal</a>"
                    "<a href='https://external-broken.org/dead'>Dead Ext</a>"
                    "<a href='/blocked'>Blocked</a>"
                    "</body></html>"
                ),
            )
        if url == "https://site.example.com/about":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Shared Title</title>"
                    "<meta name='description' content='Shared Desc'>"
                    "</head><body><p>No H1 here</p></body></html>"
                ),
            )
        if url == "https://site.example.com/missing-page":
            return httpx.Response(404, headers={"content-type": "text/html"}, text="Not Found")
        if url == "https://site.example.com/blocked":
            return httpx.Response(200, text="Should never be crawled")
        return httpx.Response(404, text="Not Found")

    result = await execute_crawl_in_memory(
        root_url="https://site.example.com/",
        max_pages=20,
        max_depth=3,
        concurrency=2,
        delay_seconds=0.0,
        respect_robots_txt=True,
        resolver=_public_resolver,
        transport=httpx.MockTransport(handler),
    )

    crawled_urls = {normalize_url(p.url) for p in result.pages}
    assert "https://site.example.com/blocked" not in crawled_urls
    assert "https://site.example.com/about" in crawled_urls
    assert "https://site.example.com/missing-page" in crawled_urls

    assert result.broken_internal_count >= 1
    assert result.broken_external_count >= 1

    about_page = next(p for p in result.pages if p.url.endswith("/about"))
    about_issue_types = {iss["type"] for iss in about_page.issues}
    assert "duplicate_title" in about_issue_types
    assert "duplicate_description" in about_issue_types
    assert "missing_h1" in about_issue_types


async def test_crawl_progress_callbacks_and_mid_crawl_cancellation():
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if url.endswith("/robots.txt"):
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if url.endswith("/sitemap.xml"):
            return httpx.Response(
                200,
                text=(
                    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                    "<url><loc>https://fast.example.com/p1</loc></url>"
                    "<url><loc>https://fast.example.com/p2</loc></url>"
                    "<url><loc>https://fast.example.com/p3</loc></url>"
                    "</urlset>"
                ),
            )
        return httpx.Response(
            200,
            headers={"content-type": "text/html"},
            text="<html><head><title>Page</title></head><body><h1>Hi</h1></body></html>",
        )

    progress_events: list[tuple[int, int, int]] = []
    checks = 0

    async def on_progress(crawled: int, queued: int, issues: int) -> None:
        progress_events.append((crawled, queued, issues))

    async def should_cancel() -> bool:
        nonlocal checks
        checks += 1
        return checks >= 2

    result = await execute_crawl_in_memory(
        root_url="https://fast.example.com/",
        max_pages=20,
        concurrency=1,
        delay_seconds=0.0,
        should_cancel=should_cancel,
        on_progress=on_progress,
        resolver=_public_resolver,
        transport=httpx.MockTransport(handler),
    )
    assert len(result.pages) == 1
    assert len(progress_events) == 1
    assert progress_events[0][0] == 1


async def test_crawl_endpoint_rejects_unverified_project():
    org_id = uuid4()
    project_id = uuid4()
    user_id = uuid4()
    now = datetime.now(UTC)
    org = Organization(
        id=org_id, name="Acme", slug="acme", plan_tier="self_hosted", settings_json={}
    )
    unverified_project = Project(
        id=project_id,
        organization_id=org_id,
        created_by_user_id=user_id,
        name="Unverified",
        domain="unverified.example.com",
        normalized_root_url="https://unverified.example.com/",
        industry="saas",
        business_info_json={},
        target_keywords_json=[],
        verification_status=VerificationStatus.PENDING.value,
        monitoring_paused=False,
        crawl_config_json={},
        created_at=now,
        updated_at=now,
    )
    user = SimpleNamespace(
        id=user_id,
        email="seo@acme.com",
        full_name="SEO Manager",
        is_active=True,
        is_verified=True,
        is_super_admin=False,
    )

    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_org_context] = lambda: SimpleNamespace(
        user=user,
        organization=org,
        role=OrganizationRole.SEO_MANAGER.value,
        member=SimpleNamespace(role=OrganizationRole.SEO_MANAGER.value),
    )
    app.dependency_overrides[get_db] = lambda: FakeAsyncSession(projects=[unverified_project])

    try:
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            res = await client.post(
                f"/api/v1/crawl/projects/{project_id}/jobs",
                headers={"X-Organization-Id": str(org_id)},
                json={},
            )
            assert res.status_code == status.HTTP_403_FORBIDDEN
            assert res.json()["error"]["code"] == "domain_verification_required"
    finally:
        app.dependency_overrides.clear()
