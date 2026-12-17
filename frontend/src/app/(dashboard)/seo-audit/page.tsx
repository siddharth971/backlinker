"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  Play,
  RefreshCw,
  SearchCheck,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  AuditIssueRow,
  AuditSummary,
  CrawledPageDetail,
  CrawledPageSummary,
  CrawlJob,
  InternalGraphResponse,
  PaginatedResponse,
  Project,
} from "@/lib/types";
import { useAuth } from "@/components/providers/AppProviders";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function SeoAuditPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [maxPagesOverride, setMaxPagesOverride] = useState<string>("50");
  const [issueSeverity, setIssueSeverity] = useState<string>("");
  const [pageSearch, setPageSearch] = useState<string>("");
  const [inspectedPageId, setInspectedPageId] = useState<string | null>(null);
  const [crawlError, setCrawlError] = useState<string | null>(null);
  const hadActiveJobRef = React.useRef<boolean>(false);

  const canCrawl =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "seo-audit"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const projects = projectsQuery.data?.items ?? [];
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";
  const activeProject = projects.find((p) => p.id === effectiveProjectId);

  const jobsQuery = useQuery({
    queryKey: ["crawl-jobs", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      const hasActive = items.some(
        (j) => j.status === "queued" || j.status === "running"
      );
      if (hadActiveJobRef.current && !hasActive) {
        void queryClient.invalidateQueries({
          queryKey: ["audit-summary", activeOrganizationId, effectiveProjectId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["audit-issues", activeOrganizationId, effectiveProjectId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["crawled-pages", activeOrganizationId, effectiveProjectId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["internal-graph", activeOrganizationId, effectiveProjectId],
        });
      }
      hadActiveJobRef.current = hasActive;
      return hasActive ? 3000 : false;
    },
    queryFn: () =>
      apiFetch<PaginatedResponse<CrawlJob>>(
        `/crawl/projects/${effectiveProjectId}/jobs?page=1&page_size=10`
      ),
  });

  const summaryQuery = useQuery({
    queryKey: ["audit-summary", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<AuditSummary>(`/audit/projects/${effectiveProjectId}/summary`),
  });

  const issuesQuery = useQuery({
    queryKey: [
      "audit-issues",
      activeOrganizationId,
      effectiveProjectId,
      issueSeverity,
    ],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => {
      const params = new URLSearchParams({ page: "1", page_size: "50" });
      if (issueSeverity) params.set("severity", issueSeverity);
      return apiFetch<PaginatedResponse<AuditIssueRow>>(
        `/audit/projects/${effectiveProjectId}/issues?${params.toString()}`
      );
    },
  });

  const pagesQuery = useQuery({
    queryKey: [
      "crawled-pages",
      activeOrganizationId,
      effectiveProjectId,
      pageSearch,
    ],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => {
      const params = new URLSearchParams({ page: "1", page_size: "50" });
      if (pageSearch.trim()) params.set("search", pageSearch.trim());
      return apiFetch<PaginatedResponse<CrawledPageSummary>>(
        `/crawl/projects/${effectiveProjectId}/pages?${params.toString()}`
      );
    },
  });

  const graphQuery = useQuery({
    queryKey: ["internal-graph", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<InternalGraphResponse>(
        `/audit/projects/${effectiveProjectId}/internal-graph`
      ),
  });

  const pageDetailQuery = useQuery({
    queryKey: [
      "crawled-page-detail",
      activeOrganizationId,
      effectiveProjectId,
      inspectedPageId,
    ],
    enabled: Boolean(
      activeOrganizationId && effectiveProjectId && inspectedPageId
    ),
    queryFn: () =>
      apiFetch<CrawledPageDetail>(
        `/crawl/projects/${effectiveProjectId}/pages/${inspectedPageId}`
      ),
  });

  const startCrawlMutation = useMutation({
    mutationFn: () => {
      const payload =
        maxPagesOverride === "default"
          ? {}
          : { max_pages: Number(maxPagesOverride), delay_seconds: 0.5 };
      return apiFetch<CrawlJob>(`/crawl/projects/${effectiveProjectId}/jobs`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setCrawlError(null);
      hadActiveJobRef.current = true;
      queryClient.invalidateQueries({
        queryKey: ["crawl-jobs", activeOrganizationId, effectiveProjectId],
      });
    },
    onError: (err) => {
      setCrawlError(
        err instanceof ApiError ? err.message : "Unable to start crawl."
      );
    },
  });

  const cancelCrawlMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiFetch<CrawlJob>(`/crawl/jobs/${jobId}/cancel`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["crawl-jobs", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const summary = summaryQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">SEO Audit</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            SSRF-safe crawler, robots.txt & sitemap parser, technical SEO issue detector, and internal link graph.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select Project"
            value={effectiveProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="h-9 rounded-lg border border-input bg-card px-3 text-sm font-medium"
          >
            {projects.length === 0 ? (
              <option value="">No projects available</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.domain})
                </option>
              ))
            )}
          </select>

          {canCrawl && activeProject && (
            <>
              <select
                aria-label="Crawl page limit"
                value={maxPagesOverride}
                onChange={(e) => setMaxPagesOverride(e.target.value)}
                className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="25">Up to 25 pages</option>
                <option value="50">Up to 50 pages</option>
                <option value="100">Up to 100 pages</option>
                <option value="250">Up to 250 pages</option>
                <option value="default">Project Default</option>
              </select>
              <Button
                onClick={() => startCrawlMutation.mutate()}
                disabled={
                  startCrawlMutation.isPending ||
                  activeProject.verification_status !== "verified"
                }
              >
                <Play className="h-4 w-4" />
                {startCrawlMutation.isPending
                  ? "Queuing..."
                  : "Start SEO Crawl"}
              </Button>
            </>
          )}
        </div>
      </div>

      {activeProject && activeProject.verification_status !== "verified" && (
        <Card className="border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4 text-sm">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600" />
              <span>
                Domain ownership for <strong>{activeProject.domain}</strong> must
                be verified before running a full site crawl.
              </span>
            </div>
            <Button asChild size="sm" variant="outline">
              <Link href={`/websites/${activeProject.id}`}>Verify Domain</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {crawlError && (
        <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{crawlError}</span>
        </div>
      )}

      {!effectiveProjectId ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Create and verify a website project first to run technical SEO crawls.
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>SEO Health Score</CardDescription>
                <CardTitle className="text-2xl">
                  {summary?.seo_health_score !== null &&
                  summary?.seo_health_score !== undefined
                    ? `${summary.seo_health_score}/100`
                    : "Unknown"}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {summary?.last_crawled_at
                  ? `Last crawled ${new Date(summary.last_crawled_at).toLocaleString()}`
                  : "No completed crawl yet"}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Pages Crawled</CardDescription>
                <CardTitle className="text-2xl">
                  {summary?.total_pages_crawled ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {summary?.healthy_pages_count ?? 0} healthy /{" "}
                {summary?.error_pages_count ?? 0} errors
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Technical Issues</CardDescription>
                <CardTitle className="text-2xl">
                  {summary?.total_issues ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Site & page level findings
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Broken Links</CardDescription>
                <CardTitle className="text-2xl">
                  {(summary?.broken_internal_links ?? 0) +
                    (summary?.broken_external_links ?? 0)}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {summary?.broken_internal_links ?? 0} internal /{" "}
                {summary?.broken_external_links ?? 0} external
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Orphan Pages</CardDescription>
                <CardTitle className="text-2xl">
                  {graphQuery.data?.orphan_pages_count ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {graphQuery.data?.node_count ?? 0} nodes /{" "}
                {graphQuery.data?.edge_count ?? 0} edges
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <SearchCheck className="h-4 w-4 text-ring" />
                  <CardTitle>Crawl Jobs</CardTitle>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    queryClient.invalidateQueries({
                      queryKey: [
                        "crawl-jobs",
                        activeOrganizationId,
                        effectiveProjectId,
                      ],
                    });
                    queryClient.invalidateQueries({
                      queryKey: [
                        "audit-summary",
                        activeOrganizationId,
                        effectiveProjectId,
                      ],
                    });
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {jobsQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : (jobsQuery.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No crawl jobs executed for this project yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-border uppercase text-muted-foreground">
                        <th className="py-2 pr-4 font-medium">Status</th>
                        <th className="py-2 pr-4 font-medium">Pages</th>
                        <th className="py-2 pr-4 font-medium">Issues</th>
                        <th className="py-2 pr-4 font-medium">Started</th>
                        <th className="py-2 pr-4 font-medium">Completed</th>
                        <th className="py-2 text-right font-medium">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {jobsQuery.data!.items.map((job) => (
                        <tr key={job.id}>
                          <td className="py-2.5 pr-4">
                            <Badge
                              variant={
                                job.status === "completed"
                                  ? "success"
                                  : job.status === "failed"
                                  ? "destructive"
                                  : "warning"
                              }
                            >
                              {job.status}
                            </Badge>
                          </td>
                          <td className="py-2.5 pr-4">
                            <div>
                              {job.pages_crawled}
                              {job.pages_queued > 0
                                ? ` / ${job.pages_queued}`
                                : ""}
                            </div>
                            {job.error_message && (
                              <div className="max-w-xs truncate text-[11px] text-destructive">
                                {job.error_message}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 pr-4">{job.issues_found}</td>
                          <td className="py-2.5 pr-4 text-muted-foreground">
                            {job.started_at
                              ? new Date(job.started_at).toLocaleString()
                              : "-"}
                          </td>
                          <td className="py-2.5 pr-4 text-muted-foreground">
                            {job.completed_at
                              ? new Date(job.completed_at).toLocaleString()
                              : "-"}
                          </td>
                          <td className="py-2.5 text-right">
                            {(job.status === "queued" ||
                              job.status === "running") &&
                              canCrawl && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    cancelCrawlMutation.mutate(job.id)
                                  }
                                >
                                  <XCircle className="h-3.5 w-3.5 text-destructive" />
                                  Cancel
                                </Button>
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Tabs defaultValue="issues">
            <TabsList>
              <TabsTrigger value="issues">Technical Issues</TabsTrigger>
              <TabsTrigger value="pages">Crawled Pages</TabsTrigger>
              <TabsTrigger value="graph">Internal Link Graph</TabsTrigger>
            </TabsList>

            <TabsContent value="issues">
              <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Detected SEO Issues</CardTitle>
                    <CardDescription>
                      Missing/duplicate tags, broken links, redirect chains, and robots/sitemap alerts
                    </CardDescription>
                  </div>
                  <select
                    aria-label="Filter issues by severity"
                    value={issueSeverity}
                    onChange={(e) => setIssueSeverity(e.target.value)}
                    className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
                  >
                    <option value="">All Severities</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </CardHeader>
                <CardContent>
                  {(issuesQuery.data?.items.length ?? 0) === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No technical SEO issues found in the latest crawl.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                            <th className="py-2 pr-4 font-medium">Severity</th>
                            <th className="py-2 pr-4 font-medium">Type</th>
                            <th className="py-2 pr-4 font-medium">URL</th>
                            <th className="py-2 font-medium">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {issuesQuery.data!.items.map((iss, idx) => (
                            <tr key={`${iss.url}-${iss.issue_type}-${idx}`}>
                              <td className="py-2.5 pr-4">
                                <Badge
                                  variant={
                                    iss.severity === "high"
                                      ? "destructive"
                                      : iss.severity === "medium"
                                      ? "warning"
                                      : "secondary"
                                  }
                                >
                                  {iss.severity}
                                </Badge>
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-xs">
                                {iss.issue_type}
                              </td>
                              <td className="max-w-xs truncate py-2.5 pr-4 font-mono text-xs">
                                {iss.url}
                              </td>
                              <td className="py-2.5 text-xs text-muted-foreground">
                                {iss.message}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="pages">
              <Card>
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Crawled Pages</CardTitle>
                    <CardDescription>
                      Click Inspect to view extracted headings, canonical tags, and outbound links
                    </CardDescription>
                  </div>
                  <Input
                    value={pageSearch}
                    onChange={(e) => setPageSearch(e.target.value)}
                    placeholder="Filter URL..."
                    className="w-56"
                  />
                </CardHeader>
                <CardContent>
                  {(pagesQuery.data?.items.length ?? 0) === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No crawled pages stored yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                            <th className="py-2 pr-4 font-medium">URL</th>
                            <th className="py-2 pr-4 font-medium">HTTP</th>
                            <th className="py-2 pr-4 font-medium">Title</th>
                            <th className="py-2 pr-4 font-medium">Words</th>
                            <th className="py-2 pr-4 font-medium">Issues</th>
                            <th className="py-2 text-right font-medium">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {pagesQuery.data!.items.map((p) => (
                            <tr key={p.id}>
                              <td className="max-w-xs truncate py-2.5 pr-4 font-mono text-xs">
                                {p.url}
                              </td>
                              <td className="py-2.5 pr-4">
                                <Badge
                                  variant={
                                    p.http_status && p.http_status < 400
                                      ? "success"
                                      : "destructive"
                                  }
                                >
                                  {p.http_status ?? "ERR"}
                                </Badge>
                              </td>
                              <td className="max-w-xs truncate py-2.5 pr-4 text-xs">
                                {p.title || "(missing)"}
                              </td>
                              <td className="py-2.5 pr-4 text-xs">
                                {p.word_count}
                              </td>
                              <td className="py-2.5 pr-4 text-xs">
                                {p.issues_json.length}
                              </td>
                              <td className="py-2.5 text-right">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setInspectedPageId(p.id)}
                                >
                                  Inspect
                                  <ExternalLink className="h-3 w-3" />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="graph">
              <Card>
                <CardHeader>
                  <CardTitle>NetworkX Internal Link Graph</CardTitle>
                  <CardDescription>
                    Most linked internal pages and orphan URLs missing inbound internal links
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {(graphQuery.data?.top_linked_pages.length ?? 0) === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No internal graph built yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border uppercase text-muted-foreground">
                            <th className="py-2 pr-4 font-medium">Page URL</th>
                            <th className="py-2 pr-4 font-medium">In-Degree</th>
                            <th className="py-2 pr-4 font-medium">Out-Degree</th>
                            <th className="py-2 font-medium">Crawl Depth</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {graphQuery.data!.top_linked_pages.map((node) => (
                            <tr key={node.url}>
                              <td className="py-2 pr-4 font-mono">{node.url}</td>
                              <td className="py-2 pr-4">{node.in_degree}</td>
                              <td className="py-2 pr-4">{node.out_degree}</td>
                              <td className="py-2">{node.depth}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          <Dialog
            open={Boolean(inspectedPageId)}
            onOpenChange={(open) => !open && setInspectedPageId(null)}
          >
            <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Crawled Page Inspector</DialogTitle>
                <DialogDescription className="font-mono text-xs">
                  {pageDetailQuery.data?.url}
                </DialogDescription>
              </DialogHeader>
              {pageDetailQuery.isLoading ? (
                <Skeleton className="h-40 w-full" />
              ) : pageDetailQuery.data ? (
                <div className="mt-3 space-y-4 text-sm">
                  <div className="grid gap-2 rounded-lg border border-border p-3 text-xs">
                    <p>
                      <strong>Title:</strong>{" "}
                      {pageDetailQuery.data.title || "(missing)"}
                    </p>
                    <p>
                      <strong>Meta Description:</strong>{" "}
                      {pageDetailQuery.data.meta_description || "(missing)"}
                    </p>
                    <p>
                      <strong>H1:</strong>{" "}
                      {pageDetailQuery.data.h1 || "(missing)"}
                    </p>
                    <p>
                      <strong>Canonical:</strong>{" "}
                      {pageDetailQuery.data.canonical_url || "(missing)"}
                    </p>
                    <p>
                      <strong>Robots:</strong>{" "}
                      {pageDetailQuery.data.robots_directive || "none"}
                    </p>
                    <p>
                      <strong>Images Missing Alt:</strong>{" "}
                      {pageDetailQuery.data.images_missing_alt_json.length}
                    </p>
                  </div>

                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
                      Extracted Links ({pageDetailQuery.data.links.length})
                    </p>
                    <div className="max-h-60 overflow-y-auto rounded-lg border border-border">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/50">
                            <th className="p-2">Target URL</th>
                            <th className="p-2">Anchor</th>
                            <th className="p-2">Type</th>
                            <th className="p-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {pageDetailQuery.data.links.map((lnk) => (
                            <tr key={lnk.id}>
                              <td className="max-w-xs truncate p-2 font-mono">
                                {lnk.target_url}
                              </td>
                              <td className="p-2">
                                {lnk.anchor_text || "(empty)"}
                              </td>
                              <td className="p-2">
                                {lnk.is_internal ? "Internal" : "External"}
                                {lnk.is_nofollow ? " (nofollow)" : ""}
                              </td>
                              <td className="p-2">
                                {lnk.target_http_status ?? "-"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
