"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Bell, CalendarCheck, ClipboardList, FileText, FolderKanban,
  Loader2, Plane, Receipt, UserRound,
} from "lucide-react";
import { ErrorState } from "@/components/ui/error-state";
import { formatDateTime, formatINR } from "@/lib/format";
import { formatDay } from "@/lib/leaveDates";
import { useAuth } from "@/contexts/AuthContext";
import MarkAttendance from "@/components/MarkAttendance";
import CompetitionLeaderboard from "@/components/Dashboard/CompetitionLeaderboard";
import MyAppointmentLetters from "@/components/hr/MyAppointmentLetters";
import MyResignation from "@/components/hr/lifecycle/MyResignation";
import MyDataPrivacy from "@/components/hr/MyDataPrivacy";
import { tasksAPI } from "@/lib/api/tasksAPI";
import { leaveAPI } from "@/lib/api/leaveAPI";
import { getAllProjects } from "@/lib/api/projectsAPI";
import selfServiceAPI from "@/lib/api/selfServiceAPI";
import notificationAPI from "@/lib/api/notificationAPI";

/**
 * Team Member dashboard — the personal view.
 *
 * Deliberately holds nothing organisation-wide: personal tasks, attendance,
 * leave, payslips, reimbursements, profile, assigned projects and announcements.
 * The administrative counterpart lives at /dashboard.
 *
 * Every panel loads independently and fails independently: one endpoint the
 * viewer lacks permission for must not blank the whole page.
 */

const statusTone = (status: string): string =>
  ({
    approved: "bg-success-subtle text-success",
    paid: "bg-success-subtle text-success",
    completed: "bg-success-subtle text-success",
    rejected: "bg-error-subtle text-error",
    pending: "bg-warning-subtle text-warning",
  }[status] ?? "bg-muted text-muted-foreground");

interface PanelState<T> {
  data: T;
  loading: boolean;
  /** Set when the panel failed for a reason other than the viewer lacking access. */
  error?: unknown;
}

const isForbidden = (error: unknown): boolean =>
  (error as { response?: { status?: number } })?.response?.status === 403;

