from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel, EmailStr, Field

from app.db.models.tenant import OrganizationRole


class OrganizationCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    slug: str | None = Field(default=None, min_length=2, max_length=120, pattern=r"^[a-z0-9-]+$")


class OrganizationUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=200)
    settings_json: dict[str, Any] | None = None


class OrganizationResponse(BaseModel):
    id: UUID
    name: str
    slug: str
    plan_tier: str
    settings_json: dict[str, Any]
    role: str | None = None
    created_at: datetime
    updated_at: datetime


class OrganizationMemberResponse(BaseModel):
    id: UUID
    user_id: UUID
    email: EmailStr
    full_name: str
    role: str
    is_verified: bool
    created_at: datetime


class OrganizationInviteRequest(BaseModel):
    email: EmailStr
    role: OrganizationRole = OrganizationRole.VIEWER


class OrganizationInvitationResponse(BaseModel):
    id: UUID
    organization_id: UUID
    email: EmailStr
    role: str
    status: str
    expires_at: datetime
    created_at: datetime


class MemberRoleUpdateRequest(BaseModel):
    role: OrganizationRole
