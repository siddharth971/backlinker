from io import StringIO
from pathlib import Path

from alembic.config import Config
from sqlalchemy.dialects.postgresql import UUID

import app.db.models  # noqa: F401
from alembic import command
from app.db.base import Base

REQUIRED_TABLES = {
    "users",
    "organizations",
    "organization_members",
    "projects",
    "project_verifications",
    "competitors",
    "crawl_jobs",
    "crawled_pages",
    "page_links",
    "backlinks",
    "backlink_history",
    "referring_domains",
    "opportunities",
    "submissions",
    "approval_requests",
    "automation_rules",
    "automation_runs",
    "score_snapshots",
    "reports",
    "audit_logs",
    # Supporting Phase 1 & curated source tables
    "organization_invitations",
    "refresh_tokens",
    "auth_tokens",
    "curated_sources",
    "public_source_pages",
    "public_source_links",
}


def test_all_required_tables_and_uuid_pks_defined():
    tables = set(Base.metadata.tables.keys())
    missing = REQUIRED_TABLES - tables
    assert not missing, f"Missing SQLAlchemy models: {missing}"

    for table_name, table in Base.metadata.tables.items():
        pk_cols = list(table.primary_key.columns)
        assert len(pk_cols) == 1, f"{table_name} must have single-column PK"
        assert isinstance(pk_cols[0].type, UUID), f"{table_name}.id must be UUID"


def test_alembic_offline_postgresql_sql_contains_tables_and_rls():
    backend_dir = Path(__file__).resolve().parents[1]
    buffer = StringIO()
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.output_buffer = buffer

    command.upgrade(cfg, "head", sql=True)
    sql = buffer.getvalue()

    for table_name in REQUIRED_TABLES:
        assert f"CREATE TABLE {table_name}" in sql

    assert "ENABLE ROW LEVEL SECURITY" in sql
    assert "FORCE ROW LEVEL SECURITY" in sql
    assert "CREATE POLICY org_isolation_policy ON projects" in sql
    assert "uq_submissions_active_project_opportunity" in sql
