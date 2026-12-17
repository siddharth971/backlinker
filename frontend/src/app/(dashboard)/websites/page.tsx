"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  ExternalLink,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { PaginatedResponse, Project, ProjectDetail } from "@/lib/types";
import {
  createProjectSchema,
  type CreateProjectFormValues,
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

export default function WebsitesPage() {
  const { activeOrganizationId, activeMembership } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const canManageProjects =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectsQuery = useQuery({
    queryKey: ["projects", activeOrganizationId, page, search, statusFilter],
    enabled: Boolean(activeOrganizationId),
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        page_size: "10",
      });
      if (search.trim()) params.set("search", search.trim());
      if (statusFilter) params.set("verification_status", statusFilter);
      return apiFetch<PaginatedResponse<Project>>(
        `/projects?${params.toString()}`
      );
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateProjectFormValues>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: {
      industry: "saas",
      max_pages: 250,
      max_depth: 4,
      concurrency: 4,
      delay_seconds: 1.0,
      respect_robots_txt: true,
    },
  });

  async function onCreateProject(values: CreateProjectFormValues) {
    setFormError(null);
    try {
      const keywords = (values.target_keywords_csv || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const competitors = (values.competitor_domains_csv || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      await apiFetch<ProjectDetail>("/projects", {
        method: "POST",
        body: JSON.stringify({
          name: values.name,
          domain: values.domain,
          industry: values.industry,
          business_info: {
            company_name: values.company_name || undefined,
            description: values.description || undefined,
            contact_email: values.contact_email || undefined,
          },
          target_keywords: keywords,
          competitor_domains: competitors,
          crawl_config: {
            max_pages: values.max_pages,
            max_depth: values.max_depth,
            concurrency: values.concurrency,
            delay_seconds: values.delay_seconds,
            respect_robots_txt: values.respect_robots_txt,
          },
        }),
      });
      reset();
      setDialogOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["projects"] });
    } catch (err) {
      setFormError(
        err instanceof ApiError ? err.message : "Failed to create website project."
      );
    }
  }

  const togglePauseMutation = useMutation({
    mutationFn: (project: Project) =>
      apiFetch<Project>(`/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          monitoring_paused: !project.monitoring_paused,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiFetch<{ message: string }>(`/projects/${projectId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Websites</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage domains, business metadata, competitors, crawl limits, and ownership verification.
          </p>
        </div>

        {canManageProjects && (
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4" />
                Add Website
              </Button>
            </DialogTrigger>
            <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
              <DialogHeader>
                <DialogTitle>Add Website Project</DialogTitle>
                <DialogDescription>
                  Domain ownership verification tokens are generated automatically for DNS TXT, HTML file, and meta tag confirmation.
                </DialogDescription>
              </DialogHeader>

              <form
                onSubmit={handleSubmit(onCreateProject)}
                className="mt-4 space-y-4"
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="name">Website Name</Label>
                    <Input
                      id="name"
                      placeholder="Acme Marketing Site"
                      {...register("name")}
                    />
                    {errors.name && (
                      <p className="text-xs text-destructive">
                        {errors.name.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="domain">Domain</Label>
                    <Input
                      id="domain"
                      placeholder="example.com"
                      {...register("domain")}
                    />
                    {errors.domain && (
                      <p className="text-xs text-destructive">
                        {errors.domain.message}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="industry">Industry</Label>
                    <Input
                      id="industry"
                      placeholder="saas, ecommerce, weddings, gifting"
                      {...register("industry")}
                    />
                    {errors.industry && (
                      <p className="text-xs text-destructive">
                        {errors.industry.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="company_name">Business / Brand Name</Label>
                    <Input
                      id="company_name"
                      placeholder="Acme Corp"
                      {...register("company_name")}
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="contact_email">Public Contact Email</Label>
                    <Input
                      id="contact_email"
                      type="email"
                      placeholder="hello@example.com"
                      {...register("contact_email")}
                    />
                    {errors.contact_email && (
                      <p className="text-xs text-destructive">
                        {errors.contact_email.message}
                      </p>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="target_keywords_csv">
                      Target Keywords (comma separated)
                    </Label>
                    <Input
                      id="target_keywords_csv"
                      placeholder="seo automation, backlink monitor"
                      {...register("target_keywords_csv")}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="competitor_domains_csv">
                    Competitor Domains (comma separated)
                  </Label>
                  <Input
                    id="competitor_domains_csv"
                    placeholder="competitor1.com, competitor2.org"
                    {...register("competitor_domains_csv")}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="description">Business Description</Label>
                  <Textarea
                    id="description"
                    placeholder="Describe your product or service for opportunity matching and directory submissions..."
                    {...register("description")}
                  />
                </div>

                <div className="rounded-lg border border-border p-3">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Crawler Limits
                  </p>
                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="space-y-1">
                      <Label htmlFor="max_pages" className="text-xs">
                        Max Pages
                      </Label>
                      <Input
                        id="max_pages"
                        type="number"
                        {...register("max_pages", { valueAsNumber: true })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="max_depth" className="text-xs">
                        Max Depth
                      </Label>
                      <Input
                        id="max_depth"
                        type="number"
                        {...register("max_depth", { valueAsNumber: true })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="concurrency" className="text-xs">
                        Concurrency
                      </Label>
                      <Input
                        id="concurrency"
                        type="number"
                        {...register("concurrency", { valueAsNumber: true })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="delay_seconds" className="text-xs">
                        Delay (sec)
                      </Label>
                      <Input
                        id="delay_seconds"
                        type="number"
                        step="0.1"
                        {...register("delay_seconds", { valueAsNumber: true })}
                      />
                    </div>
                  </div>
                </div>

                {formError && (
                  <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDialogOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Creating..." : "Create Website Project"}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
        )}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Projects</CardTitle>
              <CardDescription>
                {projectsQuery.data?.total ?? 0} total websites in organization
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
                  placeholder="Search domain or name..."
                  className="w-56 pl-8"
                />
              </div>
              <select
                aria-label="Filter by verification status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
              >
                <option value="">All Statuses</option>
                <option value="verified">Verified</option>
                <option value="pending">Pending</option>
                <option value="failed">Failed</option>
              </select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {projectsQuery.isLoading ? (
            <div className="space-y-3">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-14 w-full" />
              ))}
            </div>
          ) : projectsQuery.isError ? (
            <p className="text-sm text-destructive">
              {(projectsQuery.error as Error).message}
            </p>
          ) : (projectsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-10 text-center">
              <p className="text-sm font-medium">No matching websites</p>
              <p className="mt-1 text-xs text-muted-foreground">
                Add a website project or adjust your search filter.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                      <th className="py-2.5 pr-4 font-medium">Website</th>
                      <th className="py-2.5 pr-4 font-medium">Domain</th>
                      <th className="py-2.5 pr-4 font-medium">Industry</th>
                      <th className="py-2.5 pr-4 font-medium">Verification</th>
                      <th className="py-2.5 pr-4 font-medium">Monitoring</th>
                      <th className="py-2.5 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {projectsQuery.data!.items.map((project) => (
                      <tr key={project.id}>
                        <td className="py-3 pr-4 font-medium">
                          <Link
                            href={`/websites/${project.id}`}
                            className="hover:text-ring hover:underline"
                          >
                            {project.name}
                          </Link>
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs">
                          {project.domain}
                        </td>
                        <td className="py-3 pr-4 capitalize text-muted-foreground">
                          {project.industry}
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              project.verification_status === "verified"
                                ? "success"
                                : project.verification_status === "failed"
                                ? "destructive"
                                : "warning"
                            }
                          >
                            {project.verification_status}
                          </Badge>
                        </td>
                        <td className="py-3 pr-4">
                          <Badge
                            variant={
                              project.monitoring_paused ? "secondary" : "outline"
                            }
                          >
                            {project.monitoring_paused ? "Paused" : "Active"}
                          </Badge>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <Button asChild variant="outline" size="sm">
                              <Link href={`/websites/${project.id}`}>
                                Verify / Open
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            </Button>
                            {canManageProjects && (
                              <>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title={
                                    project.monitoring_paused
                                      ? "Resume monitoring"
                                      : "Pause monitoring"
                                  }
                                  onClick={() =>
                                    togglePauseMutation.mutate(project)
                                  }
                                >
                                  {project.monitoring_paused ? (
                                    <Play className="h-4 w-4" />
                                  ) : (
                                    <Pause className="h-4 w-4" />
                                  )}
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Delete project"
                                  onClick={() => {
                                    if (
                                      window.confirm(
                                        `Delete project ${project.domain}? This removes its saved configuration.`
                                      )
                                    ) {
                                      deleteMutation.mutate(project.id);
                                    }
                                  }}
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

              {projectsQuery.data!.pages > 1 && (
                <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-muted-foreground">
                  <span>
                    Page {projectsQuery.data!.page} of{" "}
                    {projectsQuery.data!.pages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page >= projectsQuery.data!.pages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
