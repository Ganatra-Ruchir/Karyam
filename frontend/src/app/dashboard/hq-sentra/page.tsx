"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Activity, Users, CheckSquare, Calendar, Briefcase,
  Download, RefreshCw, Clock, ChevronLeft, ChevronRight, Loader2,
} from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { IconButton } from "@/components/ui/icon-button";
import { SubmitButton } from "@/components/ui/submit-button";
import { downloadCsv, toCsv } from "@/lib/csvExport";
import { fetchAllPages } from "@/lib/api/pagination";
import { formatDate, formatDateTime, formatNumberIN, formatTime, todayInputValue } from "@/lib/format";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { usePermissions } from "@/contexts/PermissionContext";
import { describeRequestError } from "@/lib/api/requestError";
import { formatRupees } from "@/lib/api/projectsAPI";
import {
  hqSentraAPI,
  type HQSentraDashboard,
  type HQSentraMember,
  type HQSentraPagination,
  type HQSentraRows,
  type HQSentraTab,
} from "@/lib/api/hqSentraAPI";

const PAGE_SIZE = 25;

/** Which grant each data tab needs; the server answers 403 without it. */
const TAB_PERMISSIONS: Record<HQSentraTab, string> = {
  tasks: "view_all_team_member_tasks",
  activities: "view_all_team_member_activities",
  attendance: "view_all_team_member_attendance",
  leaves: "view_all_team_member_leaves",
  projects: "view_all_team_member_projects",
};

const TAB_LABELS: Record<HQSentraTab, string> = {
  tasks: "Tasks",
  activities: "Activities",
  attendance: "Attendance",
  leaves: "Absences",
  projects: "Projects",
};

const personName = (p?: { firstName?: string; lastName?: string } | null) =>
  p ? `${p.firstName ?? ""} ${p.lastName ?? ""}`.trim() || "—" : "—";

type Column<T> = [header: string, cell: (row: T) => unknown];

const EXPORT_COLUMNS: { [K in HQSentraTab]: Column<HQSentraRows[K]>[] } = {
  tasks: [
    ["Title", r => r.title],
    ["Status", r => r.status],
    ["Priority", r => r.priority],
    ["Assigned to", r => r.assignedTo?.name],
    ["Assigned by", r => r.assignedBy?.name],
    ["Project", r => r.project?.name],
    ["Due", r => formatDate(r.dueDate)],
  ],
  activities: [
    ["When", r => formatDateTime(r.timestamp)],
    ["Who", r => r.user?.name],
    ["Action", r => r.action],
    ["Resource", r => r.resource],
    ["Status", r => r.status],
    ["Details", r => r.details],
  ],
  attendance: [
    ["Team member", r => personName(r.teamMember)],
    ["Date", r => formatDate(r.date)],
    ["Status", r => r.status],
    ["Location", r => r.workLocation],
    ["In", r => formatTime(r.checkIn)],
    ["Out", r => formatTime(r.checkOut)],
    ["Hours", r => (typeof r.totalHours === "number" ? r.totalHours.toFixed(2) : "")],
  ],
  leaves: [
    ["Team member", r => personName(r.teamMember)],
    ["Type", r => r.leaveType],
    ["Status", r => r.status],
    ["From", r => formatDate(r.startDate)],
    ["To", r => formatDate(r.endDate)],
    ["Days", r => r.totalDays],
  ],
  projects: [
    ["Project", r => r.name],
    ["Status", r => r.status],
    ["Priority", r => r.priority],
    ["Manager", r => personName(r.manager)],
    ["Team size", r => r.team?.length ?? 0],
    ["Progress %", r => r.progress],
    ["Budget (INR)", r => r.budget ?? ""],
    ["Spent (INR)", r => r.spentBudget ?? ""],
  ],
};

const STATUS_COLORS: Record<string, string> = {
  completed: "bg-success-subtle text-success",
  approved: "bg-success-subtle text-success",
  "in-progress": "bg-info-subtle text-info",
  pending: "bg-warning-subtle text-warning",
  rejected: "bg-error-subtle text-error",
  cancelled: "bg-muted text-muted-foreground",
  active: "bg-info-subtle text-info",
  present: "bg-success-subtle text-success",
  absent: "bg-error-subtle text-error",
  late: "bg-warning-subtle text-warning",
};
const PRIORITY_COLORS: Record<string, string> = {
  critical: "bg-error-subtle text-error",
  high: "bg-warning-subtle text-warning",
  medium: "bg-warning-subtle text-warning",
  low: "bg-success-subtle text-success",
};
const statusColor = (status?: string) => (status && STATUS_COLORS[status]) || "bg-muted text-muted-foreground";
const priorityColor = (priority?: string) => (priority && PRIORITY_COLORS[priority]) || "bg-muted text-muted-foreground";

