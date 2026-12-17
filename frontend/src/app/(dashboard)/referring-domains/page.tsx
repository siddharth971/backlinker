"use client";

import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Network, Search } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import type {
  PaginatedResponse,
  Project,
  ReferringDomainItem,
} from "@/lib/types";
import { useAuth } from "@/components/providers/AppProviders";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";

export default function ReferringDomainsPage() {
  const { activeOrganizationId } = useAuth();
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [search, setSearch] = useState<string>("");

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, "referring-domains"],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<PaginatedResponse<Project>>("/projects?page=1&page_size=100"),
  });

  const projects = projectsQuery.data?.items ?? [];
  const effectiveProjectId = selectedProjectId || projects[0]?.id || "";

  const domainsQuery = useQuery({
    queryKey: [
      "referring-domains",
      activeOrganizationId,
      effectiveProjectId,
      search,
    ],
    enabled: Boolean(activeOrganizationId && effectiveProjectId),
    queryFn: () => {
      const params = new URLSearchParams({ page: "1", page_size: "50" });
      if (search.trim()) params.set("search", search.trim());
      return apiFetch<PaginatedResponse<ReferringDomainItem>>(
        `/backlinks/projects/${effectiveProjectId}/referring-domains?${params.toString()}`
      );
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Referring Domains
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Unique referring domains aggregated from observed backlinks (never fabricated DA/DR metrics).
          </p>
        </div>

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
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Network className="h-4 w-4 text-ring" />
            <div>
              <CardTitle>Domains ({domainsQuery.data?.total ?? 0})</CardTitle>
              <CardDescription>
                Live vs broken link counts per domain
              </CardDescription>
            </div>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search domain..."
              className="w-56 pl-8"
            />
          </div>
        </CardHeader>
        <CardContent>
          {!effectiveProjectId ? (
            <p className="text-sm text-muted-foreground">
              Add a website project first.
            </p>
          ) : domainsQuery.isLoading ? (
            <Skeleton className="h-28 w-full" />
          ) : (domainsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
              No referring domains discovered yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="py-2 pr-4 font-medium">Domain</th>
                    <th className="py-2 pr-4 font-medium">Live Links</th>
                    <th className="py-2 pr-4 font-medium">Broken / Lost</th>
                    <th className="py-2 pr-4 font-medium">Topical Relevance</th>
                    <th className="py-2 pr-4 font-medium">Coverage</th>
                    <th className="py-2 font-medium">Last Seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {domainsQuery.data!.items.map((rd) => (
                    <tr key={rd.id}>
                      <td className="py-3 pr-4 font-mono text-xs font-medium">
                        {rd.domain}
                      </td>
                      <td className="py-3 pr-4 text-emerald-600 font-medium">
                        {rd.live_links_count}
                      </td>
                      <td className="py-3 pr-4 text-destructive">
                        {rd.broken_links_count}
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {rd.relevance_score !== null
                          ? `${rd.relevance_score}/100`
                          : "Unknown"}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge variant="outline">
                          {rd.verification_coverage}
                        </Badge>
                      </td>
                      <td className="py-3 text-xs text-muted-foreground">
                        {rd.last_seen_at
                          ? new Date(rd.last_seen_at).toLocaleString()
                          : "-"}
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
