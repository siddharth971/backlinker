from __future__ import annotations

from datetime import UTC, datetime
from urllib.parse import urlparse
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import asc, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.core.ssrf import SSRFError, validate_public_url
from app.db.models.backlink import (
    Backlink,
    BacklinkHistory,
    BacklinkStatus,
    DiscoveryMethod,
    ReferringDomain,
)
from app.db.models.project import Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.backlink import (
    BacklinkHistoryResponse,
    BacklinkResponse,
    ManualBacklinkSubmitRequest,
    ReferringDomainResponse,
)
from app.schemas.common import PaginatedResponse
from app.services.audit import record_audit_log
from app.services.crawler.canonical import canonical_host, normalize_url
from app.services.discovery.shared_index import (
    refresh_referring_domain_counts,
    upsert_referring_domain,
)
from app.services.discovery.verifier import verify_single_backlink

router = APIRouter(prefix="/backlinks", tags=["Backlinks"])


def _serialize_backlink(bl: Backlink) -> BacklinkResponse:
    return BacklinkResponse(
        id=bl.id,
        organization_id=bl.organization_id,
        project_id=bl.project_id,
        referring_domain_id=bl.referring_domain_id,
        source_domain=bl.source_domain,
        source_url=bl.source_url,
        target_url=bl.target_url,
        canonical_source_url=bl.canonical_source_url,
        canonical_target_url=bl.canonical_target_url,
        anchor_text=bl.anchor_text,
        is_follow=bl.is_follow,
        is_sponsored=bl.is_sponsored,
        is_ugc=bl.is_ugc,
        link_placement=bl.link_placement,
        discovery_method=bl.discovery_method,
        status=bl.status,
        source_http_status=bl.source_http_status,
        target_http_status=bl.target_http_status,
        redirect_destination=bl.redirect_destination,
        source_relevance=bl.source_relevance,
        quality_score=bl.quality_score,
        score_breakdown_json=bl.score_breakdown_json,
        discovered_at=bl.discovered_at,
        verified_at=bl.verified_at,
        last_checked_at=bl.last_checked_at,
        created_at=bl.created_at,
    )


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


