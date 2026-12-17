export interface ProjectSummary {
  id: string;
  name: string;
  domain: string;
  createdAt: string;
  totalBacklinks: number;
  avgHealthScore: number | null;
  statusCounts: Record<string, number>;
  latestAudit: {
    id: string;
    status: string;
    totalCount: number;
    checkedCount: number;
    liveCount: number;
    issueCount: number;
    startedAt: string;
    completedAt: string | null;
  } | null;
}

export interface BacklinkItem {
  id: string;
  projectId: string;
  sourceUrl: string;
  targetUrl: string;
  sourceDomain: string;
  expectedAnchor: string | null;
  domainRating: number | null;
  notes: string | null;
  status: string;
  sourceHttpStatus: number | null;
  targetHttpStatus: number | null;
  finalTargetUrl: string | null;
  relType: string | null;
  foundAnchor: string | null;
  contextSnippet: string | null;
  healthScore: number | null;
  issueSummary: string | null;
  suggestedAction: string | null;
  suggestedRedirectTarget: string | null;
  outreachSubject: string | null;
  outreachDraft: string | null;
  lastCheckedAt: string | null;
  responseTimeMs: number | null;
  errorMessage: string | null;
  createdAt: string;
}

export interface ProjectDetailResponse {
  project: {
    id: string;
    name: string;
    domain: string;
    createdAt: string;
    auditRuns: Array<{
      id: string;
      status: string;
      totalCount: number;
      checkedCount: number;
      liveCount: number;
      issueCount: number;
      startedAt: string;
      completedAt: string | null;
    }>;
  };
  backlinks: BacklinkItem[];
  summary: {
    total: number;
    avgHealthScore: number | null;
    statusCounts: Record<string, number>;
    relCounts: Record<string, number>;
    topAnchors: Array<{ anchor: string; count: number }>;
  };
}
