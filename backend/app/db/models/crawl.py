from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CreatedAtMixin, UUIDPrimaryKeyMixin


class CrawlJob(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "crawl_jobs"
    __table_args__ = (
        Index("ix_crawl_jobs_organization_id", "organization_id"),
        Index("ix_crawl_jobs_project_id", "project_id"),
        Index("ix_crawl_jobs_status", "status"),
        Index("ix_crawl_jobs_created_at", "created_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    triggered_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    job_type: Mapped[str] = mapped_column(String(50), nullable=False, default="full_site_crawl")
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued")
    celery_task_id: Mapped[str | None] = mapped_column(String(128), nullable=True)
    pages_queued: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    pages_crawled: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    issues_found: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    config_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    summary_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CrawledPage(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "crawled_pages"
    __table_args__ = (
        UniqueConstraint("crawl_job_id", "url", name="uq_crawled_pages_job_url"),
        Index("ix_crawled_pages_organization_id", "organization_id"),
        Index("ix_crawled_pages_project_id", "project_id"),
        Index("ix_crawled_pages_created_at", "created_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    crawl_job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("crawl_jobs.id", ondelete="CASCADE"),
        nullable=False,
    )
    url: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    redirect_chain_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    meta_description: Mapped[str | None] = mapped_column(Text, nullable=True)
    h1: Mapped[str | None] = mapped_column(String(512), nullable=True)
    h2_list_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    images_missing_alt_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    robots_directive: Mapped[str | None] = mapped_column(String(255), nullable=True)
    structured_data_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    issues_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    word_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    crawl_depth: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    metadata_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    crawled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PageLink(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "page_links"
    __table_args__ = (
        Index("ix_page_links_organization_id", "organization_id"),
        Index("ix_page_links_project_id", "project_id"),
        Index("ix_page_links_source_url", "source_url"),
        Index("ix_page_links_target_url", "target_url"),
        Index("ix_page_links_created_at", "created_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    project_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    crawled_page_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("crawled_pages.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    target_url: Mapped[str] = mapped_column(Text, nullable=False)
    target_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    is_internal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    anchor_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    rel_attributes: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_nofollow: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_sponsored: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_ugc: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    target_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    is_broken: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
