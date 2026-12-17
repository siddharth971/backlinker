from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, get_org_context, require_org_roles
from app.core.exceptions import AppError
from app.core.ssrf import SSRFError, normalize_domain_input
from app.db.models.backlink import ReferringDomain
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.project import Competitor, Project
from app.db.models.tenant import OrganizationRole
from app.db.session import get_db
from app.schemas.common import MessageResponse
from app.schemas.project import CompetitorCreateRequest, CompetitorResponse
from app.services.audit import record_audit_log
from app.services.crawler.canonical import canonical_host
from app.services.crawler.robots import fetch_robots_policy
from app.services.crawler.sitemap import discover_sitemap_urls
from app.services.discovery.shared_index import index_public_source_url

router = APIRouter(prefix="/competitors", tags=["Competitors"])


async def _ensure_project(db: AsyncSession, org_id: UUID, project_id: UUID) -> Project:
    project = (
        await db.execute(
            select(Project).where(Project.id == project_id, Project.organization_id == org_id)
        )
    ).scalar_one_or_none()
    if project is None:
        raise AppError(
            code="project_not_found",
            message="Project not found in this organization.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    return project


@router.get("/{project_id}", response_model=list[CompetitorResponse])
async def list_competitors(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> list[CompetitorResponse]:
    await _ensure_project(db, ctx.organization.id, project_id)
    rows = (
        (
            await db.execute(
                select(Competitor)
                .where(
                    Competitor.project_id == project_id,
                    Competitor.organization_id == ctx.organization.id,
                )
                .order_by(Competitor.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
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
        for c in rows
    ]


@router.post(
    "/{project_id}",
    response_model=CompetitorResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_competitor(
    project_id: UUID,
    payload: CompetitorCreateRequest,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CompetitorResponse:
    project = await _ensure_project(db, ctx.organization.id, project_id)
    try:
        comp_domain = normalize_domain_input(payload.domain)
    except SSRFError as exc:
        raise AppError(
            code="invalid_competitor_domain",
            message=str(exc),
            status_code=status.HTTP_400_BAD_REQUEST,
        ) from exc

    if comp_domain == project.domain:
        raise AppError(
            code="competitor_matches_project_domain",
            message="Competitor domain cannot match the project's own domain.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    existing = (
        await db.execute(
            select(Competitor.id).where(
                Competitor.project_id == project.id,
                Competitor.domain == comp_domain,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            code="competitor_already_exists",
            message=f"Competitor '{comp_domain}' is already tracked for this project.",
            status_code=status.HTTP_409_CONFLICT,
        )

    comp = Competitor(
        organization_id=ctx.organization.id,
        project_id=project.id,
        domain=comp_domain,
        name=(payload.name or comp_domain).strip(),
        status="active",
    )
    db.add(comp)
    await record_audit_log(
        db,
        action="competitor.create",
        resource_type="competitor",
        resource_id=comp.id,
        organization_id=ctx.organization.id,
        project_id=project.id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": comp_domain},
    )
    await db.commit()
    await db.refresh(comp)
    return CompetitorResponse(
        id=comp.id,
        project_id=comp.project_id,
        domain=comp.domain,
        name=comp.name,
        status=comp.status,
        metadata_json=comp.metadata_json,
        last_crawled_at=comp.last_crawled_at,
        created_at=comp.created_at,
    )


@router.post("/{project_id}/{competitor_id}/crawl", response_model=CompetitorResponse)
async def crawl_competitor(
    project_id: UUID,
    competitor_id: UUID,
    request: Request,
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
            OrganizationRole.SEO_MANAGER,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> CompetitorResponse:
    """Crawl permitted public pages of a competitor into the shared discovery index."""
    await _ensure_project(db, ctx.organization.id, project_id)
    comp = (
        await db.execute(
            select(Competitor).where(
                Competitor.id == competitor_id,
                Competitor.project_id == project_id,
                Competitor.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if comp is None:
        raise AppError(
            code="competitor_not_found",
            message="Competitor not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )

    comp_root = f"https://{comp.domain}/"
    urls_to_crawl = [comp_root]
    robots = await fetch_robots_policy(comp_root)
    if robots.exists:
        sm = await discover_sitemap_urls(comp_root, robots_sitemaps=robots.sitemaps, max_urls=10)
        for u in sm.urls[:5]:
            if u not in urls_to_crawl and robots.can_fetch(u):
                urls_to_crawl.append(u)

    pages_indexed = 0
    outbound_domains: set[str] = set()
    for url in urls_to_crawl:
        if not robots.can_fetch(url):
            continue
        sp, _ = await index_public_source_url(
            db,
            source_url=url,
            source_type="competitor_page",
            stale_after_hours=6,
        )
        if sp is not None:
            pages_indexed += 1
            links = (
                (
                    await db.execute(
                        select(PublicSourceLink.target_domain).where(
                            PublicSourceLink.public_source_page_id == sp.id
                        )
                    )
                )
                .scalars()
                .all()
            )
            outbound_domains.update(links)

    now = datetime.now(UTC)
    comp.last_crawled_at = now
    comp.metadata_json = {
        "pages_indexed": pages_indexed,
        "outbound_domains_observed": len(outbound_domains),
        "robots_exists": robots.exists,
    }
    await record_audit_log(
        db,
        action="competitor.crawl",
        resource_type="competitor",
        resource_id=comp.id,
        organization_id=ctx.organization.id,
        project_id=project_id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": comp.domain, "pages_indexed": pages_indexed},
    )
    await db.commit()
    await db.refresh(comp)
    return CompetitorResponse(
        id=comp.id,
        project_id=comp.project_id,
        domain=comp.domain,
        name=comp.name,
        status=comp.status,
        metadata_json=comp.metadata_json,
        last_crawled_at=comp.last_crawled_at,
        created_at=comp.created_at,
    )


@router.get("/{project_id}/comparison")
async def get_competitor_comparison(
    project_id: UUID,
    ctx: OrgContext = Depends(get_org_context),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Compare observed referring domains across the project and configured competitors."""
    project = await _ensure_project(db, ctx.organization.id, project_id)
    project_host = canonical_host(project.domain)

    competitors = (
        (
            await db.execute(
                select(Competitor)
                .where(
                    Competitor.project_id == project_id,
                    Competitor.organization_id == ctx.organization.id,
                )
                .order_by(Competitor.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    project_ref_domains = {
        rd.domain
        for rd in (
            await db.execute(
                select(ReferringDomain).where(
                    ReferringDomain.project_id == project_id,
                    ReferringDomain.organization_id == ctx.organization.id,
                )
            )
        )
        .scalars()
        .all()
    }

    comp_stats = []
    all_gap_domains: set[str] = set()
    shared_domains_map: dict[str, list[str]] = {}

    for comp in competitors:
        c_host = canonical_host(comp.domain)
        ref_links = (
            await db.execute(
                select(PublicSourceLink.source_domain, PublicSourceLink.anchor_text).where(
                    PublicSourceLink.target_domain == c_host
                )
            )
        ).all()
        comp_referrers = {row[0] for row in ref_links if row[0] != c_host}
        shared = sorted(project_ref_domains & comp_referrers)
        unique_to_comp = sorted(comp_referrers - project_ref_domains - {project_host})
        all_gap_domains.update(unique_to_comp)
        for d in unique_to_comp:
            shared_domains_map.setdefault(d, []).append(c_host)

        # Also show outbound links emitted by the competitor's own crawled pages
        outbound_pages = (
            (
                await db.execute(
                    select(PublicSourcePage.id).where(PublicSourcePage.source_domain == c_host)
                )
            )
            .scalars()
            .all()
        )
        outbound_count = 0
        if outbound_pages:
            outbound_count = len(
                (
                    await db.execute(
                        select(PublicSourceLink.target_domain)
                        .where(PublicSourceLink.public_source_page_id.in_(outbound_pages))
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )

        comp_stats.append(
            {
                "competitor_id": str(comp.id),
                "domain": comp.domain,
                "name": comp.name,
                "last_crawled_at": comp.last_crawled_at.isoformat()
                if comp.last_crawled_at
                else None,
                "observed_referring_domains_count": len(comp_referrers),
                "shared_referring_domains_count": len(shared),
                "unique_gap_domains_count": len(unique_to_comp),
                "outbound_domains_linked_count": outbound_count,
                "shared_domains": shared[:25],
                "unique_gap_domains": unique_to_comp[:25],
            }
        )

    gap_opportunities = [
        {
            "source_domain": dom,
            "links_to_competitors": sorted(comps),
            "competitors_count": len(comps),
        }
        for dom, comps in sorted(shared_domains_map.items(), key=lambda kv: (-len(kv[1]), kv[0]))
    ]

    return {
        "project_domain": project.domain,
        "project_referring_domains_count": len(project_ref_domains),
        "competitors": comp_stats,
        "gap_opportunities": gap_opportunities[:50],
        "data_coverage_note": (
            "All competitor referring domains and gap counts are strictly observed from "
            "LinkPilot's shared public-source index. Uncrawled public domains remain unknown "
            "rather than estimated."
        ),
    }


@router.delete("/{project_id}/{competitor_id}", response_model=MessageResponse)
async def delete_competitor(
    project_id: UUID,
    competitor_id: UUID,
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
    await _ensure_project(db, ctx.organization.id, project_id)
    comp = (
        await db.execute(
            select(Competitor).where(
                Competitor.id == competitor_id,
                Competitor.project_id == project_id,
                Competitor.organization_id == ctx.organization.id,
            )
        )
    ).scalar_one_or_none()
    if comp is None:
        raise AppError(
            code="competitor_not_found",
            message="Competitor not found.",
            status_code=status.HTTP_404_NOT_FOUND,
        )
    domain = comp.domain
    await db.delete(comp)
    await record_audit_log(
        db,
        action="competitor.delete",
        resource_type="competitor",
        resource_id=competitor_id,
        organization_id=ctx.organization.id,
        project_id=project_id,
        actor_user_id=ctx.user.id,
        request=request,
        details={"domain": domain},
    )
    await db.commit()
    return MessageResponse(message=f"Competitor '{domain}' removed.")