type TabState = { [K in HQSentraTab]?: { rows: HQSentraRows[K][]; pagination: HQSentraPagination; financeVisible?: boolean } };

export default function HQSentraPage() {
  const { hasPermission } = usePermissions();
  const visibleTabs = useMemo(
    () => (Object.keys(TAB_PERMISSIONS) as HQSentraTab[]).filter(tab => hasPermission(TAB_PERMISSIONS[tab])),
    [hasPermission],
  );

  const [dashboard, setDashboard] = useState<HQSentraDashboard | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [teamMembers, setTeamMembers] = useState<HQSentraMember[]>([]);
  const [selectedTeamMember, setSelectedTeamMember] = useState("");
  const [dateRange, setDateRange] = useState({ startDate: "", endDate: "" });
  const [activeTab, setActiveTab] = useState<"overview" | HQSentraTab>("overview");
  const [page, setPage] = useState(1);
  const [tabData, setTabData] = useState<TabState>({});
  const [tabLoading, setTabLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Only the newest tab request may write its rows; a slow earlier one would
  // otherwise overwrite the page that was asked for after it.
  const tabRequest = useRef(0);

  const rangeInverted = !!dateRange.startDate && !!dateRange.endDate && dateRange.endDate < dateRange.startDate;
  const filters = useMemo(
    () => (rangeInverted
      ? null
      : {
          teamMemberId: selectedTeamMember || undefined,
          startDate: dateRange.startDate || undefined,
          endDate: dateRange.endDate || undefined,
        }),
    [selectedTeamMember, dateRange, rangeInverted],
  );

  const fetchDashboard = useCallback(async () => {
    if (!filters) return;
    setDashboardLoading(true);
    try {
      setDashboard(await hqSentraAPI.getDashboard(filters));
    } catch (error) {
      toast({
        title: "Could not load HQ-Sentra",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setDashboardLoading(false);
    }
  }, [filters]);

  const fetchTab = useCallback(async (tab: HQSentraTab, pageNumber: number) => {
    if (!filters) return;
    const ticket = ++tabRequest.current;
    setTabLoading(true);
    try {
      const result = await hqSentraAPI.getTab(tab, filters, pageNumber, PAGE_SIZE);
      if (ticket !== tabRequest.current) return;
      setTabData(prev => ({
        ...prev,
        [tab]: { rows: result.data, pagination: result.pagination, financeVisible: result.financeVisible },
      }));
    } catch (error) {
      if (ticket !== tabRequest.current) return;
      toast({
        title: `Could not load ${TAB_LABELS[tab].toLowerCase()}`,
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      if (ticket === tabRequest.current) setTabLoading(false);
    }
  }, [filters]);

  useEffect(() => { fetchDashboard(); }, [fetchDashboard]);

  useEffect(() => {
    hqSentraAPI.getTeamMembers()
      .then(setTeamMembers)
      .catch(error => toast({
        title: "Could not load the team list",
        description: describeRequestError(error, "The member filter is unavailable."),
        variant: "destructive",
      }));
  }, []);

  useEffect(() => {
    if (activeTab !== "overview") fetchTab(activeTab, page);
  }, [activeTab, page, fetchTab]);

  const refresh = () => {
    fetchDashboard();
    if (activeTab !== "overview") fetchTab(activeTab, page);
  };

  /** Every row matching the current filters, not just the page on screen. */
  const exportAll = async () => {
    if (activeTab === "overview") {
      toast({ title: "Nothing to export", description: "Open one of the data tabs to export its rows." });
      return;
    }
    if (!filters) return;
    const tab = activeTab;
    setExporting(true);
    try {
      const { items, truncated, total } = await fetchAllPages<HQSentraRows[typeof tab]>(
        ({ page: pageNumber, limit }) => hqSentraAPI.getTab(tab, filters, pageNumber, limit),
      );
      if (items.length === 0) {
        toast({ title: "Nothing to export", description: "This tab has no rows for the current filters." });
        return;
      }
      const columns = EXPORT_COLUMNS[tab] as Column<HQSentraRows[typeof tab]>[];
      downloadCsv(toCsv(items, columns), `hq-sentra-${tab}-${todayInputValue()}.csv`);
      toast({
        title: `Exported ${formatNumberIN(items.length)} row${items.length === 1 ? "" : "s"}`,
        description: truncated ? `Stopped at the export limit; ${formatNumberIN(total)} rows match.` : undefined,
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setExporting(false);
    }
  };

  const pager = (tab: HQSentraTab) => {
    const p = tabData[tab]?.pagination;
    if (!p || p.total === 0) return null;
    const first = (p.page - 1) * p.limit + 1;
    const last = Math.min(p.page * p.limit, p.total);
    return (
      <div className="flex items-center justify-between gap-2 pt-4 text-sm text-muted-foreground">
        <span>
          Showing {formatNumberIN(first)}–{formatNumberIN(last)} of {formatNumberIN(p.total)}
        </span>
        <div className="flex items-center gap-2">
          <IconButton
            label="Previous page"
            icon={<ChevronLeft className="h-4 w-4" />}
            variant="outline"
            size="sm"
            onClick={() => setPage(x => Math.max(1, x - 1))}
            disabled={tabLoading || p.page <= 1}
          />
          <span>Page {p.page} of {p.pages}</span>
          <IconButton
            label="Next page"
            icon={<ChevronRight className="h-4 w-4" />}
            variant="outline"
            size="sm"
            onClick={() => setPage(x => x + 1)}
            disabled={tabLoading || p.page >= p.pages}
          />
        </div>
      </div>
    );
  };

  const body = <K extends HQSentraTab>(tab: K, empty: string, render: (row: HQSentraRows[K]) => React.ReactNode) => {
    const rows = (tabData[tab]?.rows ?? []) as HQSentraRows[K][];
    if (tabLoading && rows.length === 0) {
      return (
        <div className="flex justify-center py-8" role="status" aria-label="Loading">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      );
    }
    if (rows.length === 0) return <p className="text-center text-muted-foreground py-8">{empty}</p>;
    return (
      <>
        <div className={tabLoading ? "space-y-3 opacity-60" : "space-y-3"}>{rows.map(render)}</div>
        {pager(tab)}
      </>
    );
  };

  const summary = dashboard?.summary;
  const tiles = summary
    ? [
        { label: "Total Team Members", value: summary.totalTeamMembers, icon: Users, tone: "text-muted-foreground" },
        { label: "Active", value: summary.activeTeamMembers, icon: Users, tone: "text-success" },
        { label: "Total Tasks", value: summary.totalTasks, icon: CheckSquare, tone: "text-muted-foreground" },
        { label: "Projects", value: summary.totalProjects, icon: Briefcase, tone: "text-muted-foreground" },
        { label: "Today Attendance", value: summary.todayAttendance, icon: Calendar, tone: "text-muted-foreground" },
        { label: "Pending Absences", value: summary.pendingLeaves, icon: Calendar, tone: "text-warning" },
      ]
    : [];

  return (
    <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="HQ-Sentra"
            description="Centralized team member monitoring and analytics"
            icon={Activity}
            actions={
              <>
                <Button onClick={refresh} variant="outline" size="sm" disabled={dashboardLoading || tabLoading}>
                  <RefreshCw className={`h-4 w-4 mr-2 ${dashboardLoading || tabLoading ? "animate-spin" : ""}`} aria-hidden="true" />
                  Refresh
                </Button>
                <SubmitButton
                  type="button"
                  onClick={exportAll}
                  pending={exporting}
                  pendingText="Exporting…"
                  variant="outline"
                  size="sm"
                  disabled={activeTab === "overview" || !filters}
                >
                  <Download className="h-4 w-4 mr-2" aria-hidden="true" />
                  Export CSV
                </SubmitButton>
              </>
            }
          />

          {/* Filters */}
          <Card>
            <CardContent className="pt-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-1">
                  <Label htmlFor="hq-member">Team member</Label>
                  <Select value={selectedTeamMember || "all"} onValueChange={(v) => { setSelectedTeamMember(v === "all" ? "" : v); setPage(1); }}>
                    <SelectTrigger id="hq-member">
                      <SelectValue placeholder="All Team Members" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Team Members</SelectItem>
                      {teamMembers.map((member) => (
                        <SelectItem key={member._id} value={member._id}>
                          {personName(member)}{member.department ? ` - ${member.department}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="hq-from">From</Label>
                  <Input
                    id="hq-from"
                    type="date"
                    value={dateRange.startDate}
                    max={dateRange.endDate || undefined}
                    onChange={(e) => { setDateRange({ ...dateRange, startDate: e.target.value }); setPage(1); }}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="hq-to">To (inclusive)</Label>
                  <Input
                    id="hq-to"
                    type="date"
                    value={dateRange.endDate}
                    min={dateRange.startDate || undefined}
                    onChange={(e) => { setDateRange({ ...dateRange, endDate: e.target.value }); setPage(1); }}
                  />
                </div>
              </div>
              {rangeInverted && (
                <p className="mt-3 text-sm text-error">The end date is before the start date.</p>
              )}
            </CardContent>
          </Card>

          {/* Dashboard Stats */}
          {tiles.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-4">
              {tiles.map(({ label, value, icon: Icon, tone }) => (
                <Card key={label}>
                  <CardContent className="pt-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-sm text-muted-foreground">{label}</p>
                        <p className="text-2xl font-bold">{formatNumberIN(value)}</p>
                      </div>
                      <Icon className={`h-8 w-8 ${tone}`} aria-hidden="true" />
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          <Tabs value={activeTab} onValueChange={(v) => { setActiveTab(v as "overview" | HQSentraTab); setPage(1); }}>
            <TabsList className="flex w-full flex-wrap h-auto">
              <TabsTrigger value="overview">Overview</TabsTrigger>
              {visibleTabs.map(tab => (
                <TabsTrigger key={tab} value={tab}>{TAB_LABELS[tab]}</TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="overview">
              {/* The feed is sent only to holders of view_all_team_member_activities. */}
              {dashboard?.recentActivities ? (
                <Card>
                  <CardHeader>
                    <CardTitle>Recent Activities</CardTitle>
                    <CardDescription>Latest system activities across all team members</CardDescription>
                  </CardHeader>
                  <CardContent>
                    {dashboard.recentActivities.length > 0 ? (
                      <div className="space-y-3">
                        {dashboard.recentActivities.map((activity) => (
                          <div key={activity._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <Badge variant="outline">{activity.action}</Badge>
                                <span className="text-sm font-medium">{activity.user?.name}</span>
                              </div>
                              <p className="text-sm text-muted-foreground">{activity.details}</p>
                              <p className="text-xs text-muted-foreground mt-1">{formatDateTime(activity.timestamp)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-center text-muted-foreground py-8">No recent activities</p>
                    )}
                  </CardContent>
                </Card>
              ) : (
                !dashboardLoading && (
                  <Card>
                    <CardContent className="py-8 text-center text-sm text-muted-foreground">
                      Use the tabs above for the areas you can monitor.
                    </CardContent>
                  </Card>
                )
              )}
            </TabsContent>

            <TabsContent value="tasks">
              <Card>
                <CardHeader>
                  <CardTitle>All Team Member Tasks</CardTitle>
                  <CardDescription>Monitor tasks across all team members</CardDescription>
                </CardHeader>
                <CardContent>
                  {body("tasks", "No tasks found", (task) => (
                    <div key={task._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <h3 className="font-medium">{task.title}</h3>
                          <Badge className={statusColor(task.status)}>{task.status}</Badge>
                          {task.priority && <Badge className={priorityColor(task.priority)}>{task.priority}</Badge>}
                        </div>
                        {task.description && <p className="text-sm text-muted-foreground mb-2">{task.description}</p>}
                        <div className="flex gap-4 text-xs text-muted-foreground flex-wrap">
                          <span>Assigned to: {task.assignedTo?.name ?? "—"}</span>
                          <span>By: {task.assignedBy?.name ?? "—"}</span>
                          {task.project && <span>Project: {task.project.name}</span>}
                          {task.dueDate && <span>Due: {formatDate(task.dueDate)}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="activities">
              <Card>
                <CardHeader>
                  <CardTitle>Team Member Activities</CardTitle>
                  <CardDescription>Track all team member system activities</CardDescription>
                </CardHeader>
                <CardContent>
                  {body("activities", "No activities found", (activity) => (
                    <div key={activity._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-1 flex-wrap">
                          <Badge variant="outline">{activity.action}</Badge>
                          <span className="text-sm font-medium">{activity.user?.name}</span>
                          {activity.status && <Badge className={statusColor(activity.status)}>{activity.status}</Badge>}
                        </div>
                        {activity.details && <p className="text-sm">{activity.details}</p>}
                        <div className="flex gap-4 text-xs text-muted-foreground mt-1 flex-wrap">
                          {activity.resource && <span>Resource: {activity.resource}</span>}
                          {activity.ipAddress && <span>IP: {activity.ipAddress}</span>}
                          <span>{formatDateTime(activity.timestamp)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="attendance">
              <Card>
                <CardHeader>
                  <CardTitle>Team Member Attendance</CardTitle>
                  <CardDescription>Monitor attendance records</CardDescription>
                </CardHeader>
                <CardContent>
                  {body("attendance", "No attendance records found", (record) => (
                    <div key={record._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <span className="font-medium">{personName(record.teamMember)}</span>
                          <Badge className={statusColor(record.status)}>{record.status}</Badge>
                          {record.workLocation && <Badge variant="outline">{record.workLocation}</Badge>}
                        </div>
                        <div className="flex gap-4 text-sm text-muted-foreground flex-wrap">
                          <span className="flex items-center gap-1">
                            <Calendar className="h-3 w-3" aria-hidden="true" />
                            {formatDate(record.date)}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            In: {formatTime(record.checkIn)}
                          </span>
                          {record.checkOut && (
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" aria-hidden="true" />
                              Out: {formatTime(record.checkOut)}
                            </span>
                          )}
                          {typeof record.totalHours === "number" && <span>Hours: {record.totalHours.toFixed(2)}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="leaves">
              <Card>
                <CardHeader>
                  <CardTitle>Team Member Absences</CardTitle>
                  <CardDescription>Track absence requests and approvals</CardDescription>
                </CardHeader>
                <CardContent>
                  {body("leaves", "No absence records found", (leave) => (
                    <div key={leave._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <span className="font-medium">{personName(leave.teamMember)}</span>
                          <Badge className={statusColor(leave.status)}>{leave.status}</Badge>
                          {leave.leaveType && <Badge variant="outline">{leave.leaveType}</Badge>}
                          {leave.priority && leave.priority !== "normal" && (
                            <Badge className={priorityColor(leave.priority)}>{leave.priority}</Badge>
                          )}
                        </div>
                        {leave.reason && <p className="text-sm mb-2">{leave.reason}</p>}
                        <div className="flex gap-4 text-xs text-muted-foreground flex-wrap">
                          <span>From: {formatDate(leave.startDate)}</span>
                          <span>To: {formatDate(leave.endDate)}</span>
                          {leave.totalDays !== undefined && <span>Days: {leave.totalDays}</span>}
                          {leave.appliedDate && <span>Applied: {formatDate(leave.appliedDate)}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="projects">
              <Card>
                <CardHeader>
                  <CardTitle>Team Member Projects</CardTitle>
                  <CardDescription>Monitor project assignments and progress</CardDescription>
                </CardHeader>
                <CardContent>
                  {body("projects", "No projects found", (project) => (
                    <div key={project._id} className="flex items-start justify-between p-3 border border-border rounded-lg">
                      <div className="flex-1">
                        <div className="flex items-center gap-2 mb-2 flex-wrap">
                          <h3 className="font-medium">{project.name}</h3>
                          <Badge className={statusColor(project.status)}>{project.status}</Badge>
                          {project.priority && <Badge className={priorityColor(project.priority)}>{project.priority}</Badge>}
                        </div>
                        {project.description && <p className="text-sm text-muted-foreground mb-2">{project.description}</p>}
                        <div className="flex gap-4 text-xs text-muted-foreground flex-wrap">
                          <span>Manager: {personName(project.manager)}</span>
                          <span>Team: {project.team?.length || 0} members</span>
                          <span>Progress: {project.progress ?? 0}%</span>
                          {/* Budgets are sent only to holders of view_project_finance. */}
                          {tabData.projects?.financeVisible && <span>Budget: {formatRupees(project.budget)}</span>}
                        </div>
                      </div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
    </PageShell>
  );
}
