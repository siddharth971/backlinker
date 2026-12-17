from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class OpportunityResponse(BaseModel):
    id: UUID
    organization_id: UUID
    project_id: UUID
    curated_source_id: UUID | None
    domain: str
    website_url: str
    category: str
    industry: str
    submission_url: str | None
    description: str | None
    relevance_score: float | None
    opportunity_score: float | None
    score_breakdown_json: dict[str, Any]
    submission_available: bool
    verification_status: str
    estimated_cost: Decimal | None
    discovery_source: str
    metadata_json: dict[str, Any]
    last_checked_at: datetime | None
    created_at: datetime


class OpportunityDiscoverRequest(BaseModel):
    public_seed_urls: list[str] = Field(default_factory=list, max_length=30)
    max_pages: int = Field(default=15, ge=1, le=60)


class CuratedSourceCreateRequest(BaseModel):
    domain: str = Field(min_length=3, max_length=255)
    website_url: str = Field(min_length=8, max_length=1024)
    category: str = Field(min_length=2, max_length=64)
    industry: str = Field(default="general", min_length=2, max_length=120)
    submission_url: str | None = Field(default=None, max_length=1024)
    description: str | None = Field(default=None, max_length=2000)
    estimated_cost: Decimal | None = Field(default=None, ge=0)
    automation_permitted: bool = False
    is_active: bool = True


class CuratedSourceUpdateRequest(BaseModel):
    category: str | None = Field(default=None, min_length=2, max_length=64)
    industry: str | None = Field(default=None, min_length=2, max_length=120)
    submission_url: str | None = None
    description: str | None = None
    verification_status: str | None = None
    submission_available: bool | None = None
    estimated_cost: Decimal | None = Field(default=None, ge=0)
    automation_permitted: bool | None = None
    is_active: bool | None = None


class CuratedSourceResponse(BaseModel):
    id: UUID
    domain: str
    website_url: str
    category: str
    industry: str
    submission_url: str | None
    description: str | None
    submission_available: bool
    verification_status: str
    estimated_cost: Decimal | None
    cost_currency: str
    automation_permitted: bool
    is_active: bool
    last_checked_at: datetime | None
    created_at: datetime
