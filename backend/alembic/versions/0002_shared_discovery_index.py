"""Add independent shared public-source discovery index tables.

Revision ID: 0002_shared_discovery_index
Revises: 0001_initial_schema_and_rls
Create Date: 2026-12-17 16:18:00.000000

"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0002_shared_discovery_index"
down_revision: str | None = "0001_initial_schema_and_rls"
branch_labels: str | tuple[str, ...] | None = None
depends_on: str | tuple[str, ...] | None = None


def upgrade() -> None:
    op.create_table(
        "public_source_pages",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("source_domain", sa.String(length=255), nullable=False),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("canonical_url", sa.Text(), nullable=True),
        sa.Column(
            "source_type",
            sa.String(length=48),
            server_default=sa.text("'public_web'"),
            nullable=False,
        ),
        sa.Column("http_status", sa.Integer(), nullable=True),
        sa.Column("title", sa.String(length=512), nullable=True),
        sa.Column("content_excerpt", sa.Text(), nullable=True),
        sa.Column(
            "topic_keywords_json",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "outbound_links_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column(
            "robots_allowed",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column("last_crawled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("next_recheck_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "metadata_json",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name="pk_public_source_pages"),
        sa.UniqueConstraint("source_url", name="uq_public_source_pages_source_url"),
    )
    op.create_index(
        "ix_public_source_pages_source_domain",
        "public_source_pages",
        ["source_domain"],
    )
    op.create_index(
        "ix_public_source_pages_source_type",
        "public_source_pages",
        ["source_type"],
    )
    op.create_index(
        "ix_public_source_pages_last_crawled_at",
        "public_source_pages",
        ["last_crawled_at"],
    )
    op.create_index(
        "ix_public_source_pages_created_at",
        "public_source_pages",
        ["created_at"],
    )

    op.create_table(
        "public_source_links",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("public_source_page_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("source_domain", sa.String(length=255), nullable=False),
        sa.Column("source_url", sa.Text(), nullable=False),
        sa.Column("target_domain", sa.String(length=255), nullable=False),
        sa.Column("target_url", sa.Text(), nullable=False),
        sa.Column("canonical_target_url", sa.Text(), nullable=False),
        sa.Column("anchor_text", sa.Text(), nullable=True),
        sa.Column(
            "is_follow",
            sa.Boolean(),
            server_default=sa.text("true"),
            nullable=False,
        ),
        sa.Column(
            "is_sponsored",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "is_ugc",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "link_placement",
            sa.String(length=64),
            server_default=sa.text("'unknown'"),
            nullable=False,
        ),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["public_source_page_id"],
            ["public_source_pages.id"],
            name="fk_public_source_links_page_id",
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name="pk_public_source_links"),
        sa.UniqueConstraint(
            "public_source_page_id",
            "canonical_target_url",
            name="uq_public_source_links_page_target",
        ),
    )
    op.create_index(
        "ix_public_source_links_source_domain",
        "public_source_links",
        ["source_domain"],
    )
    op.create_index(
        "ix_public_source_links_target_domain",
        "public_source_links",
        ["target_domain"],
    )
    op.create_index(
        "ix_public_source_links_target_url",
        "public_source_links",
        ["target_url"],
    )
    op.create_index(
        "ix_public_source_links_created_at",
        "public_source_links",
        ["created_at"],
    )

    op.add_column(
        "backlinks",
        sa.Column("public_source_page_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_backlinks_public_source_page_id",
        "backlinks",
        "public_source_pages",
        ["public_source_page_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_backlinks_public_source_page_id",
        "backlinks",
        type_="foreignkey",
    )
    op.drop_column("backlinks", "public_source_page_id")
    op.drop_table("public_source_links")
    op.drop_table("public_source_pages")
