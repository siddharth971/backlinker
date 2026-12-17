"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  Info,
  Link2,
  Network,
  ShieldCheck,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import type {
  PaginatedResponse,
  Project,
  ScoreBreakdown,
  ScoreSnapshot,
  ScoringOverview,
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
import { Skeleton } from "@/components/ui/skeleton";

const PIE_COLORS = ["#0284c7", "#64748b", "#94a3b8", "#f59e0b"];

export default function OverviewPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");

  const canRecalculate =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "overview"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const projects = projectsQuery.data?.items ?? [];
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";
  const activeProject = projects.find((p) => p.id === effectiveProjectId);

  const scoringQuery = useQuery({
    queryKey: ["scoring-overview", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<ScoringOverview>(
        `/scoring/projects/${effectiveProjectId}/overview`
      ),
  });

  const historyQuery = useQuery({
    queryKey: ["scoring-history", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<ScoreSnapshot[]>(
        `/scoring/projects/${effectiveProjectId}/history`
      ),
  });

  const recalculateMutation = useMutation({
    mutationFn: () =>
      apiFetch<ScoreSnapshot>(
        `/scoring/projects/${effectiveProjectId}/recalculate`,
        { method: "POST" }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["scoring-overview", activeOrganizationId, effectiveProjectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["scoring-history", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const snapshot = scoringQuery.data?.latest_snapshot ?? null;
  const distributions = scoringQuery.data?.distributions;
  const newBacklinksTotal =
    distributions?.growth_series.reduce((acc, row) => acc + row.new_links, 0) ??
    0;

  const breakdown = snapshot?.breakdown_json as ScoreBreakdown | undefined;
  const factors = breakdown?.factors ?? [];

  const scoreHistoryChart = (historyQuery.data ?? []).map((item) => ({
    date: new Date(item.calculated_at).toLocaleDateString(),
    seo_health: item.seo_health_score,
    profile_score: item.backlink_profile_score,
    avg_quality: item.avg_backlink_quality_score,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deterministic SEO & backlink scoring dashboard backed by PostgreSQL records.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select Website Project"
            value={effectiveProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="h-9 rounded-lg border border-input bg-card px-3 text-sm font-medium"
          >
            {projects.length === 0 ? (
              <option value="">No websites configured</option>
            ) : (
              projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.domain})
                </option>
              ))
            )}
          </select>

          {canRecalculate && effectiveProjectId && (
            <Button
              variant="outline"
              onClick={() => recalculateMutation.mutate()}
              disabled={recalculateMutation.isPending}
            >
              <Calculator className="h-4 w-4" />
              {recalculateMutation.isPending
                ? "Calculating..."
                : "Recalculate Scores"}
            </Button>
          )}

          <Button asChild>
            <Link href="/websites">
              Websites
              <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      {projectsQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <Skeleton key={idx} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : !effectiveProjectId ? (
        <Card>
          <CardContent className="py-10 text-center">
            <p className="text-sm font-medium">No websites configured yet</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Add a website project, verify ownership, crawl pages, or add backlinks to populate analytics.
            </p>
            <Button asChild className="mt-4">
              <Link href="/websites">Add Your First Website</Link>
            </Button>
          </CardContent>
        </Card>
      ) : scoringQuery.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <Skeleton key={idx} className="h-28 w-full rounded-xl" />
          ))}
        </div>
      ) : scoringQuery.isError ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center gap-2 py-6 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />
            <span>{(scoringQuery.error as Error).message}</span>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center justify-between">
                  <span>SEO Health Score</span>
                  <ShieldCheck className="h-4 w-4 text-ring" />
                </CardDescription>
                <CardTitle className="text-2xl">
                  {snapshot?.seo_health_score !== null &&
                  snapshot?.seo_health_score !== undefined
                    ? `${snapshot.seo_health_score}/100`
                    : "Unknown"}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {snapshot?.seo_health_score != null
                  ? "Derived from latest technical SEO site crawl"
                  : "Run a site crawl & recalculate scores"}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Backlink Profile Score</CardDescription>
                <CardTitle className="text-2xl">
                  {snapshot?.backlink_profile_score !== null &&
                  snapshot?.backlink_profile_score !== undefined
                    ? `${snapshot.backlink_profile_score}/100`
                    : "Unknown"}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {snapshot?.avg_backlink_quality_score != null
                  ? `Avg Backlink Quality: ${snapshot.avg_backlink_quality_score}/100`
                  : "Internal weighted link quality score"}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center justify-between">
                  <span>Total Discovered Backlinks</span>
                  <Link2 className="h-4 w-4 text-muted-foreground" />
                </CardDescription>
                <CardTitle className="text-2xl">
                  {snapshot?.total_backlinks ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                {snapshot?.live_backlinks ?? 0} verified live
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center justify-between">
                  <span>Referring Domains</span>
                  <Network className="h-4 w-4 text-muted-foreground" />
                </CardDescription>
                <CardTitle className="text-2xl">
                  {snapshot?.referring_domains_count ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Unique domains from observed sources
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>New Backlinks</CardDescription>
                <CardTitle className="text-2xl text-emerald-600">
                  {newBacklinksTotal}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                New / manually added link events
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Lost Backlinks</CardDescription>
                <CardTitle className="text-2xl text-amber-600">
                  {snapshot?.lost_backlinks ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Links no longer present on source pages
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Broken Backlinks</CardDescription>
                <CardTitle className="text-2xl text-destructive">
                  {snapshot?.broken_backlinks ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Broken target or unavailable source URLs
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Available Opportunities</CardDescription>
                <CardTitle className="text-2xl">
                  {scoringQuery.data?.available_opportunities_count ?? 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Verified targets from opportunity discovery
              </CardContent>
            </Card>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Info className="h-4 w-4 shrink-0 text-ring" />
                <span>{scoringQuery.data?.disclaimer}</span>
              </div>
              {activeProject && (
                <Badge
                  variant={
                    activeProject.verification_status === "verified"
                      ? "success"
                      : "warning"
                  }
                >
                  Domain {activeProject.verification_status}
                </Badge>
              )}
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Backlink Growth & Churn</CardTitle>
                <CardDescription>
                  Observed daily new vs lost/broken events from backlink_history
                </CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                {(distributions?.growth_series.length ?? 0) === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    No backlink history events recorded yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={distributions!.growth_series}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="date" fontSize={12} />
                      <YAxis allowDecimals={false} fontSize={12} />
                      <Tooltip />
                      <Legend />
                      <Line
                        type="monotone"
                        dataKey="net_live"
                        name="Net Live"
                        stroke="#0284c7"
                        strokeWidth={2}
                      />
                      <Line
                        type="monotone"
                        dataKey="new_links"
                        name="New"
                        stroke="#10b981"
                        strokeWidth={2}
                      />
                      <Line
                        type="monotone"
                        dataKey="lost_or_broken"
                        name="Lost / Broken"
                        stroke="#ef4444"
                        strokeWidth={2}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Score Snapshots Trend</CardTitle>
                <CardDescription>
                  Historical SEO Health, Backlink Profile, and Quality scores
                </CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                {scoreHistoryChart.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    Click &ldquo;Recalculate Scores&rdquo; to save your first score snapshot.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={scoreHistoryChart}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="date" fontSize={12} />
                      <YAxis domain={[0, 100]} fontSize={12} />
                      <Tooltip />
                      <Legend />
                      <Line
                        type="monotone"
                        dataKey="seo_health"
                        name="SEO Health"
                        stroke="#0284c7"
                        strokeWidth={2}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="profile_score"
                        name="Profile Score"
                        stroke="#10b981"
                        strokeWidth={2}
                        connectNulls
                      />
                      <Line
                        type="monotone"
                        dataKey="avg_quality"
                        name="Avg Quality"
                        stroke="#f59e0b"
                        strokeWidth={2}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Anchor Text Distribution</CardTitle>
                <CardDescription>
                  Top observed anchor text phrases across discovered backlinks
                </CardDescription>
              </CardHeader>
              <CardContent className="h-64">
                {(distributions?.anchor_distribution.length ?? 0) === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                    No anchor text data observed yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={distributions!.anchor_distribution}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="label" fontSize={11} />
                      <YAxis allowDecimals={false} fontSize={12} />
                      <Tooltip />
                      <Bar dataKey="count" name="Links" fill="#0284c7" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Follow vs Nofollow & Link Status</CardTitle>
                <CardDescription>
                  Observed rel attribute split and current verification status counts
                </CardDescription>
              </CardHeader>
              <CardContent className="grid h-64 gap-4 sm:grid-cols-2">
                {(distributions?.follow_distribution.length ?? 0) === 0 ? (
                  <div className="col-span-2 flex h-full items-center justify-center text-sm text-muted-foreground">
                    No backlink status distributions observed yet.
                  </div>
                ) : (
                  <>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={distributions!.follow_distribution}
                          dataKey="count"
                          nameKey="label"
                          innerRadius={38}
                          outerRadius={66}
                        >
                          {distributions!.follow_distribution.map((_, idx) => (
                            <Cell
                              key={idx}
                              fill={PIE_COLORS[idx % PIE_COLORS.length]}
                            />
                          ))}
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>

                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={distributions!.status_distribution}>
                        <XAxis dataKey="label" fontSize={11} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Bar dataKey="count" name="Status" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Transparent Backlink Profile Score Explanation</CardTitle>
              <CardDescription>
                Missing factors are explicitly flagged as &ldquo;unknown&rdquo; and never penalized as zero quality.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {factors.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Recalculate scores to inspect factor weights and unknown markers.
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {factors.map((f) => (
                    <div
                      key={f.name}
                      className="flex flex-col justify-between rounded-lg border border-border p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium capitalize">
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
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {f.explanation}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
