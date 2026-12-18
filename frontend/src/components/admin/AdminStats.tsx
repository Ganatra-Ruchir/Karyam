"use client";

import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useState } from "react";
import { UsersIcon, Settings2Icon, AlertTriangleIcon } from "lucide-react";
import { adminAPI } from "@/lib/api";
import { useHasPermission } from "@/components/PermissionGuard";

interface AdminStatsProps {
  /** Kept for callers that gate the row on their own page-level load. */
  isLoading?: boolean;
}

interface Stats {
  totalUsers: number;
  activeUsers: number;
  pendingApprovals: number;
  systemAlerts: number;
  systemAlertWindowDays?: number;
}

/**
 * The Admin Dashboard's tile row.
 *
 * Three figures, all of them real. Two things this component used to do have
 * gone:
 *
 * - On a failed request it substituted 145 users / 98 active / 7 approvals /
 *   3 alerts and rendered them as though they had come from the database. An
 *   administrator reading an invented headcount is worse off than one reading
 *   nothing, so a failure now says so.
 *
 * - A "User Activity" tile showed `activeUsers / totalUsers` under the caption
 *   "Of users active today". `activeUsers` is the count of accounts whose
 *   status is 'active' — nothing to do with today — so the number was wrong
 *   rather than merely imprecise, it repeated what the Total Users tile already
 *   says, and it rendered NaN% on an empty database. Who is actually in today
 *   is on the attendance card below.
 *
 * The two tiles that report work waiting link to the place that work is done,
 * for whoever holds the permission to do it.
 */
export function AdminStats({ isLoading = false }: AdminStatsProps) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  const canApproveSignups = useHasPermission("approve_signups");
  const canViewActivityLogs = useHasPermission("view_activity_logs");

  useEffect(() => {
    if (isLoading) return;

    let cancelled = false;

    const fetchStats = async () => {
      setLoading(true);
      try {
        const data = await adminAPI.getStats();
        if (cancelled) return;
        setStats(data);
        setFailed(false);
      } catch {
        if (cancelled) return;
        setStats(null);
        setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchStats();
    return () => {
      cancelled = true;
    };
  }, [isLoading]);

  const busy = isLoading || loading;
  const alertWindow = stats?.systemAlertWindowDays ?? 7;

  const tile = (
    key: string,
    title: string,
    icon: React.ReactNode,
    value: number | undefined,
    caption: string,
    href?: string,
  ) => {
    const body = (
      <Card className={href ? "transition-colors hover:border-primary" : undefined}>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
          {icon}
        </CardHeader>
        <CardContent>
          {busy ? (
            <>
              <Skeleton className="h-8 w-20" />
              <Skeleton className="mt-2 h-3 w-28" />
            </>
          ) : failed ? (
            <>
              <div className="text-2xl font-bold text-muted-foreground">—</div>
              <p className="text-xs text-muted-foreground">Could not be loaded</p>
            </>
          ) : (
            <>
              <div className="text-2xl font-bold">{value ?? 0}</div>
              <p className="text-xs text-muted-foreground">{caption}</p>
            </>
          )}
        </CardContent>
      </Card>
    );

    // No link while the figures are unknown — it would promise a queue we have
    // not been able to count.
    return href && !busy && !failed ? (
      <Link key={key} href={href} className="block">
        {body}
      </Link>
    ) : (
      <div key={key}>{body}</div>
    );
  };

  return (
    <div className="space-y-2">
      {failed && !busy && (
        <p className="text-xs text-destructive">
          These figures could not be loaded. Everything below is unaffected.
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {tile(
          "users",
          "Total Users",
          <UsersIcon className="h-4 w-4 text-muted-foreground" />,
          stats?.totalUsers,
          `${stats?.activeUsers ?? 0} with an active account`,
        )}
        {tile(
          "approvals",
          "Pending Approvals",
          <Settings2Icon className="h-4 w-4 text-muted-foreground" />,
          stats?.pendingApprovals,
          (stats?.pendingApprovals ?? 0) > 0 ? "Signups waiting for review" : "Nothing waiting for review",
          canApproveSignups ? "/dashboard/users?tab=approvals" : undefined,
        )}
        {tile(
          "alerts",
          "System Alerts",
          <AlertTriangleIcon className="h-4 w-4 text-muted-foreground" />,
          stats?.systemAlerts,
          (stats?.systemAlerts ?? 0) > 0
            ? `Errors logged in the last ${alertWindow} days`
            : `No errors in the last ${alertWindow} days`,
          canViewActivityLogs ? "/dashboard/organization?tab=logs" : undefined,
        )}
      </div>
    </div>
  );
}
