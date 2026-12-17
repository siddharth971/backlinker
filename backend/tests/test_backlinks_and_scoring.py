from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import httpx

from app.db.models.backlink import Backlink, BacklinkHistory, BacklinkStatus
from app.db.models.discovery_index import PublicSourcePage
from app.db.models.project import Project
from app.services.crawler.canonical import normalize_url
from app.services.discovery.shared_index import index_public_source_url
from app.services.discovery.verifier import verify_single_backlink
from app.services.scoring.opportunity import calculate_opportunity_score
from app.services.scoring.profile import calculate_backlink_profile_score
from app.services.scoring.quality import calculate_backlink_quality_score
from app.services.scoring.service import build_backlink_analytics_distributions


def _public_resolver(_host: str, _port: int) -> list[str]:
    return ["93.184.216.34"]


class InMemoryDiscoveryDB:
    """Minimal async session double verifying shared index cache & immutable backlink history."""

    def __init__(self, cached_page=None):
        self.cached_page = cached_page
        self.added = []
        self.flushed = False

    async def execute(self, stmt):
        sql = str(stmt)
        if "FROM public_source_pages" in sql:
            return SimpleNamespace(scalar_one_or_none=lambda: self.cached_page)
        if "FROM backlinks" in sql:
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: []))
        return SimpleNamespace(scalar_one_or_none=lambda: None)

    async def get(self, _model, _pk):
        return None

    def add(self, obj):
        self.added.append(obj)

    async def flush(self):
        self.flushed = True


def test_canonical_url_normalization_deduplicates_tracking_params():
    u1 = normalize_url("https://example.com/Guide/?utm_source=x&b=2&a=1#sec")
    u2 = normalize_url("https://example.com:443/Guide?a=1&b=2&fbclid=999")
    assert u1 == u2
    assert u1 == "https://example.com/Guide?a=1&b=2"


async def test_shared_index_reuses_fresh_public_page_without_recrawl():
    now = datetime.now(UTC)
    fresh_page = PublicSourcePage(
        id=uuid4(),
        source_domain="directory.org",
        source_url="https://directory.org/listings",
        last_crawled_at=now - timedelta(hours=1),
    )
    fake_db = InMemoryDiscoveryDB(cached_page=fresh_page)

    def fail_if_called(_request):
        raise AssertionError("HTTP should not be called when shared page is fresh")

    page, reused = await index_public_source_url(
        fake_db,
        source_url="https://directory.org/listings",
        stale_after_hours=24,
        resolver=_public_resolver,
        transport=httpx.MockTransport(fail_if_called),
    )
    assert page is fresh_page
    assert reused is True


async def test_backlink_verification_detects_changes_and_preserves_history_when_lost():
    org_id = uuid4()
    proj_id = uuid4()
    project = Project(
        id=proj_id,
        organization_id=org_id,
        name="Client Site",
        domain="client.com",
        normalized_root_url="https://client.com/",
        industry="saas",
    )
    bl = Backlink(
        id=uuid4(),
        organization_id=org_id,
        project_id=proj_id,
        source_domain="blog.partner.org",
        source_url="https://blog.partner.org/post",
        target_url="https://client.com/product",
        canonical_source_url="https://blog.partner.org/post",
        canonical_target_url="https://client.com/product",
        anchor_text="Old Anchor",
        is_follow=True,
        is_sponsored=False,
        is_ugc=False,
        status=BacklinkStatus.LIVE.value,
    )

    # 1. Anchor & rel change detected
    def updated_handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "blog.partner.org":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    '<html><body><article><a href="https://client.com/product" '
                    'rel="nofollow sponsored">New Anchor</a></article></body></html>'
                ),
            )
        return httpx.Response(200, text="Target OK")

    db1 = InMemoryDiscoveryDB()
    outcome1 = await verify_single_backlink(
        db1,
        project=project,
        backlink=bl,
        resolver=_public_resolver,
        transport=httpx.MockTransport(updated_handler),
    )
    assert outcome1.new_status == BacklinkStatus.LIVE.value
    assert outcome1.event_type == "anchor_changed"
    assert bl.is_follow is False
    assert bl.is_sponsored is True
    assert bl.anchor_text == "New Anchor"
    history_1 = [o for o in db1.added if isinstance(o, BacklinkHistory)]
    assert len(history_1) == 1
    assert "anchor_text" in history_1[0].diff_json["changes"]

    # 2. Link disappears -> marked LOST and immutable history appended
    def removed_handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "blog.partner.org":
            return httpx.Response(200, text="<html><body><p>Link removed</p></body></html>")
        return httpx.Response(200, text="OK")

    db2 = InMemoryDiscoveryDB()
    outcome2 = await verify_single_backlink(
        db2,
        project=project,
        backlink=bl,
        resolver=_public_resolver,
        transport=httpx.MockTransport(removed_handler),
    )
    assert outcome2.new_status == BacklinkStatus.LOST.value
    assert outcome2.event_type == "lost"
    history_2 = [o for o in db2.added if isinstance(o, BacklinkHistory)]
    assert len(history_2) == 1
    assert history_2[0].event_type == "lost"


