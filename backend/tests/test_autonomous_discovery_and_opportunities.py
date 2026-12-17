from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import uuid4

import httpx

from app.db.models.opportunity import CuratedSource
from app.db.models.project import Competitor, Project
from app.services.discovery.public_crawler import run_autonomous_public_discovery
from app.services.opportunities.finder import verify_public_submission_source
from app.services.opportunities.nlp import compute_local_tfidf_relevance


def _public_resolver(_host: str, _port: int) -> list[str]:
    return ["93.184.216.34"]


def test_local_tfidf_relevance_scoring_without_external_ai():
    high_score = compute_local_tfidf_relevance(
        project_text="Giftoro corporate gifting hampers wedding return gifts India",
        candidate_text="Corporate gifting directory and wedding gift hampers vendors in India",
        project_keywords=["corporate gifting", "wedding gifts"],
        candidate_industry="gifting",
        project_industry="gifting",
    )
    low_score = compute_local_tfidf_relevance(
        project_text="Giftoro corporate gifting hampers wedding return gifts India",
        candidate_text="Industrial hydraulic valve manufacturing equipment parts",
        project_keywords=["corporate gifting", "wedding gifts"],
        candidate_industry="manufacturing",
        project_industry="gifting",
    )
    unknown_score = compute_local_tfidf_relevance(
        project_text="",
        candidate_text="Some directory",
    )

    assert high_score is not None and low_score is not None
    assert high_score > low_score + 30.0
    assert unknown_score is None


async def test_verify_public_submission_source_never_invents_urls_and_detects_captcha():
    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if host == "dir-with-form.example.org":
            if path == "/":
                return httpx.Response(
                    200,
                    headers={"content-type": "text/html"},
                    text=(
                        "<html><head><title>Gift Directory</title></head>"
                        "<body><a href='/submit-listing'>Submit Your Business</a></body></html>"
                    ),
                )
            if path == "/submit-listing":
                return httpx.Response(
                    200,
                    headers={"content-type": "text/html"},
                    text=(
                        "<html><body><form>"
                        "<input type='text' name='company_name' required />"
                        "<input type='url' name='website_url' />"
                        "</form></body></html>"
                    ),
                )
        if host == "captcha-dir.example.org":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><body><form>"
                    "<input type='text' name='site' />"
                    "<input type='url' name='url' />"
                    "<div class='g-recaptcha'></div>"
                    "</form></body></html>"
                ),
            )
        if host == "plain-blog.example.org":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Plain Blog</title></head>"
                    "<body><p>Articles only.</p></body></html>"
                ),
            )
        return httpx.Response(404, text="Not found")

    transport = httpx.MockTransport(handler)

    res_form = await verify_public_submission_source(
        website_url="https://dir-with-form.example.org/",
        resolver=_public_resolver,
        transport=transport,
    )
    assert res_form.submission_available is True
    assert res_form.submission_url == "https://dir-with-form.example.org/submit-listing"
    assert res_form.automation_permitted is True
    assert len(res_form.form_fields) == 2

    res_captcha = await verify_public_submission_source(
        website_url="https://captcha-dir.example.org/",
        resolver=_public_resolver,
        transport=transport,
    )
    assert res_captcha.submission_available is True
    assert res_captcha.has_captcha_or_login_gate is True
    assert res_captcha.automation_permitted is False

    res_none = await verify_public_submission_source(
        website_url="https://plain-blog.example.org/",
        resolver=_public_resolver,
        transport=transport,
    )
    assert res_none.submission_available is False
    assert res_none.submission_url is None


