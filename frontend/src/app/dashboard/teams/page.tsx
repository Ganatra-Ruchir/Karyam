"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { useRealtime } from "@/hooks/useRealtime";
import { useDebounce } from "@/hooks/useDebounce";
import OrganizationAnalytics from "@/components/OrganizationAnalytics";
import TeamGroups from "./groups/page";
import { LazyTab } from "@/components/ui/lazy-tab";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatINR, todayInputValue } from "@/lib/format";
import { toast } from "@/components/ui/use-toast";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { StatsCard } from "@/components/shared/StatsCard";
import SkeletonLoader from "@/components/shared/SkeletonLoader";
import EmptyState from "@/components/shared/EmptyState";
import BulkActionBar from "@/components/shared/BulkActionBar";
import { useHasPermission } from "@/components/PermissionGuard";
import {
  Plus, Users, Clock, UserCheck, UserX, Search, Edit, Trash2,
  Download, Filter, Grid3x3, List, Mail, Phone, TrendingUp,
  Briefcase, Wifi, WifiOff, User, CheckCircle, IndianRupee, ChevronLeft, ChevronRight,
} from "lucide-react";
import {
  teamMembersAPI,
  TEAM_MEMBER_FIELDS,
  type OrgOption,
  type TeamMember,
  type TeamMemberListParams,
  type TeamMemberStatus,
} from "@/lib/api/teamMembersAPI";
import { describeRequestError } from "@/lib/api/requestError";
import attendanceAPI from "@/lib/api/attendanceAPI";
import leaveAPI from "@/lib/api/leaveAPI";
import { toCsv, downloadCsv } from "@/components/team-members/csv";

import {
  AttendanceManagement,
  LeaveManagementEnhanced,
  ComplianceManagement,
  TeamMemberReports,
} from "./_components";

const PAGE_SIZE = 20;

interface TeamMemberStats {
  totalTeamMembers: number;
  activeTeamMembers: number;
  inactiveTeamMembers: number;
  terminatedTeamMembers: number;
  presentToday: number;
  onLeave: number;
}

const initials = (m: TeamMember) => `${m.firstName?.[0] ?? ""}${m.lastName?.[0] ?? ""}`;

const joiningDate = (value?: string) => formatDate(value);

interface RowActions {
  onView: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}

