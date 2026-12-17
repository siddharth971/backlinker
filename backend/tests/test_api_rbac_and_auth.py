from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from fastapi import status

from app.api.deps import get_current_user, get_org_context
from app.core.security import create_access_token
from app.db.models.project import (
    Project,
    ProjectVerification,
    VerificationMethod,
    VerificationStatus,
)
from app.db.models.tenant import Organization, OrganizationRole
from app.db.session import get_db
from app.main import app


class FakeResult:
    def __init__(self, scalar_val=None, scalars_list=None):
        self._scalar = scalar_val
        self._list = scalars_list or []

    def scalar_one_or_none(self):
        return self._scalar

    def scalar_one(self):
        return self._scalar

    def scalars(self):
        return self

    def all(self):
        return self._list


class FakeAsyncSession:
    def __init__(self, projects=None, verifications=None):
        self.projects = projects or []
        self.verifications = verifications or []
        self.added = []
        self.committed = False

    async def execute(self, stmt):
        text_sql = str(stmt)
        if "FROM project_verifications" in text_sql:
            return FakeResult(
                scalar_val=self.verifications[0] if self.verifications else None,
                scalars_list=self.verifications,
            )
        if "FROM projects" in text_sql:
            return FakeResult(
                scalar_val=self.projects[0] if self.projects else None,
                scalars_list=self.projects,
            )
        if "count(projects.id)" in text_sql.lower():
            return FakeResult(scalar_val=len(self.projects))
        return FakeResult(scalar_val=None, scalars_list=[])

    def add(self, obj):
        self.added.append(obj)

    async def commit(self):
        self.committed = True

    async def refresh(self, obj):
        return obj

    async def rollback(self):
        return None


@pytest.fixture
def cleanup_overrides():
    yield
    app.dependency_overrides.clear()


async def test_protected_endpoints_reject_unauthenticated_requests():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        res_me = await client.get("/api/v1/auth/me")
        assert res_me.status_code == status.HTTP_401_UNAUTHORIZED

        res_projects = await client.get("/api/v1/projects")
        assert res_projects.status_code == status.HTTP_401_UNAUTHORIZED


async def test_register_validates_password_strength():
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        res = await client.post(
            "/api/v1/auth/register",
            json={
                "email": "weak@example.com",
                "password": "weak",
                "full_name": "Weak Pass",
                "organization_name": "Test Org",
            },
        )
        assert res.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT
        body = res.json()
        assert body["error"]["code"] == "validation_error"


async def test_rbac_blocks_viewer_and_contributor_from_creating_projects(cleanup_overrides):
    org_id = uuid4()
    user_id = uuid4()
    org = Organization(
        id=org_id, name="Acme", slug="acme", plan_tier="self_hosted", settings_json={}
    )

    for denied_role in (OrganizationRole.VIEWER.value, OrganizationRole.CONTRIBUTOR.value):
        user = SimpleNamespace(
            id=user_id,
            email="viewer@acme.com",
            full_name="Viewer User",
            is_active=True,
            is_verified=True,
            is_super_admin=False,
        )
        app.dependency_overrides[get_current_user] = lambda u=user: u
        app.dependency_overrides[get_org_context] = lambda r=denied_role, u=user: SimpleNamespace(
            user=u,
            organization=org,
            role=r,
            member=SimpleNamespace(role=r),
        )
        app.dependency_overrides[get_db] = lambda: FakeAsyncSession()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://testserver"
        ) as client:
            res = await client.post(
                "/api/v1/projects",
                headers={"X-Organization-Id": str(org_id)},
                json={
                    "name": "Acme Blog",
                    "domain": "acme.com",
                    "industry": "saas",
                },
            )
            assert res.status_code == status.HTTP_403_FORBIDDEN
            assert res.json()["error"]["code"] == "insufficient_permissions"


async def test_verification_endpoint_updates_project_when_verified(monkeypatch, cleanup_overrides):
    org_id = uuid4()
    project_id = uuid4()
    user_id = uuid4()
    now = datetime.now(UTC)

    org = Organization(
        id=org_id, name="Acme", slug="acme", plan_tier="self_hosted", settings_json={}
    )
    project = Project(
        id=project_id,
        organization_id=org_id,
        created_by_user_id=user_id,
        name="Acme",
        domain="acme.com",
        normalized_root_url="https://acme.com/",
        industry="saas",
        business_info_json={},
        target_keywords_json=[],
        verification_status=VerificationStatus.PENDING.value,
        monitoring_paused=False,
        crawl_config_json={},
        created_at=now,
        updated_at=now,
    )
    verif = ProjectVerification(
        id=uuid4(),
        organization_id=org_id,
        project_id=project_id,
        method=VerificationMethod.DNS_TXT.value,
        token="linkpilot-verify-testtoken123",
        expected_target="_linkpilot-verification.acme.com",
        status=VerificationStatus.PENDING.value,
        created_at=now,
    )
    fake_db = FakeAsyncSession(projects=[project], verifications=[verif])
    user = SimpleNamespace(
        id=user_id,
        email="owner@acme.com",
        full_name="Owner User",
        is_active=True,
        is_verified=True,
        is_super_admin=False,
    )
    token, _ = create_access_token(user_id=user_id, email=user.email, is_super_admin=False)

    async def fake_run_verification(**_kwargs):
        return SimpleNamespace(verified=True, failure_reason=None)

    monkeypatch.setattr(
        "app.api.v1.projects.run_domain_verification",
        fake_run_verification,
    )

    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_org_context] = lambda: SimpleNamespace(
        user=user,
        organization=org,
        role=OrganizationRole.ORGANIZATION_OWNER.value,
        member=SimpleNamespace(role=OrganizationRole.ORGANIZATION_OWNER.value),
    )
    app.dependency_overrides[get_db] = lambda: fake_db

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        res = await client.post(
            f"/api/v1/projects/{project_id}/verification/check",
            headers={
                "Authorization": f"Bearer {token}",
                "X-Organization-Id": str(org_id),
            },
            json={"method": "dns_txt"},
        )
        assert res.status_code == status.HTTP_200_OK
        data = res.json()
        assert data["status"] == "verified"
        assert project.verification_status == "verified"
        assert fake_db.committed is True
