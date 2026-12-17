"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Organization } from "@/lib/types";
import { useAuth } from "@/components/providers/AppProviders";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export default function AcceptInvitationPage() {
  const params = useParams<{ token: string }>();
  const router = useRouter();
  const { user, isLoading, reloadUser, setActiveOrganization } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptedOrg, setAcceptedOrg] = useState<Organization | null>(null);

  async function handleAccept() {
    setError(null);
    setSubmitting(true);
    try {
      const org = await apiFetch<Organization>(
        `/organizations/invitations/${params.token}/accept`,
        { method: "POST", includeOrgHeader: false }
      );
      await reloadUser();
      setActiveOrganization(org.id);
      setAcceptedOrg(org);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Failed to accept invitation."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Organization Invitation</CardTitle>
          <CardDescription>
            Accept your team membership invitation for LinkPilot.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {acceptedOrg ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Joined {acceptedOrg.name} successfully.</span>
              </div>
              <Button
                className="w-full"
                onClick={() => router.replace("/overview")}
              >
                Open Dashboard
              </Button>
            </div>
          ) : isLoading ? (
            <p className="text-sm text-muted-foreground">Checking session...</p>
          ) : !user ? (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Please sign in with the invited email address to accept this invitation.
              </p>
              <Button asChild className="w-full">
                <Link href={`/login?next=/invitations/${params.token}`}>
                  Sign In to Accept
                </Link>
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                Signed in as <span className="font-medium text-foreground">{user.email}</span>.
              </p>
              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              <Button
                className="w-full"
                onClick={handleAccept}
                disabled={submitting}
              >
                {submitting ? "Accepting..." : "Accept Invitation"}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
