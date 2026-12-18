"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Clock, LogOut, RefreshCw, ShieldCheck } from "lucide-react";

/**
 * Holding screen for a self-service signup that nobody has approved yet.
 *
 * The account exists and can authenticate, but the backend refuses every route
 * outside /auth/me, /auth/check and /auth/logout with 403 APPROVAL_PENDING, so
 * this page is all such an account can reach. Access begins when an approver
 * assigns a role — there is nothing the applicant can do here but wait, re-check
 * and sign out, so those are the only three things offered.
 */
export default function PendingApprovalPage() {
  const router = useRouter();
  const { user, loading, isAuthenticated, logout, checkAuth } = useAuth();
  const [checking, setChecking] = useState(false);

  // Nobody unauthenticated belongs here, and neither does an account that has
  // since been approved — send each on to where they should be.
  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) {
      router.replace("/login");
    } else if (user && !user.approvalPending) {
      router.replace("/dashboard");
    }
  }, [loading, isAuthenticated, user, router]);

  const recheck = useCallback(async () => {
    setChecking(true);
    try {
      await checkAuth();
    } finally {
      setChecking(false);
    }
  }, [checkAuth]);

  const requestedAt = user?.signupRequestedAt
    ? new Date(user.signupRequestedAt).toLocaleString()
    : null;

  if (loading || !user) {
    return (
      <div className="flex items-center justify-center h-screen bg-background">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen flex items-center justify-center bg-background text-foreground p-6">
      <div className="absolute right-4 top-4 md:right-8 md:top-8 z-50">
        <ThemeToggle />
      </div>

      <Card className="w-full max-w-md">
        <CardHeader className="text-center space-y-3">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-warning-subtle">
            <Clock className="h-7 w-7 text-warning" />
          </div>
          <CardTitle className="text-2xl">Waiting for approval</CardTitle>
          <CardDescription>
            Your request has been sent to an administrator. You will be able to sign
            in to the portal as soon as it is approved.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="rounded-lg border bg-muted/40 p-4 space-y-2 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Name</span>
              <span className="font-medium text-right">{user.name}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-muted-foreground">Email</span>
              <span className="font-medium text-right break-all">{user.email}</span>
            </div>
            {requestedAt && (
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Requested</span>
                <span className="font-medium text-right">{requestedAt}</span>
              </div>
            )}
          </div>

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
            Until an administrator grants you a role, this account cannot reach any
            part of the portal. You will be emailed once a decision is made.
          </p>

          <div className="flex flex-col gap-2">
            <Button onClick={recheck} disabled={checking} className="w-full">
              <RefreshCw className={`h-4 w-4 mr-2 ${checking ? "animate-spin" : ""}`} />
              {checking ? "Checking…" : "Check again"}
            </Button>
            <Button variant="outline" onClick={logout} className="w-full">
              <LogOut className="h-4 w-4 mr-2" />
              Sign out
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
