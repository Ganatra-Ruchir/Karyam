"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarClock, Clock, HeartHandshake, House, Timer, type LucideIcon } from "lucide-react";
import approvalsAPI, { type ApprovalSection, type TimeQueueCounts } from "@/lib/api/approvalsAPI";
import { ruleFor } from "@/config/routePermissions";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";

type TimeQueueKey = "regularizations" | "wfh" | "compOff" | "overtime" | "leaveDonations";

/**
 * Time & Attendance queues decided on their own pages rather than in the
 * Approvals hub. `coveredBy` names the hub section that already lists the same
 * requests, so a caller who has that section is not shown them twice.
 */
const TIME_QUEUES: Array<{ key: TimeQueueKey; label: string; href: string; icon: LucideIcon; coveredBy?: ApprovalSection }> = [
  { key: "regularizations", label: "Attendance corrections", href: "/dashboard/teams/attendance-review?tab=corrections", icon: CalendarClock },
  { key: "wfh", label: "Work-from-home requests", href: "/dashboard/teams/wfh", icon: House },
  { key: "compOff", label: "Comp-off claims", href: "/dashboard/teams/comp-off", icon: Timer },
  { key: "overtime", label: "Overtime", href: "/dashboard/teams/overtime", icon: Clock, coveredBy: "overtime" },
  { key: "leaveDonations", label: "Leave donations", href: "/dashboard/self-service/leave-donation", icon: HeartHandshake },
];

export interface TimeQueueLink {
  key: TimeQueueKey;
  label: string;
  href: string;
  icon: LucideIcon;
  count: number;
}

/**
 * Counts for the Time & Attendance queues the caller can open, minus any the
 * hub already shows. A queue whose page the route guard would refuse is left
 * out, so a count never links to an access-denied screen.
 */
export function useTimeQueueLinks(hubSections: ApprovalSection[] | undefined) {
  const { user } = useAuth();
  const { hasAnyPermission } = usePermissions();
  const [counts, setCounts] = useState<TimeQueueCounts | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      setCounts(await approvalsAPI.getTimeQueueCounts());
    } catch {
      // The hub and dashboard still work without these counts; they just omit the rows.
      setCounts(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const isRoot = user?.role === "root";
  const canOpen = (href: string) => {
    const rule = ruleFor(href.split("?")[0]);
    if (!rule || rule.access === "open") return true;
    if (rule.access === "root") return isRoot;
    return isRoot || hasAnyPermission(rule.access);
  };
  const links: TimeQueueLink[] = counts
    ? TIME_QUEUES
      .filter((q) => !(q.coveredBy && hubSections?.includes(q.coveredBy)))
      .filter((q) => canOpen(q.href))
      .map((q) => ({ key: q.key, label: q.label, href: q.href, icon: q.icon, count: counts[q.key] ?? 0 }))
    : [];

  return { links, loading, reload };
}
