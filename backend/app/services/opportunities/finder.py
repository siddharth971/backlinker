from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from urllib.parse import urljoin, urlparse

import httpx
from bs4 import BeautifulSoup
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.ssrf import SSRFError, safe_http_get, validate_public_url
from app.db.models.opportunity import CuratedSource, Opportunity
from app.db.models.project import Project
from app.services.crawler.canonical import canonical_host, normalize_url
from app.services.crawler.parser import parse_html_page
from app.services.crawler.robots import fetch_robots_policy
from app.services.opportunities.nlp import compute_local_tfidf_relevance
from app.services.scoring.opportunity import calculate_opportunity_score

_SUBMISSION_KEYWORDS = (
    "submit",
    "add-listing",
    "add-business",
    "add-site",
    "list-your",
    "get-listed",
    "write-for-us",
    "guest-post",
    "contribute",
    "suggest-site",
    "register-business",
    "claim-business",
)

_CAPTCHA_MARKERS = (
    "g-recaptcha",
    "h-captcha",
    "cf-turnstile",
    "recaptcha/api.js",
    "hcaptcha.com",
    "challenges.cloudflare.com",
)


@dataclass
class VerifiedSourceResult:
    reachable: bool
    http_status: int | None
    title: str | None
    description: str | None
    content_text: str
    submission_url: str | None
    submission_available: bool
    verification_status: str
    automation_permitted: bool
    form_fields: list[dict]
    has_captcha_or_login_gate: bool


def _inspect_forms_and_gates(html: str) -> tuple[list[dict], bool]:
    lowered = html.lower()
    has_captcha = any(marker in lowered for marker in _CAPTCHA_MARKERS)

    soup = BeautifulSoup(html, "lxml")
    forms = soup.find_all("form")
    detected_fields: list[dict] = []
    has_login_password = False

    for form in forms[:3]:
        for field in form.find_all(["input", "textarea", "select"]):
            f_type = str(field.get("type") or field.name or "text").lower()
            if f_type == "password":
                has_login_password = True
            if f_type in {"hidden", "submit", "button", "reset", "image"}:
                continue
            name = str(field.get("name") or field.get("id") or "").strip()
            if not name:
                continue
            detected_fields.append(
                {
                    "name": name[:120],
                    "tag": field.name.lower(),
                    "type": f_type[:40],
                    "required": field.has_attr("required"),
                    "placeholder": str(field.get("placeholder") or "")[:120] or None,
                }
            )

    return detected_fields[:30], (has_captcha or has_login_password)


