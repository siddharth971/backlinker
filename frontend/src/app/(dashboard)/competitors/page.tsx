"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Info, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  Competitor,
  CompetitorComparisonResponse,
  PaginatedResponse,
  Project,
} from "@/lib/types";
import {
  addCompetitorSchema,
  type AddCompetitorFormValues,
} from "@/lib/validators/project";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";

export default function CompetitorsPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [crawlingId, setCrawlingId] = useState<string | null>(null);

  const canManage =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "competitors-selector"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const effectiveProjectId =
    selectedProjectId || projectsQuery.data?.items[0]?.id || "";

  const competitorsQuery = useQuery({
    queryKey: ["competitors", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => apiFetch<Competitor[]>(`/competitors/${effectiveProjectId}`),
  });

  const comparisonQuery = useQuery({
    queryKey: ["competitor-comparison", activeOrganizationId, effectiveProjectId],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () =>
      apiFetch<CompetitorComparisonResponse>(
        `/competitors/${effectiveProjectId}/comparison`
      ),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AddCompetitorFormValues>({
    resolver: zodResolver(addCompetitorSchema),
  });

  async function onAddCompetitor(values: AddCompetitorFormValues) {
    if (!effectiveProjectId) return;
    setServerError(null);
    try {
      await apiFetch<Competitor>(`/competitors/${effectiveProjectId}`, {
        method: "POST",
        body: JSON.stringify(values),
      });
      reset();
      await queryClient.invalidateQueries({
        queryKey: ["competitors", activeOrganizationId, effectiveProjectId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["competitor-comparison", activeOrganizationId, effectiveProjectId],
      });
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : "Unable to add competitor."
      );
    }
  }

  const crawlMutation = useMutation({
    mutationFn: (competitorId: string) => {
      setCrawlingId(competitorId);
      return apiFetch<Competitor>(
        `/competitors/${effectiveProjectId}/${competitorId}/crawl`,
        { method: "POST" }
      );
    },
    onSettled: () => setCrawlingId(null),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["competitors", activeOrganizationId, effectiveProjectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["competitor-comparison", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (competitorId: string) =>
      apiFetch<{ message: string }>(
        `/competitors/${effectiveProjectId}/${competitorId}`,
        { method: "DELETE" }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["competitors", activeOrganizationId, effectiveProjectId],
      });
      queryClient.invalidateQueries({
        queryKey: ["competitor-comparison", activeOrganizationId, effectiveProjectId],
      });
    },
  });

  const comparisonChartData =
    comparisonQuery.data?.competitors.map((c) => ({
      domain: c.domain,
      observed_referrers: c.observed_referring_domains_count,
      shared: c.shared_referring_domains_count,
      unique_gaps: c.unique_gap_domains_count,
      outbound_links: c.outbound_domains_linked_count,
    })) ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Competitors</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Crawl permitted competitor domains and analyze shared vs unique observed referring sources.
          </p>
        </div>

        <select
          aria-label="Select Project"
          value={effectiveProjectId}
          onChange={(e) => setSelectedProjectId(e.target.value)}
          className="h-9 rounded-lg border border-input bg-card px-3 text-sm font-medium"
        >
          {(projectsQuery.data?.items ?? []).length === 0 ? (
            <option value="">No projects available</option>
          ) : (
            projectsQuery.data!.items.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.domain})
              </option>
            ))
          )}
        </select>
      </div>

      {canManage && effectiveProjectId && (
        <Card>
          <CardHeader>
            <CardTitle>Add Competitor Domain</CardTitle>
            <CardDescription>
              Competitor domains are normalized and checked against SSRF/private network policies.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleSubmit(onAddCompetitor)}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-56 flex-1 space-y-1.5">
                <Label htmlFor="comp-domain">Competitor Domain</Label>
                <Input
                  id="comp-domain"
                  placeholder="rivaldomain.com"
                  {...register("domain")}
                />
                {errors.domain && (
                  <p className="text-xs text-destructive">
                    {errors.domain.message}
                  </p>
                )}
              </div>
              <div className="min-w-48 flex-1 space-y-1.5">
                <Label htmlFor="comp-name">Label (optional)</Label>
                <Input
                  id="comp-name"
                  placeholder="Rival Brand"
                  {...register("name")}
                />
              </div>
              <Button type="submit" disabled={isSubmitting}>
                <Plus className="h-4 w-4" />
                {isSubmitting ? "Adding..." : "Add Competitor"}
              </Button>
            </form>
            {serverError && (
              <p className="mt-2 text-sm text-destructive">{serverError}</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-ring" />
            <CardTitle>Tracked Competitors</CardTitle>
          </div>
          <CardDescription>
            Click Crawl to inspect permitted competitor sitemaps &amp; outbound links into the shared discovery index.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!effectiveProjectId ? (
            <p className="text-sm text-muted-foreground">
              Add a website project first to manage competitor domains.
            </p>
          ) : competitorsQuery.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (competitorsQuery.data?.length ?? 0) === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No competitor domains configured for this project yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="py-2.5 pr-4 font-medium">Name</th>
                    <th className="py-2.5 pr-4 font-medium">Domain</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 pr-4 font-medium">Last Crawled</th>
                    <th className="py-2.5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {competitorsQuery.data!.map((comp) => (
                    <tr key={comp.id}>
                      <td className="py-3 pr-4 font-medium">
                        {comp.name || comp.domain}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs">
                        {comp.domain}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant="outline">{comp.status}</Badge>
                      </td>
                      <td className="py-3 pr-4 text-xs text-muted-foreground">
                        {comp.last_crawled_at
                          ? new Date(comp.last_crawled_at).toLocaleString()
                          : "Not crawled yet"}
                      </td>
                      <td className="py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canManage && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={crawlingId === comp.id}
                                onClick={() => crawlMutation.mutate(comp.id)}
                              >
                                <RefreshCw
                                  className={`h-3.5 w-3.5 ${
                                    crawlingId === comp.id ? "animate-spin" : ""
                                  }`}
                                />
                                {crawlingId === comp.id
                                  ? "Crawling..."
                                  : "Crawl"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Remove competitor"
                                onClick={() => deleteMutation.mutate(comp.id)}
                              >
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </>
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

      {effectiveProjectId && comparisonQuery.data && (
        <Card>
          <CardHeader>
            <CardTitle>Competitor Link Overlap &amp; Gap Comparison</CardTitle>
            <CardDescription className="flex items-center gap-1.5">
              <Info className="h-3.5 w-3.5 shrink-0 text-ring" />
              <span>{comparisonQuery.data.data_coverage_note}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {comparisonChartData.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Add competitors and run Crawl or Auto-Discover Public Web to compare domains.
              </p>
            ) : (
              <>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={comparisonChartData}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.25} />
                      <XAxis dataKey="domain" fontSize={12} />
                      <YAxis allowDecimals={false} fontSize={12} />
                      <Tooltip />
                      <Legend />
                      <Bar
                        dataKey="observed_referrers"
                        name="Observed Referring Domains"
                        fill="#0284c7"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="shared"
                        name="Shared With You"
                        fill="#10b981"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="unique_gaps"
                        name="Gap Opportunities"
                        fill="#f59e0b"
                        radius={[4, 4, 0, 0]}
                      />
                      <Bar
                        dataKey="outbound_links"
                        name="Outbound Domains Linked"
                        fill="#64748b"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                {comparisonQuery.data.gap_opportunities.length > 0 && (
                  <div>
                    <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
                      Domains Linking to Competitors (Not Yet Linking to{" "}
                      {comparisonQuery.data.project_domain})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {comparisonQuery.data.gap_opportunities.map((gap) => (
                        <Badge key={gap.source_domain} variant="outline">
                          {gap.source_domain} ({gap.competitors_count})
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
