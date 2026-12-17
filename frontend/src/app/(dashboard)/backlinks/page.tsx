"use client";

import React, { useRef, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Compass,
  History,
  Info,
  Plus,
  RefreshCw,
  Search,
  XCircle,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  BacklinkHistoryItem,
  BacklinkItem,
  CrawlJob,
  DiscoveryCoverage,
  PaginatedResponse,
  Project,
  ScoreBreakdown,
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
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";

export default function BacklinksPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState<number>(1);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualUrlsText, setManualUrlsText] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [seedUrlsText, setSeedUrlsText] = useState("");
  const [includeCurated, setIncludeCurated] = useState(true);
  const [includeCompetitors, setIncludeCompetitors] = useState(true);
  const [maxPages, setMaxPages] = useState<number>(25);
  const [maxHops, setMaxHops] = useState<number>(2);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const hadActiveJobRef = useRef(false);

  const [inspectedBacklink, setInspectedBacklink] =
    useState<BacklinkItem | null>(null);

  const canContribute =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "contributor" ||
    activeMembership?.role === "super_admin";

  const canRunDiscovery =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "backlinks"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const projects = projectsQuery.data?.items ?? [];
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";

  const coverageQuery = useQuery({
    queryKey: ["discovery-coverage", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<DiscoveryCoverage>(
        `/discovery/projects/${effectiveProjectId}/coverage`
      ),
  });

  const discoveryJobsQuery = useQuery({
    queryKey: ["discovery-jobs", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      const hasActive = items.some(
        (j) => j.status === "queued" || j.status === "running"
      );
      if (hadActiveJobRef.current && !hasActive) {
        void queryClient.invalidateQueries({ queryKey: ["backlinks"] });
        void queryClient.invalidateQueries({ queryKey: ["discovery-coverage"] });
        void queryClient.invalidateQueries({ queryKey: ["opportunities"] });
      }
      hadActiveJobRef.current = hasActive;
      return hasActive ? 2500 : false;
    },
    queryFn: () =>
      apiFetch<PaginatedResponse<CrawlJob>>(
        `/discovery/projects/${effectiveProjectId}/jobs?page=1&page_size=5`
      ),
  });

  const backlinksQuery = useQuery({
    queryKey: [
      "backlinks",
      activeOrganizationId,
      effectiveProjectId,
      page,
      statusFilter,
      search,
    ],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        page_size: "20",
      });
      if (statusFilter) params.set("status", statusFilter);
      if (search.trim()) params.set("search", search.trim());
      return apiFetch<PaginatedResponse<BacklinkItem>>(
        `/backlinks/projects/${effectiveProjectId}?${params.toString()}`
      );
    },
  });

  const historyQuery = useQuery({
    queryKey: [
      "backlink-history",
      activeOrganizationId,
      effectiveProjectId,
      inspectedBacklink?.id,
    ],
    enabled: Boolean(
      activeOrganizationId && effectiveProjectId && inspectedBacklink
    ),
    queryFn: () =>
      apiFetch<BacklinkHistoryItem[]>(
        `/backlinks/projects/${effectiveProjectId}/${inspectedBacklink!.id}/history`
      ),
  });

  const manualMutation = useMutation({
    mutationFn: () => {
      const urls = manualUrlsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((source_url) => ({ source_url }));
      return apiFetch<BacklinkItem[]>(
        `/backlinks/projects/${effectiveProjectId}/manual`,
        {
          method: "POST",
          body: JSON.stringify({ items: urls, verify_immediately: true }),
        }
      );
    },
    onSuccess: () => {
      setManualError(null);
      setManualUrlsText("");
      setManualOpen(false);
      queryClient.invalidateQueries({ queryKey: ["backlinks"] });
      queryClient.invalidateQueries({ queryKey: ["discovery-coverage"] });
    },
    onError: (err) => {
      setManualError(
        err instanceof ApiError ? err.message : "Failed to submit backlink URLs."
      );
    },
  });

  const discoveryMutation = useMutation({
    mutationFn: () => {
      const seedUrls = seedUrlsText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      return apiFetch<CrawlJob>(
        `/discovery/projects/${effectiveProjectId}/jobs`,
        {
          method: "POST",
          body: JSON.stringify({
            public_seed_urls: seedUrls,
            include_curated: includeCurated,
            include_competitors: includeCompetitors,
            max_pages: maxPages,
            max_hops: maxHops,
          }),
        }
      );
    },
    onSuccess: () => {
      setDiscoveryError(null);
      hadActiveJobRef.current = true;
      setDiscoveryOpen(false);
      queryClient.invalidateQueries({
        queryKey: ["discovery-jobs", activeOrganizationId, effectiveProjectId],
      });
    },
    onError: (err) => {
      setDiscoveryError(
        err instanceof ApiError ? err.message : "Unable to start public discovery."
      );
    },
  });

  const cancelDiscoveryMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiFetch<CrawlJob>(`/discovery/jobs/${jobId}/cancel`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["discovery-jobs", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const verifyAllMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/monitoring/projects/${effectiveProjectId}/check-now`, {
        method: "POST",
        body: JSON.stringify({}),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["backlinks"] });
      queryClient.invalidateQueries({ queryKey: ["discovery-coverage"] });
    },
  });

  const breakdown = inspectedBacklink?.score_breakdown_json as
    | ScoreBreakdown
    | undefined;
  const latestDiscoveryJob = discoveryJobsQuery.data?.items[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Backlinks</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Observed backlinks from LinkPilot&apos;s autonomous public web crawler, shared discovery index, and manual submissions.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select Project"
            value={effectiveProjectId}
            onChange={(e) => {
              setSelectedProjectId(e.target.value);
              setPage(1);
            }}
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

          {canRunDiscovery && effectiveProjectId && (
            <Dialog open={discoveryOpen} onOpenChange={setDiscoveryOpen}>
              <DialogTrigger asChild>
                <Button variant="outline">
                  <Compass className="h-4 w-4" />
                  Auto-Discover Public Web
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Autonomous Public Web Discovery</DialogTitle>
                  <DialogDescription>
                    Leave the seed box blank and LinkPilot automatically crawls curated industry directories, competitor pages, and multi-hop public resource pages—caching results in the shared index.
                  </DialogDescription>
                </DialogHeader>
                <div className="mt-4 space-y-4">
                  <div className="space-y-2 rounded-lg border border-border p-3 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={includeCurated}
                        onChange={(e) => setIncludeCurated(e.target.checked)}
                      />
                      <span>
                        Crawl curated industry directories &amp; publications automatically
                      </span>
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={includeCompetitors}
                        onChange={(e) => setIncludeCompetitors(e.target.checked)}
                      />
                      <span>
                        Crawl configured competitor domains &amp; resource links
                      </span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="disc-max-pages" className="text-xs">
                        Max Public Pages
                      </Label>
                      <select
                        id="disc-max-pages"
                        value={maxPages}
                        onChange={(e) => setMaxPages(Number(e.target.value))}
                        className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm"
                      >
                        <option value={15}>15 pages (fast)</option>
                        <option value={25}>25 pages (balanced)</option>
                        <option value={50}>50 pages (deep)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="disc-max-hops" className="text-xs">
                        Link Expansion Depth
                      </Label>
                      <select
                        id="disc-max-hops"
                        value={maxHops}
                        onChange={(e) => setMaxHops(Number(e.target.value))}
                        className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm"
                      >
                        <option value={1}>1 hop</option>
                        <option value={2}>2 hops (recommended)</option>
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="seed-urls">
                      Extra Public Seed URLs (optional — leave blank to auto-discover)
                    </Label>
                    <Textarea
                      id="seed-urls"
                      placeholder="Optional: https://example-directory.org/listings"
                      value={seedUrlsText}
                      onChange={(e) => setSeedUrlsText(e.target.value)}
                    />
                  </div>

                  {discoveryError && (
                    <p className="text-xs text-destructive">{discoveryError}</p>
                  )}

                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={() => setDiscoveryOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      onClick={() => discoveryMutation.mutate()}
                      disabled={discoveryMutation.isPending}
                    >
                      {discoveryMutation.isPending
                        ? "Starting..."
                        : "Start Autonomous Discovery"}
                    </Button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
          )}

          {canContribute && effectiveProjectId && (
            <>
              <Dialog open={manualOpen} onOpenChange={setManualOpen}>
                <DialogTrigger asChild>
                  <Button>
                    <Plus className="h-4 w-4" />
                    Add Manual URLs
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Submit Known Backlink URLs</DialogTitle>
                    <DialogDescription>
                      Enter one source page URL per line. LinkPilot validates URLs against SSRF rules, deduplicates canonically, and verifies live links.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="mt-4 space-y-4">
                    <Textarea
                      placeholder="https://partnerblog.org/resources"
                      value={manualUrlsText}
                      onChange={(e) => setManualUrlsText(e.target.value)}
                    />
                    {manualError && (
                      <div className="flex items-center gap-2 text-xs text-destructive">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>{manualError}</span>
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setManualOpen(false)}
                      >
                        Cancel
                      </Button>
                      <Button
                        onClick={() => manualMutation.mutate()}
                        disabled={
                          manualMutation.isPending || !manualUrlsText.trim()
                        }
                      >
                        {manualMutation.isPending
                          ? "Verifying..."
                          : "Add & Verify"}
                      </Button>
                    </div>
                  </div>
                </DialogContent>
              </Dialog>

              <Button
                variant="outline"
                onClick={() => verifyAllMutation.mutate()}
                disabled={verifyAllMutation.isPending}
              >
                <RefreshCw
                  className={`h-4 w-4 ${
                    verifyAllMutation.isPending ? "animate-spin" : ""
                  }`}
                />
                Verify All
              </Button>
            </>
          )}
        </div>
      </div>

      {coverageQuery.data && (
        <div className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Info className="h-4 w-4 shrink-0 text-ring" />
              <span>{coverageQuery.data.coverage_disclaimer}</span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono">
              <span>
                Shared Index: {coverageQuery.data.shared_public_pages_indexed}{" "}
                pages / {coverageQuery.data.shared_public_links_indexed} links
              </span>
              <span>
                Last Check:{" "}
                {coverageQuery.data.project_last_checked_at
                  ? new Date(
                      coverageQuery.data.project_last_checked_at
                    ).toLocaleString()
                  : "Never"}
              </span>
            </div>
          </div>
        </div>
      )}

      {latestDiscoveryJob && (
        <Card>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge
                variant={
                  latestDiscoveryJob.status === "completed"
                    ? "success"
                    : latestDiscoveryJob.status === "failed" ||
                      latestDiscoveryJob.status === "cancelled"
                    ? "destructive"
                    : "warning"
                }
              >
                Discovery: {latestDiscoveryJob.status}
              </Badge>
              <span>
                Public pages processed: {latestDiscoveryJob.pages_crawled}
                {latestDiscoveryJob.pages_queued > 0
                  ? ` / ${latestDiscoveryJob.pages_queued}`
                  : ""}
              </span>
              {latestDiscoveryJob.status === "completed" && (
                <>
                  <span>
                    • Backlinks found:{" "}
                    {Number(
                      latestDiscoveryJob.summary_json?.new_backlinks_discovered ??
                        0
                    )}
                  </span>
                  <span>
                    • Opportunities found:{" "}
                    {Number(
                      latestDiscoveryJob.summary_json?.opportunities_discovered ??
                        0
                    )}
                  </span>
                  <Link
                    href="/opportunities"
                    className="font-medium text-ring hover:underline"
                  >
                    View Opportunities -&gt;
                  </Link>
                </>
              )}
              {latestDiscoveryJob.error_message && (
                <span className="text-destructive">
                  {latestDiscoveryJob.error_message}
                </span>
              )}
            </div>

            {(latestDiscoveryJob.status === "queued" ||
              latestDiscoveryJob.status === "running") &&
              canRunDiscovery && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    cancelDiscoveryMutation.mutate(latestDiscoveryJob.id)
                  }
                >
                  <XCircle className="h-3.5 w-3.5 text-destructive" />
                  Cancel
                </Button>
              )}
          </CardContent>
        </Card>
      )}

      {!effectiveProjectId ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Add a website project to track and verify backlinks.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Tracked Backlinks</CardTitle>
              <CardDescription>
                {backlinksQuery.data?.total ?? 0} total records
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search source, target, anchor..."
                  className="w-56 pl-8"
                />
              </div>
              <select
                aria-label="Filter backlink status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="">All Statuses</option>
                <option value="live">Live</option>
                <option value="pending">Pending</option>
                <option value="broken">Broken</option>
                <option value="lost">Lost</option>
                <option value="redirected">Redirected</option>
                <option value="unavailable">Unavailable</option>
              </select>
            </div>
          </CardHeader>
          <CardContent>
            {backlinksQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (backlinksQuery.data?.items.length ?? 0) === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                No backlinks observed yet. Click &ldquo;Auto-Discover Public Web&rdquo; to crawl curated &amp; public sources, or &ldquo;Add Manual URLs&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Source URL</th>
                      <th className="py-2 pr-4 font-medium">Anchor</th>
                      <th className="py-2 pr-4 font-medium">Attributes</th>
                      <th className="py-2 pr-4 font-medium">Status</th>
                      <th className="py-2 pr-4 font-medium">Quality</th>
                      <th className="py-2 text-right font-medium">History</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {backlinksQuery.data!.items.map((bl) => (
                      <tr key={bl.id}>
                        <td className="max-w-xs truncate py-3 pr-4 font-mono text-xs">
                          <div>{bl.source_url}</div>
                          <div className="text-[11px] text-muted-foreground">
                            -&gt; {bl.target_url}
                          </div>
                        </td>
                        <td className="max-w-44 truncate py-3 pr-4 text-xs">
                          {bl.anchor_text || "(empty)"}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="flex flex-wrap gap-1">
                            <Badge variant="outline">
                              {bl.is_follow === true
                                ? "follow"
                                : bl.is_follow === false
                                ? "nofollow"
                                : "unknown"}
                            </Badge>
                            {bl.is_sponsored && (
                              <Badge variant="secondary">sponsored</Badge>
                            )}
                            {bl.is_ugc && (
                              <Badge variant="secondary">ugc</Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              bl.status === "live"
                                ? "success"
                                : bl.status === "pending" ||
                                  bl.status === "redirected"
                                ? "warning"
                                : "destructive"
                            }
                          >
                            {bl.status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-xs font-medium">
                          {bl.quality_score !== null
                            ? `${bl.quality_score}/100`
                            : "Unknown"}
                        </td>
                        <td className="py-3 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setInspectedBacklink(bl)}
                          >
                            <History className="h-3.5 w-3.5" />
                            Inspect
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
      )}

      <Dialog
        open={Boolean(inspectedBacklink)}
        onOpenChange={(open) => !open && setInspectedBacklink(null)}
      >
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Backlink History &amp; Score Explanation</DialogTitle>
            <DialogDescription className="font-mono text-xs">
              {inspectedBacklink?.source_url}
            </DialogDescription>
          </DialogHeader>

          {inspectedBacklink && (
            <div className="mt-3 space-y-5">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
                  Quality Score Breakdown (
                  {inspectedBacklink.quality_score !== null
                    ? `${inspectedBacklink.quality_score}/100`
                    : "Unknown"}
                  )
                </p>
                {breakdown?.factors?.length ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {breakdown.factors.map((f) => (
                      <div
                        key={f.name}
                        className="rounded-md border border-border p-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium capitalize">
                            {f.name.replaceAll("_", " ")} (
                            {Math.round(f.weight * 100)}%)
                          </span>
                          <Badge
                            variant={
                              f.status === "unknown" ? "secondary" : "outline"
                            }
                          >
                            {f.score !== null ? `${f.score}/100` : "Unknown"}
                          </Badge>
                        </div>
                        <p className="mt-1 text-muted-foreground">
                          {f.explanation}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Recalculate project scores on Overview to populate quality breakdown.
                  </p>
                )}
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
                  Immutable Verification History
                </p>
                {historyQuery.isLoading ? (
                  <Skeleton className="h-24 w-full" />
                ) : (historyQuery.data?.length ?? 0) === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No history records yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {historyQuery.data!.map((evt) => (
                      <div
                        key={evt.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">{evt.event_type}</Badge>
                          <span className="font-medium">{evt.status}</span>
                          <span className="text-muted-foreground">
                            src HTTP {evt.source_http_status ?? "-"} / tgt HTTP{" "}
                            {evt.target_http_status ?? "-"}
                          </span>
                        </div>
                        <span className="text-muted-foreground">
                          {new Date(evt.checked_at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
