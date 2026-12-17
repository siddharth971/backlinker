from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field


class CrawlJobCreateRequest(BaseModel):
    max_pages: int | None = Field(default=None, ge=1, le=10000)
    max_depth: int | None = Field(default=None, ge=1, le=15)
    concurrency: int | None = Field(default=None, ge=1, le=16)
    delay_seconds: float | None = Field(default=None, ge=0.2, le=30.0)
    respect_robots_txt: bool | None = None


class CrawlJobResponse(BaseModel):
    id: UUID
    organization_id: UUID
    project_id: UUID
    job_type: str
    status: str
    celery_task_id: str | None
    pages_queued: int
    pages_crawled: int
    issues_found: int
    config_json: dict[str, Any]
    summary_json: dict[str, Any]
    error_message: str | None
    started_at: datetime | None
    completed_at: datetime | None
    created_at: datetime


class CrawledPageSummary(BaseModel):
    id: UUID
    crawl_job_id: UUID
    url: str
    canonical_url: str | None
    http_status: int | None
    title: str | None
    meta_description: str | None
    h1: str | None
    robots_directive: str | None
    word_count: int
    crawl_depth: int
    issues_json: list[dict[str, Any]]
    crawled_at: datetime | None


class PageLinkResponse(BaseModel):
    id: UUID
    source_url: str
    target_url: str
    target_domain: str
    is_internal: bool
    anchor_text: str | None
    rel_attributes: str | None
    is_nofollow: bool
    is_sponsored: bool
    is_ugc: bool
    target_http_status: int | None
    is_broken: bool


class CrawledPageDetailResponse(CrawledPageSummary):
    redirect_chain_json: list[str]
    h2_list_json: list[str]
    images_missing_alt_json: list[str]
    structured_data_json: list[dict[str, Any]]
    metadata_json: dict[str, Any]
    links: list[PageLinkResponse] = Field(default_factory=list)


class AuditSummaryResponse(BaseModel):
    project_id: UUID
    latest_crawl_job_id: UUID | None
    last_crawled_at: datetime | None
    total_pages_crawled: int
    healthy_pages_count: int
    error_pages_count: int
    total_issues: int
    issue_counts_by_type: dict[str, int]
    site_issues: list[dict[str, Any]]
    seo_health_score: float | None
    broken_internal_links: int
    broken_external_links: int


class AuditIssueRow(BaseModel):
    page_id: UUID | None
    url: str
    issue_type: str
    severity: str
    message: str


class InternalGraphNodeStat(BaseModel):
    url: str
    in_degree: int
    out_degree: int
    depth: int


class InternalGraphResponse(BaseModel):
    crawl_job_id: UUID | None
    node_count: int
    edge_count: int
    orphan_pages_count: int
    orphan_pages: list[str]
    top_linked_pages: list[InternalGraphNodeStat]
