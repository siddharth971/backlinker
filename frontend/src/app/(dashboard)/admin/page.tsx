"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Database, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { CuratedSourceItem, PaginatedResponse } from "@/lib/types";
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

export default function SuperAdminPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [domain, setDomain] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState("");
  const [category, setCategory] = useState("business_directory");
  const [industry, setIndustry] = useState("general");
  const [description, setDescription] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sourcesQuery = useQuery({
    queryKey: ["admin-curated-sources"],
    enabled: Boolean(user?.is_super_admin),
    queryFn: () =>
      apiFetch<PaginatedResponse<CuratedSourceItem>>(
        "/admin/curated-sources?page=1&page_size=100",
        { includeOrgHeader: false }
      ),
  });

  const seedMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ inserted: number }>("/admin/curated-sources/seed", {
        method: "POST",
        includeOrgHeader: false,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-curated-sources"] });
    },
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<CuratedSourceItem>("/admin/curated-sources", {
        method: "POST",
        includeOrgHeader: false,
        body: JSON.stringify({
          domain,
          website_url: websiteUrl,
          category,
          industry,
          description: description || undefined,
        }),
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setDomain("");
      setWebsiteUrl("");
      setDescription("");
      queryClient.invalidateQueries({ queryKey: ["admin-curated-sources"] });
    },
    onError: (err) => {
      setErrorMsg(
        err instanceof ApiError ? err.message : "Failed to create source."
      );
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: (item: CuratedSourceItem) =>
      apiFetch<CuratedSourceItem>(`/admin/curated-sources/${item.id}`, {
        method: "PATCH",
        includeOrgHeader: false,
        body: JSON.stringify({ is_active: !item.is_active }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-curated-sources"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`/admin/curated-sources/${id}`, {
        method: "DELETE",
        includeOrgHeader: false,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-curated-sources"] });
    },
  });

  if (!user?.is_super_admin) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">
          Super Admin privileges are required to manage global curated sources.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            Super Admin — Curated Sources
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage the local curated directory and publication database used by autonomous discovery.
          </p>
        </div>

        <Button
          variant="outline"
          onClick={() => seedMutation.mutate()}
          disabled={seedMutation.isPending}
        >
          <Database className="h-4 w-4" />
          Seed Default Sources
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add Curated Source</CardTitle>
          <CardDescription>
            Sources are verified via live crawl before claiming submission availability.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createMutation.mutate();
            }}
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div className="space-y-1">
              <Label htmlFor="cs-domain" className="text-xs">
                Domain
              </Label>
              <Input
                id="cs-domain"
                placeholder="directory.org"
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-url" className="text-xs">
                Website URL
              </Label>
              <Input
                id="cs-url"
                placeholder="https://directory.org/"
                value={websiteUrl}
                onChange={(e) => setWebsiteUrl(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-cat" className="text-xs">
                Category
              </Label>
              <select
                id="cs-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-9 w-full rounded-lg border border-input bg-card px-2 text-sm"
              >
                <option value="business_directory">business_directory</option>
                <option value="local_citation">local_citation</option>
                <option value="industry_publication">industry_publication</option>
                <option value="wedding_publication">wedding_publication</option>
                <option value="event_planning">event_planning</option>
                <option value="supplier_partnership">supplier_partnership</option>
                <option value="guest_post">guest_post</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-ind" className="text-xs">
                Industry
              </Label>
              <Input
                id="cs-ind"
                placeholder="gifting / saas / general"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
              />
            </div>
            <div className="flex items-end">
              <Button
                type="submit"
                className="w-full"
                disabled={createMutation.isPending}
              >
                <Plus className="h-4 w-4" />
                Add Source
              </Button>
            </div>
          </form>
          {errorMsg && (
            <p className="mt-2 text-xs text-destructive">{errorMsg}</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-ring" />
            <CardTitle>
              Curated Database ({sourcesQuery.data?.total ?? 0})
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          {sourcesQuery.isLoading ? (
            <Skeleton className="h-28 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border uppercase text-muted-foreground">
                    <th className="py-2 pr-4">Domain</th>
                    <th className="py-2 pr-4">Category</th>
                    <th className="py-2 pr-4">Industry</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Active</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(sourcesQuery.data?.items ?? []).map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-4 font-mono">{item.domain}</td>
                      <td className="py-2.5 pr-4">{item.category}</td>
                      <td className="py-2.5 pr-4">{item.industry}</td>
                      <td className="py-2.5 pr-4">
                        <Badge variant="outline">
                          {item.verification_status}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-4">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => toggleActiveMutation.mutate(item)}
                        >
                          {item.is_active ? "Enabled" : "Disabled"}
                        </Button>
                      </td>
                      <td className="py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => deleteMutation.mutate(item.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-destructive" />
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
    </div>
  );
}
