"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { apiFetch, ApiError } from "@/lib/api-client";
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

function VerifyEmailInner() {
  const searchParams = useSearchParams();
  const initialToken = searchParams.get("token") || "";
  const [token, setToken] = useState(initialToken);
  const [status, setStatus] = useState<"idle" | "verifying" | "done" | "error">(
    initialToken ? "verifying" : "idle"
  );
  const [message, setMessage] = useState<string>("");

  async function verify(rawToken: string) {
    setStatus("verifying");
    setMessage("");
    try {
      const res = await apiFetch<{ message: string }>("/auth/verify-email", {
        method: "POST",
        skipAuth: true,
        includeOrgHeader: false,
        body: JSON.stringify({ token: rawToken }),
      });
      setStatus("done");
      setMessage(res.message);
    } catch (err) {
      setStatus("error");
      setMessage(
        err instanceof ApiError ? err.message : "Verification failed."
      );
    }
  }

  useEffect(() => {
    if (!initialToken) return;
    let active = true;
    apiFetch<{ message: string }>("/auth/verify-email", {
      method: "POST",
      skipAuth: true,
      includeOrgHeader: false,
      body: JSON.stringify({ token: initialToken }),
    })
      .then((res) => {
        if (!active) return;
        setStatus("done");
        setMessage(res.message);
      })
      .catch((err) => {
        if (!active) return;
        setStatus("error");
        setMessage(
          err instanceof ApiError ? err.message : "Verification failed."
        );
      });
    return () => {
      active = false;
    };
  }, [initialToken]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Verify Email Address</CardTitle>
        <CardDescription>
          Confirm your account ownership token to activate email verification.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status === "done" && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        {status === "error" && (
          <div className="flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        {status !== "done" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void verify(token);
            }}
            className="space-y-3"
          >
            <div className="space-y-1.5">
              <Label htmlFor="verify-token">Verification Token</Label>
              <Input
                id="verify-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste verification token"
              />
            </div>
            <Button
              type="submit"
              className="w-full"
              disabled={status === "verifying" || token.length < 16}
            >
              {status === "verifying" ? "Verifying..." : "Verify Email"}
            </Button>
          </form>
        )}
        <Button asChild variant="outline" className="w-full">
          <Link href="/login">Back to Sign In</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Suspense fallback={<div className="text-sm text-muted-foreground">Loading...</div>}>
        <VerifyEmailInner />
      </Suspense>
    </div>
  );
}
