export type OrganizationRole =
  | "super_admin"
  | "organization_owner"
  | "organization_admin"
  | "seo_manager"
  | "contributor"
  | "viewer";

export interface MembershipSummary {
  organization_id: string;
  organization_name: string;
  organization_slug: string;
  role: OrganizationRole;
}

export interface AuthUser {
  id: string;
  email: string;
  full_name: string;
  is_active: boolean;
  is_verified: boolean;
  is_super_admin: boolean;
  last_login_at: string | null;
  created_at: string;
  memberships: MembershipSummary[];
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: AuthUser;
}

export interface RegisterResponse {
  user: AuthUser;
  verification_required: boolean;
  message: string;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  plan_tier: string;
  settings_json: Record<string, unknown>;
  role: OrganizationRole | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: OrganizationRole;
  is_verified: boolean;
  created_at: string;
}

export interface OrganizationInvitation {
  id: string;
  organization_id: string;
  email: string;
  role: OrganizationRole;
  status: string;
  expires_at: string;
  created_at: string;
}

export interface VerificationChallenge {
  id: string;
  method: "dns_txt" | "html_file" | "html_meta";
  token: string;
  expected_target: string;
  status: "pending" | "verified" | "failed";
  instructions: string;
  failure_reason: string | null;
  last_checked_at: string | null;
  verified_at: string | null;
}

export interface Competitor {
  id: string;
  project_id: string;
  domain: string;
  name: string | null;
  status: string;
  metadata_json: Record<string, unknown>;
  last_crawled_at: string | null;
  created_at: string;
}

