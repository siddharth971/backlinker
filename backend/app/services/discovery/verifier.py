from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from urllib.parse import urlparse

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ssrf import SSRFError, safe_http_get
from app.db.models.backlink import Backlink, BacklinkHistory, BacklinkStatus
from app.db.models.project import Project
from app.services.crawler.canonical import canonical_host, hosts_match, normalize_url
from app.services.crawler.parser import parse_html_page
from app.services.discovery.shared_index import refresh_referring_domain_counts


@dataclass
class VerificationCheckOutcome:
    backlink_id: str
    previous_status: str
    new_status: str
    event_type: str
    source_http_status: int | None
    target_http_status: int | None


async def verify_single_backlink(
    db: AsyncSession,
    *,
    project: Project,
    backlink: Backlink,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> VerificationCheckOutcome:
    """Verify a saved backlink by fetching its source page and checking target availability.

    Always preserves history in `backlink_history`, even when a link disappears.
    """
    now = datetime.now(UTC)
    prev_status = backlink.status
    prev_anchor = backlink.anchor_text
    prev_follow = backlink.is_follow
    prev_sponsored = backlink.is_sponsored
    prev_ugc = backlink.is_ugc

    # 1. Fetch source page
    try:
        src_res = await safe_http_get(
            backlink.source_url,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    except (SSRFError, httpx.HTTPError, OSError) as exc:
        backlink.status = BacklinkStatus.UNAVAILABLE.value
        backlink.source_http_status = None
        backlink.last_checked_at = now
        db.add(
            BacklinkHistory(
                organization_id=backlink.organization_id,
                project_id=backlink.project_id,
                backlink_id=backlink.id,
                event_type="unavailable",
                status=backlink.status,
                source_http_status=None,
                target_http_status=backlink.target_http_status,
                anchor_text=backlink.anchor_text,
                is_follow=backlink.is_follow,
                is_sponsored=backlink.is_sponsored,
                is_ugc=backlink.is_ugc,
                redirect_destination=backlink.redirect_destination,
                diff_json={"error": str(exc), "previous_status": prev_status},
                checked_at=now,
            )
        )
        await refresh_referring_domain_counts(
            db, project_id=project.id, referring_domain_id=backlink.referring_domain_id
        )
        await db.flush()
        return VerificationCheckOutcome(
            backlink_id=str(backlink.id),
            previous_status=prev_status,
            new_status=backlink.status,
            event_type="unavailable",
            source_http_status=None,
            target_http_status=backlink.target_http_status,
        )

    backlink.source_http_status = src_res.status_code
    backlink.last_checked_at = now

    if src_res.status_code >= 400:
        backlink.status = BacklinkStatus.UNAVAILABLE.value
        db.add(
            BacklinkHistory(
                organization_id=backlink.organization_id,
                project_id=backlink.project_id,
                backlink_id=backlink.id,
                event_type="unavailable",
                status=backlink.status,
                source_http_status=src_res.status_code,
                target_http_status=backlink.target_http_status,
                anchor_text=backlink.anchor_text,
                is_follow=backlink.is_follow,
                is_sponsored=backlink.is_sponsored,
                is_ugc=backlink.is_ugc,
                diff_json={
                    "previous_status": prev_status,
                    "source_http_status": src_res.status_code,
                },
                checked_at=now,
            )
        )
        await refresh_referring_domain_counts(
            db, project_id=project.id, referring_domain_id=backlink.referring_domain_id
        )
        await db.flush()
        return VerificationCheckOutcome(
            backlink_id=str(backlink.id),
            previous_status=prev_status,
            new_status=backlink.status,
            event_type="unavailable",
            source_http_status=src_res.status_code,
            target_http_status=backlink.target_http_status,
        )

    # 2. Parse source HTML and locate link to target domain / URL
    parsed_src = parse_html_page(
        page_url=src_res.final_url,
        html_bytes=src_res.body_bytes,
        header_robots_tag=src_res.headers.get("x-robots-tag"),
        site_host=canonical_host(urlparse(src_res.final_url).hostname or ""),
    )

    matching_links = [
        lnk for lnk in parsed_src.links if hosts_match(lnk.target_domain, project.domain)
    ]
    exact_match = next(
        (
            lnk
            for lnk in matching_links
            if lnk.canonical_target_url == backlink.canonical_target_url
        ),
        None,
    )
    chosen_link = exact_match or (matching_links[0] if matching_links else None)

    if chosen_link is None:
        backlink.status = BacklinkStatus.LOST.value
        db.add(
            BacklinkHistory(
                organization_id=backlink.organization_id,
                project_id=backlink.project_id,
                backlink_id=backlink.id,
                event_type="lost",
                status=backlink.status,
                source_http_status=src_res.status_code,
                target_http_status=backlink.target_http_status,
                anchor_text=backlink.anchor_text,
                is_follow=backlink.is_follow,
                is_sponsored=backlink.is_sponsored,
                is_ugc=backlink.is_ugc,
                canonical_url=parsed_src.canonical_url,
                diff_json={"previous_status": prev_status, "reason": "link_not_found_on_source"},
                checked_at=now,
            )
        )
        await refresh_referring_domain_counts(
            db, project_id=project.id, referring_domain_id=backlink.referring_domain_id
        )
        await db.flush()
        return VerificationCheckOutcome(
            backlink_id=str(backlink.id),
            previous_status=prev_status,
            new_status=backlink.status,
            event_type="lost",
            source_http_status=src_res.status_code,
            target_http_status=backlink.target_http_status,
        )

    # 3. Verify target destination URL status & redirect behavior
    target_http_status: int | None = None
    redirect_dest: str | None = None
    try:
        tgt_res = await safe_http_get(
            chosen_link.target_url,
            max_bytes=256 * 1024,
            timeout_seconds=8.0,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
        target_http_status = tgt_res.status_code
        if tgt_res.redirect_chain and normalize_url(tgt_res.final_url) != normalize_url(
            chosen_link.target_url
        ):
            redirect_dest = tgt_res.final_url
    except (SSRFError, httpx.HTTPError, OSError):
        target_http_status = None

    new_follow = not chosen_link.is_nofollow
    changes: dict[str, dict] = {}
    if prev_anchor != chosen_link.anchor_text:
        changes["anchor_text"] = {"old": prev_anchor, "new": chosen_link.anchor_text}
    if prev_follow is not None and prev_follow != new_follow:
        changes["is_follow"] = {"old": prev_follow, "new": new_follow}
    if prev_sponsored != chosen_link.is_sponsored:
        changes["is_sponsored"] = {"old": prev_sponsored, "new": chosen_link.is_sponsored}
    if prev_ugc != chosen_link.is_ugc:
        changes["is_ugc"] = {"old": prev_ugc, "new": chosen_link.is_ugc}

    if target_http_status is None or target_http_status >= 400:
        new_status = BacklinkStatus.BROKEN.value
        event_type = "broken"
    elif redirect_dest is not None:
        new_status = BacklinkStatus.REDIRECTED.value
        event_type = "redirected"
    else:
        new_status = BacklinkStatus.LIVE.value
        if prev_status == BacklinkStatus.PENDING.value:
            event_type = "new"
        elif "anchor_text" in changes:
            event_type = "anchor_changed"
        elif any(k in changes for k in ("is_follow", "is_sponsored", "is_ugc")):
            event_type = "rel_changed"
        else:
            event_type = "verified"

    backlink.target_url = chosen_link.target_url
    backlink.canonical_target_url = chosen_link.canonical_target_url
    backlink.anchor_text = chosen_link.anchor_text
    backlink.is_follow = new_follow
    backlink.is_sponsored = chosen_link.is_sponsored
    backlink.is_ugc = chosen_link.is_ugc
    backlink.link_placement = chosen_link.link_placement
    backlink.target_http_status = target_http_status
    backlink.redirect_destination = redirect_dest
    backlink.status = new_status
    if new_status == BacklinkStatus.LIVE.value and backlink.verified_at is None:
        backlink.verified_at = now

    db.add(
        BacklinkHistory(
            organization_id=backlink.organization_id,
            project_id=backlink.project_id,
            backlink_id=backlink.id,
            event_type=event_type,
            status=new_status,
            source_http_status=src_res.status_code,
            target_http_status=target_http_status,
            anchor_text=chosen_link.anchor_text,
            is_follow=new_follow,
            is_sponsored=chosen_link.is_sponsored,
            is_ugc=chosen_link.is_ugc,
            redirect_destination=redirect_dest,
            canonical_url=parsed_src.canonical_url,
            diff_json={
                "previous_status": prev_status,
                "changes": changes,
            },
            checked_at=now,
        )
    )
    await refresh_referring_domain_counts(
        db, project_id=project.id, referring_domain_id=backlink.referring_domain_id
    )
    await db.flush()
    return VerificationCheckOutcome(
        backlink_id=str(backlink.id),
        previous_status=prev_status,
        new_status=new_status,
        event_type=event_type,
        source_http_status=src_res.status_code,
        target_http_status=target_http_status,
    )


async def verify_project_backlinks(
    db: AsyncSession,
    *,
    project: Project,
    backlink_id: str | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> list[VerificationCheckOutcome]:
    stmt = select(Backlink).where(Backlink.project_id == project.id)
    if backlink_id is not None:
        stmt = stmt.where(Backlink.id == backlink_id)
    rows = (await db.execute(stmt)).scalars().all()

    outcomes: list[VerificationCheckOutcome] = []
    for bl in rows:
        outcome = await verify_single_backlink(
            db,
            project=project,
            backlink=bl,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
        outcomes.append(outcome)
    await db.commit()
    return outcomes
