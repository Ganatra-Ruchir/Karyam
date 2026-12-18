"use client";

// Shared shell for every page under /dashboard, mounted once and kept across
// navigations: the session gate, the chrome (sidebar, navbar, policy banner),
// and route access.
//
// Route access is enforced here too. Every page passes through
// RouteAccessGuard, so a page is covered by adding a line to
// config/routePermissions rather than by remembering to wrap it.
//
// Pages written before the shell was hoisted still render <Layout> themselves;
// inside this one that is a pass-through (see components/Layout.tsx).
import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Layout from "@/components/Layout";
import { RouteAccessGuard } from "@/components/RouteAccessGuard";
import { Spinner } from "@/components/ui/spinner";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Holds the dashboard until the session is known, then sends anyone who cannot
 * use it to the right screen. The account gates mirror the server's 403s and
 * its order: approval, then the temporary password, then onboarding.
 *
 * Only the first resolution blocks rendering. AuthContext's loading flag also
 * rises during later auth calls, and unmounting the page then would throw away
 * whatever the person was doing.
 */
function SessionGate({ children }: { children: React.ReactNode }) {
  const { loading, isAuthenticated, user } = useAuth();
  const router = useRouter();
  const [resolved, setResolved] = useState(false);

  useEffect(() => {
    if (!loading) setResolved(true);
  }, [loading]);

  useEffect(() => {
    if (loading) return;
    if (!isAuthenticated) {
      router.replace("/login");
      return;
    }
    if (user?.approvalPending) router.replace("/pending-approval");
    else if (user?.mustChangePassword) router.replace("/change-password");
    else if (user?.onboardingRequired) router.replace("/onboarding");
  }, [loading, isAuthenticated, user, router]);

  if (!resolved && loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-background">
        <Spinner size="lg" label="Checking your session" />
      </div>
    );
  }

  if (!isAuthenticated) return null;
  return <>{children}</>;
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <SessionGate>
      <Layout>
        <RouteAccessGuard>{children}</RouteAccessGuard>
      </Layout>
    </SessionGate>
  );
}
