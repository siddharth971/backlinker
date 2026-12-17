"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Building2,
  LogOut,
  Menu,
  Moon,
  Plus,
  Sun,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import type { Organization } from "@/lib/types";
import { useAuth, useTheme } from "@/components/providers/AppProviders";
import { Sidebar } from "@/components/layout/Sidebar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const {
    user,
    activeOrganizationId,
    activeMembership,
    isLoading,
    setActiveOrganization,
    reloadUser,
    logout,
  } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [createOrgOpen, setCreateOrgOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState("");
  const [orgError, setOrgError] = useState<string | null>(null);
  const [creatingOrg, setCreatingOrg] = useState(false);

  useEffect(() => {
    if (!isLoading && !user) {
      router.replace("/login");
    }
  }, [isLoading, user, router]);

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setOrgError(null);
    if (newOrgName.trim().length < 2) {
      setOrgError("Organization name must be at least 2 characters.");
      return;
    }
    setCreatingOrg(true);
    try {
      const created = await apiFetch<Organization>("/organizations", {
        method: "POST",
        includeOrgHeader: false,
        body: JSON.stringify({ name: newOrgName.trim() }),
      });
      await reloadUser();
      setActiveOrganization(created.id);
      setNewOrgName("");
      setCreateOrgOpen(false);
    } catch (err) {
      setOrgError(err instanceof Error ? err.message : "Unable to create organization.");
    } finally {
      setCreatingOrg(false);
    }
  }

  async function handleLogout() {
    await logout();
    router.replace("/login");
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen bg-background">
        <div className="hidden w-64 border-r border-border bg-card p-4 lg:block">
          <Skeleton className="mb-6 h-10 w-full" />
          <div className="space-y-2">
            {Array.from({ length: 8 }).map((_, idx) => (
              <Skeleton key={idx} className="h-9 w-full" />
            ))}
          </div>
        </div>
        <div className="flex-1 p-8">
          <Skeleton className="mb-6 h-12 w-72" />
          <div className="grid gap-4 md:grid-cols-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <Skeleton key={idx} className="h-28 w-full" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <div className="hidden lg:block">
        <Sidebar />
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full">
            <Sidebar onNavigate={() => setMobileOpen(false)} />
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-3 right-3"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between gap-4 border-b border-border bg-card px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </Button>

            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-muted-foreground" />
              <select
                aria-label="Active Organization"
                value={activeOrganizationId ?? ""}
                onChange={(e) => setActiveOrganization(e.target.value)}
                className="h-9 rounded-lg border border-input bg-card px-3 text-sm font-medium text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {user.memberships.length === 0 ? (
                  <option value="">No organizations</option>
                ) : (
                  user.memberships.map((m) => (
                    <option key={m.organization_id} value={m.organization_id}>
                      {m.organization_name} ({m.role.replace("_", " ")})
                    </option>
                  ))
                )}
              </select>

              <Dialog open={createOrgOpen} onOpenChange={setCreateOrgOpen}>
                <DialogTrigger asChild>
                  <Button variant="outline" size="sm">
                    <Plus className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">New Org</span>
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Create Organization</DialogTitle>
                    <DialogDescription>
                      Organizations isolate website projects, crawl data, and team permissions.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleCreateOrg} className="mt-4 space-y-4">
                    <div className="space-y-2">
                      <Label htmlFor="new-org-name">Organization Name</Label>
                      <Input
                        id="new-org-name"
                        placeholder="Acme SEO Team"
                        value={newOrgName}
                        onChange={(e) => setNewOrgName(e.target.value)}
                      />
                    </div>
                    {orgError && (
                      <p className="text-sm text-destructive">{orgError}</p>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setCreateOrgOpen(false)}
                      >
                        Cancel
                      </Button>
                      <Button type="submit" disabled={creatingOrg}>
                        {creatingOrg ? "Creating..." : "Create Organization"}
                      </Button>
                    </div>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {!user.is_verified && (
              <Badge variant="warning">Email unverified</Badge>
            )}
            {activeMembership && (
              <Badge variant="outline" className="hidden sm:inline-flex capitalize">
                {activeMembership.role.replaceAll("_", " ")}
              </Badge>
            )}
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleTheme}
              aria-label="Toggle theme"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </Button>
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium leading-none">{user.full_name}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{user.email}</p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={handleLogout}
              aria-label="Log out"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Logout</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
