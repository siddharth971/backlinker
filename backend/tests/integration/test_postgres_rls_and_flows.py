"""Live PostgreSQL integration tests for Alembic migrations, Auth, and RLS isolation.

Run once PostgreSQL is running and migrations are applied:
    TEST_DATABASE_URL=postgresql+asyncpg://linkpilot_app:pass@localhost:5432/linkpilot \
    .venv/bin/pytest -v tests/integration
"""

from __future__ import annotations

import os
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.db.models.project import Project
from app.db.session import apply_rls_context, dispose_engine
from app.main import app
from app.services.email import email_dispatcher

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


async def test_full_auth_refresh_rotation_and_postgres_rls_isolation(live_db_session: AsyncSession):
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
            cookies={"linkpilot_refresh_token": refresh_cookie_1},
        )
        assert refresh_res.status_code == 200
        refresh_cookie_2 = refresh_res.cookies.get("linkpilot_refresh_token")
        assert refresh_cookie_2 and refresh_cookie_2 != refresh_cookie_1

        # Replaying rotated refresh_cookie_1 must revoke family and return 401
        replay_res = await client.post(
            "/api/v1/auth/refresh",
            cookies={"linkpilot_refresh_token": refresh_cookie_1},
        )
        assert replay_res.status_code == 401

        # 3. Create project in Org A
        proj_res = await client.post(
            "/api/v1/projects",
            headers={
                "Authorization": f"Bearer {access_a}",
                "X-Organization-Id": org_a_id,
            },
            json={
                "name": "Org A Site",
                "domain": f"orga-{uuid4().hex[:6]}.com",
                "industry": "saas",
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

        # Org B user cannot access Org A project via header or Org B header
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
        assert current_role
