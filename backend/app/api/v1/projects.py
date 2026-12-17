from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import asc, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.core.security import generate_domain_verification_token
from app.core.ssrf import SSRFError, normalize_domain_input
from app.db.models.automation import AutomationRule, AutomationRuleType
from app.db.models.project import (
    Competitor,
    Project,
    ProjectVerification,
    VerificationMethod,
    VerificationStatus,
)
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.common import MessageResponse, PaginatedResponse
from app.schemas.project import (
    CompetitorResponse,
    ProjectCreateRequest,
    ProjectDetailResponse,
    ProjectResponse,
    ProjectUpdateRequest,
    VerificationCheckRequest,
    VerificationMethodChallenge,
)
from app.services.audit import record_audit_log
from app.services.verification import (
    build_verification_target_and_instructions,
    run_domain_verification,
)

router = APIRouter(prefix="/projects", tags=["Projects"])

_DEFAULT_AUTOMATION_SCHEDULES: list[tuple[AutomationRuleType, str, int]] = [
    (AutomationRuleType.WEEKLY_SITE_CRAWL, "0 2 * * 1", 168),
    (AutomationRuleType.BACKLINK_VERIFICATION, "0 3 */3 * *", 72),
    (AutomationRuleType.OPPORTUNITY_DISCOVERY, "0 4 * * 3", 168),
    (AutomationRuleType.BROKEN_LINK_DETECTION, "0 5 * * 5", 168),
    (AutomationRuleType.SCORE_RECALCULATION, "0 6 */3 * *", 72),
    (AutomationRuleType.MONTHLY_PDF_REPORT, "0 7 1 * *", 720),
]

_ALLOWED_SORT_FIELDS = {
    "created_at": Project.created_at,
    "updated_at": Project.updated_at,
    "name": Project.name,
    "domain": Project.domain,
    "verification_status": Project.verification_status,
}


def _serialize_project(project: Project) -> ProjectResponse:
    return ProjectResponse(
        id=project.id,
        organization_id=project.organization_id,
        name=project.name,
        domain=project.domain,
        normalized_root_url=project.normalized_root_url,
        industry=project.industry,
        business_info_json=project.business_info_json,
        target_keywords_json=project.target_keywords_json,
        verification_status=project.verification_status,
        monitoring_paused=project.monitoring_paused,
        crawl_config_json=project.crawl_config_json,
        last_crawled_at=project.last_crawled_at,
        created_at=project.created_at,
        updated_at=project.updated_at,
    )


def _serialize_verifications(
    domain: str, verifications: list[ProjectVerification]
) -> list[VerificationMethodChallenge]:
    items: list[VerificationMethodChallenge] = []
    for row in verifications:
        _, instructions = build_verification_target_and_instructions(domain, row.method, row.token)
        items.append(
            VerificationMethodChallenge(
                id=row.id,
                method=row.method,
                token=row.token,
                expected_target=row.expected_target,
                status=row.status,
                instructions=instructions,
                failure_reason=row.failure_reason,
                last_checked_at=row.last_checked_at,
                verified_at=row.verified_at,
            )
        )
    return items


