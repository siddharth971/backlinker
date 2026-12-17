from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field

from app.db.models.project import VerificationMethod


class BusinessInfoSchema(BaseModel):
    company_name: str | None = Field(default=None, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    contact_email: str | None = Field(default=None, max_length=320)
    phone: str | None = Field(default=None, max_length=64)
    address: str | None = Field(default=None, max_length=500)
    city: str | None = Field(default=None, max_length=120)
    country: str | None = Field(default=None, max_length=120)
    social_urls: list[str] = Field(default_factory=list)


class CrawlConfigSchema(BaseModel):
    max_pages: int = Field(default=250, ge=1, le=10000)
    max_depth: int = Field(default=4, ge=1, le=15)
    concurrency: int = Field(default=4, ge=1, le=16)
    delay_seconds: float = Field(default=1.0, ge=0.2, le=30.0)
    max_response_bytes: int = Field(default=5 * 1024 * 1024, ge=65536, le=20 * 1024 * 1024)
    respect_robots_txt: bool = True


class ProjectCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    domain: str = Field(min_length=3, max_length=255)
    industry: str = Field(default="general", min_length=2, max_length=120)
    business_info: BusinessInfoSchema = Field(default_factory=BusinessInfoSchema)
    target_keywords: list[str] = Field(default_factory=list, max_length=100)
    competitor_domains: list[str] = Field(default_factory=list, max_length=25)
    crawl_config: CrawlConfigSchema = Field(default_factory=CrawlConfigSchema)


class ProjectUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    industry: str | None = Field(default=None, min_length=2, max_length=120)
    business_info: BusinessInfoSchema | None = None
    target_keywords: list[str] | None = Field(default=None, max_length=100)
    monitoring_paused: bool | None = None
    crawl_config: CrawlConfigSchema | None = None


class VerificationMethodChallenge(BaseModel):
    id: UUID
    method: str
    token: str
    expected_target: str
    status: str
    instructions: str
    failure_reason: str | None
    last_checked_at: datetime | None
    verified_at: datetime | None


class VerificationCheckRequest(BaseModel):
    method: VerificationMethod


class CompetitorCreateRequest(BaseModel):
    domain: str = Field(min_length=3, max_length=255)
    name: str | None = Field(default=None, max_length=200)


class CompetitorResponse(BaseModel):
    id: UUID
    project_id: UUID
    domain: str
    name: str | None
    status: str
    metadata_json: dict[str, Any]
    last_crawled_at: datetime | None
    created_at: datetime


class ProjectResponse(BaseModel):
    id: UUID
    organization_id: UUID
    name: str
    domain: str
    normalized_root_url: str
    industry: str
    business_info_json: dict[str, Any]
    target_keywords_json: list[str]
    verification_status: str
    monitoring_paused: bool
    crawl_config_json: dict[str, Any]
    last_crawled_at: datetime | None
    created_at: datetime
    updated_at: datetime


class ProjectDetailResponse(ProjectResponse):
    verifications: list[VerificationMethodChallenge] = Field(default_factory=list)
    competitors: list[CompetitorResponse] = Field(default_factory=list)