def test_scoring_weights_and_unknown_factor_handling():
    # Quality Score: missing topical/destination/placement must become "unknown", NOT 0
    partial_quality = calculate_backlink_quality_score(
        source_keywords=[],
        project_keywords=[],
        source_http_status=200,
        source_outbound_links_count=10,
        source_has_canonical=True,
        link_placement="unknown",
        destination_keywords=[],
        domain_backlink_count=1,
        total_project_backlinks=1,
        link_status="live",
        anchor_text="Client Brand",
    )
    assert "topical_relevance" in partial_quality.unknown_factors
    assert "link_placement" in partial_quality.unknown_factors
    assert "destination_relevance" in partial_quality.unknown_factors
    # Known factors are strong (HTTP 200 canonical + 100% diversity + live + natural anchor)
    assert partial_quality.score is not None
    assert partial_quality.score > 85.0
    assert sum(f.weight for f in partial_quality.factors) == 1.0

    # All unknown -> score is None ("unknown"), never 0
    empty_profile = calculate_backlink_profile_score(backlink_rows=[], history_rows=[])
    assert empty_profile.score is None
    assert len(empty_profile.unknown_factors) == 7
    assert round(sum(f.weight for f in empty_profile.factors), 4) == 1.0

    # Populated profile score
    populated_profile = calculate_backlink_profile_score(
        backlink_rows=[
            {
                "source_domain": "a.org",
                "source_relevance": 80.0,
                "status": "live",
                "anchor_text": "Brand",
                "is_follow": True,
            },
            {
                "source_domain": "b.org",
                "source_relevance": 75.0,
                "status": "live",
                "anchor_text": "Read Guide",
                "is_follow": False,
            },
        ],
        history_rows=[{"event_type": "new", "status": "live", "checked_at": datetime.now(UTC)}],
    )
    assert populated_profile.score is not None
    assert populated_profile.score > 70.0
    assert populated_profile.unknown_factors == []

    # Opportunity Score exact weights sum to 1.0
    opp_res = calculate_opportunity_score(
        business_relevance=90.0,
        topical_relevance=80.0,
        editorial_quality=None,
        submission_available=True,
        estimated_cost=0.0,
    )
    assert opp_res.unknown_factors == ["editorial_quality"]
    assert round(sum(f.weight for f in opp_res.factors), 4) == 1.0
    assert opp_res.score is not None


def test_pandas_backlink_distributions_builder():
    now = datetime.now(UTC)
    backlinks = [
        SimpleNamespace(
            anchor_text="LinkPilot",
            is_follow=True,
            status="live",
            source_domain="a.org",
        ),
        SimpleNamespace(
            anchor_text="SEO Guide",
            is_follow=False,
            status="broken",
            source_domain="b.org",
        ),
    ]
    history = [
        SimpleNamespace(checked_at=now, event_type="new", status="live"),
        SimpleNamespace(checked_at=now, event_type="broken", status="broken"),
    ]
    dist = build_backlink_analytics_distributions(backlinks=backlinks, history=history)
    assert len(dist["anchor_distribution"]) == 2
    assert {item["label"]: item["count"] for item in dist["follow_distribution"]} == {
        "Follow": 1,
        "Nofollow": 1,
    }
    assert len(dist["growth_series"]) == 1
    assert dist["growth_series"][0]["new_links"] == 1
    assert dist["growth_series"][0]["lost_or_broken"] == 1