export interface Project {
  id: string;
  organization_id: string;
  name: string;
  domain: string;
  normalized_root_url: string;
  industry: string;
  business_info_json: Record<string, unknown>;
  target_keywords_json: string[];
  verification_status: "pending" | "verified" | "failed";
  monitoring_paused: boolean;
  crawl_config_json: Record<string, unknown>;
  last_crawled_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectDetail extends Project {
  verifications: VerificationChallenge[];
  competitors: Competitor[];
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

export interface AuditLogItem {
  id: string;
  organization_id: string | null;
  project_id: string | null;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  ip_address: string | null;
  details_json: Record<string, unknown>;
  created_at: string;
}

export interface CrawlJob {
  id: string;
  organization_id: string;
  project_id: string;
  job_type: string;
  status: string;
  celery_task_id: string | null;
  pages_queued: number;
  pages_crawled: number;
  issues_found: number;
  config_json: Record<string, unknown>;
  summary_json: Record<string, unknown>;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface CrawledPageSummary {
  id: string;
  crawl_job_id: string;
  url: string;
  canonical_url: string | null;
  http_status: number | null;
  title: string | null;
  meta_description: string | null;
  h1: string | null;
  robots_directive: string | null;
  word_count: number;
  crawl_depth: number;
  issues_json: { type: string; severity: string; message: string }[];
  crawled_at: string | null;
}

export interface PageLinkItem {
  id: string;
  source_url: string;
  target_url: string;
  target_domain: string;
  is_internal: boolean;
  anchor_text: string | null;
  rel_attributes: string | null;
  is_nofollow: boolean;
  is_sponsored: boolean;
  is_ugc: boolean;
  target_http_status: number | null;
  is_broken: boolean;
}

export interface CrawledPageDetail extends CrawledPageSummary {
  redirect_chain_json: string[];
  h2_list_json: string[];
  images_missing_alt_json: string[];
  structured_data_json: Record<string, unknown>[];
  metadata_json: Record<string, unknown>;
  links: PageLinkItem[];
}

export interface AuditSummary {
  project_id: string;
  latest_crawl_job_id: string | null;
  last_crawled_at: string | null;
  total_pages_crawled: number;
  healthy_pages_count: number;
  error_pages_count: number;
  total_issues: number;
  issue_counts_by_type: Record<string, number>;
  site_issues: { type: string; severity: string; message: string }[];
  seo_health_score: number | null;
  broken_internal_links: number;
  broken_external_links: number;
}

export interface AuditIssueRow {
  page_id: string | null;
  url: string;
  issue_type: string;
  severity: string;
  message: string;
}

export interface InternalGraphResponse {
  crawl_job_id: string | null;
  node_count: number;
  edge_count: number;
  orphan_pages_count: number;
  orphan_pages: string[];
  top_linked_pages: {
    url: string;
    in_degree: number;
    out_degree: number;
    depth: number;
  }[];
}

export interface ScoreFactor {
  name: string;
  weight: number;
  score: number | null;
  status: "known" | "unknown";
  explanation: string;
}

export interface ScoreBreakdown {
  score: number | null;
  known_weight_ratio: number;
  unknown_factors: string[];
  factors: ScoreFactor[];
}

export interface BacklinkItem {
  id: string;
  organization_id: string;
  project_id: string;
  referring_domain_id: string | null;
  source_domain: string;
  source_url: string;
  target_url: string;
  canonical_source_url: string;
  canonical_target_url: string;
  anchor_text: string | null;
  is_follow: boolean | null;
  is_sponsored: boolean;
  is_ugc: boolean;
  link_placement: string;
  discovery_method: string;
  status: string;
  source_http_status: number | null;
  target_http_status: number | null;
  redirect_destination: string | null;
  source_relevance: number | null;
  quality_score: number | null;
  score_breakdown_json: ScoreBreakdown | Record<string, unknown>;
  discovered_at: string | null;
  verified_at: string | null;
  last_checked_at: string | null;
  created_at: string;
}

export interface BacklinkHistoryItem {
  id: string;
  backlink_id: string | null;
  event_type: string;
  status: string;
  source_http_status: number | null;
  target_http_status: number | null;
  anchor_text: string | null;
  is_follow: boolean | null;
  is_sponsored: boolean;
  is_ugc: boolean;
  redirect_destination: string | null;
  canonical_url: string | null;
  diff_json: Record<string, unknown>;
  checked_at: string;
  created_at: string;
}

export interface ReferringDomainItem {
  id: string;
  project_id: string;
  domain: string;
  live_links_count: number;
  broken_links_count: number;
  relevance_score: number | null;
  verification_coverage: string;
  first_seen_at: string | null;
  last_seen_at: string | null;
}

export interface DiscoveryCoverage {
  project_id: string;
  shared_public_pages_indexed: number;
  shared_public_links_indexed: number;
  last_shared_index_crawl_at: string | null;
  project_backlinks_total: number;
  project_last_checked_at: string | null;
  coverage_disclaimer: string;
}

export interface DiscoveryRunResponse {
  shared_index_pages_checked: number;
  shared_index_pages_reused: number;
  new_backlinks_discovered: number;
  existing_backlinks_updated: number;
  opportunities_discovered: number;
  competitor_gap_domains: string[];
  crawled_domains: string[];
  coverage_note: string;
}

export interface OpportunityItem {
  id: string;
  organization_id: string;
  project_id: string;
  curated_source_id: string | null;
  domain: string;
  website_url: string;
  category: string;
  industry: string;
  submission_url: string | null;
  description: string | null;
  relevance_score: number | null;
  opportunity_score: number | null;
  score_breakdown_json: ScoreBreakdown | Record<string, unknown>;
  submission_available: boolean;
  verification_status: string;
  estimated_cost: string | number | null;
  discovery_source: string;
  metadata_json: Record<string, unknown>;
  last_checked_at: string | null;
  created_at: string;
}

export interface CuratedSourceItem {
  id: string;
  domain: string;
  website_url: string;
  category: string;
  industry: string;
  submission_url: string | null;
  description: string | null;
  submission_available: boolean;
  verification_status: string;
  estimated_cost: string | number | null;
  cost_currency: string;
  automation_permitted: boolean;
  is_active: boolean;
  last_checked_at: string | null;
  created_at: string;
}

export interface CompetitorComparisonItem {
  competitor_id: string;
  domain: string;
  name: string | null;
  last_crawled_at: string | null;
  observed_referring_domains_count: number;
  shared_referring_domains_count: number;
  unique_gap_domains_count: number;
  outbound_domains_linked_count: number;
  shared_domains: string[];
  unique_gap_domains: string[];
}

export interface CompetitorComparisonResponse {
  project_domain: string;
  project_referring_domains_count: number;
  competitors: CompetitorComparisonItem[];
  gap_opportunities: {
    source_domain: string;
    links_to_competitors: string[];
    competitors_count: number;
  }[];
  data_coverage_note: string;
}

export interface ScoreSnapshot {
  id: string;
  project_id: string;
  seo_health_score: number | null;
  backlink_profile_score: number | null;
  avg_backlink_quality_score: number | null;
  avg_opportunity_score: number | null;
  total_backlinks: number;
  live_backlinks: number;
  broken_backlinks: number;
  lost_backlinks: number;
  referring_domains_count: number;
  breakdown_json: ScoreBreakdown | Record<string, unknown>;
  unknown_factors_json: string[];
  calculated_at: string;
}

export interface ScoringOverview {
  latest_snapshot: ScoreSnapshot | null;
  available_opportunities_count: number;
  distributions: {
    anchor_distribution: { label: string; count: number }[];
    follow_distribution: { label: string; count: number }[];
    status_distribution: { label: string; count: number }[];
    growth_series: {
      date: string;
      new_links: number;
      lost_or_broken: number;
      net_live: number;
    }[];
  };
  disclaimer: string;
}
