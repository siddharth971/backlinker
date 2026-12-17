from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import (
    admin,
    audit,
    auth,
    backlinks,
    competitors,
    crawl,
    discovery,
    monitoring,
    opportunities,
    organizations,
    projects,
    scoring,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(organizations.router)
api_router.include_router(projects.router)
api_router.include_router(crawl.router)
api_router.include_router(audit.router)
api_router.include_router(backlinks.router)
api_router.include_router(discovery.router)
api_router.include_router(opportunities.router)
api_router.include_router(monitoring.router)
api_router.include_router(scoring.router)
api_router.include_router(competitors.router)
api_router.include_router(admin.router)
