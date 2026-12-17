"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Trash2, Users } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Competitor, PaginatedResponse, Project } from "@/lib/types";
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
    } catch (err) {
      setServerError(
        err instanceof ApiError ? err.message : "Unable to add competitor."
      );
    }
  }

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
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Competitors</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Track competitor domains per project. Public outbound comparison crawling executes in Phase 4.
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
            Observed referring-domain overlap metrics appear once competitor crawls run in Phase 4.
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
                        {canManage && (
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Remove competitor"
                            onClick={() => deleteMutation.mutate(comp.id)}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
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
    </div>
  );
}
