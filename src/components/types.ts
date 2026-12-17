export type {
  AnchorHealthSummary,
  PipelineSummary,
} from "@/lib/improvement-engine";
export type {
  BrokenOutboundLink,
  InternalBooster,
  LinkIssue,
  LinkProspect,
  OutreachPitch,
} from "@/lib/link-improver";

export interface ImprovementTaskItem {
  id: string;
  projectId: string;
  taskKey: string;
  category: string;
  priority: string;
  impactScore: number;
  title: string;
  description: string;
  targetUrl: string | null;
  sourceUrl: string | null;
  actionLabel: string | null;
  actionPayload: string | null;
  status: string;
  updatedAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  domain: string;
  autopilotEnabled: boolean;
  autopilotIntervalMinutes: number;
  autopilotStatus: string;
  autopilotMessage: string | null;
  nextRunAt: string | null;
  createdAt: string;
  totalBacklinks: number;
  totalSitePages?: number;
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

export interface AutopilotLogItem {
  id: string;
  projectId: string;
  stage: string;
  message: string;
  createdAt: string;
}

export interface SitePageItem {
  id: string;
  projectId: string;
  url: string;
  sitemapSource: string | null;
  httpStatus: number | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  headingsJson: string | null;
  keywordsJson: string | null;
  contentSummary: string | null;
  wordCount: number | null;
  internalLinksCount: number | null;
  externalLinksCount: number | null;
  linkableAngle: string | null;
  lastCrawledAt: string | null;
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

export interface LinkOptimizationItem {
  id: string;
  projectId: string;
  targetUrl: string;
  httpStatus: number | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  robotsDirective: string | null;
  hasSchemaOrg: boolean;
  wordCount: number;
  linkabilityScore: number;
  issuesJson: string;
  internalBoostersJson: string;
  brokenOutboundJson: string;
  outreachPitchesJson: string;
  prospectsJson: string;
  prospectQueriesJson: string;
  updatedAt: string;
}

export interface ProjectDetailResponse {
  project: {
    id: string;
    name: string;
    domain: string;
    sitemapUrl: string | null;
    lastDiscoveredAt: string | null;
    autopilotEnabled: boolean;
    autopilotIntervalMinutes: number;
    autopilotStatus: string;
    autopilotMessage: string | null;
    nextRunAt: string | null;
    pipelineSummaryJson: string | null;
    anchorHealthJson: string | null;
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
  sitePages: SitePageItem[];
  autopilotLogs: AutopilotLogItem[];
  linkOptimizations: LinkOptimizationItem[];
  improvementTasks: ImprovementTaskItem[];
  summary: {
    total: number;
    sitePagesCount: number;
    avgHealthScore: number | null;
    statusCounts: Record<string, number>;
    relCounts: Record<string, number>;
    topAnchors: Array<{ anchor: string; count: number }>;
  };
}

export interface DiscoveryReportSummary {
  sitemapUrl: string | null;
  pagesExplored: number;
  backlinksFound: number;
  newBacklinksImported: number;
  sourceStats: Array<{ source: string; count: number; ok: boolean }>;
}
