"""Allow null organization_id on user-level auth audit_logs under RLS.

Revision ID: 0003_fix_audit_logs_rls_policy
Revises: 0002_shared_discovery_index
Create Date: 2026-12-17 16:33:00.000000

"""
from __future__ import annotations

from alembic import op

revision: str = "0003_fix_audit_logs_rls_policy"
down_revision: str | None = "0002_shared_discovery_index"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    op.execute("DROP POLICY IF EXISTS org_isolation_policy ON audit_logs")
    op.execute(
        """
        CREATE POLICY org_isolation_policy ON audit_logs
        USING (
            current_setting('app.is_super_admin', true) = 'true'
            OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
            OR (
                organization_id IS NULL
                AND actor_user_id = NULLIF(current_setting('app.current_user_id', true), '')::uuid
            )
        )
        WITH CHECK (
            current_setting('app.is_super_admin', true) = 'true'
            OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
            OR organization_id IS NULL
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS org_isolation_policy ON audit_logs")
    op.execute(
        """
        CREATE POLICY org_isolation_policy ON audit_logs
        USING (
            current_setting('app.is_super_admin', true) = 'true'
            OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
        )
        WITH CHECK (
            current_setting('app.is_super_admin', true) = 'true'
            OR organization_id = NULLIF(current_setting('app.current_organization_id', true), '')::uuid
        )
        """
    )
