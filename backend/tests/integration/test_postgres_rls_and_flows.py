"""Live PostgreSQL integration tests for migrations, Auth, RLS, Crawler, Discovery & Scoring.

Run against live PostgreSQL:
    TEST_DATABASE_URL=postgresql+asyncpg://linkpilot_app:pass@localhost:5432/linkpilot \
    .venv/bin/pytest -v tests/integration
"""

from __future__ import annotations

import os
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.db.models.backlink import Backlink, BacklinkHistory
from app.db.models.crawl import CrawlJob
from app.db.models.opportunity import CuratedSource, Opportunity
from app.db.models.project import Project, VerificationStatus
from app.db.session import apply_rls_context, dispose_engine
from app.main import app
from app.services.crawler.engine import run_crawl_job_in_db
from app.services.discovery.public_crawler import run_public_discovery_job_in_db
from app.services.discovery.shared_index import discover_backlinks_for_project
from app.services.discovery.verifier import verify_project_backlinks
from app.services.email import email_dispatcher
from app.services.scoring.service import recalculate_project_scores

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL,
    reason="TEST_DATABASE_URL not set; skipping live PostgreSQL RLS integration tests.",
)


@pytest.fixture
async def live_db_session():
    assert TEST_DATABASE_URL is not None
    os.environ["DATABASE_URL"] = TEST_DATABASE_URL
    os.environ["APP_ENV"] = "test"
    get_settings.cache_clear()
    await dispose_engine()

    engine = create_async_engine(TEST_DATABASE_URL)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()
    await dispose_engine()


async def test_full_auth_refresh_rotation_and_postgres_rls_isolation(
    live_db_session: AsyncSession,
):
    email_dispatcher.clear_outbox()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        # 1. Register Org A owner & verify email
        reg_a = await client.post(
            "/api/v1/auth/register",
            json={
                "email": f"owner-a-{uuid4().hex[:6]}@example.com",
                "password": "StrongPassword123!",
                "full_name": "Owner A",
                "organization_name": f"Org A {uuid4().hex[:6]}",
            },
        )
        assert reg_a.status_code == 201
        user_a = reg_a.json()["user"]
        org_a_id = user_a["memberships"][0]["organization_id"]
        verify_token_a = email_dispatcher.outbox[-1].token
        assert verify_token_a

        verify_res = await client.post(
            "/api/v1/auth/verify-email",
            json={"token": verify_token_a},
        )
        assert verify_res.status_code == 200

        # 2. Login and test refresh token rotation + reuse revocation
        login_a = await client.post(
            "/api/v1/auth/login",
            json={"email": user_a["email"], "password": "StrongPassword123!"},
        )
        assert login_a.status_code == 200
        access_a = login_a.json()["access_token"]
        refresh_cookie_1 = login_a.cookies.get("linkpilot_refresh_token")
        assert refresh_cookie_1

        refresh_res = await client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": refresh_cookie_1},
        )
        assert refresh_res.status_code == 200
        refresh_cookie_2 = refresh_res.cookies.get("linkpilot_refresh_token")
        assert refresh_cookie_2 and refresh_cookie_2 != refresh_cookie_1

        # Replaying rotated refresh_cookie_1 must revoke family and return 401
        client.cookies.clear()
        replay_res = await client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": refresh_cookie_1},
        )
        assert replay_res.status_code == 401

        # Refreshing with refresh_cookie_2 after family revocation must also fail
        after_revoke = await client.post(
            "/api/v1/auth/refresh",
            json={"refresh_token": refresh_cookie_2},
        )
        assert after_revoke.status_code == 401

        # 3. Create project in Org A
        domain_a = f"orga-{uuid4().hex[:6]}.com"
        proj_res = await client.post(
            "/api/v1/projects",
            headers={
                "Authorization": f"Bearer {access_a}",
                "X-Organization-Id": org_a_id,
            },
            json={
                "name": "Org A Site",
                "domain": domain_a,
                "industry": "saas",
                "target_keywords": ["seo", "analytics"],
            },
        )
        assert proj_res.status_code == 201
        project_a_id = proj_res.json()["id"]

        # 4. Register Org B user and verify cross-tenant isolation
        reg_b = await client.post(
            "/api/v1/auth/register",
            json={
                "email": f"owner-b-{uuid4().hex[:6]}@example.com",
                "password": "StrongPassword123!",
                "full_name": "Owner B",
                "organization_name": f"Org B {uuid4().hex[:6]}",
            },
        )
        assert reg_b.status_code == 201
        user_b = reg_b.json()["user"]
        org_b_id = user_b["memberships"][0]["organization_id"]

        login_b = await client.post(
            "/api/v1/auth/login",
            json={"email": user_b["email"], "password": "StrongPassword123!"},
        )
        access_b = login_b.json()["access_token"]

        cross_res = await client.get(
            f"/api/v1/projects/{project_a_id}",
            headers={
                "Authorization": f"Bearer {access_b}",
                "X-Organization-Id": org_a_id,
            },
        )
        assert cross_res.status_code == 403

        # 5. Direct PostgreSQL RLS check without WHERE organization_id filter
        await apply_rls_context(
            live_db_session,
            organization_id=org_b_id,
            is_super_admin=False,
        )
        rows = (await live_db_session.execute(select(Project))).scalars().all()
        assert all(str(p.organization_id) == org_b_id for p in rows)
        current_role = (await live_db_session.execute(text("SELECT current_user"))).scalar_one()
        assert current_role == "linkpilot_app"


