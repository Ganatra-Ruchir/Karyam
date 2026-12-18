"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import {
  ArrowRight, Banknote, CalendarOff, ClipboardCheck, ClipboardList, Clock, FileCheck,
  HandCoins, LogOut, Receipt, UserCheck, Wallet,
} from "lucide-react";
import { approvalsAPI, type ApprovalSection, type ApprovalStats } from "@/lib/api/approvalsAPI";
import { tasksAPI } from "@/lib/api/tasksAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { useTimeQueueLinks } from "@/components/approvals/timeQueues";

/**
 * Everything waiting on a decision, in one place. Every row links at the queue
 * that clears it; a queue with nothing pending is left out rather than shown as
 * a zero.
 */

interface Row {
  key: string;
  label: string;
  count: number;
  href: string;
  icon: typeof ClipboardCheck;
}

const APPROVALS_HREF = "/dashboard/teams/approvals";

const SECTION_ROWS: Array<{ section: ApprovalSection; label: string; icon: typeof ClipboardCheck }> = [
  { section: "leaves", label: "Absence requests", icon: CalendarOff },
  { section: "attendance", label: "Attendance reviews", icon: Clock },
  { section: "overtime", label: "Overtime", icon: Clock },
  { section: "reimbursements", label: "Reimbursements", icon: Receipt },
  { section: "encashments", label: "Leave encashments", icon: HandCoins },
  { section: "settlements", label: "Full & final settlements", icon: Banknote },
  { section: "releases", label: "Document releases", icon: FileCheck },
  { section: "payrollRuns", label: "Payroll runs", icon: Wallet },
  { section: "expenses", label: "Expenses", icon: Receipt },
  { section: "separations", label: "Separations", icon: LogOut },
  { section: "probations", label: "Probations", icon: UserCheck },
];

const REFRESH_EVENTS = [
  "reimbursement:created", "reimbursement:statusChanged", "leaveEncashment:created", "leaveEncashment:updated",
  "settlement:updated", "financialDocumentRelease:created", "financialDocumentRelease:actioned",
  "financialDocumentRelease:sent", "payroll:runUpdated",
  "leave:created", "leave:updated", "attendance:updated",
];

export default function PendingApprovals() {
  const [stats, setStats] = useState<ApprovalStats | null>(null);
  const [taskReviews, setTaskReviews] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // A caller with no hub queue (403 on stats) may still decide time requests as a manager.
  const timeQueues = useTimeQueueLinks(loading ? undefined : stats?.sections ?? []);
  const reloadTimeQueues = timeQueues.reload;

  const load = useCallback(async () => {
    // The queues live in different modules and fail independently: a task queue
    // that is unavailable should not blank the approval counts.
    const [approvals, reviews] = await Promise.all([
      approvalsAPI.getStats().catch((err) => err as Error & { response?: { status?: number } }),
      tasksAPI.awaitingMyReview({ mine: true }).catch(() => null),
    ]);

    if (approvals instanceof Error) {
      setStats(null);
      // 403 means the caller approves nothing; that is not an error to show.
      setError(approvals.response?.status === 403 ? null : describeRequestError(approvals, "Pending approvals could not be loaded"));
    } else {
      setStats(approvals);
      setError(null);
    }
    setTaskReviews(reviews ? reviews.length : null);
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    await Promise.all([load(), reloadTimeQueues()]);
  }, [load, reloadTimeQueues]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefetch(REFRESH_EVENTS, refresh, { debounceMs: 1000 });

  const rows: Row[] = [
    ...SECTION_ROWS
      .filter(({ section }) => stats?.sections?.includes(section))
      .map(({ section, label, icon }) => ({
        key: section,
        label,
        count: stats?.[section] ?? 0,
        href: `${APPROVALS_HREF}?tab=${section}`,
        icon,
      })),
    ...(loading ? [] : timeQueues.links.map(({ key, label, href, icon, count }) => ({ key: `time-${key}`, label, href, icon, count }))),
    { key: "tasks", label: "Task reviews", count: taskReviews ?? 0, href: "/dashboard/feedback", icon: ClipboardList },
  ].filter((row) => row.count > 0);

  const total = rows.reduce((sum, row) => sum + row.count, 0);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center justify-between text-base">
          <span className="flex items-center gap-2">
            <ClipboardCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Pending Approvals
          </span>
          {loading ? <Skeleton className="h-5 w-8" /> : <Badge variant="secondary">{total}</Badge>}
        </CardTitle>
        <CardDescription>Everything waiting on a decision.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : error ? (
          <ErrorState compact message={error} onRetry={load} />
        ) : rows.length === 0 ? (
          <p className="py-2 text-center text-sm text-muted-foreground">Nothing is waiting for a decision</p>
        ) : (
          rows.map(({ key, label, count, href, icon: Icon }) => (
            <Link
              key={key}
              href={href}
              className="flex items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary hover:bg-muted/50"
            >
              <Icon className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="flex-1 text-sm font-medium">{label}</span>
              <Badge variant="secondary">{count}</Badge>
              <ArrowRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  );
}
