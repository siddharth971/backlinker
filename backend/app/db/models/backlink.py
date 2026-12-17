from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin


class BacklinkStatus(StrEnum):
    PENDING = "pending"
    LIVE = "live"
    BROKEN = "broken"
    LOST = "lost"
    REDIRECTED = "redirected"
    UNAVAILABLE = "unavailable"


class DiscoveryMethod(StrEnum):
    CURATED_SOURCE = "curated_source"
    PUBLIC_CRAWL = "public_crawl"
    COMPETITOR_DISCOVERY = "competitor_discovery"
    MANUAL_SUBMISSION = "manual_submission"


class ReferringDomain(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "referring_domains"
    __table_args__ = (
        UniqueConstraint("project_id", "domain", name="uq_referring_domains_project_domain"),
        Index("ix_referring_domains_organization_id", "organization_id"),
        Index("ix_referring_domains_project_id", "project_id"),
        Index("ix_referring_domains_domain", "domain"),
        Index("ix_referring_domains_created_at", "created_at"),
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
    domain: Mapped[str] = mapped_column(String(255), nullable=False)
    live_links_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    broken_links_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    relevance_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    verification_coverage: Mapped[str] = mapped_column(
        String(64), nullable=False, default="observed_only"
    )
    metadata_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    first_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Backlink(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "backlinks"
    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "canonical_source_url",
            "canonical_target_url",
            name="uq_backlinks_project_canonical_urls",
        ),
        Index("ix_backlinks_organization_id", "organization_id"),
        Index("ix_backlinks_project_id", "project_id"),
        Index("ix_backlinks_source_domain", "source_domain"),
        Index("ix_backlinks_source_url", "source_url"),
        Index("ix_backlinks_target_url", "target_url"),
        Index("ix_backlinks_status", "status"),
        Index("ix_backlinks_created_at", "created_at"),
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
    referring_domain_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("referring_domains.id", ondelete="SET NULL"),
        nullable=True,
    )
    public_source_page_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("public_source_pages.id", ondelete="SET NULL"),
        nullable=True,
    )
    source_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    target_url: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_source_url: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_target_url: Mapped[str] = mapped_column(Text, nullable=False)
    anchor_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_follow: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    is_sponsored: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_ugc: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    link_placement: Mapped[str] = mapped_column(String(64), nullable=False, default="unknown")
    discovery_method: Mapped[str] = mapped_column(
        String(40), nullable=False, default=DiscoveryMethod.MANUAL_SUBMISSION.value
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=BacklinkStatus.PENDING.value
    )
    source_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    target_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    redirect_destination: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_relevance: Mapped[float | None] = mapped_column(Float, nullable=True)
    quality_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    score_breakdown_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    discovered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class BacklinkHistory(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "backlink_history"
    __table_args__ = (
        Index("ix_backlink_history_organization_id", "organization_id"),
        Index("ix_backlink_history_project_id", "project_id"),
        Index("ix_backlink_history_backlink_id", "backlink_id"),
        Index("ix_backlink_history_status", "status"),
        Index("ix_backlink_history_created_at", "created_at"),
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
    backlink_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("backlinks.id", ondelete="SET NULL"),
        nullable=True,
    )
    event_type: Mapped[str] = mapped_column(String(48), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    source_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    target_http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    anchor_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_follow: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    is_sponsored: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_ugc: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    redirect_destination: Mapped[str | None] = mapped_column(Text, nullable=True)
    canonical_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    diff_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
