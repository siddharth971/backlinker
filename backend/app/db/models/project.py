from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, CreatedAtMixin, TimestampMixin, UUIDPrimaryKeyMixin


class VerificationMethod(StrEnum):
    DNS_TXT = "dns_txt"
    HTML_FILE = "html_file"
    HTML_META = "html_meta"


class VerificationStatus(StrEnum):
    PENDING = "pending"
    VERIFIED = "verified"
    FAILED = "failed"


class Project(Base, UUIDPrimaryKeyMixin, TimestampMixin):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("organization_id", "domain", name="uq_projects_org_domain"),
        Index("ix_projects_organization_id", "organization_id"),
        Index("ix_projects_domain", "domain"),
        Index("ix_projects_created_at", "created_at"),
    )

    organization_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    domain: Mapped[str] = mapped_column(String(255), nullable=False)
    normalized_root_url: Mapped[str] = mapped_column(String(512), nullable=False)
    industry: Mapped[str] = mapped_column(String(120), nullable=False, default="general")
    business_info_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    target_keywords_json: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    verification_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=VerificationStatus.PENDING.value
    )
    monitoring_paused: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    crawl_config_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    last_crawled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    organization = relationship("Organization", back_populates="projects")
    verifications = relationship(
        "ProjectVerification", back_populates="project", cascade="all, delete-orphan"
    )
    competitors = relationship("Competitor", back_populates="project", cascade="all, delete-orphan")


class ProjectVerification(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "project_verifications"
    __table_args__ = (
        UniqueConstraint("project_id", "method", name="uq_project_verifications_project_method"),
        Index("ix_project_verifications_organization_id", "organization_id"),
        Index("ix_project_verifications_project_id", "project_id"),
        Index("ix_project_verifications_status", "status"),
        Index("ix_project_verifications_created_at", "created_at"),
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
    method: Mapped[str] = mapped_column(String(32), nullable=False)
    token: Mapped[str] = mapped_column(String(128), nullable=False)
    expected_target: Mapped[str] = mapped_column(String(512), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default=VerificationStatus.PENDING.value
    )
    failure_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project = relationship("Project", back_populates="verifications")


class Competitor(Base, UUIDPrimaryKeyMixin, CreatedAtMixin):
    __tablename__ = "competitors"
    __table_args__ = (
        UniqueConstraint("project_id", "domain", name="uq_competitors_project_domain"),
        Index("ix_competitors_organization_id", "organization_id"),
        Index("ix_competitors_project_id", "project_id"),
        Index("ix_competitors_domain", "domain"),
        Index("ix_competitors_status", "status"),
        Index("ix_competitors_created_at", "created_at"),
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
    name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="active")
    metadata_json: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    last_crawled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    project = relationship("Project", back_populates="competitors")
