"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/contexts/PermissionContext";
import { ADMIN_DASHBOARD_PATH, personalDashboardPath } from "@/config/dashboardRouting";
import { Spinner } from "@/components/ui/spinner";

/**
 * /dashboard is a router, not a page.
 *
 * The admin, manager and personal dashboards are separate routes so each
 * loads only its own data — a team member never fires the admin queries that
 * would 403 for them. This decides which one you land on, in one hop.
 *
 * The choice is made on permissions (see config/dashboardRouting), never a
 * role label. Every destination is reachable directly by anyone entitled to
 * it; this only picks a default. The session gates (login, approval,
 * temporary password, onboarding) run in the dashboard layout.
 */
export default function DashboardIndex() {
  const router = useRouter();
  const { isAuthenticated, loading: authLoading, user } = useAuth();
  const { hasPermission, hasAnyPermission, loading: permsLoading } = usePermissions();

  useEffect(() => {
    if (authLoading || permsLoading || !isAuthenticated) return;
    const isRoot = user?.role === "root";
    router.replace(
      isRoot || hasPermission("access_admin_dashboard")
        ? ADMIN_DASHBOARD_PATH
        : personalDashboardPath(isRoot, hasAnyPermission)
    );
  }, [authLoading, permsLoading, isAuthenticated, user, hasPermission, hasAnyPermission, router]);

  return <Spinner center size="lg" label="Opening your dashboard" className="min-h-[50vh]" />;
}
