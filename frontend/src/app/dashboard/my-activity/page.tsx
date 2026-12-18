"use client";

import { Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "@/components/ui/use-toast";
import { useConfirm, useReasonPrompt } from "@/components/ui/confirm-dialog";
import { usePermissions } from "@/contexts/PermissionContext";
import { formatINR, getOrgTimeZone, toDateInputValue, todayInputValue } from "@/lib/format";
import { getErrorMessage } from "@/lib/errorHandler";
import { attendanceAPI } from "@/lib/api/attendanceAPI";
import { ResolveReviewDialog } from "@/components/approvals/AttendanceReviewTab";
import { EmptyState } from "@/components/EmptyState";
import PersonalInfoUpdateForm from "@/components/self-service/PersonalInfoUpdateForm";
import ReimbursementForm from "@/components/self-service/ReimbursementForm";
import CertificateRequestForm from "@/components/self-service/CertificateRequestForm";
import MyPayslips from "@/components/self-service/MyPayslips";
import MyAssets from "@/components/self-service/MyAssets";
import LeaveEncashmentForm from "@/components/self-service/LeaveEncashmentForm";
import MyLeaves from "@/components/self-service/MyLeaves";
import selfServiceAPI from "@/lib/api/selfServiceAPI";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { cn } from "@/lib/utils";
import { calculateDays, calculateHours, formatDate, formatTime } from "@/lib/utils/dateUtils";
import { exportToCSV } from "@/lib/utils/exportUtils";
import { attendanceRateFor } from "@/lib/attendanceDays";
import {
  useAttendance,
  useAttendancePendingApprovals,
  useCancelLeave,
  useLeaveBalance,
  useLeaves,
  useMyTeamMember,
} from "@/hooks/useTeamMemberActivity";
import { useSocket } from "@/hooks/useSocket";
import { Attendance, Leave, LeaveBalance } from "@/types/teamMember";
import {
  Activity,
  AlertCircle,
  Award,
  Calendar,
  CalendarDays,
  CheckCircle,
  ClipboardList,
  Clock,
  IndianRupee,
  Download,
  FileCheck,
  FileText,
  Filter,
  Laptop,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Target,
  TrendingUp,
  User,
  Users,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const TeamMemberCharts = lazy(() =>
  import("@/components/TeamMemberCharts").then((m) => ({ default: m.TeamMemberCharts }))
);
const AttendanceHeatmap = lazy(() =>
  import("@/components/AttendanceHeatmap").then((m) => ({ default: m.AttendanceHeatmap }))
);
const TeamCalendar = lazy(() =>
  import("@/components/TeamCalendar").then((m) => ({ default: m.TeamCalendar }))
);

type ApprovalType = "personal" | "reimbursement" | "certificate" | "encashment";

interface PendingApproval {
  _id: string;
  teamMember?: { _id?: string; name?: string; firstName?: string; lastName?: string };
  createdAt: string;
  reason?: string;
  updateType?: string;
  proposedData?: string;
  category?: string;
  amount?: number;
  amountPaise?: number;
  description?: string;
  date?: string;
  type?: string;
  purpose?: string;
  addressedTo?: string;
  leaveType?: string;
  days?: number;
  year?: number;
}

function OverviewCard({
  title,
  value,
  description,
  icon: Icon,
  accentClass,
  children,
}: {
  title: string;
  value: string;
  description: string;
  icon: LucideIcon;
  accentClass: string;
  children?: ReactNode;
}) {
  return (
    <Card className="overflow-hidden border-0 shadow-sm ring-1 ring-black/5">
      <CardContent className="p-0">
        <div className={cn("h-1 w-full", accentClass)} />
        <div className="p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm text-muted-foreground">{title}</p>
              <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            </div>
            <div className="rounded-2xl bg-muted p-3">
              <Icon className="h-5 w-5 text-foreground" />
            </div>
          </div>
          {children ? <div className="mt-4">{children}</div> : null}
        </div>
      </CardContent>
    </Card>
  );
}

function SectionIntro({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      {action}
    </div>
  );
}

function InfoPill({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "success" | "warn";
}) {
  const toneClass =
    tone === "success"
      ? "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-900/80"
      : tone === "warn"
        ? "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900/80"
        : "bg-background/80 text-foreground ring-border/60";

  return (
    <div className={cn("rounded-2xl px-3 py-2 ring-1 backdrop-blur", toneClass)}>
      <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium">{value}</p>
    </div>
  );
}

function ApprovalSection({
  title,
  icon: Icon,
  items,
  emptyLabel,
  renderMeta,
  onApprove,
  onReject,
}: {
  title: string;
  icon: LucideIcon;
  items: PendingApproval[];
  emptyLabel: string;
  renderMeta: (item: PendingApproval) => ReactNode;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
}) {
  return (
    <Card className="border-0 shadow-sm ring-1 ring-black/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Icon className="h-4 w-4" />
          {title}
          {items.length > 0 ? <Badge>{items.length}</Badge> : null}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyLabel}</p>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <div
                key={item._id}
                className="rounded-2xl border bg-card/70 p-4 transition-colors hover:bg-accent/40"
              >
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {renderMeta(item)}
                      <span className="text-xs text-muted-foreground">
                        {item.teamMember?.name || 
                         (item.teamMember?.firstName && item.teamMember?.lastName 
                           ? `${item.teamMember.firstName} ${item.teamMember.lastName}` 
                           : "Team Member")}
                      </span>
                    </div>
                    {item.reason ? <p className="text-sm">{item.reason}</p> : null}
                    {item.description ? (
                      <p className="text-sm text-muted-foreground">{item.description}</p>
                    ) : null}
                    {typeof item.amountPaise === "number" || typeof item.amount === "number" ? (
                      <p className="text-sm font-medium">
                        {typeof item.amountPaise === "number"
                          ? formatINR(item.amountPaise, { fromPaise: true, decimals: 2 })
                          : formatINR(item.amount, { decimals: 2 })}
                      </p>
                    ) : null}
                    {item.proposedData ? (
                      <p className="text-xs text-muted-foreground">Proposed: {item.proposedData}</p>
                    ) : null}
                    {item.purpose ? (
                      <p className="text-xs text-muted-foreground">Purpose: {item.purpose}</p>
                    ) : null}
                    {item.addressedTo ? (
                      <p className="text-xs text-muted-foreground">Addressed to: {item.addressedTo}</p>
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                      {formatDate(item.date || item.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" onClick={() => onApprove(item._id)}>
                      <CheckCircle className="mr-2 h-4 w-4" />
                      Approve
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => onReject(item._id)}>
                      <XCircle className="mr-2 h-4 w-4" />
                      Reject
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function TeamMemberActivityPage() {
  const { user, isAuthenticated, token } = useAuth();
  const router = useRouter();
  const { socket, connected } = useSocket();
  const { data: myTeamMember } = useMyTeamMember(user?._id);
  const teamMemberId = myTeamMember?._id;

  // Each queue below is gated on the permission that decides it; the server
  // pins a caller without it to their own records, which are not approvals.
  const { hasPermission, hasAnyPermission } = usePermissions();
  const confirm = useConfirm();
  const askReason = useReasonPrompt();
  const canReviewInfo = hasPermission("approve_personal_info_update");
  const canReviewReimbursements = hasAnyPermission([
    "approve_reimbursement", "approve_reimbursement_admin", "approve_reimbursement_finance", "process_reimbursement",
  ]);
  const canReviewCertificates = hasAnyPermission(["approve_certificate", "generate_certificate"]);
  const canApproveEncashment = hasPermission("process_leave_encashment");
  const canReviewAttendance = hasPermission("approve_attendance");
  const canApprove = canReviewInfo || canReviewReimbursements || canReviewCertificates || canApproveEncashment || canReviewAttendance;
  const [decidingAttendance, setDecidingAttendance] = useState<{ _id: string; [key: string]: unknown } | null>(null);

  const {
    data: leaves = [],
    isLoading: leavesLoading,
    isError: leavesFailed,
    isFetching: leavesRefetching,
    refetch: refetchLeaves,
  } = useLeaves(teamMemberId);
  const { data: attendance = [], isLoading: attendanceLoading } = useAttendance(teamMemberId);
  const { data: leaveBalanceData, isLoading: balanceLoading } = useLeaveBalance(teamMemberId);

  const cancelLeaveMutation = useCancelLeave();
  const { data: pendingAttendanceApprovals = [], refetch: refetchPendingAttendance } = useAttendancePendingApprovals(canReviewAttendance);

  const [activeTab, setActiveTab] = useState("leaves");
  const [calendarView, setCalendarView] = useState(false);
  const [filterStatus, setFilterStatus] = useState("all");
  const [attendanceFilter, setAttendanceFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateRange, setDateRange] = useState({ start: "", end: "" });
  const [currentPage, setCurrentPage] = useState(1);
  const [quickFilter, setQuickFilter] = useState("all");
  const [notifications, setNotifications] = useState<string[]>([]);

  const [allPendingInfo, setAllPendingInfo] = useState<PendingApproval[]>([]);
  const [allPendingReimbursements, setAllPendingReimbursements] = useState<PendingApproval[]>([]);
  const [allPendingCertificates, setAllPendingCertificates] = useState<PendingApproval[]>([]);
  const [allPendingEncashments, setAllPendingEncashments] = useState<PendingApproval[]>([]);
  const [approvalsLoaded, setApprovalsLoaded] = useState(false);
  const applyLeavePath = "/dashboard/self-service/apply-leave";

  // A failed leave load leaves `leavesLoading` false, so the page renders and
  // the leave section shows its own retry panel rather than the whole screen
  // sitting on an error.
  const loading = leavesLoading || attendanceLoading || balanceLoading;
  const itemsPerPage = 8;

  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
    }
  }, [isAuthenticated, router]);

  useEffect(() => {
    if (!socket) return;

    socket.on("leaveStatusUpdate", (data: { status: string; type: string }) => {
      toast({
        title: data.status === "approved" ? "Absence approved" : "Absence rejected",
        description: `Your ${data.type} leave request has been ${data.status}.`,
      });
      setNotifications((prev) => [...prev, `Leave ${data.status}`]);
      refetchLeaves();
    });

    return () => {
      socket.off("leaveStatusUpdate");
    };
  }, [socket, refetchLeaves]);

  useEffect(() => {
    if (activeTab === "approvals" && !approvalsLoaded && canApprove && token) {
      void fetchApprovalsData();
    }
    // fetchApprovalsData reads the current permission flags; re-run when they settle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, approvalsLoaded, token, canApprove]);

  const leaveSummary = useMemo(() => {
    const raw = leaveBalanceData as LeaveBalance & {
      balances?: Array<{
        total: number;
        used: number;
        carriedForward: number;
        encashed: number;
        available: number;
      }>;
    };

    if (raw?.balances?.length) {
      const total = raw.balances.reduce((sum, entry) => sum + (entry.total || 0), 0);
      const used = raw.balances.reduce((sum, entry) => sum + (entry.used || 0), 0);
      const remaining = raw.balances.reduce((sum, entry) => sum + (entry.available || 0), 0);
      return { total, used, remaining };
    }

    return {
      total: raw?.total || 0,
      used: raw?.used || 0,
      remaining: raw?.remaining || 0,
    };
  }, [leaveBalanceData]);

  const leaveUsage = leaveSummary.total
    ? Math.max(0, Math.min(100, (leaveSummary.used / leaveSummary.total) * 100))
    : 0;

  // Same rule as My Dashboard and the backend: a late arrival is still a day
  // attended and a half day is worth half. Counting only `present` scored both
  // as days missed.
  const attendanceRate = useMemo(() => attendanceRateFor(attendance), [attendance]);

  const attendanceStreak = useMemo(() => {
    let streak = 0;
    const sorted = [...attendance].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    for (const record of sorted) {
      if (record.status === "present") streak += 1;
      else break;
    }

    return streak;
  }, [attendance]);

  const avgWorkHours = useMemo(() => {
    const validDays = attendance.filter((entry: Attendance) => entry.checkIn && entry.checkOut);
    if (!validDays.length) return "0.0";

    const total = validDays.reduce(
      (sum: number, entry: Attendance) =>
        sum + calculateHours(entry.checkIn as string, entry.checkOut as string),
      0
    );

    return (total / validDays.length).toFixed(1);
  }, [attendance]);

  const upcomingLeaves = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0); // Reset time to start of day for accurate comparison
    
    return leaves
      .filter((leave: Leave) => {
        if (leave.status !== "approved") return false;
        
        const startDate = new Date(leave.startDate);
        const endDate = new Date(leave.endDate);
        startDate.setHours(0, 0, 0, 0);
        endDate.setHours(0, 0, 0, 0);
        
        // Include ongoing leaves (today is between start and end) or future leaves
        return endDate >= today;
      })
      .sort((a: Leave, b: Leave) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime())
      .slice(0, 3);
  }, [leaves]);

  const chartData = useMemo(
    () => [
      {
        name: "Present",
        value: attendance.filter((entry: Attendance) => entry.status === "present").length,
        color: "#0f766e",
      },
      {
        name: "Late",
        value: attendance.filter((entry: Attendance) => entry.status === "late").length,
        color: "#d97706",
      },
      {
        name: "Absent",
        value: attendance.filter((entry: Attendance) => entry.status === "absent").length,
        color: "#dc2626",
      },
    ],
    [attendance]
  );

  const weeklyData = useMemo(() => {
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - index));
      const dateKey = date.toDateString();
      const dayAttendance = attendance.find(
        (entry: Attendance) => new Date(entry.date).toDateString() === dateKey
      );

      return {
        day: new Intl.DateTimeFormat("en-IN", { weekday: "short", timeZone: getOrgTimeZone() }).format(date),
        hours:
          dayAttendance?.checkIn && dayAttendance?.checkOut
            ? calculateHours(dayAttendance.checkIn, dayAttendance.checkOut)
            : 0,
      };
    });
  }, [attendance]);

  const filteredLeaves = useMemo(() => {
    let result = [...leaves];

    if (filterStatus !== "all") {
      result = result.filter((leave: Leave) => leave.status === filterStatus);
    }

    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter(
        (leave: Leave) =>
          (leave.type || "").toLowerCase().includes(query) ||
          leave.reason.toLowerCase().includes(query)
      );
    }

    if (quickFilter === "thisWeek") {
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      result = result.filter((leave: Leave) => new Date(leave.startDate) >= weekStart);
    } else if (quickFilter === "thisMonth") {
      const monthStart = new Date();
      monthStart.setDate(1);
      result = result.filter((leave: Leave) => new Date(leave.startDate) >= monthStart);
    }

    return result;
  }, [filterStatus, leaves, quickFilter, searchQuery]);

  const filteredAttendance = useMemo(() => {
    let result = [...attendance];

    if (attendanceFilter !== "all") {
      result = result.filter((entry: Attendance) => entry.status === attendanceFilter);
    }

    if (dateRange.start && dateRange.end) {
      const start = new Date(dateRange.start);
      const end = new Date(dateRange.end);
      result = result.filter((entry: Attendance) => {
        const entryDate = new Date(entry.date);
        return entryDate >= start && entryDate <= end;
      });
    }

    return result;
  }, [attendance, attendanceFilter, dateRange.end, dateRange.start]);

  const totalAttendancePages = Math.ceil(filteredAttendance.length / itemsPerPage) || 1;
  const paginatedAttendance = useMemo(
    () =>
      filteredAttendance.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage
      ),
    [currentPage, filteredAttendance]
  );

  const pendingApprovalsCount =
    allPendingInfo.length + 
    allPendingReimbursements.length + 
    allPendingCertificates.length + 
    (canApproveEncashment ? allPendingEncashments.length : 0) +
    (canReviewAttendance ? pendingAttendanceApprovals.length : 0);

  const navTabs = [
    { value: "leaves", label: "Leaves", icon: ClipboardList },
    { value: "attendance", label: "Attendance", icon: Clock },
    { value: "stats", label: "Insights", icon: TrendingUp },
    { value: "my-leaves", label: "My Absences", icon: CalendarDays },
    { value: "personal", label: "Personal", icon: User },
    { value: "payslips", label: "Payslips", icon: IndianRupee },
    { value: "reimbursements", label: "Reimbursements", icon: FileText },
    { value: "certificates", label: "Certificates", icon: FileCheck },
    { value: "assets", label: "Assets", icon: Laptop },
    { value: "encashment", label: "Encashment", icon: IndianRupee },
    { value: "team", label: "Team", icon: Users },
  ];

  const fetchApprovalsData = async () => {
    // Your own requests are never yours to decide.
    const othersOnly = (items: unknown): PendingApproval[] =>
      (Array.isArray(items) ? (items as PendingApproval[]) : [])
        .filter((item) => !teamMemberId || item.teamMember?._id !== teamMemberId);
    try {
      const [info, reimbursements, certificates, encashments] = await Promise.all([
        canReviewInfo ? selfServiceAPI.getPersonalInfoUpdates({ status: "pending" }) : [],
        canReviewReimbursements ? selfServiceAPI.getReimbursements({ status: "pending" }) : [],
        canReviewCertificates ? selfServiceAPI.getCertificateRequests({ status: "pending" }) : [],
        canApproveEncashment ? selfServiceAPI.getEncashments({ status: "pending" }) : [],
      ]);
      setAllPendingInfo(othersOnly(info));
      setAllPendingReimbursements(othersOnly(reimbursements));
      setAllPendingCertificates(othersOnly(certificates));
      setAllPendingEncashments(othersOnly(encashments));
      setApprovalsLoaded(true);
    } catch (error) {
      toast({
        title: "Could not load approvals",
        description: getErrorMessage(error, "The approval queues could not be loaded."),
        variant: "destructive",
      });
    }
  };


  const handleCancelLeave = async (leaveId: string) => {
    const cancelled = await confirm({
      title: "Cancel this absence request?",
      description: "The request is withdrawn. You can apply again later.",
      confirmLabel: "Cancel request",
      cancelLabel: "Keep it",
      destructive: true,
      onConfirm: () => cancelLeaveMutation.mutateAsync(leaveId),
    });
    if (cancelled) toast({ title: "Absence request cancelled" });
  };

  const APPROVAL_LABEL: Record<ApprovalType, string> = {
    personal: "personal info update",
    reimbursement: "reimbursement",
    certificate: "certificate request",
    encashment: "encashment request",
  };

  const updateApproval = (id: string, type: ApprovalType, data: { status: "approved" | "rejected"; rejectionReason?: string }) => {
    if (type === "personal") return selfServiceAPI.updatePersonalInfoStatus(id, data);
    if (type === "reimbursement") return selfServiceAPI.updateReimbursementStatus(id, data);
    if (type === "certificate") return selfServiceAPI.updateCertificateStatus(id, data);
    return selfServiceAPI.updateEncashmentStatus(id, data);
  };

  // Approve confirms first; reject always carries a reason (at least 10 characters).
  const handleApproval = async (
    id: string,
    type: ApprovalType,
    status: "approved" | "rejected"
  ) => {
    const label = APPROVAL_LABEL[type];
    const done = status === "approved"
      ? await confirm({
          title: `Approve this ${label}?`,
          confirmLabel: "Approve",
          onConfirm: () => updateApproval(id, type, { status }),
        })
      : (await askReason({
          title: `Reject ${label}`,
          label: "Why is it being rejected?",
          minLength: 10,
          destructive: true,
          confirmLabel: "Reject",
          onSubmit: (rejectionReason) => updateApproval(id, type, { status, rejectionReason }),
        })) !== null;
    if (!done) return;

    toast({ title: status === "approved" ? "Request approved" : "Request rejected" });
    setApprovalsLoaded(false);
    await fetchApprovalsData();
  };

  const approveAttendance = async (record: { _id: string; teamMember?: { firstName?: string; lastName?: string } }) => {
    const ok = await confirm({
      title: "Approve this check-in?",
      description: `${record.teamMember?.firstName ?? ""} ${record.teamMember?.lastName ?? ""}`.trim() || undefined,
      confirmLabel: "Approve",
      onConfirm: () => attendanceAPI.approve(record._id),
    });
    if (ok) {
      toast({ title: "Attendance approved" });
      refetchPendingAttendance();
    }
  };

  const revokeAttendance = async (record: { _id: string }) => {
    const reason = await askReason({
      title: "Revoke attendance",
      description: "The record is removed and the member is told why.",
      label: "Why is it being revoked?",
      minLength: 10,
      destructive: true,
      confirmLabel: "Revoke",
      onSubmit: (rejectionReason) => attendanceAPI.reject(record._id, rejectionReason),
    });
    if (reason !== null) {
      toast({ title: "Attendance revoked" });
      refetchPendingAttendance();
    }
  };

  const handleExportLeaves = () => {
    const data = filteredLeaves.map((leave: Leave) => ({
      Type: leave.type,
      Start: formatDate(leave.startDate),
      End: formatDate(leave.endDate),
      Days: leave.halfDay ? 0.5 : calculateDays(leave.startDate, leave.endDate),
      Status: leave.status,
      Reason: leave.reason,
    }));
    exportToCSV(data, `leaves-${todayInputValue()}`);
  };

  const handleExportAttendance = () => {
    const data = filteredAttendance.map((record: Attendance) => ({
      Date: formatDate(record.date),
      CheckIn: record.checkIn ? formatTime(record.checkIn) : "N/A",
      CheckOut: record.checkOut ? formatTime(record.checkOut) : "N/A",
      Status: record.status,
      Hours:
        record.checkIn && record.checkOut
          ? calculateHours(record.checkIn, record.checkOut)
          : 0,
    }));
    exportToCSV(data, `attendance-${todayInputValue()}`);
  };

  const getLeaveTypeColor = (type: string) => {
    const normalized = (type || "").toLowerCase();
    const colors: Record<string, string> = {
      sick: "bg-red-50 text-red-700 ring-red-200 dark:bg-red-950/40 dark:text-red-200 dark:ring-red-900/80",
      casual: "bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:ring-sky-900/80",
      annual: "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:ring-emerald-900/80",
      unpaid: "bg-slate-100 text-slate-700 ring-slate-200 dark:bg-slate-900/70 dark:text-slate-200 dark:ring-slate-800",
      maternity: "bg-pink-50 text-pink-700 ring-pink-200 dark:bg-pink-950/40 dark:text-pink-200 dark:ring-pink-900/80",
      paternity: "bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-200 dark:ring-indigo-900/80",
      bereavement: "bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/40 dark:text-violet-200 dark:ring-violet-900/80",
      study: "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900/80",
      compensatory: "bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-950/40 dark:text-teal-200 dark:ring-teal-900/80",
      marriage: "bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:ring-rose-900/80",
    };

    return colors[normalized] || "bg-muted/70 text-foreground ring-border/60";
  };

  if (loading) {
    return (
      <PageShell>
        <div className="space-y-6">
          <Skeleton className="h-48 rounded-3xl" />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-36 rounded-3xl" />
            ))}
          </div>
          <Skeleton className="h-96 rounded-3xl" />
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Team Member Activity"
          description="One place to manage attendance, absence planning, self-service requests, payslips, assets, and team visibility without digging through separate tools."
          icon={Activity}
        />
        <div className="overflow-hidden rounded-[28px] border border-border/60 bg-[linear-gradient(135deg,#fff7ed_0%,#ffffff_38%,#eff6ff_100%)] shadow-sm ring-1 ring-black/5 dark:bg-[linear-gradient(135deg,rgba(41,24,12,0.95)_0%,rgba(15,23,42,0.92)_55%,rgba(10,37,64,0.88)_100%)] dark:ring-white/10">
          <div className="grid gap-6 p-6 lg:grid-cols-[1.4fr_0.9fr] lg:p-8">
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                <Badge
                  variant="outline"
                  className="gap-2 rounded-full border-border/60 bg-background/80 px-3 py-1 dark:bg-background/60"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Team Member workspace
                </Badge>
                {connected ? (
                  <Badge className="rounded-full bg-emerald-600 text-white hover:bg-emerald-600">
                    Live updates
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="rounded-full">
                    Offline
                  </Badge>
                )}
                {notifications.length > 0 ? (
                  <Badge
                    variant="outline"
                    className="rounded-full border-border/60 bg-background/80 dark:bg-background/60"
                  >
                    {notifications.length} new alert{notifications.length > 1 ? "s" : ""}
                  </Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap gap-3">
                <Button className="rounded-full px-5" onClick={() => router.push(applyLeavePath)}>
                  <Plus className="mr-2 h-4 w-4" />
                  Request absence
                </Button>
                <Button
                  variant="outline"
                  className="rounded-full border-border/60 bg-background/80 px-5 dark:bg-background/60"
                  onClick={() => setActiveTab("attendance")}
                >
                  <Clock className="mr-2 h-4 w-4" />
                  View attendance
                </Button>
                <Button
                  variant="outline"
                  className="rounded-full border-border/60 bg-background/80 px-5 dark:bg-background/60"
                  onClick={() => setActiveTab("stats")}
                >
                  <TrendingUp className="mr-2 h-4 w-4" />
                  Open insights
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <InfoPill label="Today" value={attendance.length > 0 ? (attendance[0] as any)?.status || "Not marked" : "Not marked"} />
                <InfoPill
                  label="Absence balance"
                  value={`${leaveSummary.remaining} day(s) left`}
                  tone="success"
                />
                <InfoPill
                  label="Attendance streak"
                  value={`${attendanceStreak} day${attendanceStreak === 1 ? "" : "s"}`}
                  tone="warn"
                />
              </div>
            </div>

            {/* Signing in and out lives on My Dashboard, and only there. It
                was rendered on both pages, so the same day could be started
                from two places and neither told you the other existed. */}
            <Button asChild variant="outline" className="w-full">
              <Link href="/dashboard/me">Sign in or out on My Dashboard</Link>
            </Button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <OverviewCard
            title="Attendance rate"
            value={`${attendanceRate}%`}
            description="Based on your recorded attendance history."
            icon={TrendingUp}
            accentClass="bg-teal-500"
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{attendance.filter((entry: Attendance) => entry.status === "present").length} present</span>
              <span>{attendance.length} total records</span>
            </div>
          </OverviewCard>

          <OverviewCard
            title="Absence balance"
            value={`${leaveSummary.remaining}`}
            description="Days currently available for new requests."
            icon={Calendar}
            accentClass="bg-amber-500"
          >
            <Progress value={100 - leaveUsage} className="h-2.5 bg-amber-100 dark:bg-amber-950/50" />
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>{leaveSummary.used} used</span>
              <span>{leaveSummary.total} total</span>
            </div>
          </OverviewCard>

          <OverviewCard
            title="Work streak"
            value={`${attendanceStreak}`}
            description="Consecutive present days from your latest records."
            icon={Award}
            accentClass="bg-rose-500"
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Average workday</span>
              <span>{avgWorkHours}h</span>
            </div>
          </OverviewCard>

          <OverviewCard
            title="Pending actions"
            value={`${leaves.filter((leave: Leave) => leave.status === "pending").length}`}
            description="Requests waiting on review or a follow-up."
            icon={AlertCircle}
            accentClass="bg-sky-500"
          >
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{pendingApprovalsCount} approval item(s)</span>
              <span>{notifications.length} alerts</span>
            </div>
          </OverviewCard>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-5">
          <TabsList className="h-auto w-full flex-wrap justify-start gap-2 rounded-3xl border bg-background p-2 shadow-sm">
            {navTabs.map((tab) => {
              const Icon = tab.icon;
              return (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className="rounded-2xl px-4 py-2.5 data-[state=active]:bg-muted"
                >
                  <Icon className="mr-2 h-4 w-4" />
                  {tab.label}
                </TabsTrigger>
              );
            })}
            {canApprove ? (
              <TabsTrigger
                value="approvals"
                className="rounded-2xl px-4 py-2.5 data-[state=active]:bg-muted"
              >
                <CheckCircle className="mr-2 h-4 w-4" />
                Approvals
                {pendingApprovalsCount > 0 ? (
                  <Badge className="ml-2 bg-red-500 text-white hover:bg-red-500">
                    {pendingApprovalsCount}
                  </Badge>
                ) : null}
              </TabsTrigger>
            ) : null}
          </TabsList>

          <TabsContent value="leaves" className="space-y-5">
            <SectionIntro
              title="Absence planner"
              description="Track requests, search your history, and quickly submit a new absence without losing context."
              action={
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" className="rounded-full" onClick={handleExportLeaves}>
                    <Download className="mr-2 h-4 w-4" />
                    Export
                  </Button>
                  <Button className="rounded-full" onClick={() => router.push(applyLeavePath)}>
                    <Plus className="mr-2 h-4 w-4" />
                    New request
                  </Button>
                </div>
              }
            />

            <Card className="border-0 shadow-sm ring-1 ring-black/5">
              <CardContent className="p-5">
                <div className="grid gap-3 lg:grid-cols-[1.2fr_repeat(3,minmax(0,0.55fr))]">
                  <div className="relative">
                    <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      aria-label="Search absences"
                      placeholder="Search by absence type or reason"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      className="h-11 rounded-2xl pl-9"
                    />
                  </div>
                  <Select value={quickFilter} onValueChange={setQuickFilter}>
                    <SelectTrigger className="h-11 rounded-2xl" aria-label="Time range">
                      <SelectValue placeholder="Time range" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All time</SelectItem>
                      <SelectItem value="thisWeek">This week</SelectItem>
                      <SelectItem value="thisMonth">This month</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={filterStatus} onValueChange={setFilterStatus}>
                    <SelectTrigger className="h-11 rounded-2xl" aria-label="Absence status">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    className="h-11 rounded-2xl"
                    onClick={() => setCalendarView((current) => !current)}
                  >
                    <Filter className="mr-2 h-4 w-4" />
                    {calendarView ? "List view" : "Calendar view"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {calendarView ? (
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardHeader>
                  <CardTitle className="text-base">Absence calendar</CardTitle>
                  <CardDescription>Approved requests mapped across a rolling calendar grid.</CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-7 gap-2 text-center text-xs font-medium text-muted-foreground">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => (
                      <div key={day} className="rounded-xl px-2 py-2">
                        {day}
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 grid grid-cols-7 gap-2">
                    {Array.from({ length: 35 }, (_, index) => {
                      const date = new Date();
                      date.setDate(date.getDate() - date.getDay() + index - 7);
                      const dateKey = toDateInputValue(date);
                      const dayLeaves = filteredLeaves.filter(
                        (leave: Leave) =>
                          leave.status === "approved" &&
                          dateKey >= String(leave.startDate).slice(0, 10) &&
                          dateKey <= String(leave.endDate).slice(0, 10)
                      );

                      return (
                        <div
                          key={dateKey}
                          className={cn(
                            "min-h-28 rounded-2xl border p-3 text-left",
                            dayLeaves.length > 0
                              ? "bg-sky-50/70 dark:bg-sky-950/30"
                              : "bg-card"
                          )}
                        >
                          <p className="text-xs font-semibold">{date.getDate()}</p>
                          <div className="mt-2 space-y-1">
                            {dayLeaves.map((leave: Leave) => (
                              <div
                                key={`${leave._id}-${dateKey}`}
                                className="truncate rounded-lg bg-sky-100 px-2 py-1 text-[11px] font-medium text-sky-700 dark:bg-sky-900/50 dark:text-sky-200"
                              >
                                {leave.type}
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            ) : leavesFailed ? (
              /* The requirement is explicit: when leave data cannot be
                 fetched, offer a way to try again rather than an error. */
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardContent className="flex flex-col items-center gap-3 p-8 text-center">
                  <ClipboardList className="h-8 w-8 text-muted-foreground" />
                  <div>
                    <p className="font-medium">Your absence data hasn&apos;t loaded yet</p>
                    <p className="text-sm text-muted-foreground">
                      Nothing is lost — this is just the fetch. Give it another go.
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    className="rounded-full"
                    disabled={leavesRefetching}
                    onClick={() => refetchLeaves()}
                  >
                    {leavesRefetching ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Trying again...
                      </>
                    ) : (
                      "Try again"
                    )}
                  </Button>
                </CardContent>
              </Card>
            ) : filteredLeaves.length === 0 ? (
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardContent className="p-4">
                  <EmptyState
                    icon={ClipboardList}
                    title="No absence requests match these filters"
                    description="Try a wider search, reset the filters, or submit a new request."
                    action={{ label: "Request absence", onClick: () => router.push(applyLeavePath) }}
                  />
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-4 xl:grid-cols-[1.3fr_0.7fr]">
                <Card className="border-0 shadow-sm ring-1 ring-black/5">
                  <CardContent className="space-y-3 p-4">
                    {filteredLeaves.map((leave: Leave) => (
                      <div
                        key={leave._id}
                        className="rounded-3xl border bg-card/70 p-4 transition-colors hover:bg-accent/40"
                      >
                        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                          <div className="space-y-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={cn(
                                  "rounded-full px-3 py-1 text-xs font-medium ring-1",
                                  getLeaveTypeColor(leave.type)
                                )}
                              >
                                {(leave.type || "leave").replace(/_/g, " ")}
                              </span>
                              <Badge
                                variant={
                                  leave.status === "approved"
                                    ? "default"
                                    : leave.status === "rejected"
                                      ? "destructive"
                                      : "secondary"
                                }
                                className="capitalize"
                              >
                                {leave.status}
                              </Badge>
                              {leave.halfDay ? (
                                <Badge variant="outline" className="rounded-full">
                                  Half day
                                </Badge>
                              ) : null}
                            </div>
                            <div className="grid gap-2 text-sm text-muted-foreground sm:grid-cols-2">
                              <p className="flex items-center gap-2">
                                <Calendar className="h-4 w-4" />
                                {formatDate(leave.startDate)} to {formatDate(leave.endDate)}
                              </p>
                              <p className="flex items-center gap-2">
                                <Target className="h-4 w-4" />
                                {leave.halfDay ? "0.5 day" : `${calculateDays(leave.startDate, leave.endDate)} day(s)`}
                              </p>
                            </div>
                            <p className="text-sm">{leave.reason}</p>
                            {leave.emergencyContact ? (
                              <p className="text-xs text-muted-foreground">
                                Emergency contact: {leave.emergencyContact}
                              </p>
                            ) : null}
                          </div>
                          {leave.status === "pending" ? (
                            <Button
                              size="sm"
                              variant="destructive"
                              className="rounded-full"
                              onClick={() => handleCancelLeave(leave._id)}
                            >
                              Cancel request
                            </Button>
                          ) : (
                            <div className="flex items-center gap-2 rounded-full bg-muted px-3 py-2 text-sm">
                              {leave.status === "approved" ? (
                                <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              ) : (
                                <XCircle className="h-4 w-4 text-red-600 dark:text-red-400" />
                              )}
                              <span className="capitalize">{leave.status}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>

                <Card className="border-0 shadow-sm ring-1 ring-black/5">
                  <CardHeader>
                    <CardTitle className="text-base">Request summary</CardTitle>
                    <CardDescription>Quick scan of your current absence pipeline.</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-2xl bg-muted/50 p-4">
                      <p className="text-sm text-muted-foreground">Approved requests</p>
                      <p className="mt-2 text-3xl font-semibold">
                        {leaves.filter((leave: Leave) => leave.status === "approved").length}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-muted/50 p-4">
                      <p className="text-sm text-muted-foreground">Pending requests</p>
                      <p className="mt-2 text-3xl font-semibold">
                        {leaves.filter((leave: Leave) => leave.status === "pending").length}
                      </p>
                    </div>
                    <div className="rounded-2xl bg-muted/50 p-4">
                      <p className="text-sm text-muted-foreground">Rejected requests</p>
                      <p className="mt-2 text-3xl font-semibold">
                        {leaves.filter((leave: Leave) => leave.status === "rejected").length}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </div>
            )}
          </TabsContent>

          <TabsContent value="attendance" className="space-y-5">
            <SectionIntro
              title="Attendance history"
              description="Filter your records, inspect working hours, and export data when you need it."
              action={
                <Button variant="outline" className="rounded-full" onClick={handleExportAttendance}>
                  <Download className="mr-2 h-4 w-4" />
                  Export
                </Button>
              }
            />

            <Card className="border-0 shadow-sm ring-1 ring-black/5">
              <CardContent className="p-5">
                <div className="grid gap-3 lg:grid-cols-[repeat(2,minmax(0,0.75fr))_minmax(0,0.8fr)_auto]">
                  <Input
                    type="date"
                    aria-label="From date"
                    value={dateRange.start}
                    onChange={(event) =>
                      setDateRange((current) => ({ ...current, start: event.target.value }))
                    }
                    className="h-11 rounded-2xl"
                  />
                  <Input
                    type="date"
                    aria-label="To date"
                    value={dateRange.end}
                    onChange={(event) =>
                      setDateRange((current) => ({ ...current, end: event.target.value }))
                    }
                    className="h-11 rounded-2xl"
                  />
                  <Select value={attendanceFilter} onValueChange={setAttendanceFilter}>
                    <SelectTrigger className="h-11 rounded-2xl" aria-label="Attendance status">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All statuses</SelectItem>
                      <SelectItem value="present">Present</SelectItem>
                      <SelectItem value="late">Late</SelectItem>
                      <SelectItem value="absent">Absent</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    className="h-11 rounded-2xl"
                    onClick={() => {
                      setDateRange({ start: "", end: "" });
                      setAttendanceFilter("all");
                    }}
                  >
                    Reset
                  </Button>
                </div>
              </CardContent>
            </Card>

            {filteredAttendance.length === 0 ? (
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardContent className="p-4">
                  <EmptyState
                    icon={Clock}
                    title="No attendance records match your filters"
                    description="Try a broader date range or switch back to all statuses."
                  />
                </CardContent>
              </Card>
            ) : (
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardContent className="space-y-3 p-4">
                  {paginatedAttendance.map((record: Attendance) => (
                    <div
                      key={record._id}
                      className="flex flex-col gap-4 rounded-3xl border bg-card/70 p-4 md:flex-row md:items-center md:justify-between"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold">{formatDate(record.date)}</p>
                          <Badge
                            variant={
                              record.status === "present"
                                ? "default"
                                : record.status === "late"
                                  ? "secondary"
                                  : "destructive"
                            }
                            className="capitalize"
                          >
                            {record.status}
                          </Badge>
                          {(record as any).approvalStatus === "pending" && (
                            <Badge variant="outline" className="rounded-full border-warning text-warning">
                              Pending review
                            </Badge>
                          )}
                          {(record as any).approvalStatus === "rejected" && (
                            <Badge variant="destructive" className="rounded-full">
                              Rejected
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                          <span>In: {record.checkIn ? formatTime(record.checkIn) : "N/A"}</span>
                          <span>Out: {record.checkOut ? formatTime(record.checkOut) : "N/A"}</span>
                          <span>
                            Hours:{" "}
                            {record.checkIn && record.checkOut
                              ? `${calculateHours(record.checkIn, record.checkOut)}h`
                              : "N/A"}
                          </span>
                        </div>
                      </div>
                      <div className="rounded-2xl bg-muted/50 px-4 py-3 text-sm">
                        {record.checkIn && record.checkOut
                          ? `${calculateHours(record.checkIn, record.checkOut)} hour day`
                          : "Incomplete attendance log"}
                      </div>
                    </div>
                  ))}

                  {filteredAttendance.length > itemsPerPage ? (
                    <div className="flex flex-col gap-3 border-t pt-4 text-sm sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-muted-foreground">
                        Showing {(currentPage - 1) * itemsPerPage + 1} to{" "}
                        {Math.min(currentPage * itemsPerPage, filteredAttendance.length)} of{" "}
                        {filteredAttendance.length}
                      </p>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-full"
                          disabled={currentPage === 1}
                          onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                        >
                          Previous
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="rounded-full"
                          disabled={currentPage >= totalAttendancePages}
                          onClick={() =>
                            setCurrentPage((page) => Math.min(totalAttendancePages, page + 1))
                          }
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="stats" className="space-y-5">
            <SectionIntro
              title="Work insights"
              description="A clearer view of your patterns, effort, and absence activity over time."
            />

            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <OverviewCard
                title="Attendance rate"
                value={`${attendanceRate}%`}
                description="Across your full attendance history."
                icon={TrendingUp}
                accentClass="bg-teal-500"
              />
              <OverviewCard
                title="Current streak"
                value={`${attendanceStreak}`}
                description="Present days in a row from the latest records."
                icon={Award}
                accentClass="bg-rose-500"
              />
              <OverviewCard
                title="Average hours"
                value={`${avgWorkHours}h`}
                description="Typical workday length when both times are logged."
                icon={Clock}
                accentClass="bg-sky-500"
              />
              <OverviewCard
                title="Pending requests"
                value={`${leaves.filter((leave: Leave) => leave.status === "pending").length}`}
                description="Items currently waiting for review."
                icon={AlertCircle}
                accentClass="bg-amber-500"
              />
            </div>

            <Suspense fallback={<Skeleton className="h-72 rounded-3xl" />}>
              <AttendanceHeatmap attendance={attendance} />
            </Suspense>

            <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
              <TeamMemberCharts chartData={chartData} weeklyData={weeklyData} leaves={leaves} />
            </Suspense>
          </TabsContent>

          <TabsContent value="my-leaves">
            <MyLeaves />
          </TabsContent>

          <TabsContent value="personal">
            <PersonalInfoUpdateForm />
          </TabsContent>

          <TabsContent value="payslips">
            <MyPayslips />
          </TabsContent>

          <TabsContent value="reimbursements">
            <ReimbursementForm />
          </TabsContent>

          <TabsContent value="certificates">
            <CertificateRequestForm />
          </TabsContent>

          <TabsContent value="assets">
            <MyAssets />
          </TabsContent>

          <TabsContent value="encashment">
            <LeaveEncashmentForm />
          </TabsContent>

          <TabsContent value="team">
            <Suspense fallback={<Skeleton className="h-96 rounded-3xl" />}>
              <TeamCalendar />
            </Suspense>
          </TabsContent>

          {canApprove ? (
            <TabsContent value="approvals" className="space-y-5">
              <SectionIntro
                title="Pending approvals"
                description="Review self-service requests from team members in one streamlined queue."
                action={
                  <Button
                    variant="outline"
                    className="rounded-full"
                    onClick={() => {
                      setApprovalsLoaded(false);
                      void fetchApprovalsData();
                    }}
                  >
                    Refresh queue
                  </Button>
                }
              />

              {canReviewInfo && (
              <ApprovalSection
                title="Personal info updates"
                icon={User}
                items={allPendingInfo}
                emptyLabel="No personal info updates are waiting right now."
                renderMeta={(item) => <Badge className="capitalize">{item.updateType || "update"}</Badge>}
                onApprove={(id) => handleApproval(id, "personal", "approved")}
                onReject={(id) => handleApproval(id, "personal", "rejected")}
              />
              )}

              {canReviewReimbursements && (
              <ApprovalSection
                title="Reimbursement requests"
                icon={FileText}
                items={allPendingReimbursements}
                emptyLabel="No reimbursement approvals are waiting right now."
                renderMeta={(item) => <Badge className="capitalize">{item.category || "expense"}</Badge>}
                onApprove={(id) => handleApproval(id, "reimbursement", "approved")}
                onReject={(id) => handleApproval(id, "reimbursement", "rejected")}
              />
              )}

              {canReviewCertificates && (
              <ApprovalSection
                title="Certificate requests"
                icon={FileCheck}
                items={allPendingCertificates}
                emptyLabel="No certificate requests are waiting right now."
                renderMeta={(item) => <Badge className="capitalize">{item.type || "certificate"}</Badge>}
                onApprove={(id) => handleApproval(id, "certificate", "approved")}
                onReject={(id) => handleApproval(id, "certificate", "rejected")}
              />
              )}

              {canApproveEncashment && (
                <ApprovalSection
                  title="Absence encashment requests"
                  icon={IndianRupee}
                  items={allPendingEncashments}
                  emptyLabel="No absence encashment requests are waiting right now."
                  renderMeta={(item) => (
                    <>
                      <Badge className="capitalize">{item.leaveType || "leave"}</Badge>
                      <span className="text-sm font-semibold text-success">
                        {typeof item.amountPaise === "number"
                          ? formatINR(item.amountPaise, { fromPaise: true, decimals: 2 })
                          : formatINR(Number(item.amount ?? 0), { decimals: 2 })}
                      </span>
                    </>
                  )}
                  onApprove={(id) => handleApproval(id, "encashment", "approved")}
                  onReject={(id) => handleApproval(id, "encashment", "rejected")}
                />
              )}

              {canReviewAttendance && (
              <Card className="border-0 shadow-sm ring-1 ring-black/5">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Clock className="h-4 w-4" />
                    Attendance reviews
                    {pendingAttendanceApprovals.length > 0 && <Badge>{pendingAttendanceApprovals.length}</Badge>}
                  </CardTitle>
                  <CardDescription>
                    Decide what each flagged day counts as. The full review queue is in{" "}
                    <Link href="/dashboard/teams/approvals?tab=attendance" className="underline">Approvals</Link>.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {pendingAttendanceApprovals.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">No attendance records waiting for review.</p>
                  ) : (
                    <div className="space-y-3">
                      {(pendingAttendanceApprovals as Array<{
                        _id: string;
                        date?: string;
                        checkIn?: string;
                        notes?: string;
                        gpsLocation?: { latitude?: number; longitude?: number };
                        teamMember?: { firstName?: string; lastName?: string; teamMemberId?: string };
                      }>).map((record) => (
                        <div key={record._id} className="rounded-2xl border border-border bg-card/70 p-4">
                          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                            <div className="space-y-1">
                              <p className="text-sm font-semibold">
                                {record.teamMember?.firstName} {record.teamMember?.lastName}
                                <span className="ml-2 text-xs text-muted-foreground">({record.teamMember?.teamMemberId})</span>
                              </p>
                              <p className="text-xs text-muted-foreground">
                                {formatDate(record.date ?? "")} &mdash; Check-in: {record.checkIn ? formatTime(record.checkIn) : "—"}
                              </p>
                              {Number.isFinite(Number(record.gpsLocation?.latitude)) && Number.isFinite(Number(record.gpsLocation?.longitude)) && (
                                <p className="text-xs text-muted-foreground">
                                  GPS: {Number(record.gpsLocation?.latitude).toFixed(5)}, {Number(record.gpsLocation?.longitude).toFixed(5)}
                                </p>
                              )}
                              {record.notes && <p className="text-xs text-warning">{record.notes}</p>}
                            </div>
                            <div className="flex shrink-0 flex-wrap gap-2">
                              <Button size="sm" variant="success" onClick={() => approveAttendance(record)}>
                                <CheckCircle className="mr-2 h-4 w-4" />Approve
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setDecidingAttendance(record)}>
                                <CalendarDays className="mr-2 h-4 w-4" />Decide day
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => revokeAttendance(record)}>
                                <XCircle className="mr-2 h-4 w-4" />Revoke
                              </Button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
              )}
              <ResolveReviewDialog
                record={decidingAttendance}
                onOpenChange={(open) => { if (!open) setDecidingAttendance(null); }}
                onDone={() => refetchPendingAttendance()}
              />
            </TabsContent>
          ) : null}
        </Tabs>
      </div>
    </PageShell>
  );
}
