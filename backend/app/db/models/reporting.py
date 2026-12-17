from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CreatedAtMixin, UUIDPrimaryKeyMixin


class ReportFormat(StrEnum):
    PDF = "pdf"
    CSV = "csv"


class ScoreSnapshot(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "score_snapshots"
    __table_args__ = (
        Index("ix_score_snapshots_organization_id", "organization_id"),
        Index("ix_score_snapshots_project_id", "project_id"),
        Index("ix_score_snapshots_created_at", "created_at"),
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
    seo_health_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    backlink_profile_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_backlink_quality_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    avg_opportunity_score: Mapped[float | None] = mapped_column(Float, nullable=True)
    total_backlinks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    live_backlinks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    broken_backlinks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lost_backlinks: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    referring_domains_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    breakdown_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    unknown_factors_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    calculated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class Report(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "reports"
    __table_args__ = (
        Index("ix_reports_organization_id", "organization_id"),
        Index("ix_reports_project_id", "project_id"),
        Index("ix_reports_status", "status"),
        Index("ix_reports_created_at", "created_at"),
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
    generated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    report_type: Mapped[str] = mapped_column(
        String(64), nullable=False, default="executive_summary"
    )
    format: Mapped[str] = mapped_column(String(16), nullable=False, default=ReportFormat.PDF.value)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued")
    file_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    coverage_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    summary_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    generated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
