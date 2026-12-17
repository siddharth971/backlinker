"""SQLAlchemy model definitions for all LinkPilot tables."""

from app.db.models.auth import AuthToken, AuthTokenType, RefreshToken, User
from app.db.models.automation import AutomationRule, AutomationRuleType, AutomationRun, JobStatus
from app.db.models.backlink import (
    Backlink,
    BacklinkHistory,
    BacklinkStatus,
    DiscoveryMethod,
    ReferringDomain,
)
from app.db.models.crawl import CrawledPage, CrawlJob, PageLink
from app.db.models.discovery_index import PublicSourceLink, PublicSourcePage
from app.db.models.opportunity import CuratedSource, Opportunity
from app.db.models.project import (
    Competitor,
    Project,
    ProjectVerification,
    VerificationMethod,
    VerificationStatus,
)
from app.db.models.reporting import Report, ReportFormat, ScoreSnapshot
from app.db.models.submission import (
    ApprovalRequest,
    ApprovalStatus,
    Submission,
    SubmissionMode,
    SubmissionStatus,
)
from app.db.models.tenant import (
    AuditLog,
    InvitationStatus,
    Organization,
    OrganizationInvitation,
    OrganizationMember,
    OrganizationRole,
)

__all__ = [
    "ApprovalRequest",
    "ApprovalStatus",
    "AuditLog",
    "AuthToken",
    "AuthTokenType",
    "AutomationRule",
    "AutomationRuleType",
    "AutomationRun",
    "Backlink",
    "BacklinkHistory",
    "BacklinkStatus",
    "Competitor",
    "CrawlJob",
    "CrawledPage",
    "CuratedSource",
    "DiscoveryMethod",
    "InvitationStatus",
    "JobStatus",
    "Opportunity",
    "Organization",
    "OrganizationInvitation",
    "OrganizationMember",
    "OrganizationRole",
    "PageLink",
    "Project",
    "ProjectVerification",
    "PublicSourceLink",
    "PublicSourcePage",
    "ReferringDomain",
    "RefreshToken",
    "Report",
    "ReportFormat",
    "ScoreSnapshot",
    "Submission",
    "SubmissionMode",
    "SubmissionStatus",
    "User",
    "VerificationMethod",
    "VerificationStatus",
]