class InMemoryAutoDiscoveryDB:
    """Async session double supporting autonomous multi-hop discovery without a live DB."""

    def __init__(self, curated: list[CuratedSource], competitors: list[Competitor]):
        self.curated = curated
        self.competitors = competitors
        self.public_pages = []
        self.public_links = []
        self.opportunities = []
        self.backlinks = []
        self.referring_domains = []
        self.history = []

    async def execute(self, stmt):
        sql = str(stmt)
        if "count(curated_sources.id)" in sql.lower():
            return SimpleNamespace(scalar_one=lambda: len(self.curated))
        if "FROM curated_sources" in sql:
            return SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: list(self.curated)),
                scalar_one_or_none=lambda: None,
            )
        if "FROM competitors" in sql:
            return SimpleNamespace(
                scalars=lambda: SimpleNamespace(all=lambda: list(self.competitors))
            )
        if "FROM public_source_pages" in sql:
            return SimpleNamespace(scalar_one_or_none=lambda: None)
        if "FROM public_source_links" in sql and "JOIN public_source_pages" in sql:
            # Return links matching project's target_domain ("giftoro.in")
            page_by_id = {p.id: p for p in self.public_pages}
            matched = [
                (lnk, page_by_id[lnk.public_source_page_id])
                for lnk in self.public_links
                if lnk.target_domain == "giftoro.in"
            ]
            return SimpleNamespace(all=lambda: matched)
        if "FROM public_source_links" in sql:
            # Competitor gap query
            comp_domains = {c.domain for c in self.competitors}
            gap_sources = [
                lnk.source_domain for lnk in self.public_links if lnk.target_domain in comp_domains
            ]
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: gap_sources))
        if "FROM opportunities" in sql:
            return SimpleNamespace(scalars=lambda: SimpleNamespace(first=lambda: None))
        if "FROM referring_domains" in sql:
            return SimpleNamespace(
                scalar_one_or_none=lambda: None,
                scalars=lambda: SimpleNamespace(all=lambda: list(self.referring_domains)),
            )
        if "FROM backlinks" in sql:
            return SimpleNamespace(
                scalar_one_or_none=lambda: None,
                scalars=lambda: SimpleNamespace(all=lambda: list(self.backlinks)),
            )
        return SimpleNamespace(
            scalar_one_or_none=lambda: None,
            scalars=lambda: SimpleNamespace(all=lambda: []),
        )

    async def get(self, _model, _pk):
        return None

    def add(self, obj):
        if getattr(obj, "id", None) is None:
            obj.id = uuid4()
        cls_name = type(obj).__name__
        if cls_name == "PublicSourcePage":
            self.public_pages.append(obj)
        elif cls_name == "PublicSourceLink":
            self.public_links.append(obj)
        elif cls_name == "Opportunity":
            self.opportunities.append(obj)
        elif cls_name == "Backlink":
            self.backlinks.append(obj)
        elif cls_name == "ReferringDomain":
            self.referring_domains.append(obj)
        elif cls_name == "BacklinkHistory":
            self.history.append(obj)

    async def flush(self):
        return None

    async def commit(self):
        return None


async def test_autonomous_public_discovery_runs_with_zero_manual_urls():
    now = datetime.now(UTC)
    org_id = uuid4()
    proj_id = uuid4()
    project = Project(
        id=proj_id,
        organization_id=org_id,
        name="Giftoro",
        domain="giftoro.in",
        normalized_root_url="https://giftoro.in/",
        industry="gifting",
        business_info_json={"description": "Corporate gifting and return gifts in India"},
        target_keywords_json=["corporate gifting", "gift hampers"],
    )
    curated = [
        CuratedSource(
            id=uuid4(),
            domain="gifts-directory.example.org",
            website_url="https://gifts-directory.example.org/",
            category="business_directory",
            industry="gifting",
            description="Corporate gifting directory",
            is_active=True,
            created_at=now,
            updated_at=now,
        )
    ]
    competitors = [
        Competitor(
            id=uuid4(),
            organization_id=org_id,
            project_id=proj_id,
            domain="rivalgifts.example.com",
            status="active",
        )
    ]

    def handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        path = request.url.path
        if path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /\n")
        if path == "/sitemap.xml":
            return httpx.Response(404, text="No sitemap")
        if host == "gifts-directory.example.org" and path == "/":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Gifts Directory</title></head><body>"
                    "<a href='/directory/corporate-gifts'>Corporate Gifts Listings</a>"
                    "<a href='/submit-listing'>Submit Listing</a>"
                    "<a href='https://resources-hub.example.net/gifting-vendors'>"
                    "Partner Vendors</a>"
                    "</body></html>"
                ),
            )
        if host == "gifts-directory.example.org" and path == "/directory/corporate-gifts":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><body>"
                    "<a href='https://giftoro.in/'>Giftoro Corporate Gifting</a>"
                    "<a href='https://rivalgifts.example.com/'>Rival Gifts</a>"
                    "</body></html>"
                ),
            )
        if host == "gifts-directory.example.org" and path == "/submit-listing":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><body><form>"
                    "<input name='brand' required /><input name='url' />"
                    "</form></body></html>"
                ),
            )
        if host == "resources-hub.example.net":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Gifting Vendors Hub</title></head><body>"
                    "<a href='https://rivalgifts.example.com/'>Rival Gifts</a>"
                    "<form><input name='company' /><input name='website' /></form>"
                    "</body></html>"
                ),
            )
        if host == "rivalgifts.example.com":
            return httpx.Response(
                200,
                headers={"content-type": "text/html"},
                text=(
                    "<html><head><title>Rival Gifts</title></head><body><p>Gifts</p></body></html>"
                ),
            )
        return httpx.Response(404, text="Not found")

    db = InMemoryAutoDiscoveryDB(curated=curated, competitors=competitors)
    res = await run_autonomous_public_discovery(
        db,
        project=project,
        public_seed_urls=[],  # Zero manual URLs supplied!
        include_curated=True,
        include_competitors=True,
        max_pages=20,
        max_hops=2,
        resolver=_public_resolver,
        transport=httpx.MockTransport(handler),
    )

    assert res.pages_crawled >= 3
    assert res.new_backlinks_discovered == 1
    assert res.opportunities_discovered >= 1
    assert "resources-hub.example.net" in res.competitor_gap_domains
    assert db.backlinks[0].source_domain == "gifts-directory.example.org"
    assert (
        db.opportunities[0].submission_url == "https://gifts-directory.example.org/submit-listing"
    )
