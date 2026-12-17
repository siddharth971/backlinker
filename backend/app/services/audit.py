from __future__ import annotations

from uuid import UUID

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models.tenant import AuditLog


async def record_audit_log(
    db: AsyncSession,
    *,
    action: str,
    resource_type: str,
    resource_id: UUID | None = None,
    organization_id: UUID | None = None,
    project_id: UUID | None = None,
    actor_user_id: UUID | None = None,
    request: Request | None = None,
    details: dict | None = None,
) -> AuditLog:
    """Append an immutable audit log entry inside the active database transaction."""
    ip_address = request.client.host if request and request.client else None
    user_agent = request.headers.get("user-agent") if request else None
    entry = AuditLog(
        organization_id=organization_id,
        project_id=project_id,
        actor_user_id=actor_user_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        ip_address=ip_address,
        user_agent=user_agent[:512] if user_agent else None,
        details_json=details or {},
    )
    db.add(entry)
    return entry
