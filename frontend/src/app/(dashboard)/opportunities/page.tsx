"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Compass,
  ExternalLink,
  Info,
  RefreshCw,
  Search,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  OpportunityItem,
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
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

export default function OpportunitiesPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [inspectedOpp, setInspectedOpp] = useState<OpportunityItem | null>(
    null
  );

  const canManage =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "opportunities"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const projects = projectsQuery.data?.items ?? [];
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";

  const opportunitiesQuery = useQuery({
    queryKey: [
      "opportunities",
      activeOrganizationId,
      effectiveProjectId,
      categoryFilter,
      search,
    ],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => {
      const params = new URLSearchParams({
        page: "1",
        page_size: "50",
        sort_by: "opportunity_score",
        sort_dir: "desc",
      });
      if (categoryFilter) params.set("category", categoryFilter);
      if (search.trim()) params.set("search", search.trim());
      return apiFetch<PaginatedResponse<OpportunityItem>>(
        `/opportunities/projects/${effectiveProjectId}?${params.toString()}`
      );
    },
  });

  const discoverMutation = useMutation({
    mutationFn: () =>
      apiFetch<{
        opportunities_discovered: number;
        new_backlinks_discovered: number;
        pages_crawled: number;
        shared_index_pages_reused: number;
      }>(`/opportunities/projects/${effectiveProjectId}/discover`, {
        method: "POST",
        body: JSON.stringify({ max_pages: 15 }),
      }),
    onSuccess: (res) => {
      setStatusNotice(
        `Discovered & checked ${res.opportunities_discovered} opportunity source(s), crawled ${res.pages_crawled} page(s), and found ${res.new_backlinks_discovered} backlink(s).`
      );
      queryClient.invalidateQueries({
        queryKey: ["opportunities", activeOrganizationId, effectiveProjectId],
      });
      queryClient.invalidateQueries({ queryKey: ["backlinks"] });
    },
    onError: (err) => {
      setStatusNotice(
        err instanceof ApiError
          ? err.message
          : "Opportunity discovery failed."
      );
    },
  });

  const recheckMutation = useMutation({
    mutationFn: (opportunityId: string) =>
      apiFetch<OpportunityItem>(
        `/opportunities/projects/${effectiveProjectId}/${opportunityId}/recheck`,
        { method: "POST" }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["opportunities", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const breakdown = inspectedOpp?.score_breakdown_json as
    | ScoreBreakdown
    | undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Opportunities
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Verified directories, publications, resource pages, and local TF-IDF relevance matches—never invented URLs.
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

          {canManage && effectiveProjectId && (
            <Button
              onClick={() => discoverMutation.mutate()}
              disabled={discoverMutation.isPending}
            >
              <Compass
                className={`h-4 w-4 ${
                  discoverMutation.isPending ? "animate-spin" : ""
                }`}
              />
              {discoverMutation.isPending
                ? "Crawling & Verifying..."
                : "Discover Opportunities"}
            </Button>
          )}
        </div>
      </div>

      {statusNotice && (
        <Card className="border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30">
          <CardContent className="flex items-center gap-2 py-3 text-xs">
            <Info className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{statusNotice}</span>
          </CardContent>
        </Card>
      )}

      {!effectiveProjectId ? (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Create a website project first to discover relevant backlink opportunities.
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>
                Discovered Opportunities ({opportunitiesQuery.data?.total ?? 0})
              </CardTitle>
              <CardDescription>
                Ranked deterministically by Opportunity Score &amp; local TF-IDF relevance
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search domain or topic..."
                  className="w-52 pl-8"
                />
              </div>
              <select
                aria-label="Filter category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="">All Categories</option>
                <option value="business_directory">Business Directories</option>
                <option value="local_citation">Local Citations</option>
                <option value="industry_publication">Industry Publications</option>
                <option value="wedding_publication">Wedding Publications</option>
                <option value="event_planning">Event Planning</option>
                <option value="supplier_partnership">Supplier Partnerships</option>
                <option value="guest_post">Guest Posts</option>
                <option value="editorial_mention">Editorial Mentions</option>
                <option value="resource_page">Resource Pages</option>
              </select>
            </div>
          </CardHeader>
          <CardContent>
            {opportunitiesQuery.isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : (opportunitiesQuery.data?.items.length ?? 0) === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                No opportunities saved yet. Click &ldquo;Discover Opportunities&rdquo; to crawl curated &amp; public sources automatically.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Domain &amp; Category</th>
                      <th className="py-2 pr-4 font-medium">Submission URL</th>
                      <th className="py-2 pr-4 font-medium">Verification</th>
                      <th className="py-2 pr-4 font-medium">Relevance</th>
                      <th className="py-2 pr-4 font-medium">Opp Score</th>
                      <th className="py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {opportunitiesQuery.data!.items.map((opp) => (
                      <tr key={opp.id}>
                        <td className="py-3 pr-4">
                          <div className="font-mono text-xs font-medium">
                            {opp.domain}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <span className="capitalize">
                              {opp.category.replaceAll("_", " ")}
                            </span>
                            <span>•</span>
                            <span className="capitalize">{opp.industry}</span>
                            {opp.estimated_cost !== null && (
                              <>
                                <span>•</span>
                                <span>
                                  {Number(opp.estimated_cost) === 0
                                    ? "Free"
                                    : `$${opp.estimated_cost}`}
                                </span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="max-w-xs truncate py-3 pr-4 font-mono text-xs">
                          {opp.submission_url ? (
                            <a
                              href={opp.submission_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-ring hover:underline"
                            >
                              {opp.submission_url}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-muted-foreground">
                              Not detected on live page
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              opp.verification_status === "verified"
                                ? "success"
                                : opp.verification_status.includes("error") ||
                                  opp.verification_status === "unreachable"
                                ? "destructive"
                                : "warning"
                            }
                          >
                            {opp.verification_status.replaceAll("_", " ")}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4 text-xs">
                          {opp.relevance_score !== null
                            ? `${opp.relevance_score}/100`
                            : "Unknown"}
                        </td>
                        <td className="py-3 pr-4 text-xs font-semibold">
                          {opp.opportunity_score !== null
                            ? `${opp.opportunity_score}/100`
                            : "Unknown"}
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setInspectedOpp(opp)}
                            >
                              Explain
                            </Button>
                            {canManage && (
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Re-verify live submission page"
                                onClick={() => recheckMutation.mutate(opp.id)}
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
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
        open={Boolean(inspectedOpp)}
        onOpenChange={(open) => !open && setInspectedOpp(null)}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              Opportunity Score Breakdown — {inspectedOpp?.domain}
            </DialogTitle>
            <DialogDescription>
              {inspectedOpp?.description || inspectedOpp?.website_url}
            </DialogDescription>
          </DialogHeader>
          {inspectedOpp && (
            <div className="mt-3 space-y-3">
              {breakdown?.factors?.length ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {breakdown.factors.map((f) => (
                    <div
                      key={f.name}
                      className="rounded-md border border-border p-3 text-xs"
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
                  No score breakdown available.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