async def verify_public_submission_source(
    *,
    website_url: str,
    known_submission_url: str | None = None,
    resolver: Callable[[str, int], list[str]] | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
    allow_private_override: bool = False,
) -> VerifiedSourceResult:
    """Crawl a public source homepage and verify whether a real submission page exists.

    Never invents submission URLs: `submission_url` is set only if an actual crawled
    URL returns HTTP 200 and exposes a form or submission link.
    """
    try:
        validated_url, _ = await validate_public_url(
            website_url,
            resolver=resolver,
            allow_private_override=allow_private_override,
        )
    except SSRFError:
        return VerifiedSourceResult(
            reachable=False,
            http_status=None,
            title=None,
            description=None,
            content_text="",
            submission_url=None,
            submission_available=False,
            verification_status="blocked",
            automation_permitted=False,
            form_fields=[],
            has_captcha_or_login_gate=False,
        )

    parsed_root = urlparse(validated_url)
    root_base = f"{parsed_root.scheme}://{parsed_root.netloc}/"
    robots = await fetch_robots_policy(
        root_base,
        resolver=resolver,
        transport=transport,
        allow_private_override=allow_private_override,
    )
    if not robots.can_fetch(validated_url):
        return VerifiedSourceResult(
            reachable=False,
            http_status=None,
            title=None,
            description=None,
            content_text="",
            submission_url=None,
            submission_available=False,
            verification_status="robots_disallowed",
            automation_permitted=False,
            form_fields=[],
            has_captcha_or_login_gate=False,
        )

    try:
        home_res = await safe_http_get(
            validated_url,
            max_bytes=2 * 1024 * 1024,
            timeout_seconds=10.0,
            resolver=resolver,
            transport=transport,
            allow_private_override=allow_private_override,
        )
    except (SSRFError, httpx.HTTPError, OSError):
        return VerifiedSourceResult(
            reachable=False,
            http_status=None,
            title=None,
            description=None,
            content_text="",
            submission_url=None,
            submission_available=False,
            verification_status="unreachable",
            automation_permitted=False,
            form_fields=[],
            has_captcha_or_login_gate=False,
        )

    if home_res.status_code >= 400:
        return VerifiedSourceResult(
            reachable=False,
            http_status=home_res.status_code,
            title=None,
            description=None,
            content_text="",
            submission_url=None,
            submission_available=False,
            verification_status="http_error",
            automation_permitted=False,
            form_fields=[],
            has_captcha_or_login_gate=False,
        )

    parsed_home = parse_html_page(
        page_url=home_res.final_url,
        html_bytes=home_res.body_bytes,
        site_host=canonical_host(parsed_root.hostname or ""),
    )
    home_html = home_res.body_bytes.decode("utf-8", errors="ignore")
    home_fields, home_gated = _inspect_forms_and_gates(home_html)

    # Check candidate submission links observed on the real page (plus known_submission_url if any)
    candidate_urls: list[str] = []
    if known_submission_url:
        candidate_urls.append(known_submission_url)

    for lnk in parsed_home.links:
        if not lnk.is_internal:
            continue
        haystack = f"{lnk.target_url.lower()} {(lnk.anchor_text or '').lower()}"
        if any(kw in haystack for kw in _SUBMISSION_KEYWORDS):
            abs_target = urljoin(home_res.final_url, lnk.target_url)
            if abs_target not in candidate_urls:
                candidate_urls.append(abs_target)
        if len(candidate_urls) >= 3:
            break

    verified_sub_url: str | None = None
    verified_fields: list[dict] = []
    verified_gated = home_gated

    for cand_url in candidate_urls:
        if not robots.can_fetch(cand_url):
            continue
        try:
            sub_res = await safe_http_get(
                cand_url,
                max_bytes=2 * 1024 * 1024,
                timeout_seconds=10.0,
                resolver=resolver,
                transport=transport,
                allow_private_override=allow_private_override,
            )
        except (SSRFError, httpx.HTTPError, OSError):
            continue
        if sub_res.status_code == 200:
            sub_html = sub_res.body_bytes.decode("utf-8", errors="ignore")
            sub_fields, sub_gated = _inspect_forms_and_gates(sub_html)
            verified_sub_url = sub_res.final_url
            verified_fields = sub_fields
            verified_gated = sub_gated
            break

    if verified_sub_url is None and len(home_fields) >= 2:
        verified_sub_url = home_res.final_url
        verified_fields = home_fields
        verified_gated = home_gated

    submission_available = verified_sub_url is not None
    automation_permitted = bool(
        submission_available and len(verified_fields) > 0 and not verified_gated
    )
    verification_status = "verified" if submission_available else "checked_no_submission_form"

    content_text = " ".join(
        filter(
            None,
            [
                parsed_home.title,
                parsed_home.meta_description,
                parsed_home.h1,
                parsed_home.content_excerpt,
            ],
        )
    )
    return VerifiedSourceResult(
        reachable=True,
        http_status=home_res.status_code,
        title=parsed_home.title,
        description=parsed_home.meta_description,
        content_text=content_text,
        submission_url=verified_sub_url,
        submission_available=submission_available,
        verification_status=verification_status,
        automation_permitted=automation_permitted,
        form_fields=verified_fields,
        has_captcha_or_login_gate=verified_gated,
    )


def build_project_profile_text(project: Project) -> str:
    biz = project.business_info_json or {}
    keywords = " ".join(str(k) for k in (project.target_keywords_json or []))
    return " ".join(
        filter(
            None,
            [
                project.name,
                project.domain,
                project.industry,
                str(biz.get("company_name") or ""),
                str(biz.get("description") or ""),
                keywords,
            ],
        )
    )