@router.get("/projects/{project_id}", response_model=PaginatedResponse[BacklinkResponse])
async def list_backlinks(
    project_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status"),
    discovery_method: str | None = Query(default=None),
    is_follow: bool | None = Query(default=None),
    source_domain: str | None = Query(default=None),
    search: str | None = Query(default=None),
    sort_by: str = Query(default="created_at"),
    sort_dir: str = Query(default="desc", pattern="^(asc|desc)$"),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[BacklinkResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    filters = [
        Backlink.organization_id == ctx.organization.id,
        Backlink.project_id == project_id,
    ]
    if status_filter:
        filters.append(Backlink.status == status_filter)
    if discovery_method:
        filters.append(Backlink.discovery_method == discovery_method)
    if is_follow is not None:
        filters.append(Backlink.is_follow == is_follow)
    if source_domain:
        filters.append(Backlink.source_domain == canonical_host(source_domain))
    if search:
        term = f"%{search.strip()}%"
        filters.append(
            or_(
                Backlink.source_url.ilike(term),
                Backlink.target_url.ilike(term),
                Backlink.anchor_text.ilike(term),
                Backlink.source_domain.ilike(term),
            )
        )

    total = (await db.execute(select(func.count(Backlink.id)).where(*filters))).scalar_one()

    sort_map = {
        "created_at": Backlink.created_at,
        "last_checked_at": Backlink.last_checked_at,
        "quality_score": Backlink.quality_score,
        "status": Backlink.status,
        "source_domain": Backlink.source_domain,
    }
    col = sort_map.get(sort_by, Backlink.created_at)
    order_clause = asc(col) if sort_dir == "asc" else desc(col)

    rows = (
        (
            await db.execute(
                select(Backlink)
                .where(*filters)
                .order_by(order_clause)
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[_serialize_backlink(bl) for bl in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/projects/{project_id}/manual",
    response_model=list[BacklinkResponse],
    status_code=status.HTTP_201_CREATED,
)
async def submit_manual_backlinks(
    project_id: UUID,
    payload: ManualBacklinkSubmitRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
            OrganizationRole.CONTRIBUTOR,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> list[BacklinkResponse]:
    project = await _get_project(db, ctx.organization.id, project_id)
    now = datetime.now(UTC)
    created_or_existing: list[Backlink] = []

    for item in payload.items:
        try:
            validated_source, _ = await validate_public_url(item.source_url)
        except SSRFError as exc:
            raise AppError(
                code="invalid_source_url",
                message=f"Source URL '{item.source_url}' blocked: {exc}",
                status_code=status.HTTP_400_BAD_REQUEST,
            ) from exc

        target_url = item.target_url.strip() if item.target_url else project.normalized_root_url
        try:
            validated_target, _ = await validate_public_url(target_url)
        except SSRFError as exc:
            raise AppError(
                code="invalid_target_url",
                message=f"Target URL '{target_url}' blocked: {exc}",
                status_code=status.HTTP_400_BAD_REQUEST,
            ) from exc

        norm_source = normalize_url(validated_source)
        norm_target = normalize_url(validated_target)
        src_domain = canonical_host(urlparse(norm_source).hostname or "")

        existing = (
            await db.execute(
                select(Backlink).where(
                    Backlink.project_id == project.id,
                    Backlink.canonical_source_url == norm_source,
                    Backlink.canonical_target_url == norm_target,
                )
            )
        ).scalar_one_or_none()

        if existing is None:
            rd = await upsert_referring_domain(
                db,
                organization_id=ctx.organization.id,
                project_id=project.id,
                domain=src_domain,
            )
            bl = Backlink(
                organization_id=ctx.organization.id,
                project_id=project.id,
                referring_domain_id=rd.id,
                source_domain=src_domain,
                source_url=validated_source,
                target_url=validated_target,
                canonical_source_url=norm_source,
                canonical_target_url=norm_target,
                anchor_text=item.anchor_text,
                discovery_method=DiscoveryMethod.MANUAL_SUBMISSION.value,
                status=BacklinkStatus.PENDING.value,
                discovered_at=now,
            )
            db.add(bl)
            await db.flush()
            db.add(
                BacklinkHistory(
                    organization_id=ctx.organization.id,
                    project_id=project.id,
                    backlink_id=bl.id,
                    event_type="manual_added",
                    status=bl.status,
                    anchor_text=bl.anchor_text,
                    diff_json={"source_url": validated_source},
                    checked_at=now,
                )
            )
        else:
            bl = existing

        if payload.verify_immediately:
            await verify_single_backlink(db, project=project, backlink=bl)
        else:
            await refresh_referring_domain_counts(
                db, project_id=project.id, referring_domain_id=bl.referring_domain_id
            )
        created_or_existing.append(bl)

    await record_audit_log(
        db,
        action="backlinks.manual_submit",
        resource_type="backlink",
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"count": len(created_or_existing)},
    )
    await db.commit()
    for bl in created_or_existing:
        await db.refresh(bl)
    return [_serialize_backlink(bl) for bl in created_or_existing]


@router.get(
    "/projects/{project_id}/referring-domains",
    response_model=PaginatedResponse[ReferringDomainResponse],
)
async def list_referring_domains(
    project_id: UUID,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    search: str | None = Query(default=None),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ReferringDomainResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    filters = [
        ReferringDomain.organization_id == ctx.organization.id,
        ReferringDomain.project_id == project_id,
    ]
    if search:
        filters.append(ReferringDomain.domain.ilike(f"%{search.strip()}%"))

    total = (await db.execute(select(func.count(ReferringDomain.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(ReferringDomain)
                .where(*filters)
                .order_by(desc(ReferringDomain.live_links_count), ReferringDomain.domain.asc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[
            ReferringDomainResponse(
                id=rd.id,
                project_id=rd.project_id,
                domain=rd.domain,
                live_links_count=rd.live_links_count,
                broken_links_count=rd.broken_links_count,
                relevance_score=rd.relevance_score,
                verification_coverage=rd.verification_coverage,
                first_seen_at=rd.first_seen_at,
                last_seen_at=rd.last_seen_at,
            )
            for rd in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/projects/{project_id}/{backlink_id}", response_model=BacklinkResponse)
async def get_backlink_detail(
    project_id: UUID,
    backlink_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> BacklinkResponse:
    await _get_project(db, ctx.organization.id, project_id)
    bl = (
        await db.execute(
            select(Backlink).where(
                Backlink.id == backlink_id,
                Backlink.project_id == project_id,
                Backlink.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if bl is None:
        raise AppError(
            code="backlink_not_found",
            message="Backlink record not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return _serialize_backlink(bl)


@router.get(
    "/projects/{project_id}/{backlink_id}/history",
    response_model=list[BacklinkHistoryResponse],
)
async def get_backlink_history(
    project_id: UUID,
    backlink_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> list[BacklinkHistoryResponse]:
    await _get_project(db, ctx.organization.id, project_id)
    rows = (
        (
            await db.execute(
                select(BacklinkHistory)
                .where(
                    BacklinkHistory.organization_id == ctx.organization.id,
                    BacklinkHistory.project_id == project_id,
                    BacklinkHistory.backlink_id == backlink_id,
                )
                .order_by(desc(BacklinkHistory.checked_at))
            )
        )
        .scalars()
        .all()
    )
    return [
        BacklinkHistoryResponse(
            id=h.id,
            backlink_id=h.backlink_id,
            event_type=h.event_type,
            status=h.status,
            source_http_status=h.source_http_status,
            target_http_status=h.target_http_status,
            anchor_text=h.anchor_text,
            is_follow=h.is_follow,
            is_sponsored=h.is_sponsored,
            is_ugc=h.is_ugc,
            redirect_destination=h.redirect_destination,
            canonical_url=h.canonical_url,
            diff_json=h.diff_json,
            checked_at=h.checked_at,
            created_at=h.created_at,
        )
        for h in rows
    ]
