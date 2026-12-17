from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin


class PublicSourcePage(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    """Shared platform-wide public source page index independent of customer site crawls."""

    __tablename__ = "public_source_pages"
    __table_args__ = (
        UniqueConstraint("source_url", name="uq_public_source_pages_source_url"),
        Index("ix_public_source_pages_source_domain", "source_domain"),
        Index("ix_public_source_pages_source_type", "source_type"),
        Index("ix_public_source_pages_last_crawled_at", "last_crawled_at"),
        Index("ix_public_source_pages_created_at", "created_at"),
    )

    source_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    source_type: Mapped[str] = mapped_column(String(48), nullable=False, default="public_web")
    http_status: Mapped[int | None] = mapped_column(Integer, nullable=True)
    title: Mapped[str | None] = mapped_column(String(512), nullable=True)
    content_excerpt: Mapped[str | None] = mapped_column(Text, nullable=True)
    topic_keywords_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    outbound_links_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    robots_allowed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_crawled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_recheck_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    metadata_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)

    outbound_links = relationship(
        "PublicSourceLink",
        back_populates="source_page",
        cascade="all, delete-orphan",
    )


class PublicSourceLink(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    """Extracted outbound hyperlinks observed on shared public source pages."""

    __tablename__ = "public_source_links"
    __table_args__ = (
        UniqueConstraint(
            "public_source_page_id",
            "canonical_target_url",
            name="uq_public_source_links_page_target",
        ),
        Index("ix_public_source_links_source_domain", "source_domain"),
        Index("ix_public_source_links_target_domain", "target_domain"),
        Index("ix_public_source_links_target_url", "target_url"),
        Index("ix_public_source_links_created_at", "created_at"),
    )

    public_source_page_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("public_source_pages.id", ondelete="CASCADE"),
        nullable=False,
    )
    source_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    target_domain: Mapped[str] = mapped_column(String(255), nullable=False)
    target_url: Mapped[str] = mapped_column(Text, nullable=False)
    canonical_target_url: Mapped[str] = mapped_column(Text, nullable=False)
    anchor_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    is_follow: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_sponsored: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_ugc: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    link_placement: Mapped[str] = mapped_column(String(64), nullable=False, default="unknown")
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    source_page = relationship("PublicSourcePage", back_populates="outbound_links")
