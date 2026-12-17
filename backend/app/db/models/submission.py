from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin


class SubmissionMode(StrEnum):
    MANUAL = "manual"
    ASSISTED_BROWSER = "assisted_browser"


class SubmissionStatus(StrEnum):
    DISCOVERED = "discovered"
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    IN_PROGRESS = "in_progress"
    SUBMITTED = "submitted"
    PUBLISHED = "published"
    REJECTED = "rejected"
    FAILED = "failed"
    NEEDS_MANUAL_ACTION = "needs_manual_action"


class ApprovalStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class Submission(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "submissions"
    __table_args__ = (
        Index(
            "uq_submissions_active_project_opportunity",
            "project_id",
            "opportunity_id",
            unique=True,
            postgresql_where=text("status NOT IN ('rejected', 'failed')"),
        ),
        Index("ix_submissions_organization_id", "organization_id"),
        Index("ix_submissions_project_id", "project_id"),
        Index("ix_submissions_status", "status"),
        Index("ix_submissions_created_at", "created_at"),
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
    opportunity_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("opportunities.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    submission_mode: Mapped[str] = mapped_column(
        String(32), nullable=False, default=SubmissionMode.MANUAL.value
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=SubmissionStatus.DISCOVERED.value
    )
    submission_url: Mapped[str] = mapped_column(Text, nullable=False)
    detected_fields_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    prepared_payload_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    execution_log_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    published_listing_url: Mapped[str | None] = mapped_column(Text, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ApprovalRequest(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "approval_requests"
    __table_args__ = (
        Index("ix_approval_requests_organization_id", "organization_id"),
        Index("ix_approval_requests_project_id", "project_id"),
        Index("ix_approval_requests_submission_id", "submission_id"),
        Index("ix_approval_requests_status", "status"),
        Index("ix_approval_requests_created_at", "created_at"),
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
    submission_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("submissions.id", ondelete="CASCADE"),
        nullable=False,
    )
    requested_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=ApprovalStatus.PENDING.value
    )
    reviewer_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    preview_snapshot_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
