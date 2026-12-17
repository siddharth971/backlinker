from __future__ import annotations

from collections.abc import AsyncGenerator
from uuid import UUID

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import Session

from app.core.config import get_settings

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None

_SET_RLS_SQL = text(
    "SELECT "
    "set_config('app.current_organization_id', :org_id, true), "
    "set_config('app.current_user_id', :user_id, true), "
    "set_config('app.is_super_admin', :is_super_admin, true), "
    "set_config('app.invitation_token_hash', :invite_hash, true)"
)


@event.listens_for(Session, "after_begin")
def _apply_rls_on_transaction_begin(session: Session, _transaction, connection) -> None:
    """Re-apply session RLS context automatically whenever a new transaction begins."""
    ctx = session.info.get("rls_context")
    if ctx:
        connection.execute(_SET_RLS_SQL, ctx)


def get_async_engine() -> AsyncEngine:
    global _engine
    if _engine is None:
        settings = get_settings()
        _engine = create_async_engine(
            settings.database_url,
            pool_pre_ping=True,
            pool_size=settings.db_pool_size,
            max_overflow=settings.db_max_overflow,
        )
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_async_engine(),
            class_=AsyncSession,
            expire_on_commit=False,
            autoflush=False,
        )
    return _session_factory


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency yielding an async database session."""
    factory = get_session_factory()
    async with factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def apply_rls_context(
    session: AsyncSession,
    *,
    organization_id: UUID | str | None = None,
    user_id: UUID | str | None = None,
    is_super_admin: bool = False,
    invitation_token_hash: str | None = None,
) -> None:
    """Bind transaction-local PostgreSQL RLS context variables using set_config(..., true)."""
    ctx = {
        "org_id": str(organization_id) if organization_id else "",
        "user_id": str(user_id) if user_id else "",
        "is_super_admin": "true" if is_super_admin else "false",
        "invite_hash": invitation_token_hash or "",
    }
    session.sync_session.info["rls_context"] = ctx
    await session.execute(_SET_RLS_SQL, ctx)


async def dispose_engine() -> None:
    global _engine, _session_factory
    if _engine is not None:
        await _engine.dispose()
        _engine = None
        _session_factory = None