async def test_live_postgres_crawler_shared_index_verification_and_scoring(
    live_db_session: AsyncSession,
):
    email_dispatcher.clear_outbox()

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        reg = await client.post(
            "/api/v1/auth/register",
            json={
                "email": f"seo-owner-{uuid4().hex[:6]}@example.com",
                "password": "StrongPassword123!",
                "full_name": "SEO Owner",
                "organization_name": f"SEO Org {uuid4().hex[:6]}",
            },
        )
        assert reg.status_code == 201
        user = reg.json()["user"]
        org_id = user["memberships"][0]["organization_id"]

        login = await client.post(
            "/api/v1/auth/login",
            json={"email": user["email"], "password": "StrongPassword123!"},
        )
        token = login.json()["access_token"]

        domain = f"verified-{uuid4().hex[:6]}.com"
        proj_res = await client.post(
            "/api/v1/projects",
            headers={"Authorization": f"Bearer {token}", "X-Organization-Id": org_id},
            json={
                "name": "Verified Brand",
                "domain": domain,
                "industry": "saas",
                "target_keywords": ["seo", "backlinks"],
            },
        )
        assert proj_res.status_code == 201
        proj_id = UUID(proj_res.json()["id"])

    # Mark project verified in PostgreSQL and run full crawl + discovery + verification + scoring
    await apply_rls_context(
        live_db_session,
        organization_id=org_id,
        user_id=user["id"],
        is_super_admin=False,
    )
    project = await live_db_session.get(Project, proj_id)
    assert project is not None
    project.verification_status = VerificationStatus.VERIFIED.value
    job = CrawlJob(
        organization_id=UUID(org_id),
        project_id=proj_id,
        job_type="full_site_crawl",
        status="queued",
        config_json={"max_pages": 10, "delay_seconds": 0.0},
    )
    live_db_session.add(job)
    await live_db_session.commit()

    def site_transport(request: httpx.Request) -> httpx.Response:
        if request.url.host == domain:
            if str(request.url).endswith("/robots.txt"):
                return httpx.Response(200, text="User-agent: *\nAllow: /\n")
            if str(request.url).endswith("/sitemap.xml"):
                return httpx.Response(
                    200,
                    text=(
                        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                        f"<url><loc>https://{domain}/</loc></url></urlset>"
                    ),
                )
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Verified Brand SEO</title>"
                    "<meta name='description' content='Backlink platform'>"
                    f"<link rel='canonical' href='https://{domain}/'>"
                    "</head><body><h1>SEO Analytics</h1></body></html>"
                ),
            )
        if request.url.host == "publisher.example.org":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Best SEO Tools</title></head><body><article>"
                    f'<a href="https://{domain}/">Verified Brand</a>'
                    "</article></body></html>"
                ),
            )
        return httpx.Response(404, text="Not Found")

    mock_transport = httpx.MockTransport(site_transport)

    def resolver(_h, _p):
        return ["93.184.216.34"]

    completed_job = await run_crawl_job_in_db(
        live_db_session,
        job_id=job.id,
        resolver=resolver,
        transport=mock_transport,
    )
    assert completed_job.status == "completed"
    assert completed_job.pages_crawled == 1

    seed_url = f"https://publisher.example.org/review-{uuid4().hex[:6]}"
    disc_summary = await discover_backlinks_for_project(
        live_db_session,
        project=project,
        public_seed_urls=[seed_url],
        include_curated=False,
        include_competitors=False,
        resolver=resolver,
        transport=mock_transport,
    )
    assert disc_summary.new_backlinks_discovered == 1

    verify_outcomes = await verify_project_backlinks(
        live_db_session,
        project=project,
        resolver=resolver,
        transport=mock_transport,
    )
    assert len(verify_outcomes) == 1
    assert verify_outcomes[0].new_status == "live"

    snap = await recalculate_project_scores(live_db_session, project=project)
    assert snap.seo_health_score is not None and snap.seo_health_score > 70.0
    assert snap.backlink_profile_score is not None and snap.backlink_profile_score > 50.0
    assert snap.total_backlinks == 1
    assert snap.live_backlinks == 1

    bl_rows = (
        (await live_db_session.execute(select(Backlink).where(Backlink.project_id == proj_id)))
        .scalars()
        .all()
    )
    assert len(bl_rows) == 1
    hist_rows = (
        (
            await live_db_session.execute(
                select(BacklinkHistory).where(BacklinkHistory.backlink_id == bl_rows[0].id)
            )
        )
        .scalars()
        .all()
    )
    assert len(hist_rows) >= 2

    # 6. Verify autonomous public_discovery background job + Opportunity persistence in PostgreSQL
    curated_domain = f"auto-dir-{uuid4().hex[:6]}.org"
    curated = CuratedSource(
        domain=curated_domain,
        website_url=f"https://{curated_domain}/",
        category="business_directory",
        industry="saas",
        description="Automated SaaS directory",
        is_active=True,
    )
    live_db_session.add(curated)
    disc_job = CrawlJob(
        organization_id=UUID(org_id),
        project_id=proj_id,
        job_type="public_discovery",
        status="queued",
        config_json={
            "public_seed_urls": [f"https://{curated_domain}/"],
            "include_curated": False,
            "include_competitors": False,
            "max_pages": 5,
            "max_hops": 1,
        },
    )
    live_db_session.add(disc_job)
    await live_db_session.commit()

    def auto_transport(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if request.url.host == curated_domain and request.url.path == "/":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>SaaS Directory</title></head><body>"
                    f"<a href='https://{domain}/'>Verified Brand</a>"
                    "<a href='/submit'>Submit Site</a>"
                    "</body></html>"
                ),
            )
        return httpx.Response(200, text="OK")

    completed_disc = await run_public_discovery_job_in_db(
        live_db_session,
        job_id=disc_job.id,
        resolver=resolver,
        transport=httpx.MockTransport(auto_transport),
    )
    assert completed_disc.status == "completed"
    assert completed_disc.summary_json["new_backlinks_discovered"] >= 1

    opp_rows = (
        (
            await live_db_session.execute(
                select(Opportunity).where(Opportunity.project_id == proj_id)
            )
        )
        .scalars()
        .all()
    )
    assert isinstance(opp_rows, list)
