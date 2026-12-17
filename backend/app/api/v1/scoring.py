from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.db.models.backlink import Backlink, BacklinkHistory
from app.db.models.opportunity import Opportunity
from app.db.models.project import Project
from app.db.models.reporting import ScoreSnapshot
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.services.audit import record_audit_log
from app.services.scoring.service import (
    build_backlink_analytics_distributions,
    recalculate_project_scores,
)

router = APIRouter(prefix="/scoring", tags=["Scoring & Analytics"])


class ScoreSnapshotResponse(BaseModel):
    id: UUID
    project_id: UUID
    seo_health_score: float | None
    backlink_profile_score: float | None
    avg_backlink_quality_score: float | None
    avg_opportunity_score: float | None
    total_backlinks: int
    live_backlinks: int
    broken_backlinks: int
    lost_backlinks: int
    referring_domains_count: int
    breakdown_json: dict[str, Any]
    unknown_factors_json: list[str]
    calculated_at: datetime


class ScoringOverviewResponse(BaseModel):
    latest_snapshot: ScoreSnapshotResponse | None
    available_opportunities_count: int
    distributions: dict[str, Any]
    disclaimer: str


async def _get_project(db: AsyncSession, org_id: UUID, project_id: UUID) -> Project:
    project = (
        await db.execute(
            select(Project).where(
                Project.id == project_id,
                Project.organization_id == org_id,
            )
        )
    ).scalar_one_or_none()
    if project is None:
        raise AppError(
            code="project_not_found",
            message="Project not found in this organization.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return project


def _serialize_snapshot(snap: ScoreSnapshot) -> ScoreSnapshotResponse:
    return ScoreSnapshotResponse(
        id=snap.id,
        project_id=snap.project_id,
        seo_health_score=snap.seo_health_score,
        backlink_profile_score=snap.backlink_profile_score,
        avg_backlink_quality_score=snap.avg_backlink_quality_score,
        avg_opportunity_score=snap.avg_opportunity_score,
        total_backlinks=snap.total_backlinks,
        live_backlinks=snap.live_backlinks,
        broken_backlinks=snap.broken_backlinks,
        lost_backlinks=snap.lost_backlinks,
        referring_domains_count=snap.referring_domains_count,
        breakdown_json=snap.breakdown_json,
        unknown_factors_json=snap.unknown_factors_json,
        calculated_at=snap.calculated_at,
    )


@router.get("/projects/{project_id}/overview", response_model=ScoringOverviewResponse)
async def get_scoring_overview(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> ScoringOverviewResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    latest = (
        await db.execute(
            select(ScoreSnapshot)
            .where(
                ScoreSnapshot.organization_id == ctx.organization.id,
                ScoreSnapshot.project_id == project.id,
            )
            .order_by(desc(ScoreSnapshot.calculated_at))
            .limit(1)
        )
    ).scalar_one_or_none()

    backlinks = (
        (
            await db.execute(
                select(Backlink).where(
                    Backlink.organization_id == ctx.organization.id,
                    Backlink.project_id == project.id,
                )
            )
        )
        .scalars()
        .all()
    )
    history = (
        (
            await db.execute(
                select(BacklinkHistory)
                .where(
                    BacklinkHistory.organization_id == ctx.organization.id,
                    BacklinkHistory.project_id == project.id,
                )
                .order_by(BacklinkHistory.checked_at.asc())
            )
        )
        .scalars()
        .all()
    )
    opp_count = (
        await db.execute(
            select(func.count(Opportunity.id)).where(
                Opportunity.organization_id == ctx.organization.id,
                Opportunity.project_id == project.id,
            )
        )
    ).scalar_one()

    distributions = build_backlink_analytics_distributions(
        backlinks=list(backlinks),
        history=list(history),
    )

    return ScoringOverviewResponse(
        latest_snapshot=_serialize_snapshot(latest) if latest else None,
        available_opportunities_count=opp_count,
        distributions=distributions,
        disclaimer=(
            "LinkPilot scores are deterministic internal quality metrics computed from observed "
            "crawl and backlink data. They are not Google rankings, Domain Authority, or "
            "Domain Rating."
        ),
    )


@router.get("/projects/{project_id}/history", response_model=list[ScoreSnapshotResponse])
async def list_score_history(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> list[ScoreSnapshotResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    rows = (
        (
            await db.execute(
                select(ScoreSnapshot)
                .where(
                    ScoreSnapshot.organization_id == ctx.organization.id,
                    ScoreSnapshot.project_id == project_id,
                )
                .order_by(ScoreSnapshot.calculated_at.asc())
                .limit(100)
            )
        )
        .scalars()
        .all()
    )
    return [_serialize_snapshot(s) for s in rows]


@router.post("/projects/{project_id}/recalculate", response_model=ScoreSnapshotResponse)
async def recalculate_scores(
    project_id: UUID,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> ScoreSnapshotResponse:
    project = await _get_project(db, ctx.organization.id, project_id)
    snap = await recalculate_project_scores(db, project=project)
    await record_audit_log(
        db,
        action="scoring.recalculate",
        resource_type="score_snapshot",
        resource_id=snap.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={
            "seo_health_score": snap.seo_health_score,
            "backlink_profile_score": snap.backlink_profile_score,
        },
    )
    await db.commit()
    return _serialize_snapshot(snap)