// ─── Team Member Card (Grid View) ────────────────────────────────────────────────
function TeamMemberCard({
  teamMember,
  selected,
  onSelect,
  onView,
  onEdit,
  onDelete,
}: { teamMember: TeamMember; selected: boolean; onSelect: () => void } & RowActions) {
  return (
    <Card className="group transition-all duration-fast hover:shadow-md hover:-translate-y-0.5">
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={selected}
              onChange={onSelect}
              className="rounded border-border"
              aria-label={`Select ${teamMember.firstName} ${teamMember.lastName}`}
            />
            <div
              className="w-10 h-10 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-primary-foreground font-semibold text-sm flex-shrink-0"
              aria-hidden="true"
            >
              {initials(teamMember)}
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm text-foreground truncate">
                {teamMember.firstName} {teamMember.lastName}
              </h3>
              <p className="text-xs text-muted-foreground font-mono">{teamMember.teamMemberId}</p>
            </div>
          </div>
          <StatusBadge status={teamMember.status} />
        </div>

        <div className="space-y-2 text-sm mb-4">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Briefcase className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{teamMember.position || "—"}</span>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <Users className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{teamMember.department || "—"}</span>
          </div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <Mail className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{teamMember.email}</span>
          </div>
          {teamMember.phone && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Phone className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              <span>{teamMember.phone}</span>
            </div>
          )}
          {/* Present only for viewers who may see pay. */}
          {typeof teamMember.salary === "number" && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <IndianRupee className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              <span>{formatINR(teamMember.salary)}</span>
            </div>
          )}
        </div>

        <div className="flex gap-2 pt-3 border-t border-border">
          <Button variant="outline" size="sm" className="flex-1" onClick={onView}>
            <User className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            View
          </Button>
          {onEdit && (
            <Button variant="outline" size="sm" className="flex-1" onClick={onEdit}>
              <Edit className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
              Edit
            </Button>
          )}
          {onDelete && teamMember.status !== "terminated" && (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={onDelete}
              aria-label={`Terminate ${teamMember.firstName} ${teamMember.lastName}`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Team Member Table Row ───────────────────────────────────────────────────────
function TeamMemberTableRow({
  teamMember,
  selected,
  onSelect,
  onView,
  onEdit,
  onDelete,
}: { teamMember: TeamMember; selected: boolean; onSelect: () => void } & RowActions) {
  return (
    <tr className="border-b border-border transition-colors hover:bg-muted/50">
      <td className="p-3">
        <input
          type="checkbox"
          checked={selected}
          onChange={onSelect}
          className="rounded border-border"
          aria-label={`Select ${teamMember.firstName} ${teamMember.lastName}`}
        />
      </td>
      <td className="p-3 font-mono text-xs text-muted-foreground">{teamMember.teamMemberId}</td>
      <td className="p-3">
        <div className="flex items-center gap-3">
          <div
            className="w-8 h-8 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-primary-foreground font-medium text-xs flex-shrink-0"
            aria-hidden="true"
          >
            {initials(teamMember)}
          </div>
          <div className="min-w-0">
            <p className="font-medium text-sm text-foreground truncate">
              {teamMember.firstName} {teamMember.lastName}
            </p>
            <p className="text-xs text-muted-foreground truncate">{teamMember.email}</p>
          </div>
        </div>
      </td>
      <td className="p-3 text-sm text-muted-foreground">{teamMember.department || "—"}</td>
      <td className="p-3 text-sm text-muted-foreground">{teamMember.position || "—"}</td>
      <td className="p-3">
        <StatusBadge status={teamMember.status} />
      </td>
      <td className="p-3 text-sm text-muted-foreground">{joiningDate(teamMember.hireDate)}</td>
      <td className="p-3">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={onView} aria-label="View team member">
            <User className="w-4 h-4" />
          </Button>
          {onEdit && (
            <Button variant="ghost" size="sm" onClick={onEdit} aria-label="Edit team member">
              <Edit className="w-4 h-4" />
            </Button>
          )}
          {onDelete && teamMember.status !== "terminated" && (
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={onDelete}
              aria-label="Terminate team member"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

// ─── Quick Action Card ────────────────────────────────────────────────────────
function QuickActionCard({
  icon: Icon,
  title,
  description,
  iconColor,
  onClick,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  iconColor: string;
  onClick: () => void;
}) {
  return (
    <Card
      className="cursor-pointer transition-all duration-fast hover:shadow-md hover:-translate-y-0.5 group"
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
    >
      <CardContent className="p-5 text-center">
        <div className="mx-auto mb-3 w-12 h-12 rounded-xl bg-muted flex items-center justify-center group-hover:scale-110 transition-transform duration-fast">
          <Icon className={`h-6 w-6 ${iconColor}`} aria-hidden="true" />
        </div>
        <h3 className="font-medium text-sm text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground mt-1">{description}</p>
      </CardContent>
    </Card>
  );
}

// ─── Main Page Component ──────────────────────────────────────────────────────
export default function TeamMemberManagementDashboard() {
  const { isAuthenticated } = useAuth();
  const router = useRouter();
  const canCreate = useHasPermission("create_team_member");
  const canEdit = useHasPermission("update_team_member");
  const canTerminate = useHasPermission("delete_team_member");
  const canViewSalaries = useHasPermission("view_salaries");

  // `?tab=teams` is how the retired /dashboard/teams/groups route lands here, so
  // an explicit request in the URL wins over the last tab this person used.
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== "undefined") {
      const requested = new URLSearchParams(window.location.search).get("tab");
      let tab = requested;
      if (!tab) {
        try {
          tab = localStorage.getItem("teamMemberManagementTab");
        } catch {
          tab = null;
        }
      }
      // Salary moved to its own page; a remembered "salary" tab would open blank.
      return tab && tab !== "salary" ? tab : "overview";
    }
    return "overview";
  });
  const [stats, setStats] = useState<TeamMemberStats>({
    totalTeamMembers: 0,
    activeTeamMembers: 0,
    inactiveTeamMembers: 0,
    terminatedTeamMembers: 0,
    presentToday: 0,
    onLeave: 0,
  });
  const [statsLoading, setStatsLoading] = useState(true);

  // The visible page of the directory, filtered and paged on the server.
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [matchTotal, setMatchTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  const [searchTerm, setSearchTerm] = useState("");
  const debouncedSearch = useDebounce(searchTerm, 300);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [departmentFilter, setDepartmentFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState<"all" | TeamMemberStatus>("all");
  const [selectedTeamMembers, setSelectedTeamMembers] = useState<string[]>([]);
  const [exporting, setExporting] = useState(false);

  const [departments, setDepartments] = useState<OrgOption[]>([]);
  const [locations, setLocations] = useState<OrgOption[]>([]);

  // Sub-tabs (attendance, absences, compliance) still take the whole
  // list; it is loaded, every page of it, only when one of them is opened.
  const [allMembers, setAllMembers] = useState<TeamMember[] | null>(null);
  const loadingAll = useRef(false);

  const [teamMemberToDelete, setTeamMemberToDelete] = useState<{ id: string; name: string } | null>(null);

  // Departments are records when the organisation has set them up; until then
  // the original fixed list is filtered by name.
  const useDepartmentIds = departments.length > 0;

  const filterParams = useCallback((): TeamMemberListParams => {
    const params: TeamMemberListParams = { search: debouncedSearch };
    if (statusFilter !== "all") params.status = statusFilter;
    if (departmentFilter !== "all") {
      if (useDepartmentIds) params.departmentId = departmentFilter;
      else params.department = departmentFilter;
    }
    if (locationFilter !== "all") params.locationId = locationFilter;
    return params;
  }, [debouncedSearch, statusFilter, departmentFilter, locationFilter, useDepartmentIds]);

  // ── Data Fetching ─────────────────────────────────────────────────────────
  // Filters change faster than the network answers; only the latest request may set the page.
  const requestSeq = useRef(0);
  const fetchPage = useCallback(async () => {
    const seq = ++requestSeq.current;
    try {
      setLoading(true);
      const result = await teamMembersAPI.list({ ...filterParams(), page, limit: PAGE_SIZE });
      if (seq !== requestSeq.current) return;
      setTeamMembers(result.data);
      setMatchTotal(result.pagination.total);
      setPageCount(Math.max(1, result.pagination.pages));
    } catch (error) {
      if (seq !== requestSeq.current) return;
      toast({
        title: "Could not load team members",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [filterParams, page]);

  const fetchStats = useCallback(async () => {
    try {
      setStatsLoading(true);
      // Counted on the server — never from the rows that happen to be loaded.
      const [total, active, inactive, terminated, todayStats, leaveStats] = await Promise.all([
        teamMembersAPI.count(),
        teamMembersAPI.count({ status: "active" }),
        teamMembersAPI.count({ status: "inactive" }),
        teamMembersAPI.count({ status: "terminated" }),
        attendanceAPI.getTodayStats().catch(() => ({ presentToday: 0 })),
        leaveAPI.getTodayLeaves().catch(() => ({ onLeave: 0 })),
      ]);
      setStats({
        totalTeamMembers: total,
        activeTeamMembers: active,
        inactiveTeamMembers: inactive,
        terminatedTeamMembers: terminated,
        presentToday: todayStats.presentToday || 0,
        onLeave: leaveStats.onLeave || 0,
      });
    } catch (error) {
      toast({
        title: "Could not load team figures",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      setStatsLoading(false);
    }
  }, []);

  const fetchAllMembers = useCallback(async () => {
    if (loadingAll.current) return;
    loadingAll.current = true;
    try {
      setAllMembers(await teamMembersAPI.listAll());
    } catch (error) {
      setAllMembers([]);
      toast({
        title: "Could not load the team list",
        description: describeRequestError(error, "Please try again."),
        variant: "destructive",
      });
    } finally {
      loadingAll.current = false;
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchPage(), fetchStats(), allMembers !== null ? fetchAllMembers() : null]);
  }, [fetchPage, fetchStats, fetchAllMembers, allMembers]);

  useEffect(() => {
    if (!isAuthenticated) return;
    teamMembersAPI.listDepartmentOptions().then(setDepartments).catch(() => setDepartments([]));
    teamMembersAPI.listLocationOptions().then(setLocations).catch(() => setLocations([]));
    fetchStats();
  }, [isAuthenticated, fetchStats]);

  useEffect(() => {
    if (isAuthenticated) fetchPage();
  }, [isAuthenticated, fetchPage]);

  // A new filter starts from the first page, with nothing selected.
  useEffect(() => {
    setPage(1);
    setSelectedTeamMembers([]);
  }, [debouncedSearch, statusFilter, departmentFilter, locationFilter]);

  useEffect(() => {
    const needsAll = ["attendance", "leaves", "compliance"].includes(activeTab);
    if (isAuthenticated && needsAll && allMembers === null) fetchAllMembers();
  }, [activeTab, isAuthenticated, allMembers, fetchAllMembers]);

  // ── Real-time Updates ─────────────────────────────────────────────────────
  // Events carry ids only; the lists are fetched again.
  const { connected } = useRealtime({
    events: {
      "teamMember:created": () => refreshAll(),
      "teamMember:updated": () => refreshAll(),
      "teamMember:deleted": () => refreshAll(),
      "attendance:created": () => fetchStats(),
      "attendance:updated": () => fetchStats(),
      "leave:created": () => fetchStats(),
      "leave:updated": () => fetchStats(),
    },
    pollingFn: refreshAll,
  });

  // ── Actions ───────────────────────────────────────────────────────────────
  const exportRows = (rows: TeamMember[], filename: string) => {
    const includePay = canViewSalaries && rows.some((r) => typeof r.salary === "number");
    const headers = [
      "Team Member ID", "Name", "Email", "Phone", "Department", "Position",
      ...(includePay ? ["Salary"] : []), "Status", "Joining Date",
    ];
    const data = rows.map((m) => [
      m.teamMemberId ?? "",
      `${m.firstName} ${m.lastName}`,
      m.email,
      m.phone ?? "",
      m.department ?? "",
      m.position ?? "",
      ...(includePay ? [m.salary ?? ""] : []),
      m.status,
      joiningDate(m.hireDate),
    ]);
    downloadCsv(filename, toCsv(headers, data));
  };

  const exportToCSV = async () => {
    setExporting(true);
    try {
      const rows = await teamMembersAPI.listAll(filterParams());
      exportRows(rows, `team_members_${todayInputValue()}.csv`);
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

  const toggleSelectTeamMember = (id: string) => {
    setSelectedTeamMembers((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleSelectAll = () => {
    if (selectedTeamMembers.length === teamMembers.length) setSelectedTeamMembers([]);
    else setSelectedTeamMembers(teamMembers.map((e) => e._id));
  };

  const confirmDeleteTeamMember = async () => {
    if (!teamMemberToDelete) return;
    // Thrown errors stay in the dialog so the person can retry or cancel.
    await teamMembersAPI.delete(teamMemberToDelete.id);
    toast({ title: "Team member terminated", description: `${teamMemberToDelete.name} has been terminated.` });
    setTeamMemberToDelete(null);
    refreshAll();
  };

  const filtersActive =
    !!searchTerm || departmentFilter !== "all" || statusFilter !== "all" || locationFilter !== "all";

  const clearFilters = () => {
    setSearchTerm("");
    setDepartmentFilter("all");
    setLocationFilter("all");
    setStatusFilter("all");
  };

  const rowActions = (m: TeamMember): RowActions => ({
    onView: () => router.push(`/dashboard/teams/${m._id}`),
    onEdit: canEdit ? () => router.push(`/dashboard/teams/${m._id}/edit`) : undefined,
    onDelete: canTerminate
      ? () => setTeamMemberToDelete({ id: m._id, name: `${m.firstName} ${m.lastName}` })
      : undefined,
  });

  // ── Auth Guard ────────────────────────────────────────────────────────────
  if (!isAuthenticated) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card className="max-w-sm w-full">
            <CardContent className="pt-6 text-center">
              <Users className="h-12 w-12 mx-auto text-muted-foreground mb-4" aria-hidden="true" />
              <h2 className="text-xl font-semibold mb-2">Access Required</h2>
              <p className="text-muted-foreground mb-6">Please log in to access Team Management.</p>
              <Button onClick={() => router.push("/login")} className="w-full">
                Log In
              </Button>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  const departmentChoices: { value: string; label: string }[] = useDepartmentIds
    ? departments.map((d) => ({ value: d._id, label: d.name }))
    : TEAM_MEMBER_FIELDS.map((f) => ({ value: f, label: f }));

  const subTabMembers = allMembers ?? [];

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Team Management"
          description="Manage your workforce efficiently"
          icon={Users}
          actions={
            <div className="flex items-center gap-3">
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${
                  connected ? "bg-success-subtle text-success" : "bg-warning-subtle text-warning"
                }`}
                aria-label={connected ? "Connected - live updates" : "Disconnected - polling mode"}
              >
                {connected ? <Wifi className="h-3 w-3" aria-hidden="true" /> : <WifiOff className="h-3 w-3" aria-hidden="true" />}
                <span>{connected ? "Live" : "Polling"}</span>
              </div>

              <Button variant="outline" onClick={() => router.push("/dashboard/teams/approvals")}>
                <CheckCircle className="h-4 w-4 mr-2" aria-hidden="true" />
                Approval Center
              </Button>

              {canCreate && (
                <Button onClick={() => router.push("/dashboard/teams/create")}>
                  <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                  Add Team Member
                </Button>
              )}
            </div>
          }
        />

        {statsLoading ? (
          <SkeletonLoader type="stats" />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
            <StatsCard title="Total" value={stats.totalTeamMembers} icon={Users} iconColor="text-primary" iconBg="bg-primary/10" />
            <StatsCard title="Active" value={stats.activeTeamMembers} icon={UserCheck} iconColor="text-success" iconBg="bg-success-subtle" />
            <StatsCard title="Present Today" value={stats.presentToday} icon={Clock} iconColor="text-info" iconBg="bg-info-subtle" />
            <StatsCard title="Absent" value={stats.onLeave} icon={UserX} iconColor="text-warning" iconBg="bg-warning-subtle" />
            <StatsCard
              title="Departments"
              value={useDepartmentIds ? departments.length : TEAM_MEMBER_FIELDS.length}
              icon={Briefcase}
              iconColor="text-primary"
              iconBg="bg-primary/10"
            />
            <StatsCard
              title="Attendance"
              value={`${stats.activeTeamMembers > 0 ? Math.round((stats.presentToday / stats.activeTeamMembers) * 100) : 0}%`}
              icon={TrendingUp}
              iconColor="text-success"
              iconBg="bg-success-subtle"
            />
          </div>
        )}

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            setActiveTab(value);
            try {
              localStorage.setItem("teamMemberManagementTab", value);
            } catch {
              /* storage unavailable — the tab simply is not remembered */
            }
          }}
          className="space-y-6"
        >
          <TabsList className="flex-wrap">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="analytics">Analytics</TabsTrigger>
            <TabsTrigger value="teamMembers">Team Members</TabsTrigger>
            <TabsTrigger value="teams">Teams</TabsTrigger>
            <TabsTrigger value="attendance">Attendance</TabsTrigger>
            <TabsTrigger value="leaves">Absences</TabsTrigger>
            <TabsTrigger value="compliance">Compliance</TabsTrigger>
            <TabsTrigger value="reports">Reports</TabsTrigger>
          </TabsList>

          <TabsContent value="analytics" className="space-y-6">
            <OrganizationAnalytics />
          </TabsContent>

          <TabsContent value="overview" className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {canCreate && (
                <QuickActionCard
                  icon={Users}
                  title="Add Team Member"
                  description="Onboard new team member"
                  iconColor="text-primary"
                  onClick={() => router.push("/dashboard/teams/create")}
                />
              )}
              <QuickActionCard
                icon={Clock}
                title="Shift Management"
                description="Manage team member shifts"
                iconColor="text-info"
                onClick={() => router.push("/dashboard/teams/shifts")}
              />
              <QuickActionCard
                icon={Clock}
                title="Overtime"
                description="Track overtime requests"
                iconColor="text-warning"
                onClick={() => router.push("/dashboard/teams/overtime")}
              />
              <QuickActionCard
                icon={Clock}
                title="Attendance"
                description="Track & approve attendance"
                iconColor="text-primary"
                onClick={() => setActiveTab("attendance")}
              />
              {canViewSalaries && (
                <QuickActionCard
                  icon={IndianRupee}
                  title="Salaries"
                  description="Salary structures and revisions"
                  iconColor="text-success"
                  onClick={() => router.push("/dashboard/teams/salary")}
                />
              )}
            </div>

            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg">Team Members</CardTitle>
                  <Button variant="ghost" size="sm" onClick={() => setActiveTab("teamMembers")} className="text-primary">
                    View All ({stats.totalTeamMembers})
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <SkeletonLoader type="table" count={5} />
                ) : teamMembers.length === 0 ? (
                  <EmptyState
                    icon={Users}
                    title="No team members yet"
                    description="Add your first team member to get started."
                    action={
                      canCreate
                        ? { label: "Add Team Member", onClick: () => router.push("/dashboard/teams/create") }
                        : undefined
                    }
                  />
                ) : (
                  <div className="space-y-2">
                    {teamMembers.slice(0, 5).map((teamMember) => (
                      <div
                        key={teamMember._id}
                        className="flex items-center justify-between p-3 rounded-lg border border-border transition-colors hover:bg-muted/50 cursor-pointer"
                        onClick={() => router.push(`/dashboard/teams/${teamMember._id}`)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => e.key === "Enter" && router.push(`/dashboard/teams/${teamMember._id}`)}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            className="w-9 h-9 rounded-full bg-gradient-to-br from-primary to-accent flex items-center justify-center text-primary-foreground font-medium text-xs flex-shrink-0"
                            aria-hidden="true"
                          >
                            {initials(teamMember)}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm text-foreground truncate">
                              {teamMember.firstName} {teamMember.lastName}
                            </p>
                            <p className="text-xs text-muted-foreground truncate">
                              {[teamMember.position, teamMember.department].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 flex-shrink-0">
                          <StatusBadge status={teamMember.status} />
                          <span className="text-xs text-muted-foreground hidden sm:inline">{joiningDate(teamMember.hireDate)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="teamMembers" className="space-y-4">
            <Card>
              <CardContent className="p-4">
                <div className="flex flex-col gap-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <h2 className="text-lg font-semibold text-foreground">
                      All Team Members
                      <span className="ml-2 text-sm font-normal text-muted-foreground">({matchTotal})</span>
                    </h2>
                    <div className="flex items-center gap-2">
                      <Button variant="outline" size="sm" onClick={exportToCSV} disabled={exporting || matchTotal === 0}>
                        <Download className="h-4 w-4 mr-2" aria-hidden="true" />
                        {exporting ? "Exporting…" : "Export"}
                      </Button>
                      <div className="flex rounded-lg border border-border overflow-hidden">
                        <Button
                          variant={viewMode === "list" ? "default" : "ghost"}
                          size="sm"
                          className="rounded-none"
                          onClick={() => setViewMode("list")}
                          aria-label="List view"
                          aria-pressed={viewMode === "list"}
                        >
                          <List className="h-4 w-4" />
                        </Button>
                        <Button
                          variant={viewMode === "grid" ? "default" : "ghost"}
                          size="sm"
                          className="rounded-none"
                          onClick={() => setViewMode("grid")}
                          aria-label="Grid view"
                          aria-pressed={viewMode === "grid"}
                        >
                          <Grid3x3 className="h-4 w-4" />
                        </Button>
                      </div>
                      {canCreate && (
                        <Button onClick={() => router.push("/dashboard/teams/create")}>
                          <Plus className="h-4 w-4 mr-2" aria-hidden="true" />
                          Add
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                      <Input
                        placeholder="Search by name, ID, email or position..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="pl-9"
                        aria-label="Search team members"
                      />
                    </div>
                    <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
                      <SelectTrigger aria-label="Filter by department">
                        <SelectValue placeholder="All Departments" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Departments</SelectItem>
                        {departmentChoices.map((d) => (
                          <SelectItem key={d.value} value={d.value}>
                            {d.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={locationFilter} onValueChange={setLocationFilter} disabled={locations.length === 0}>
                      <SelectTrigger aria-label="Filter by location">
                        <SelectValue placeholder="All Locations" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Locations</SelectItem>
                        {locations.map((l) => (
                          <SelectItem key={l._id} value={l._id}>
                            {l.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as "all" | TeamMemberStatus)}>
                      <SelectTrigger aria-label="Filter by status">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Current (active and inactive)</SelectItem>
                        <SelectItem value="active">Active</SelectItem>
                        <SelectItem value="inactive">Inactive</SelectItem>
                        <SelectItem value="terminated">Terminated</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button variant="outline" onClick={clearFilters} disabled={!filtersActive}>
                      <Filter className="h-4 w-4 mr-2" aria-hidden="true" />
                      Clear Filters
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>

            {loading ? (
              <SkeletonLoader type={viewMode === "grid" ? "card" : "table"} count={6} />
            ) : teamMembers.length === 0 ? (
              <EmptyState
                icon={Users}
                title="No team members found"
                description={
                  filtersActive
                    ? "Try adjusting your filters to find what you're looking for."
                    : "Add your first team member to get started."
                }
                action={
                  filtersActive
                    ? { label: "Clear Filters", onClick: clearFilters }
                    : canCreate
                      ? { label: "Add Team Member", onClick: () => router.push("/dashboard/teams/create") }
                      : undefined
                }
              />
            ) : viewMode === "grid" ? (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {teamMembers.map((teamMember) => (
                  <TeamMemberCard
                    key={teamMember._id}
                    teamMember={teamMember}
                    selected={selectedTeamMembers.includes(teamMember._id)}
                    onSelect={() => toggleSelectTeamMember(teamMember._id)}
                    {...rowActions(teamMember)}
                  />
                ))}
              </div>
            ) : (
              <Card>
                <CardContent className="p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full" role="grid">
                      <thead>
                        <tr className="border-b border-border bg-muted/30">
                          <th className="p-3 text-left w-10">
                            <input
                              type="checkbox"
                              checked={teamMembers.length > 0 && selectedTeamMembers.length === teamMembers.length}
                              onChange={toggleSelectAll}
                              className="rounded border-border"
                              aria-label="Select all team members on this page"
                            />
                          </th>
                          {["ID", "Name", "Department", "Position", "Status", "Joining Date", "Actions"].map((h) => (
                            <th key={h} className="p-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {teamMembers.map((teamMember) => (
                          <TeamMemberTableRow
                            key={teamMember._id}
                            teamMember={teamMember}
                            selected={selectedTeamMembers.includes(teamMember._id)}
                            onSelect={() => toggleSelectTeamMember(teamMember._id)}
                            {...rowActions(teamMember)}
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}

            {!loading && matchTotal > 0 && (
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-muted-foreground">
                <span>
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, matchTotal)} of {matchTotal}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      setSelectedTeamMembers([]);
                    }}
                    disabled={page <= 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span>
                    Page {page} of {pageCount}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setPage((p) => Math.min(pageCount, p + 1));
                      setSelectedTeamMembers([]);
                    }}
                    disabled={page >= pageCount}
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}

            <BulkActionBar
              selectedCount={selectedTeamMembers.length}
              onClear={() => setSelectedTeamMembers([])}
              actions={[
                {
                  label: "Export Selected",
                  onClick: () =>
                    exportRows(
                      teamMembers.filter((e) => selectedTeamMembers.includes(e._id)),
                      `selected_team_members_${todayInputValue()}.csv`,
                    ),
                  variant: "outline",
                },
              ]}
            />
          </TabsContent>

          <TabsContent value="teams">
            <LazyTab active={activeTab === "teams"}>
              <TeamGroups embedded />
            </LazyTab>
          </TabsContent>

          <TabsContent value="attendance">
            <LazyTab active={activeTab === "attendance"}>
              <AttendanceManagement teamMembers={subTabMembers} />
            </LazyTab>
          </TabsContent>

          <TabsContent value="leaves">
            <LazyTab active={activeTab === "leaves"}>
              <LeaveManagementEnhanced teamMembers={subTabMembers} />
            </LazyTab>
          </TabsContent>

          <TabsContent value="compliance">
            <LazyTab active={activeTab === "compliance"}>
              <ComplianceManagement teamMembers={subTabMembers} />
            </LazyTab>
          </TabsContent>

          <TabsContent value="reports">
            <LazyTab active={activeTab === "reports"}>
              <TeamMemberReports />
            </LazyTab>
          </TabsContent>
        </Tabs>
      </div>

      <ConfirmDialog
        open={!!teamMemberToDelete}
        onOpenChange={(open) => !open && setTeamMemberToDelete(null)}
        destructive
        title={`Terminate ${teamMemberToDelete?.name ?? ""}?`}
        description={
          <>
            The record is marked terminated at once and their login is deactivated, signing them out everywhere.
            Records are kept for compliance. For a normal exit — resignation, notice period, clearance and final
            settlement — use a separation from the member&apos;s Lifecycle tab instead.
          </>
        }
        confirmLabel="Terminate"
        onConfirm={confirmDeleteTeamMember}
      />
    </PageShell>
  );
}