async def _get_org_project(db: AsyncSession, *, organization_id: UUID, project_id: UUID) -> Project:
    project = (
        await db.execute(
            select(Project).where(
                Project.id == project_id,
                Project.organization_id == organization_id,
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


@router.get("", response_model=PaginatedResponse[ProjectResponse])
async def list_projects(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    sort_by: str = Query(default="created_at"),
    sort_dir: str = Query(default="desc", pattern="^(asc|desc)$"),
    search: str | None = Query(default=None),
    verification_status: str | None = Query(default=None),
    industry: str | None = Query(default=None),
    monitoring_paused: bool | None = Query(default=None),
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[ProjectResponse]:
    filters = [Project.organization_id == ctx.organization.id]
    if search:
        term = f"%{search.strip()}%"
        filters.append(or_(Project.name.ilike(term), Project.domain.ilike(term)))
    if verification_status:
        filters.append(Project.verification_status == verification_status)
    if industry:
        filters.append(Project.industry == industry)
    if monitoring_paused is not None:
        filters.append(Project.monitoring_paused == monitoring_paused)

    total = (await db.execute(select(func.count(Project.id)).where(*filters))).scalar_one()

    sort_column = _ALLOWED_SORT_FIELDS.get(sort_by, Project.created_at)
    order_clause = asc(sort_column) if sort_dir == "asc" else desc(sort_column)

    rows = (
        (
            await db.execute(
                select(Project)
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
        items=[_serialize_project(p) for p in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=ProjectDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreateRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> ProjectDetailResponse:
    try:
        normalized_domain = normalize_domain_input(payload.domain)
    except SSRFError as exc:
        raise AppError(
            code="invalid_domain",
            message=str(exc),
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    existing = (
        await db.execute(
            select(Project.id).where(
                Project.organization_id == ctx.organization.id,
                Project.domain == normalized_domain,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="project_domain_exists",
            message=f"Domain '{normalized_domain}' is already configured in this organization.",
            status_code=status.HTTP_409_CONFLICT,
        )

    cleaned_keywords = list(dict.fromkeys(k.strip() for k in payload.target_keywords if k.strip()))
    project = Project(
        organization_id=ctx.organization.id,
        created_by_user_id=ctx.user.id,
        name=payload.name.strip(),
        domain=normalized_domain,
        normalized_root_url=f"https://{normalized_domain}/",
        industry=payload.industry.strip(),
        business_info_json=payload.business_info.model_dump(exclude_none=True),
        target_keywords_json=cleaned_keywords,
        verification_status=VerificationStatus.PENDING.value,
        monitoring_paused=False,
        crawl_config_json=payload.crawl_config.model_dump(),
    )
    db.add(project)
    await db.flush()

    verifications: list[ProjectVerification] = []
    for method in (
        VerificationMethod.DNS_TXT,
        VerificationMethod.HTML_FILE,
        VerificationMethod.HTML_META,
    ):
        token = generate_domain_verification_token()
        expected_target, _ = build_verification_target_and_instructions(
            normalized_domain, method.value, token
        )
        verif = ProjectVerification(
            organization_id=ctx.organization.id,
            project_id=project.id,
            method=method.value,
            token=token,
            expected_target=expected_target,
            status=VerificationStatus.PENDING.value,
        )
        db.add(verif)
        verifications.append(verif)

    competitors: list[Competitor] = []
    seen_comp_domains: set[str] = set()
    for raw_comp in payload.competitor_domains:
        try:
            comp_domain = normalize_domain_input(raw_comp)
        except SSRFError as exc:
            raise AppError(
                code="invalid_competitor_domain",
                message=f"Invalid competitor domain '{raw_comp}': {exc}",
                status_code=status.HTTP_400_BAD_REQUEST,
            ) from exc
        if comp_domain == normalized_domain or comp_domain in seen_comp_domains:
            continue
        seen_comp_domains.add(comp_domain)
        comp = Competitor(
            organization_id=ctx.organization.id,
            project_id=project.id,
            domain=comp_domain,
            name=comp_domain,
            status="active",
        )
        db.add(comp)
        competitors.append(comp)

    for rule_type, cron_expr, interval_hours in _DEFAULT_AUTOMATION_SCHEDULES:
        db.add(
            AutomationRule(
                organization_id=ctx.organization.id,
                project_id=project.id,
                rule_type=rule_type.value,
                schedule_cron=cron_expr,
                interval_hours=interval_hours,
                is_enabled=True,
                config_json={},
            )
        )

    await record_audit_log(
        db,
        action="project.create",
        resource_type="project",
        resource_id=project.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": normalized_domain},
    )
    await db.commit()
    await db.refresh(project)
    for verif in verifications:
        await db.refresh(verif)
    for comp in competitors:
        await db.refresh(comp)

    base = _serialize_project(project)
    return ProjectDetailResponse(
        **base.model_dump(),
        verifications=_serialize_verifications(project.domain, verifications),
        competitors=[
            CompetitorResponse(
                id=c.id,
                project_id=c.project_id,
                domain=c.domain,
                name=c.name,
                status=c.status,
                metadata_json=c.metadata_json,
                last_crawled_at=c.last_crawled_at,
                created_at=c.created_at,
            )
            for c in competitors
        ],
    )


@router.get("/{project_id}", response_model=ProjectDetailResponse)
async def get_project(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> ProjectDetailResponse:
    project = await _get_org_project(db, organization_id=ctx.organization.id, project_id=project_id)
    verifications = (
        (
            await db.execute(
                select(ProjectVerification)
                .where(ProjectVerification.project_id == project.id)
                .order_by(ProjectVerification.method.asc())
            )
        )
        .scalars()
        .all()
    )
    competitors = (
        (
            await db.execute(
                select(Competitor)
                .where(Competitor.project_id == project.id)
                .order_by(Competitor.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    base = _serialize_project(project)
    return ProjectDetailResponse(
        **base.model_dump(),
        verifications=_serialize_verifications(project.domain, list(verifications)),
        competitors=[
            CompetitorResponse(
                id=c.id,
                project_id=c.project_id,
                domain=c.domain,
                name=c.name,
                status=c.status,
                metadata_json=c.metadata_json,
                last_crawled_at=c.last_crawled_at,
                created_at=c.created_at,
            )
            for c in competitors
        ],
    )


@router.patch("/{project_id}", response_model=ProjectResponse)
async def update_project(
    project_id: UUID,
    payload: ProjectUpdateRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> ProjectResponse:
    project = await _get_org_project(db, organization_id=ctx.organization.id, project_id=project_id)
    if payload.name is not None:
        project.name = payload.name.strip()
    if payload.industry is not None:
        project.industry = payload.industry.strip()
    if payload.business_info is not None:
        project.business_info_json = payload.business_info.model_dump(exclude_none=True)
    if payload.target_keywords is not None:
        project.target_keywords_json = list(
            dict.fromkeys(k.strip() for k in payload.target_keywords if k.strip())
        )
    if payload.monitoring_paused is not None:
        project.monitoring_paused = payload.monitoring_paused
    if payload.crawl_config is not None:
        project.crawl_config_json = payload.crawl_config.model_dump()

    await record_audit_log(
        db,
        action="project.update",
        resource_type="project",
        resource_id=project.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"monitoring_paused": project.monitoring_paused},
    )
    await db.commit()
    await db.refresh(project)
    return _serialize_project(project)


@router.delete("/{project_id}", response_model=MessageResponse)
async def delete_project(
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
) -> MessageResponse:
    project = await _get_org_project(db, organization_id=ctx.organization.id, project_id=project_id)
    domain = project.domain
    await db.delete(project)
    await record_audit_log(
        db,
        action="project.delete",
        resource_type="project",
        resource_id=project_id,
        organization_id=ctx.organization.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": domain},
    )
    await db.commit()
    return MessageResponse(message=f"Project '{domain}' deleted.")


@router.get("/{project_id}/verification", response_model=list[VerificationMethodChallenge])
async def get_project_verification(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> list[VerificationMethodChallenge]:
    project = await _get_org_project(db, organization_id=ctx.organization.id, project_id=project_id)
    verifications = (
        (
            await db.execute(
                select(ProjectVerification)
                .where(ProjectVerification.project_id == project.id)
                .order_by(ProjectVerification.method.asc())
            )
        )
        .scalars()
        .all()
    )
    return _serialize_verifications(project.domain, list(verifications))


@router.post("/{project_id}/verification/check", response_model=VerificationMethodChallenge)
async def check_project_verification(
    project_id: UUID,
    payload: VerificationCheckRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> VerificationMethodChallenge:
    project = await _get_org_project(db, organization_id=ctx.organization.id, project_id=project_id)
    verif = (
        await db.execute(
            select(ProjectVerification).where(
                ProjectVerification.project_id == project.id,
                ProjectVerification.method == payload.method.value,
            )
        )
    ).scalar_one_or_none()
    if verif is None:
        raise AppError(
            code="verification_challenge_not_found",
            message="Verification challenge not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    outcome = await run_domain_verification(
        domain=project.domain,
        method=verif.method,
        token=verif.token,
    )
    now = datetime.now(UTC)
    verif.last_checked_at = now
    if outcome.verified:
        verif.status = VerificationStatus.VERIFIED.value
        verif.failure_reason = None
        verif.verified_at = now
        project.verification_status = VerificationStatus.VERIFIED.value
    else:
        verif.status = VerificationStatus.FAILED.value
        verif.failure_reason = outcome.failure_reason

    await record_audit_log(
        db,
        action="project.verification_check",
        resource_type="project_verification",
        resource_id=verif.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={
            "method": verif.method,
            "verified": outcome.verified,
            "failure_reason": outcome.failure_reason,
        },
    )
    await db.commit()
    await db.refresh(verif)
    return _serialize_verifications(project.domain, [verif])[0]
