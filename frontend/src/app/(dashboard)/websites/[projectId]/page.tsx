"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  Project,
  ProjectDetail,
  VerificationChallenge,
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";

function ProjectMetadataForm({
  project,
  canManage,
  activeOrganizationId,
}: {
  project: ProjectDetail;
  canManage: boolean;
  activeOrganizationId: string | null;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(project.name);
  const [industry, setIndustry] = useState(project.industry);
  const [keywordsText, setKeywordsText] = useState(
    project.target_keywords_json.join(", ")
  );
  const [description, setDescription] = useState(
    String(project.business_info_json.description || "")
  );
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const updateMutation = useMutation({
    mutationFn: () =>
      apiFetch<Project>(`/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          industry,
          target_keywords: keywordsText
            .split(",")
            .map((k) => k.trim())
            .filter(Boolean),
          business_info: {
            ...project.business_info_json,
            description,
          },
        }),
      }),
    onSuccess: () => {
      setSaveNotice("Project configuration saved to PostgreSQL.");
      queryClient.invalidateQueries({
        queryKey: ["project", activeOrganizationId, project.id],
      });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Project Settings & Metadata</CardTitle>
        <CardDescription>
          Update website business details and target SEO keywords.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="edit-name">Website Name</Label>
            <Input
              id="edit-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!canManage}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-industry">Industry</Label>
            <Input
              id="edit-industry"
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              disabled={!canManage}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="edit-keywords">
            Target Keywords (comma separated)
          </Label>
          <Input
            id="edit-keywords"
            value={keywordsText}
            onChange={(e) => setKeywordsText(e.target.value)}
            disabled={!canManage}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="edit-description">Business Description</Label>
          <Textarea
            id="edit-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={!canManage}
          />
        </div>

        {saveNotice && <p className="text-sm text-emerald-600">{saveNotice}</p>}

        {canManage && (
          <Button
            onClick={() => updateMutation.mutate()}
            disabled={updateMutation.isPending}
          >
            {updateMutation.isPending ? "Saving..." : "Save Changes"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export default function ProjectDetailPage() {
  const params = useParams<{ projectId: string }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeOrganizationId, activeMembership } = useAuth();

  const canManage =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "seo_manager" ||
    activeMembership?.role === "super_admin";

  const projectQuery = useQuery({
    queryKey: ["project", activeOrganizationId, params.projectId],
    enabled: Boolean(activeOrganizationId && params.projectId),
    queryFn: () => apiFetch<ProjectDetail>(`/projects/${params.projectId}`),
  });

  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  const verifyMutation = useMutation({
    mutationFn: (method: VerificationChallenge["method"]) =>
      apiFetch<VerificationChallenge>(
        `/projects/${params.projectId}/verification/check`,
        {
          method: "POST",
          body: JSON.stringify({ method }),
        }
      ),
    onSuccess: (res) => {
      if (res.status === "verified") {
        setVerifyNotice(`Ownership confirmed via ${res.method}.`);
      } else {
        setVerifyNotice(
          res.failure_reason || `Verification failed for ${res.method}.`
        );
      }
      queryClient.invalidateQueries({
        queryKey: ["project", activeOrganizationId, params.projectId],
      });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onError: (err) => {
      setVerifyNotice(
        err instanceof ApiError ? err.message : "Verification request failed."
      );
    },
  });

  async function copyText(val: string) {
    await navigator.clipboard.writeText(val);
    setCopiedToken(val);
    setTimeout(() => setCopiedToken(null), 2000);
  }

  if (projectQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (projectQuery.isError || !projectQuery.data) {
    return (
      <Card className="border-destructive/40">
        <CardContent className="space-y-3 py-6">
          <div className="flex items-center gap-2 text-sm text-destructive">
            <AlertTriangle className="h-4 w-4" />
            <span>
              {(projectQuery.error as Error)?.message || "Project not found."}
            </span>
          </div>
          <Button variant="outline" onClick={() => router.push("/websites")}>
            Back to Websites
          </Button>
        </CardContent>
      </Card>
    );
  }

  const project = projectQuery.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            href="/websites"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Websites
          </Link>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">
              {project.name}
            </h1>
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
          </div>
          <p className="font-mono text-xs text-muted-foreground">
            {project.normalized_root_url}
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-ring" />
            <CardTitle>Domain Ownership Verification</CardTitle>
          </div>
          <CardDescription>
            Confirm ownership using DNS TXT record, HTML file upload, or HTML meta tag before full SEO crawling is permitted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {verifyNotice && (
            <div
              className={`rounded-lg border p-3 text-sm ${
                project.verification_status === "verified"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
              }`}
            >
              {verifyNotice}
            </div>
          )}

          <Tabs defaultValue="dns_txt">
            <TabsList>
              <TabsTrigger value="dns_txt">DNS TXT Record</TabsTrigger>
              <TabsTrigger value="html_file">HTML File</TabsTrigger>
              <TabsTrigger value="html_meta">HTML Meta Tag</TabsTrigger>
            </TabsList>

            {project.verifications.map((challenge) => (
              <TabsContent
                key={challenge.method}
                value={challenge.method}
                className="space-y-4 rounded-lg border border-border p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium capitalize">
                      {challenge.method.replace("_", " ")}
                    </span>
                    <Badge
                      variant={
                        challenge.status === "verified"
                          ? "success"
                          : challenge.status === "failed"
                          ? "destructive"
                          : "warning"
                      }
                    >
                      {challenge.status}
                    </Badge>
                  </div>
                  {challenge.verified_at && (
                    <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified{" "}
                      {new Date(challenge.verified_at).toLocaleString()}
                    </span>
                  )}
                </div>

                <p className="text-sm text-muted-foreground">
                  {challenge.instructions}
                </p>

                <div className="space-y-2 rounded-md bg-muted p-3 font-mono text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      Target: {challenge.expected_target}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyText(challenge.expected_target)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedToken === challenge.expected_target
                        ? "Copied"
                        : "Copy"}
                    </Button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate">Token: {challenge.token}</span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => copyText(challenge.token)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedToken === challenge.token ? "Copied" : "Copy"}
                    </Button>
                  </div>
                </div>

                {challenge.failure_reason && (
                  <p className="text-xs text-destructive">
                    Last check failed: {challenge.failure_reason}
                  </p>
                )}

                {canManage && (
                  <Button
                    onClick={() => verifyMutation.mutate(challenge.method)}
                    disabled={verifyMutation.isPending}
                  >
                    <RefreshCw
                      className={`h-4 w-4 ${
                        verifyMutation.isPending ? "animate-spin" : ""
                      }`}
                    />
                    Verify Ownership Now
                  </Button>
                )}
              </TabsContent>
            ))}
          </Tabs>
        </CardContent>
      </Card>

      <ProjectMetadataForm
        key={`${project.id}-${project.updated_at}`}
        project={project}
        canManage={canManage}
        activeOrganizationId={activeOrganizationId}
      />
    </div>
  );
}
