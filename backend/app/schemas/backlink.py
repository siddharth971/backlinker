from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class ManualBacklinkItem(BaseModel):
    source_url: str = Field(min_length=8, max_length=2048)
    target_url: str | None = Field(default=None, max_length=2048)
    anchor_text: str | None = Field(default=None, max_length=500)


class ManualBacklinkSubmitRequest(BaseModel):
    items: list[ManualBacklinkItem] = Field(min_length=1, max_length=100)
    verify_immediately: bool = True


class BacklinkResponse(BaseModel):
    id: UUID
    organization_id: UUID
    project_id: UUID
    referring_domain_id: UUID | None
    source_domain: str
    source_url: str
    target_url: str
    canonical_source_url: str
    canonical_target_url: str
    anchor_text: str | None
    is_follow: bool | None
    is_sponsored: bool
    is_ugc: bool
    link_placement: str
    discovery_method: str
    status: str
    source_http_status: int | None
    target_http_status: int | None
    redirect_destination: str | None
    source_relevance: float | None
    quality_score: float | None
    score_breakdown_json: dict[str, Any]
    discovered_at: datetime | None
    verified_at: datetime | None
    last_checked_at: datetime | None
    created_at: datetime


class BacklinkHistoryResponse(BaseModel):
    id: UUID
    backlink_id: UUID | None
    event_type: str
    status: str
    source_http_status: int | None
    target_http_status: int | None
    anchor_text: str | None
    is_follow: bool | None
    is_sponsored: bool
    is_ugc: bool
    redirect_destination: str | None
    canonical_url: str | None
    diff_json: dict[str, Any]
    checked_at: datetime
    created_at: datetime


class ReferringDomainResponse(BaseModel):
    id: UUID
    project_id: UUID
    domain: str
    live_links_count: int
    broken_links_count: int
    relevance_score: float | None
    verification_coverage: str
    first_seen_at: datetime | None
    last_seen_at: datetime | None


class DiscoveryRunRequest(BaseModel):
    public_seed_urls: list[str] = Field(default_factory=list, max_length=50)
    include_curated: bool = True
    include_competitors: bool = True
    max_pages: int = Field(default=25, ge=1, le=100)
    max_hops: int = Field(default=2, ge=0, le=3)


class DiscoveryRunResponse(BaseModel):
    shared_index_pages_checked: int
    shared_index_pages_reused: int
    new_backlinks_discovered: int
    existing_backlinks_updated: int
    opportunities_discovered: int = 0
    competitor_gap_domains: list[str]
    crawled_domains: list[str] = Field(default_factory=list)
    coverage_note: str


class DiscoveryCoverageResponse(BaseModel):
    project_id: UUID
    shared_public_pages_indexed: int
    shared_public_links_indexed: int
    last_shared_index_crawl_at: datetime | None
    project_backlinks_total: int
    project_last_checked_at: datetime | None
    coverage_disclaimer: str


class MonitoringCheckRequest(BaseModel):
    backlink_id: UUID | None = None


class MonitoringCheckResponse(BaseModel):
    checked_count: int
    outcomes: list[dict[str, Any]]
