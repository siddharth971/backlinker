from __future__ import annotations

from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.opportunity import CuratedSource

# All seeded sources start with submission_url=None, submission_available=False,
# and verification_status="unverified" — submission URLs are NEVER invented;
# they are discovered and confirmed strictly through live public page crawls.
CURATED_SEED_SOURCES: list[dict] = [
    {
        "domain": "curlie.org",
        "website_url": "https://curlie.org/",
        "category": "business_directory",
        "industry": "general",
        "description": (
            "Community-maintained open web directory categorized by industry and region."
        ),
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "hotfrog.com",
        "website_url": "https://www.hotfrog.com/",
        "category": "business_directory",
        "industry": "general",
        "description": "Public international business directory and local company profile catalog.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "brownbook.net",
        "website_url": "https://www.brownbook.net/",
        "category": "local_citation",
        "industry": "general",
        "description": "Global business listing and local citation directory.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "foursquare.com",
        "website_url": "https://foursquare.com/",
        "category": "local_citation",
        "industry": "retail",
        "description": "Location intelligence and local business venue listings.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "trustpilot.com",
        "website_url": "https://www.trustpilot.com/",
        "category": "business_directory",
        "industry": "ecommerce",
        "description": "Consumer review platform and verified business profile directory.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "producthunt.com",
        "website_url": "https://www.producthunt.com/",
        "category": "industry_publication",
        "industry": "saas",
        "description": "Technology and software product discovery platform.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "alternativeto.net",
        "website_url": "https://alternativeto.net/",
        "category": "business_directory",
        "industry": "saas",
        "description": "Crowdsourced software and web platform alternatives directory.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "saashub.com",
        "website_url": "https://www.saashub.com/",
        "category": "business_directory",
        "industry": "saas",
        "description": "Independent software and digital service directory.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "betalist.com",
        "website_url": "https://betalist.com/",
        "category": "industry_publication",
        "industry": "saas",
        "description": "Early-stage startup and digital product showcase.",
        "estimated_cost": None,
    },
    {
        "domain": "f6s.com",
        "website_url": "https://www.f6s.com/",
        "category": "business_directory",
        "industry": "saas",
        "description": "Global founder, startup, and business profile network.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "indiehackers.com",
        "website_url": "https://www.indiehackers.com/",
        "category": "editorial_mention",
        "industry": "saas",
        "description": "Community of online businesses and digital product builders.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "weddingwire.com",
        "website_url": "https://www.weddingwire.com/",
        "category": "wedding_publication",
        "industry": "weddings",
        "description": "Wedding vendor marketplace and gifting/planning directory.",
        "estimated_cost": None,
    },
    {
        "domain": "theknot.com",
        "website_url": "https://www.theknot.com/",
        "category": "wedding_publication",
        "industry": "weddings",
        "description": "Wedding planning editorial platform and vendor registry.",
        "estimated_cost": None,
    },
    {
        "domain": "weddingsutra.com",
        "website_url": "https://www.weddingsutra.com/",
        "category": "wedding_publication",
        "industry": "weddings",
        "description": "Indian wedding inspiration, gifting vendors, and event planning showcase.",
        "estimated_cost": None,
    },
    {
        "domain": "wedmegood.com",
        "website_url": "https://www.wedmegood.com/",
        "category": "wedding_publication",
        "industry": "weddings",
        "description": (
            "Wedding vendor directory covering gifting, decor, and event planners in India."
        ),
        "estimated_cost": None,
    },
    {
        "domain": "eventbrite.com",
        "website_url": "https://www.eventbrite.com/",
        "category": "event_planning",
        "industry": "events",
        "description": "Event organizer profiles, workshops, and brand showcase listings.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "indiamart.com",
        "website_url": "https://www.indiamart.com/",
        "category": "supplier_partnership",
        "industry": "gifting",
        "description": (
            "B2B supplier marketplace covering corporate gifting, hampers, and merchandise."
        ),
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "tradeindia.com",
        "website_url": "https://www.tradeindia.com/",
        "category": "supplier_partnership",
        "industry": "gifting",
        "description": "B2B supplier and corporate gifting directory in India.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "justdial.com",
        "website_url": "https://www.justdial.com/",
        "category": "local_citation",
        "industry": "gifting",
        "description": "Indian local business search and verified listing directory.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "sulekha.com",
        "website_url": "https://www.sulekha.com/",
        "category": "local_citation",
        "industry": "events",
        "description": "Local services, corporate event, and vendor listing platform.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "yourstory.com",
        "website_url": "https://yourstory.com/",
        "category": "industry_publication",
        "industry": "ecommerce",
        "description": "Startup, D2C brand, and gifting entrepreneurship editorial publication.",
        "estimated_cost": Decimal("0.00"),
    },
    {
        "domain": "dev.to",
        "website_url": "https://dev.to/",
        "category": "guest_post",
        "industry": "saas",
        "description": "Open technical publishing platform for engineering and product articles.",
        "estimated_cost": Decimal("0.00"),
    },
]


async def seed_curated_sources_if_needed(db: AsyncSession, *, force_upsert: bool = False) -> int:
    """Populate default curated sources in PostgreSQL without fabricating verification claims."""
    if not force_upsert:
        existing_count = (await db.execute(select(func.count(CuratedSource.id)))).scalar_one()
        if existing_count > 0:
            return 0

    inserted = 0
    for item in CURATED_SEED_SOURCES:
        existing = (
            await db.execute(select(CuratedSource).where(CuratedSource.domain == item["domain"]))
        ).scalar_one_or_none()
        if existing is None:
            db.add(
                CuratedSource(
                    domain=item["domain"],
                    website_url=item["website_url"],
                    category=item["category"],
                    industry=item["industry"],
                    submission_url=None,
                    description=item["description"],
                    submission_available=False,
                    verification_status="unverified",
                    estimated_cost=item["estimated_cost"],
                    automation_permitted=False,
                    is_active=True,
                )
            )
            inserted += 1
    if inserted > 0:
        await db.commit()
    return inserted
