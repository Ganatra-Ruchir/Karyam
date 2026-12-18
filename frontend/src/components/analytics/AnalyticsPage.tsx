//path: frontend/src/components/analytics/AnalyticsPage.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  Clock,
  LayoutDashboard,
  MoveRight,
  Timer,
} from "lucide-react";
import Link from "next/link";
import { ErrorState } from "@/components/ui/error-state";
import { PageShell } from "@/components/shared/PageShell";
import { PageHeader } from "@/components/shared/PageHeader";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";
import { getWorkSummary, type WorkSummary } from "@/lib/api/analyticsAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { resolveScore } from "@/lib/performanceBands";
import { formatNumberIN, todayInputValue } from "@/lib/format";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Months back the period picker offers. A year of history is plenty here. */
const HISTORY_MONTHS = 12;

/** The last HISTORY_MONTHS months, counted back from this month on the organisation's calendar. */
function buildPeriodOptions() {
  const [year, month] = todayInputValue().split("-").map(Number);
  return Array.from({ length: HISTORY_MONTHS }, (_, i) => {
    const d = new Date(year, month - 1 - i, 1);
    return {
      value: `${d.getFullYear()}-${d.getMonth() + 1}`,
      label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`,
      year: d.getFullYear(),
      month: d.getMonth() + 1,
    };
  });
}

/**
 * The Analytics Dashboard.
 *
 * It used to report Total Sales, Total Orders, Average Order Value and Product
 * Categories — a storefront's numbers, in a workforce system that sells nothing.
 * Those are gone, along with the calls that fetched them.
 *
 * What it reports now is what was actually asked for: tasks given this month,
 * how many were finished on time, how many were submitted late, an attendance
 * score, and hours worked. Every figure comes from GET /analytics/work-summary,
 * which computes them server-side from tasks and attendance.
 */
export default function AnalyticsPage() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  // Whoever can read the whole organisation's figures gets the scope switch;
  // everyone else sees their own, which needs no permission at all. Mirrors the
  // server: org-wide analytics, or both the task-wide and attendance-wide grants.
  const canSeeOrganization =
    user?.role === "root"
    || hasPermission("view_analytics")
    || (hasPermission("view_all_team_member_tasks") && hasPermission("view_all_team_member_attendance"));

  const periodOptions = useMemo(() => buildPeriodOptions(), []);
  const [period, setPeriod] = useState(periodOptions[0].value);
  const [scope, setScope] = useState<"user" | "organization">("user");

  const [summary, setSummary] = useState<WorkSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const selected = periodOptions.find(o => o.value === period) ?? periodOptions[0];

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await getWorkSummary({
        year: selected.year,
        month: selected.month,
        scope: canSeeOrganization ? scope : "user",
      });
      setSummary(data);
    } catch (err) {
      setSummary(null);
      setError(describeRequestError(err, "These figures could not be loaded just now."));
    } finally {
      setLoading(false);
    }
  }, [selected.year, selected.month, scope, canSeeOrganization]);

  useEffect(() => {
    load();
  }, [load]);

  const tiles = summary
    ? [
        {
          key: "assigned",
          label: "Tasks given this month",
          value: summary.tasksAssigned,
          hint:
            summary.stillOpen > 0
              ? `${summary.stillOpen} not submitted yet`
              : "All submitted",
          icon: ClipboardList,
          tone: "text-blue-600 dark:text-blue-400",
        },
        {
          key: "onTime",
          label: "Finished on time",
          value: summary.finishedOnTime,
          hint: `${resolveScore(summary.onTimeRate)}% of submissions`,
          icon: CheckCircle2,
          tone: "text-emerald-600 dark:text-emerald-400",
        },
        {
          key: "late",
          label: "Submitted late",
          value: summary.submittedLate,
          hint:
            summary.submittedLate === 0
              ? "Nothing overdue"
              : "Past the due date",
          icon: Clock,
          tone: "text-amber-600 dark:text-amber-400",
        },
        {
          key: "attendance",
          label: "Attendance score",
          value: `${resolveScore(summary.attendanceScore)}%`,
          hint: `${summary.daysPresent} of ${summary.daysExpected} working days`,
          icon: CalendarCheck,
          tone: "text-purple-600 dark:text-purple-400",
        },
        {
          key: "hours",
          label: "Work hours",
          value: formatNumberIN(summary.workHours),
          hint: `${summary.averageHoursPerDay} h/day average`,
          icon: Timer,
          tone: "text-sky-600 dark:text-sky-400",
        },
      ]
    : [];

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Analytics Dashboard"
            description={
              scope === "organization"
                ? "Task delivery, attendance and hours across the organisation."
                : "Your task delivery, attendance and hours."
            }
            icon={LayoutDashboard}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {canSeeOrganization && (
                  <Select
                    value={scope}
                    onValueChange={(v) => setScope(v as "user" | "organization")}
                  >
                    <SelectTrigger className="w-[170px]" aria-label="Whose figures">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="user">My figures</SelectItem>
                      <SelectItem value="organization">Whole organisation</SelectItem>
                    </SelectContent>
                  </Select>
                )}
                <Select value={period} onValueChange={setPeriod}>
                  <SelectTrigger className="w-[170px]" aria-label="Month">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {periodOptions.map(o => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {hasPermission("view_analytics") && (
                  <Button asChild variant="outline" className="gap-2">
                    <Link href="/dashboard/analytics/comprehensive">
                      <LayoutDashboard className="h-4 w-4" />
                      Organisation Analytics
                      <MoveRight className="h-4 w-4" />
                    </Link>
                  </Button>
                )}
              </div>
            }
          />

          {error && (
            <Card className="border-destructive/40">
              <CardContent className="p-2">
                <ErrorState message={error} onRetry={load} />
              </CardContent>
            </Card>
          )}

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {loading && !summary
              ? Array.from({ length: 5 }).map((_, i) => (
                  <Card key={i}>
                    <CardContent className="p-6">
                      <div className="h-4 w-24 animate-pulse rounded bg-muted" />
                      <div className="mt-3 h-8 w-16 animate-pulse rounded bg-muted" />
                    </CardContent>
                  </Card>
                ))
              : tiles.map(({ key, label, value, hint, icon: Icon, tone }) => (
                  <Card key={key}>
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                        <Icon className={`h-4 w-4 ${tone}`} />
                        {label}
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="text-3xl font-bold">{value}</div>
                      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
                    </CardContent>
                  </Card>
                ))}
          </div>

          {summary && (
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Delivery this month</CardTitle>
                  <CardDescription>
                    {selected.label} — {summary.tasksAssigned} task
                    {summary.tasksAssigned === 1 ? "" : "s"} assigned
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {summary.tasksAssigned === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">
                      No tasks were assigned in this period.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">On time</span>
                          <span className="font-semibold">{summary.finishedOnTime}</span>
                        </div>
                        <Progress
                          value={(summary.finishedOnTime / summary.tasksAssigned) * 100}
                          className="h-2"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Late</span>
                          <span className="font-semibold">{summary.submittedLate}</span>
                        </div>
                        <Progress
                          value={(summary.submittedLate / summary.tasksAssigned) * 100}
                          className="h-2"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-muted-foreground">Still open</span>
                          <span className="font-semibold">{summary.stillOpen}</span>
                        </div>
                        <Progress
                          value={(summary.stillOpen / summary.tasksAssigned) * 100}
                          className="h-2"
                        />
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Attendance and hours</CardTitle>
                  <CardDescription>
                    Weekends, holidays and approved absence are excluded from the
                    expected days.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">Attendance score</span>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-bold">
                        {resolveScore(summary.attendanceScore)}%
                      </span>
                      <Badge
                        variant={resolveScore(summary.attendanceScore) >= 90 ? "default" : "secondary"}
                      >
                        {resolveScore(summary.attendanceScore) >= 90
                          ? "On track"
                          : resolveScore(summary.attendanceScore) >= 75
                            ? "Watch"
                            : "Below target"}
                      </Badge>
                    </div>
                  </div>
                  <Progress value={resolveScore(summary.attendanceScore)} className="h-2" />

                  <div className="grid gap-3 sm:grid-cols-2 pt-2">
                    <div className="rounded-xl border p-3">
                      <p className="text-xs text-muted-foreground">Days present</p>
                      <p className="text-lg font-semibold">
                        {summary.daysPresent}
                        <span className="text-sm font-normal text-muted-foreground">
                          {" "}/ {summary.daysExpected}
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="text-xs text-muted-foreground">Total hours</p>
                      <p className="text-lg font-semibold">
                        {formatNumberIN(summary.workHours)}
                      </p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="text-xs text-muted-foreground">Average per day</p>
                      <p className="text-lg font-semibold">{summary.averageHoursPerDay} h</p>
                    </div>
                    <div className="rounded-xl border p-3">
                      <p className="text-xs text-muted-foreground">Target per day</p>
                      <p className="text-lg font-semibold">{summary.targetHoursPerDay} h</p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      </PageShell>
    </>
  );
}