async def upsert_project_opportunity_from_verification(
    db: AsyncSession,
    *,
    project: Project,
    domain: str,
    website_url: str,
    category: str,
    industry: str,
    description: str | None,
    estimated_cost: Decimal | None,
    discovery_source: str,
    verified_result: VerifiedSourceResult,
    curated_source: CuratedSource | None = None,
) -> Opportunity:
    now = datetime.now(UTC)
    norm_domain = canonical_host(domain)
    sub_url = verified_result.submission_url
    normalized_website = normalize_url(website_url)

    # Compute local TF-IDF relevance
    project_text = build_project_profile_text(project)
    candidate_text = " ".join(
        filter(
            None,
            [
                norm_domain,
                category.replace("_", " "),
                industry,
                description,
                verified_result.title,
                verified_result.description,
                verified_result.content_text,
            ],
        )
    )
    topical_relevance = compute_local_tfidf_relevance(
        project_text=project_text,
        candidate_text=candidate_text,
        project_keywords=[str(k) for k in (project.target_keywords_json or [])],
        candidate_industry=industry,
        project_industry=project.industry,
    )
    business_relevance: float | None = None
    if project.industry and industry:
        if project.industry.strip().lower() == industry.strip().lower():
            business_relevance = 95.0
        elif industry.strip().lower() == "general":
            business_relevance = 70.0
        else:
            business_relevance = 40.0

    editorial_quality: float | None = None
    if verified_result.reachable and verified_result.http_status == 200:
        editorial_quality = 80.0 if verified_result.title else 65.0
    elif not verified_result.reachable:
        editorial_quality = 20.0

    opp_score_res = calculate_opportunity_score(
        business_relevance=business_relevance,
        topical_relevance=topical_relevance,
        editorial_quality=editorial_quality,
        submission_available=verified_result.submission_available
        if verified_result.reachable
        else None,
        estimated_cost=float(estimated_cost) if estimated_cost is not None else None,
    )

    existing = (
        (
            await db.execute(
                select(Opportunity).where(
                    Opportunity.project_id == project.id,
                    Opportunity.domain == norm_domain,
                )
            )
        )
        .scalars()
        .first()
    )

    if existing is None:
        opp = Opportunity(
            organization_id=project.organization_id,
            project_id=project.id,
            curated_source_id=curated_source.id if curated_source else None,
            domain=norm_domain,
            website_url=normalized_website,
            category=category,
            industry=industry,
            submission_url=sub_url,
            description=description or verified_result.description,
            relevance_score=topical_relevance,
            opportunity_score=opp_score_res.score,
            score_breakdown_json=opp_score_res.to_breakdown_dict(),
            submission_available=verified_result.submission_available,
            verification_status=verified_result.verification_status,
            estimated_cost=estimated_cost,
            discovery_source=discovery_source,
            metadata_json={
                "http_status": verified_result.http_status,
                "automation_permitted": verified_result.automation_permitted,
                "detected_form_fields_count": len(verified_result.form_fields),
                "has_captcha_or_login_gate": verified_result.has_captcha_or_login_gate,
            },
            last_checked_at=now,
        )
        db.add(opp)
        await db.flush()
    else:
        opp = existing
        opp.submission_url = sub_url
        opp.description = description or verified_result.description or opp.description
        opp.relevance_score = topical_relevance
        opp.opportunity_score = opp_score_res.score
        opp.score_breakdown_json = opp_score_res.to_breakdown_dict()
        opp.submission_available = verified_result.submission_available
        opp.verification_status = verified_result.verification_status
        opp.metadata_json = {
            "http_status": verified_result.http_status,
            "automation_permitted": verified_result.automation_permitted,
            "detected_form_fields_count": len(verified_result.form_fields),
            "has_captcha_or_login_gate": verified_result.has_captcha_or_login_gate,
        }
        opp.last_checked_at = now

    if curated_source is not None and verified_result.reachable:
        curated_source.submission_url = sub_url
        curated_source.submission_available = verified_result.submission_available
        curated_source.verification_status = verified_result.verification_status
        curated_source.automation_permitted = verified_result.automation_permitted
        curated_source.form_hints_json = {"fields": verified_result.form_fields}
        curated_source.last_checked_at = now

    return opp