export default function TeamMemberDashboardPage() {
  const { user } = useAuth();

  const [tasks, setTasks] = useState<PanelState<any[]>>({ data: [], loading: true });
  const [leaves, setLeaves] = useState<PanelState<any[]>>({ data: [], loading: true });
  const [projects, setProjects] = useState<PanelState<any[]>>({ data: [], loading: true });
  const [payslips, setPayslips] = useState<PanelState<any[]>>({ data: [], loading: true });
  const [reimbursements, setReimbursements] = useState<PanelState<any[]>>({ data: [], loading: true });
  const [announcements, setAnnouncements] = useState<PanelState<any[]>>({ data: [], loading: true });

  /** Settle a panel whether the call succeeds or fails; never throw upward. */
  const load = useCallback(
    async <T,>(
      fetcher: () => Promise<T>,
      setter: React.Dispatch<React.SetStateAction<PanelState<T>>>,
      fallback: T,
    ) => {
      try {
        setter({ data: await fetcher(), loading: false });
      } catch (error) {
        // A panel the viewer has no access to is simply empty; anything else is shown.
        setter({ data: fallback, loading: false, error: isForbidden(error) ? undefined : error });
      }
    },
    [],
  );

  useEffect(() => {
    load(
      async () => {
        const result = await tasksAPI.getAll();
        return Array.isArray(result) ? result : [];
      },
      setTasks,
      [],
    );

    load(
      async () => {
        const result = await leaveAPI.getAll();
        const list = Array.isArray(result) ? result : (result as any)?.leaves ?? [];
        return list.slice(0, 5);
      },
      setLeaves,
      [],
    );

    load(
      async () => {
        const result = await getAllProjects();
        const list = Array.isArray(result) ? result : (result as any)?.projects ?? [];
        return list.slice(0, 5);
      },
      setProjects,
      [],
    );

    load(
      async () => {
        const result = await selfServiceAPI.getPayslips({ limit: 3 });
        return Array.isArray(result) ? result.slice(0, 3) : [];
      },
      setPayslips,
      [],
    );

    load(
      async () => {
        const result = await selfServiceAPI.getReimbursements({ limit: 5 });
        return Array.isArray(result) ? result.slice(0, 5) : [];
      },
      setReimbursements,
      [],
    );

    load(
      async () => {
        const result = await notificationAPI.getAll(false, 5);
        const list = Array.isArray(result) ? result : (result as any)?.notifications ?? [];
        return list.slice(0, 5);
      },
      setAnnouncements,
      [],
    );
  }, [load]);

  const openTasks = tasks.data.filter((t: any) => t.status !== "completed");
  const completedTasks = tasks.data.filter((t: any) => t.status === "completed");
  const completionRate = tasks.data.length
    ? Math.round((completedTasks.length / tasks.data.length) * 100)
    : 0;

  const panelBody = <T,>(state: PanelState<T[]>, empty: string, render: () => React.ReactNode) => {
    if (state.loading) {
      return (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      );
    }
    if (state.error !== undefined) {
      return <ErrorState compact error={state.error} fallback="This panel could not be loaded" />;
    }
    if (state.data.length === 0) {
      return <p className="py-6 text-center text-sm text-muted-foreground">{empty}</p>;
    }
    return render();
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title={`Welcome${user?.name ? `, ${user.name.split(" ")[0]}` : ""}`}
          description="Your tasks, attendance, absence and payslips."
          icon={UserRound}
        />

        {/* Attendance — the one action most people come here to take */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarCheck className="h-5 w-5" />
              Attendance
            </CardTitle>
          </CardHeader>
          <CardContent>
            <MarkAttendance />
          </CardContent>
        </Card>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Personal tasks */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ClipboardList className="h-5 w-5" />
                Tasks
                <Link href="/dashboard/tasks" className="ml-auto text-xs font-normal text-primary hover:underline">
                  View all
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {tasks.loading ? (
                <div className="flex justify-center py-6">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : tasks.error !== undefined ? (
                <ErrorState compact error={tasks.error} fallback="Your tasks could not be loaded" />
              ) : (
                <>
                  <div>
                    <div className="mb-1 flex justify-between text-sm">
                      <span>{completedTasks.length} of {tasks.data.length} complete</span>
                      <span className="font-semibold">{completionRate}%</span>
                    </div>
                    <Progress value={completionRate} />
                  </div>
                  {openTasks.length === 0 ? (
                    <p className="py-2 text-center text-sm text-muted-foreground">
                      Nothing outstanding
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {openTasks.slice(0, 5).map((task: any) => (
                        <div key={task._id} className="flex items-center gap-2 rounded-lg border p-2">
                          <span className="min-w-0 flex-1 truncate text-sm">{task.title}</span>
                          <Badge variant="outline" className="text-xs capitalize">
                            {String(task.status).replace("-", " ")}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* Leave status */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Plane className="h-5 w-5" />
                Leave
                <Link
                  href="/dashboard/self-service/apply-leave"
                  className="ml-auto text-xs font-normal text-primary hover:underline"
                >
                  Apply
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {panelBody(leaves, "No absence requests", () => (
                <div className="space-y-2">
                  {leaves.data.map((leave: any) => (
                    <div key={leave._id} className="flex items-center gap-2 rounded-lg border p-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium capitalize">{leave.leaveType}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDay(leave.startDate)} – {formatDay(leave.endDate)}
                        </p>
                      </div>
                      <Badge className={`text-xs capitalize ${statusTone(leave.status)}`}>
                        {leave.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Assigned projects */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FolderKanban className="h-5 w-5" />
                My Projects
                <Link href="/dashboard/projects" className="ml-auto text-xs font-normal text-primary hover:underline">
                  View all
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {panelBody(projects, "No projects assigned", () => (
                <div className="space-y-2">
                  {projects.data.map((project: any) => (
                    <Link
                      key={project._id}
                      href={`/dashboard/projects/${project._id}`}
                      className="flex items-center gap-2 rounded-lg border p-2 transition-colors hover:bg-muted/50"
                    >
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {project.name}
                      </span>
                      {project.status && (
                        <Badge variant="outline" className="text-xs capitalize">
                          {project.status}
                        </Badge>
                      )}
                    </Link>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Payslips */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FileText className="h-5 w-5" />
                Payslips
                <Link href="/dashboard/self-service" className="ml-auto text-xs font-normal text-primary hover:underline">
                  View all
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {panelBody(payslips, "No payslips available", () => (
                <div className="space-y-2">
                  {payslips.data.map((payslip: any) => (
                    <div key={payslip._id} className="flex items-center gap-2 rounded-lg border p-2">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">
                          {payslip.month}/{payslip.year}
                        </p>
                      </div>
                      <span className="text-sm font-semibold">{formatINR(payslip.netSalary ?? 0)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Reimbursements */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="h-5 w-5" />
                Reimbursements
                <Link href="/dashboard/self-service" className="ml-auto text-xs font-normal text-primary hover:underline">
                  Submit
                </Link>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {panelBody(reimbursements, "No reimbursement requests", () => (
                <div className="space-y-2">
                  {reimbursements.data.map((claim: any) => (
                    <div key={claim._id} className="flex items-center gap-2 rounded-lg border p-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">
                          {claim.title || claim.category}
                        </p>
                        <p className="text-xs text-muted-foreground">{formatINR(claim.amount ?? 0)}</p>
                      </div>
                      <Badge className={`text-xs capitalize ${statusTone(claim.status)}`}>
                        {claim.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>

          {/* Announcements — the notification feed, which is the real source.
              Nothing is invented here. */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Bell className="h-5 w-5" />
                Announcements
              </CardTitle>
            </CardHeader>
            <CardContent>
              {panelBody(announcements, "Nothing new", () => (
                <div className="space-y-2">
                  {announcements.data.map((item: any) => (
                    <div key={item._id} className="rounded-lg border p-2">
                      <p className="text-sm font-medium">{item.title}</p>
                      <p className="text-xs text-muted-foreground">{item.message}</p>
                      {item.createdAt && (
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {formatDateTime(item.createdAt)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        <CompetitionLeaderboard />

        {/* Employment: the member's own letter, resignation and personal data. */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <MyAppointmentLetters />
          <MyResignation />
          <MyDataPrivacy />
        </div>

        {/* Personal profile */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <UserRound className="h-5 w-5" />
              My Profile
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-medium">{user?.name}</p>
              <p className="text-sm text-muted-foreground">{user?.email}</p>
            </div>
            <Link href="/dashboard/profile">
              <Button variant="outline">View Profile</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
