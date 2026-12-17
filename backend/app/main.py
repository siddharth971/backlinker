from __future__ import annotations

from contextlib import asynccontextmanager
from uuid import uuid4

import redis.asyncio as aioredis
from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.api.v1.router import api_router
from app.core.config import get_settings
from app.core.exceptions import register_exception_handlers
from app.core.logging import configure_logging, get_logger
from app.db.session import dispose_engine, get_session_factory

settings = get_settings()
configure_logging(settings.debug)
logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.validate_production_safety()
    settings.storage_dir.mkdir(parents=True, exist_ok=True)
    logger.info("linkpilot_api_starting", env=settings.app_env)
    yield
    await dispose_engine()
    logger.info("linkpilot_api_stopped")


app = FastAPI(
    title="LinkPilot API",
    description="Autonomous Backlink & SEO Intelligence Platform REST API",
    version="0.1.0",
    openapi_url=f"{settings.api_v1_prefix}/openapi.json",
    docs_url=f"{settings.api_v1_prefix}/docs",
    redoc_url=f"{settings.api_v1_prefix}/redoc",
    lifespan=lifespan,
)

register_exception_handlers(app)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Request-Id"],
)


@app.middleware("http")
async def attach_request_context(request: Request, call_next):
    request_id = request.headers.get("X-Request-Id") or str(uuid4())
    request.state.request_id = request_id
    response = await call_next(request)
    response.headers["X-Request-Id"] = request_id
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    return response


@app.get("/health", tags=["Health"])
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "linkpilot-api"}


@app.get("/ready", tags=["Health"])
async def readiness() -> JSONResponse:
    checks: dict[str, str] = {"database": "error", "redis": "error"}
    try:
        async with get_session_factory()() as session:
            await session.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except (SQLAlchemyError, OSError) as exc:
        logger.warning("readiness_db_failed", error=str(exc))

    try:
        redis_client = aioredis.from_url(settings.redis_url, socket_connect_timeout=2.0)
        await redis_client.ping()
        await redis_client.aclose()
        checks["redis"] = "ok"
    except (aioredis.RedisError, OSError) as exc:
        logger.warning("readiness_redis_failed", error=str(exc))

    all_ok = all(val == "ok" for val in checks.values())
    return JSONResponse(
        status_code=status.HTTP_200_OK if all_ok else status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"status": "ready" if all_ok else "degraded", "checks": checks},
    )


app.include_router(api_router, prefix=settings.api_v1_prefix)
