from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import OrgContext, require_org_roles, require_super_admin
from app.db.models.auth import User
from app.db.models.tenant import AuditLog, OrganizationRole
from app.db.session import get_db
from app.schemas.common import PaginatedResponse

router = APIRouter(prefix="/admin", tags=["Administration"])


class AuditLogResponse(BaseModel):
    id: UUID
    organization_id: UUID | None
    project_id: UUID | None
    actor_user_id: UUID | None
    action: str
    resource_type: str
    resource_id: UUID | None
    ip_address: str | None
    details_json: dict[str, Any]
    created_at: datetime


@router.get("/audit-logs", response_model=PaginatedResponse[AuditLogResponse])
async def list_org_audit_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    action: str | None = Query(default=None),
    ctx: OrgContext = Depends(
        require_org_roles(
            OrganizationRole.ORGANIZATION_OWNER,
            OrganizationRole.ORGANIZATION_ADMIN,
        )
    ),
    db: AsyncSession = Depends(get_db),
) -> PaginatedResponse[AuditLogResponse]:
    filters = [AuditLog.organization_id == ctx.organization.id]
    if action:
        filters.append(AuditLog.action.ilike(f"%{action.strip()}%"))

    total = (await db.execute(select(func.count(AuditLog.id)).where(*filters))).scalar_one()
    rows = (
        (
            await db.execute(
                select(AuditLog)
                .where(*filters)
                .order_by(desc(AuditLog.created_at))
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return PaginatedResponse.create(
        items=[
            AuditLogResponse(
                id=row.id,
                organization_id=row.organization_id,
                project_id=row.project_id,
                actor_user_id=row.actor_user_id,
                action=row.action,
                resource_type=row.resource_type,
                resource_id=row.resource_id,
                ip_address=row.ip_address,
                details_json=row.details_json,
                created_at=row.created_at,
            )
            for row in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/system-status")
async def super_admin_system_status(
    _: User = Depends(require_super_admin),
) -> dict[str, str]:
    return {"status": "ok", "scope": "super_admin"}
