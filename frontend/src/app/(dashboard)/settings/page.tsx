"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2, UserPlus } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type {
  AuditLogItem,
  Organization,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationRole,
  PaginatedResponse,
} from "@/lib/types";
import {
  inviteMemberSchema,
  type InviteMemberFormValues,
} from "@/lib/validators/auth";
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

const ASSIGNABLE_ROLES: OrganizationRole[] = [
  "organization_owner",
  "organization_admin",
  "seo_manager",
  "contributor",
  "viewer",
];

export default function SettingsPage() {
  const { activeOrganizationId, activeMembership, reloadUser } = useAuth();
  const queryClient = useQueryClient();
  const [orgNameInput, setOrgNameInput] = useState(
    activeMembership?.organization_name ?? ""
  );
  const [orgSaveMsg, setOrgSaveMsg] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  const isOrgAdmin =
    activeMembership?.role === "organization_owner" ||
    activeMembership?.role === "organization_admin" ||
    activeMembership?.role === "super_admin";

  const membersQuery = useQuery({
    queryKey: ["org-members", activeOrganizationId],
    enabled: Boolean(activeOrganizationId),
    queryFn: () =>
      apiFetch<OrganizationMember[]>(
        `/organizations/${activeOrganizationId}/members`,
        { includeOrgHeader: false }
      ),
  });

  const invitationsQuery = useQuery({
    queryKey: ["org-invitations", activeOrganizationId],
    enabled: Boolean(activeOrganizationId && isOrgAdmin),
    queryFn: () =>
      apiFetch<OrganizationInvitation[]>(
        `/organizations/${activeOrganizationId}/invitations`,
        { includeOrgHeader: false }
      ),
  });

  const auditLogsQuery = useQuery({
    queryKey: ["org-audit-logs", activeOrganizationId],
    enabled: Boolean(activeOrganizationId && isOrgAdmin),
    queryFn: () =>
      apiFetch<PaginatedResponse<AuditLogItem>>(
        "/admin/audit-logs?page=1&page_size=20"
      ),
  });

  const updateOrgMutation = useMutation({
    mutationFn: () =>
      apiFetch<Organization>(`/organizations/${activeOrganizationId}`, {
        method: "PATCH",
        includeOrgHeader: false,
        body: JSON.stringify({ name: orgNameInput }),
      }),
    onSuccess: async () => {
      setOrgSaveMsg("Organization name updated.");
      await reloadUser();
    },
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<InviteMemberFormValues>({
    resolver: zodResolver(inviteMemberSchema),
    defaultValues: { role: "seo_manager" },
  });

  async function onInvite(values: InviteMemberFormValues) {
    if (!activeOrganizationId) return;
    setInviteError(null);
    try {
      await apiFetch<OrganizationInvitation>(
        `/organizations/${activeOrganizationId}/invitations`,
        {
          method: "POST",
          includeOrgHeader: false,
          body: JSON.stringify(values),
        }
      );
      reset({ email: "", role: "seo_manager" });
      await queryClient.invalidateQueries({
        queryKey: ["org-invitations", activeOrganizationId],
      });
    } catch (err) {
      setInviteError(
        err instanceof ApiError ? err.message : "Failed to send invitation."
      );
    }
  }

  const updateRoleMutation = useMutation({
    mutationFn: ({
      memberId,
      role,
    }: {
      memberId: string;
      role: OrganizationRole;
    }) =>
      apiFetch<OrganizationMember>(
        `/organizations/${activeOrganizationId}/members/${memberId}`,
        {
          method: "PATCH",
          includeOrgHeader: false,
          body: JSON.stringify({ role }),
        }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["org-members", activeOrganizationId],
      });
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberId: string) =>
      apiFetch<{ message: string }>(
        `/organizations/${activeOrganizationId}/members/${memberId}`,
        { method: "DELETE", includeOrgHeader: false }
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["org-members", activeOrganizationId],
      });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage organization profile, team members, role-based permissions, and security audit logs.
        </p>
      </div>

      {isOrgAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Organization Profile</CardTitle>
            <CardDescription>
              Update the display name of your active organization.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="min-w-64 flex-1 space-y-1.5">
              <Label htmlFor="org-name">Organization Name</Label>
              <Input
                id="org-name"
                value={orgNameInput}
                onChange={(e) => setOrgNameInput(e.target.value)}
              />
            </div>
            <Button
              onClick={() => updateOrgMutation.mutate()}
              disabled={updateOrgMutation.isPending}
            >
              {updateOrgMutation.isPending ? "Saving..." : "Save Organization"}
            </Button>
            {orgSaveMsg && (
              <p className="w-full text-sm text-emerald-600">{orgSaveMsg}</p>
            )}
          </CardContent>
        </Card>
      )}

      {isOrgAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Invite Team Member</CardTitle>
            <CardDescription>
              Assign an organization role for SEO management, contribution, or read-only reporting.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={handleSubmit(onInvite)}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-64 flex-1 space-y-1.5">
                <Label htmlFor="invite-email">Member Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  placeholder="teammate@company.com"
                  {...register("email")}
                />
                {errors.email && (
                  <p className="text-xs text-destructive">
                    {errors.email.message}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-role">Role</Label>
                <select
                  id="invite-role"
                  {...register("role")}
                  className="h-9 rounded-lg border border-input bg-card px-3 text-sm"
                >
                  {ASSIGNABLE_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" disabled={isSubmitting}>
                <UserPlus className="h-4 w-4" />
                {isSubmitting ? "Inviting..." : "Send Invitation"}
              </Button>
            </form>
            {inviteError && (
              <p className="mt-2 text-sm text-destructive">{inviteError}</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Team Members</CardTitle>
          <CardDescription>
            Role permissions enforced via FastAPI RBAC and PostgreSQL Row-Level Security.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {membersQuery.isLoading ? (
            <Skeleton className="h-28 w-full" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs uppercase text-muted-foreground">
                    <th className="py-2.5 pr-4 font-medium">Name</th>
                    <th className="py-2.5 pr-4 font-medium">Email</th>
                    <th className="py-2.5 pr-4 font-medium">Role</th>
                    <th className="py-2.5 pr-4 font-medium">Verified</th>
                    {isOrgAdmin && (
                      <th className="py-2.5 text-right font-medium">Actions</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {(membersQuery.data ?? []).map((member) => (
                    <tr key={member.id}>
                      <td className="py-3 pr-4 font-medium">
                        {member.full_name}
                      </td>
                      <td className="py-3 pr-4 text-muted-foreground">
                        {member.email}
                      </td>
                      <td className="py-3 pr-4">
                        {isOrgAdmin ? (
                          <select
                            aria-label={`Role for ${member.email}`}
                            value={member.role}
                            onChange={(e) =>
                              updateRoleMutation.mutate({
                                memberId: member.id,
                                role: e.target.value as OrganizationRole,
                              })
                            }
                            className="h-8 rounded-md border border-input bg-card px-2 text-xs capitalize"
                          >
                            {ASSIGNABLE_ROLES.map((r) => (
                              <option key={r} value={r}>
                                {r.replaceAll("_", " ")}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge variant="outline" className="capitalize">
                            {member.role.replaceAll("_", " ")}
                          </Badge>
                        )}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          variant={member.is_verified ? "success" : "warning"}
                        >
                          {member.is_verified ? "Verified" : "Unverified"}
                        </Badge>
                      </td>
                      {isOrgAdmin && (
                        <td className="py-3 text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Remove member"
                            onClick={() =>
                              removeMemberMutation.mutate(member.id)
                            }
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {isOrgAdmin && (invitationsQuery.data?.length ?? 0) > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Invitations</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2 text-sm">
              {invitationsQuery.data!.map((inv) => (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2"
                >
                  <div>
                    <span className="font-medium">{inv.email}</span>{" "}
                    <span className="text-xs text-muted-foreground">
                      ({inv.role.replaceAll("_", " ")})
                    </span>
                  </div>
                  <Badge variant="outline">{inv.status}</Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {isOrgAdmin && (
        <Card>
          <CardHeader>
            <CardTitle>Recent Organization Audit Logs</CardTitle>
            <CardDescription>
              Immutable security and mutation trail recorded in PostgreSQL.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {auditLogsQuery.isLoading ? (
              <Skeleton className="h-28 w-full" />
            ) : (auditLogsQuery.data?.items.length ?? 0) === 0 ? (
              <p className="text-sm text-muted-foreground">
                No audit events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border uppercase text-muted-foreground">
                      <th className="py-2 pr-4 font-medium">Timestamp</th>
                      <th className="py-2 pr-4 font-medium">Action</th>
                      <th className="py-2 pr-4 font-medium">Resource</th>
                      <th className="py-2 pr-4 font-medium">IP</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {auditLogsQuery.data!.items.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-4 text-muted-foreground">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="py-2 pr-4 font-mono">{log.action}</td>
                        <td className="py-2 pr-4">{log.resource_type}</td>
                        <td className="py-2 pr-4 font-mono">
                          {log.ip_address || "-"}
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
    </div>
  );
}
