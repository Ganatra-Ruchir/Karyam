"use client";

import { useState, useEffect, useMemo, lazy, Suspense } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Calendar, ClipboardList, Clock, FileText, Plus, CheckCircle, XCircle, AlertCircle, TrendingUp, Download, Search, Bell, Zap, Award, Target, Activity, User, IndianRupee, FileCheck, Laptop } from "lucide-react";
import { toast } from "@/components/ui/use-toast";
import { useConfirm, useReasonPrompt } from "@/components/ui/confirm-dialog";
import { usePermissions } from "@/contexts/PermissionContext";
import { formatINR, getOrgTimeZone, toDateInputValue, todayInputValue } from "@/lib/format";
import { getErrorMessage } from "@/lib/errorHandler";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import AttendanceReasonDialog, {
  ATTENDANCE_REASON_FIELD,
  attendanceReasonCode,
  attendanceReasonMessage,
  type AttendanceReasonCode,
} from "@/components/shared/AttendanceReasonDialog";
import api from "@/lib/api/client";
import { Leave, Attendance, LeaveForm } from "@/types/teamMember";
import { formatDate, formatTime, calculateDays, calculateHours } from "@/lib/utils/dateUtils";
import { exportToCSV } from "@/lib/utils/exportUtils";
import { useSocket } from "@/hooks/useSocket";
import { useLeaves, useAttendance, useLeaveBalance, useTodayAttendance, useCheckIn, useCheckOut, useCreateLeave, useCancelLeave, useMyTeamMember } from "@/hooks/useTeamMemberActivity";
import { FileUpload } from "@/components/FileUpload";
import { EmptyState } from "@/components/EmptyState";

const TeamMemberCharts = lazy(() => import("@/components/TeamMemberCharts").then(m => ({ default: m.TeamMemberCharts })));
const AttendanceHeatmap = lazy(() => import("@/components/AttendanceHeatmap").then(m => ({ default: m.AttendanceHeatmap })));
const TeamHierarchy = lazy(() => import("@/components/Dashboard/TeamHierarchy"));
import selfServiceAPI from "@/lib/api/selfServiceAPI";
import PersonalInfoUpdateForm from "@/components/self-service/PersonalInfoUpdateForm";
import ReimbursementForm from "@/components/self-service/ReimbursementForm";
import CertificateRequestForm from "@/components/self-service/CertificateRequestForm";
import MyPayslips from "@/components/self-service/MyPayslips";
import MyAssets from "@/components/self-service/MyAssets";

type ApprovalKind = 'personal' | 'reimbursement' | 'certificate';

interface PendingItem {
  _id: string;
  teamMember?: { _id?: string; firstName?: string; lastName?: string; teamMemberId?: string };
  createdAt: string;
  date?: string;
  updateType?: string;
  reason?: string;
  proposedData?: string;
  category?: string;
  amount?: number;
  amountPaise?: number;
  description?: string;
  type?: string;
  purpose?: string;
  addressedTo?: string;
}

const memberLabel = (item: PendingItem): string =>
  [item.teamMember?.firstName, item.teamMember?.lastName].filter(Boolean).join(' ') || item.teamMember?.teamMemberId || 'Team member';

export default function TeamMemberActivityPage() {
  const { user, isAuthenticated, token } = useAuth();
  const router = useRouter();
  const { socket, connected } = useSocket();
  const { data: myTeamMember } = useMyTeamMember(user?._id);
  const teamMemberId = myTeamMember?._id;

  // Each queue is gated on the permission that decides it; without it the
  // server returns only the caller's own requests, which are not approvals.
  const { hasPermission, hasAnyPermission } = usePermissions();
  const confirm = useConfirm();
  const askReason = useReasonPrompt();
  const canReviewInfo = hasPermission('approve_personal_info_update');
  const canReviewReimbursements = hasAnyPermission([
    'approve_reimbursement', 'approve_reimbursement_admin', 'approve_reimbursement_finance', 'process_reimbursement',
  ]);
  const canReviewCertificates = hasAnyPermission(['approve_certificate', 'generate_certificate']);
  const canApprove = canReviewInfo || canReviewReimbursements || canReviewCertificates;

  const { data: leaves = [], isLoading: leavesLoading, refetch: refetchLeaves } = useLeaves(teamMemberId);
  const { data: attendance = [], isLoading: attendanceLoading } = useAttendance(teamMemberId);
  const { data: leaveBalance, isLoading: balanceLoading } = useLeaveBalance(teamMemberId);
  const { data: todayAttendance, isLoading: todayLoading } = useTodayAttendance(teamMemberId);

  const checkInMutation = useCheckIn();
  const checkOutMutation = useCheckOut();
  const createLeaveMutation = useCreateLeave();
  const cancelLeaveMutation = useCancelLeave();

  const [error, setError] = useState<string | null>(null);
  // A refused check-in or check-out, held open so the reason it wants can be
  // typed and the same call replayed.
  const [reasonPrompt, setReasonPrompt] = useState<{
    code: AttendanceReasonCode;
    message?: string;
    retry: (reason: Record<string, string>) => Promise<unknown>;
  } | null>(null);
  const [submittingReason, setSubmittingReason] = useState(false);
  const [leaveDialogOpen, setLeaveDialogOpen] = useState(false);
  const [calendarView, setCalendarView] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>("all");
  const [attendanceFilter, setAttendanceFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateRange, setDateRange] = useState({ start: "", end: "" });
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(10);
  const [notifications, setNotifications] = useState<string[]>([]);
  const [quickFilter, setQuickFilter] = useState<string>("all");
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [leaveForm, setLeaveForm] = useState<LeaveForm>({
    type: "",
    startDate: "",
    endDate: "",
    reason: "",
    halfDay: false,
    emergencyContact: "",
    attachment: null,
    handoverTo: "",
    workStatus: ""
  });
  const [sandwichLeaves, setSandwichLeaves] = useState<any>(null);

  // Self-service states
  const [selfServiceLoaded, setSelfServiceLoaded] = useState(false);
  const [allPendingInfo, setAllPendingInfo] = useState<PendingItem[]>([]);
  const [allPendingReimbursements, setAllPendingReimbursements] = useState<PendingItem[]>([]);
  const [allPendingCertificates, setAllPendingCertificates] = useState<PendingItem[]>([]);
  const [approvalsLoaded, setApprovalsLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState("leaves");


  const loading = leavesLoading || attendanceLoading || balanceLoading;

  useEffect(() => {
    if (!isAuthenticated) {
      router.push("/login");
    }
  }, [isAuthenticated, router]);

  useEffect(() => {
    if (activeTab === "self-service" && !selfServiceLoaded && user?._id) {
      setSelfServiceLoaded(true);
    }
  }, [activeTab, selfServiceLoaded, user?._id]);

  useEffect(() => {
    if (activeTab === "approvals" && !approvalsLoaded && canApprove && token) {
      fetchApprovalsData().then(() => setApprovalsLoaded(true));
    }
    // fetchApprovalsData reads the current permission flags; re-run when they settle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, approvalsLoaded, canApprove, token]);


  const checkSandwichLeaves = async (startDate: string, endDate: string) => {
    try {
      const res = await api.get(`/leaves/detect-sandwich?teamMemberId=${teamMemberId}&startDate=${startDate}&endDate=${endDate}`);
      const data = res.data;
      setSandwichLeaves(data);
      if (data.hasSandwich) {
        toast({ title: "Sandwich Absence Detected", description: `Your leave includes ${data.sandwichDays.length} weekend/holiday days` });
      }



    } catch (error) {
      setSandwichLeaves(null);
      toast({ title: "Could not check for sandwich days", description: getErrorMessage(error, "The request can still be submitted."), variant: "destructive" });
    }
  };

  // fetchSelfServiceData removed - handled by components

  const fetchApprovalsData = async () => {
    // Your own requests are never yours to decide.
    const othersOnly = (items: unknown): PendingItem[] =>
      (Array.isArray(items) ? (items as PendingItem[]) : [])
        .filter((item) => !teamMemberId || item.teamMember?._id !== teamMemberId);
    try {
      const [info, reimb, cert] = await Promise.all([
        canReviewInfo ? selfServiceAPI.getPersonalInfoUpdates({ status: 'pending' }) : [],
        canReviewReimbursements ? selfServiceAPI.getReimbursements({ status: 'pending' }) : [],
        canReviewCertificates ? selfServiceAPI.getCertificateRequests({ status: 'pending' }) : [],
      ]);
      setAllPendingInfo(othersOnly(info));
      setAllPendingReimbursements(othersOnly(reimb));
      setAllPendingCertificates(othersOnly(cert));
    } catch (error) {
      toast({ title: "Could not load approvals", description: getErrorMessage(error, "The approval queues could not be loaded."), variant: "destructive" });
    }
  };


  useEffect(() => {
    if (!socket) return;

    socket.on('leaveStatusUpdate', (data: any) => {
      toast({
        title: data.status === 'approved' ? '✅ Absence Approved' : '❌ Absence Rejected',
        description: `Your ${data.type} leave request has been ${data.status}`
      });
      setNotifications(prev => [...prev, `Leave ${data.status}`]);
      refetchLeaves();
    });

    return () => {
      socket.off('leaveStatusUpdate');
    };
  }, [socket, refetchLeaves]);

  const handleLeaveSubmit = async () => {
    if (!leaveForm.type || !leaveForm.startDate || !leaveForm.endDate || !leaveForm.reason) {
      toast({ title: "Error", description: "Please fill all required fields", variant: "destructive" });
      return;
    }

    if (!teamMemberId) {
      toast({ title: "Error", description: "Team member record not found. Please contact HR.", variant: "destructive" });
      return;
    }

    const start = new Date(leaveForm.startDate);
    const end = new Date(leaveForm.endDate);
    if (end < start) {
      toast({ title: "Error", description: "End date must be after start date", variant: "destructive" });
      return;
    }

    const days = calculateDays(leaveForm.startDate, leaveForm.endDate);
    if (leaveBalance && days > leaveBalance.remaining) {
      toast({ title: "Error", description: `Insufficient leave balance. You have ${leaveBalance.remaining} days remaining.`, variant: "destructive" });
      return;
    }

    try {
      const formData = new FormData();
      formData.append('type', leaveForm.type);
      formData.append('startDate', leaveForm.startDate);
      formData.append('endDate', leaveForm.endDate);
      formData.append('reason', leaveForm.reason);
      formData.append('halfDay', String(leaveForm.halfDay));
      formData.append('emergencyContact', leaveForm.emergencyContact);
      formData.append('teamMember', teamMemberId || '');
      if (leaveForm.attachment) {
        formData.append('attachment', leaveForm.attachment);
      }

      await createLeaveMutation.mutateAsync(formData);
      toast({ title: "Success", description: "Absence request submitted successfully" });
      setLeaveDialogOpen(false);
      setLeaveForm({ type: "", startDate: "", endDate: "", reason: "", halfDay: false, emergencyContact: "", attachment: null, handoverTo: "", workStatus: "" });
    } catch (error) {
      toast({ title: "Error", description: getErrorMessage(error, "Failed to submit absence request"), variant: "destructive" });
    }
  };

  const handleCheckIn = async () => {
    setCheckingIn(true);
    try {
      await checkInMutation.mutateAsync({});
      toast({ title: "Success", description: "Checked in successfully" });
    } catch (error) {
      // Starting outside the agreed day is refused until a reason comes with
      // it, so ask for one and send the same call again.
      const reasonCode = attendanceReasonCode(error);
      if (reasonCode) {
        setReasonPrompt({
          code: reasonCode,
          message: attendanceReasonMessage(error),
          retry: reason => checkInMutation.mutateAsync(reason).then(() => {
            toast({ title: "Success", description: "Checked in successfully" });
          }),
        });
      } else {
        toast({ title: "Error", description: getErrorMessage(error, "Failed to check in"), variant: "destructive" });
      }
    } finally {
      setCheckingIn(false);
    }
  };

  const handleCheckOut = async () => {
    setCheckingOut(true);
    try {
      await checkOutMutation.mutateAsync({});
      toast({ title: "Success", description: "Checked out successfully" });
    } catch (error) {
      const reasonCode = attendanceReasonCode(error);
      if (reasonCode) {
        setReasonPrompt({
          code: reasonCode,
          message: attendanceReasonMessage(error),
          retry: reason => checkOutMutation.mutateAsync(reason).then(() => {
            toast({ title: "Success", description: "Checked out successfully" });
          }),
        });
      } else {
        toast({ title: "Error", description: getErrorMessage(error, "Failed to check out"), variant: "destructive" });
      }
    } finally {
      setCheckingOut(false);
    }
  };

  /** Replays whichever call was refused, with the reason it asked for. */
  const handleReasonSubmit = async (reason: string) => {
    if (!reasonPrompt) return;
    setSubmittingReason(true);
    try {
      await reasonPrompt.retry({ [ATTENDANCE_REASON_FIELD[reasonPrompt.code]]: reason });
      setReasonPrompt(null);
    } catch (error) {
      toast({
        title: "Could not record that",
        description: attendanceReasonMessage(error) || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingReason(false);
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

  const getStatusBadge = (status: string) => {
    const variants: any = {
      approved: "default",
      pending: "secondary",
      rejected: "destructive"
    };
    return <Badge variant={variants[status] || "secondary"}>{status}</Badge>;
  };

  const getLeaveTypeColor = (type: string) => {
    const colors: Record<string, string> = {
      sick: "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-200 dark:border-red-900/80",
      casual: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-200 dark:border-sky-900/80",
      annual: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-900/80",
      unpaid: "bg-muted text-foreground border-border",
      maternity: "bg-pink-50 text-pink-700 border-pink-200 dark:bg-pink-950/40 dark:text-pink-200 dark:border-pink-900/80",
      paternity: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-200 dark:border-indigo-900/80",
      bereavement: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-200 dark:border-violet-900/80",
      study: "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:border-amber-900/80",
      compensatory: "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-200 dark:border-teal-900/80",
      marriage: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-900/80",
    };
    return colors[type] || "bg-muted text-foreground border-border";
  };

  const filteredLeaves = useMemo(() => {
    if (!leaves.length) return [];
    let result = leaves;
    if (filterStatus !== "all") result = result.filter((l: Leave) => l.status === filterStatus);
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      result = result.filter((l: Leave) => (l.type || '').toLowerCase().includes(query) || l.reason.toLowerCase().includes(query));
    }
    if (quickFilter === "thisWeek") {
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - weekStart.getDay());
      result = result.filter((l: Leave) => new Date(l.startDate) >= weekStart);
    } else if (quickFilter === "thisMonth") {
      const monthStart = new Date();
      monthStart.setDate(1);
      result = result.filter((l: Leave) => new Date(l.startDate) >= monthStart);
    }
    return result;
  }, [leaves, filterStatus, searchQuery, quickFilter]);

  const filteredAttendance = useMemo(() => {
    if (!attendance.length) return [];
    let result = attendance;
    if (attendanceFilter !== "all") result = result.filter((a: Attendance) => a.status === attendanceFilter);
    if (dateRange.start && dateRange.end) {
      const start = new Date(dateRange.start);
      const end = new Date(dateRange.end);
      result = result.filter((a: Attendance) => {
        const date = new Date(a.date);
        return date >= start && date <= end;
      });
    }
    return result;
  }, [attendance, attendanceFilter, dateRange.start, dateRange.end]);

  const paginatedAttendance = useMemo(() =>
    filteredAttendance.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage),
    [filteredAttendance, currentPage, itemsPerPage]
  );
  const totalPages = Math.ceil(filteredAttendance.length / itemsPerPage);

  const handleExportLeaves = () => {
    const data = filteredLeaves.map((l: Leave) => ({
      Type: l.type,
      Start: formatDate(l.startDate),
      End: formatDate(l.endDate),
      Days: calculateDays(l.startDate, l.endDate),
      Status: l.status,
      Reason: l.reason
    }));
    exportToCSV(data, `leaves-${todayInputValue()}`);
  };

  const handleExportAttendance = () => {
    const data = filteredAttendance.map((a: Attendance) => ({
      Date: formatDate(a.date),
      CheckIn: a.checkIn ? formatTime(a.checkIn) : 'N/A',
      CheckOut: a.checkOut ? formatTime(a.checkOut) : 'N/A',
      Status: a.status,
      Hours: a.checkIn && a.checkOut ? calculateHours(a.checkIn, a.checkOut) : 0
    }));
    exportToCSV(data, `attendance-${todayInputValue()}`);
  };

  const chartData = useMemo(() => {
    if (!attendance.length) return [];
    return [
      { name: 'Present', value: attendance.filter((a: Attendance) => a.status === 'present').length, color: '#22c55e' },
      { name: 'Absent', value: attendance.filter((a: Attendance) => a.status === 'absent').length, color: '#ef4444' },
      { name: 'Late', value: attendance.filter((a: Attendance) => a.status === 'late').length, color: '#f59e0b' }
    ];
  }, [attendance]);

  const weeklyData = useMemo(() => {
    if (!attendance.length) return [];
    return Array.from({ length: 7 }, (_, i) => {
      const date = new Date();
      date.setDate(date.getDate() - (6 - i));
      const dateStr = date.toDateString();
      const dayAttendance = attendance.find((a: Attendance) => new Date(a.date).toDateString() === dateStr);
      return {
        day: new Intl.DateTimeFormat('en-IN', { weekday: 'short', timeZone: getOrgTimeZone() }).format(date),
        hours: dayAttendance?.checkIn && dayAttendance?.checkOut ? calculateHours(dayAttendance.checkIn, dayAttendance.checkOut) : 0
      };
    });
  }, [attendance]);

  const attendanceStreak = useMemo(() => {
    let streak = 0;
    const sorted = [...attendance].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    for (const record of sorted) {
      if (record.status === 'present') streak++;
      else break;
    }
    return streak;
  }, [attendance]);

  const avgWorkHours = useMemo(() => {
    const validDays = attendance.filter((a: Attendance) => a.checkIn && a.checkOut);
    if (!validDays.length) return 0;
    const total = validDays.reduce((sum: number, a: Attendance) => sum + calculateHours(a.checkIn!, a.checkOut!), 0);
    return (total / validDays.length).toFixed(1);
  }, [attendance]);

  const upcomingLeaves = useMemo(() => {
    if (!leaves.length) return [];
    const today = new Date();
    return leaves.filter((l: Leave) => l.status === 'approved' && new Date(l.startDate) > today).slice(0, 3);
  }, [leaves]);

  // Submit handlers removed - handled by modular components

  const APPROVAL_LABEL: Record<ApprovalKind, string> = {
    personal: 'personal info update',
    reimbursement: 'reimbursement',
    certificate: 'certificate request',
  };

  const updateApproval = (id: string, type: ApprovalKind, data: { status: 'approved' | 'rejected'; rejectionReason?: string }) => {
    if (type === 'personal') return selfServiceAPI.updatePersonalInfoStatus(id, data);
    if (type === 'reimbursement') return selfServiceAPI.updateReimbursementStatus(id, data);
    return selfServiceAPI.updateCertificateStatus(id, data);
  };

  // Approve confirms first; reject always carries a reason (at least 10 characters).
  const handleApproval = async (id: string, type: ApprovalKind, status: 'approved' | 'rejected') => {
    const label = APPROVAL_LABEL[type];
    const done = status === 'approved'
      ? await confirm({ title: `Approve this ${label}?`, confirmLabel: 'Approve', onConfirm: () => updateApproval(id, type, { status }) })
      : (await askReason({
          title: `Reject ${label}`,
          label: 'Why is it being rejected?',
          minLength: 10,
          destructive: true,
          confirmLabel: 'Reject',
          onSubmit: (rejectionReason) => updateApproval(id, type, { status, rejectionReason }),
        })) !== null;
    if (!done) return;
    toast({ title: status === 'approved' ? 'Request approved' : 'Request rejected' });
    setSelfServiceLoaded(false);
    setApprovalsLoaded(false);
  };

  if (loading) {
    return (
      <PageShell>
        <div className="space-y-6">
          <Skeleton className="h-8 w-64" />
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[...Array(4)].map((_, i) => <Skeleton key={i} className="h-32" />)}
          </div>
        </div>
      </PageShell>
    );
  }

  if (error) {
    return (
      <PageShell>
        <div className="flex flex-col items-center justify-center h-[60vh] gap-4">
          <AlertCircle className="h-12 w-12 text-destructive" />
          <p className="text-lg font-semibold">{error}</p>
          <Button onClick={() => window.location.reload()}>Retry</Button>
        </div>
      </PageShell>
    );
  }

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Team Member Activity"
            description="Manage your requests and attendance"
            icon={Activity}
            actions={
              <>
                {connected && (
                  <Badge variant="outline" className="gap-1">
                    <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
                    Live
                  </Badge>
                )}
                {notifications.length > 0 && (
                  <Button variant="outline" size="sm" className="relative" aria-label={`${notifications.length} new absence update${notifications.length === 1 ? '' : 's'}`}>
                    <Bell className="h-4 w-4" />
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs rounded-full w-4 h-4 flex items-center justify-center">
                      {notifications.length}
                    </span>
                  </Button>
                )}
              </>
            }
          />

          {/* Today's Overview */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Today's Overview</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Check In/Out */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Clock className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Status</p>
                      <p className="text-lg font-semibold capitalize">{todayAttendance?.status || "Not Marked"}</p>
                    </div>
                  </div>
                  {todayAttendance?.checkIn && (
                    <div className="text-xs space-y-1">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Check In:</span>
                        <span className="font-medium">{formatTime(todayAttendance.checkIn)}</span>
                      </div>
                      {todayAttendance?.checkOut && (
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Check Out:</span>
                          <span className="font-medium">{formatTime(todayAttendance.checkOut)}</span>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Button onClick={handleCheckIn} size="sm" className="flex-1" disabled={todayLoading || !!todayAttendance?.checkIn || checkingIn}>
                      {checkingIn ? <><Zap className="h-3 w-3 mr-1 animate-spin" />Checking...</> : 'Check In'}
                    </Button>
                    <Button onClick={handleCheckOut} size="sm" variant="outline" className="flex-1" disabled={todayLoading || !todayAttendance?.checkIn || !!todayAttendance?.checkOut || checkingOut}>
                      {checkingOut ? <><Zap className="h-3 w-3 mr-1 animate-spin" />Checking...</> : 'Check Out'}
                    </Button>
                  </div>
                </div>

                {/* Attendance Stats */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Attendance Rate</p>
                      <p className="text-2xl font-semibold">{attendance.length > 0 ? Math.round((attendance.filter((a: Attendance) => a.status === 'present').length / attendance.length) * 100) : 0}%</p>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Streak</span>
                      <span className="font-medium">{attendanceStreak} days</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Avg Hours</span>
                      <span className="font-medium">{avgWorkHours}h/day</span>
                    </div>
                  </div>
                </div>

                {/* Leave Info */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-muted-foreground" />
                    <div>
                      <p className="text-xs text-muted-foreground">Absence Balance</p>
                      <p className="text-2xl font-semibold">{leaveBalance?.remaining || 0} <span className="text-sm text-muted-foreground">days</span></p>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Total</span>
                      <span className="font-medium">{leaveBalance?.total || 0} days</span>
                    </div>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Used</span>
                      <span className="font-medium">{leaveBalance?.used || 0} days</span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-1.5">
                      <div className="bg-primary h-1.5 rounded-full" style={{ width: `${leaveBalance?.total ? ((leaveBalance.remaining / leaveBalance.total) * 100) : 0}%` }}></div>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Quick Stats */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Absence Requests</p>
                    <p className="text-2xl font-semibold mt-1">{leaves.length}</p>
                  </div>
                  <ClipboardList className="h-8 w-8 text-muted-foreground" />
                </div>
                <div className="flex gap-2 text-xs mt-3">
                  <Badge variant="default" className="text-xs">{leaves.filter((l: Leave) => l.status === 'approved').length} Approved</Badge>
                  <Badge variant="secondary" className="text-xs">{leaves.filter((l: Leave) => l.status === 'pending').length} Pending</Badge>
                </div>
                <Dialog open={leaveDialogOpen} onOpenChange={setLeaveDialogOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" className="w-full mt-4">
                      <Plus className="h-4 w-4 mr-2" />
                      Request Absence
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                    <DialogHeader>
                      <DialogTitle>Request Absence</DialogTitle>
                      <DialogDescription>Submit a new absence request with all necessary details</DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      {/* Leave Type & Duration */}
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <Label htmlFor="ta-leave-type">Absence Type <span className="text-destructive">*</span></Label>
                          <Select value={leaveForm.type} onValueChange={(v) => setLeaveForm({ ...leaveForm, type: v })}>
                            <SelectTrigger id="ta-leave-type">
                              <SelectValue placeholder="Select type" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="sick">Sick Absence</SelectItem>
                              <SelectItem value="casual">Casual Absence</SelectItem>
                              <SelectItem value="annual">Annual Absence</SelectItem>
                              <SelectItem value="unpaid">Unpaid Absence</SelectItem>
                              <SelectItem value="maternity">Maternity Absence</SelectItem>
                              <SelectItem value="paternity">👨‍👦 Paternity Absence</SelectItem>
                              <SelectItem value="bereavement">Bereavement Absence</SelectItem>
                              <SelectItem value="study">Study Absence</SelectItem>
                              <SelectItem value="compensatory">Compensatory Off</SelectItem>
                              <SelectItem value="marriage">Marriage Absence</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="flex items-end">
                          <div className="flex items-center space-x-2 h-10">
                            <input type="checkbox" id="halfDay" checked={leaveForm.halfDay} onChange={(e) => setLeaveForm({ ...leaveForm, halfDay: e.target.checked })} className="rounded" />
                            <Label htmlFor="halfDay" className="cursor-pointer">Half Day Absence</Label>
                          </div>
                        </div>
                      </div>

                      {/* Date Selection */}
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <Label htmlFor="ta-leave-start">Start Date <span className="text-destructive">*</span></Label>
                          <Input
                            id="ta-leave-start"
                            type="date"
                            value={leaveForm.startDate}
                            onChange={(e) => {
                              setLeaveForm({ ...leaveForm, startDate: e.target.value });
                              if (e.target.value && leaveForm.endDate) checkSandwichLeaves(e.target.value, leaveForm.endDate);
                            }}
                            min={todayInputValue()}
                          />
                        </div>
                        <div>
                          <Label htmlFor="ta-leave-end">End Date <span className="text-destructive">*</span></Label>
                          <Input
                            id="ta-leave-end"
                            type="date"
                            value={leaveForm.endDate}
                            onChange={(e) => {
                              setLeaveForm({ ...leaveForm, endDate: e.target.value });
                              if (leaveForm.startDate && e.target.value) checkSandwichLeaves(leaveForm.startDate, e.target.value);
                            }}
                            min={leaveForm.startDate || todayInputValue()}
                          />
                        </div>
                      </div>

                      {sandwichLeaves?.hasSandwich && (
                        <div className="p-3 bg-warning-subtle border border-warning rounded-lg">
                          <p className="text-sm font-medium text-warning flex items-center gap-2">
                            <AlertCircle className="h-4 w-4" /> Sandwich Leave: {sandwichLeaves.sandwichDays.length} weekend/holiday days
                          </p>
                        </div>
                      )}

                      {/* Duration Info */}
                      {leaveForm.startDate && leaveForm.endDate && (
                        <div className="p-3 bg-info-subtle border border-info rounded-lg">
                          <p className="text-sm font-medium text-info">
                            Duration: {calculateDays(leaveForm.startDate, leaveForm.endDate)} day(s)
                          </p>
                          {leaveBalance && (
                            <p className="text-xs text-info mt-1">
                              Remaining balance after: {leaveBalance.remaining - calculateDays(leaveForm.startDate, leaveForm.endDate)} days
                            </p>
                          )}
                        </div>
                      )}

                      {/* Reason */}
                      <div>
                        <Label htmlFor="ta-leave-handover">Work Handover To</Label>
                        <Input
                          id="ta-leave-handover"
                          value={leaveForm.handoverTo}
                          onChange={(e) => setLeaveForm({ ...leaveForm, handoverTo: e.target.value })}
                          placeholder="Colleague name who will handle your work"
                        />
                      </div>

                      <div>
                        <Label htmlFor="ta-leave-work-status">Work Status</Label>
                        <Select value={leaveForm.workStatus} onValueChange={(v) => setLeaveForm({ ...leaveForm, workStatus: v })}>
                          <SelectTrigger id="ta-leave-work-status">
                            <SelectValue placeholder="Select work status" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="completed">All Work Completed</SelectItem>
                            <SelectItem value="delegated">Work Delegated</SelectItem>
                            <SelectItem value="pending">Some Work Pending</SelectItem>
                            <SelectItem value="urgent">Urgent Items Pending</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      {/* Reason */}
                      <div>
                        <Label htmlFor="ta-leave-reason">Reason <span className="text-destructive">*</span></Label>
                        <Textarea
                          id="ta-leave-reason"
                          value={leaveForm.reason}
                          onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                          placeholder="Please provide a detailed reason for your absence request"
                          rows={4}
                          maxLength={500}
                        />
                        <p className="text-xs text-muted-foreground mt-1">{leaveForm.reason.length}/500 characters</p>
                      </div>

                      {/* Emergency Contact */}
                      <div>
                        <Label htmlFor="ta-leave-emergency">Emergency Contact Number</Label>
                        <Input
                          id="ta-leave-emergency"
                          type="tel"
                          value={leaveForm.emergencyContact}
                          onChange={(e) => setLeaveForm({ ...leaveForm, emergencyContact: e.target.value })}
                          placeholder="+91 98765 43210"
                          pattern="[0-9+\-\s()]*"
                        />
                        <p className="text-xs text-muted-foreground mt-1">Contact number where you can be reached during absence</p>
                      </div>

                      {/* Attachment */}
                      <div>
                        <Label>Supporting Document (Optional)</Label>
                        <FileUpload
                          onFileSelect={(file) => setLeaveForm({ ...leaveForm, attachment: file })}
                          currentFile={leaveForm.attachment}
                          maxSize={5 * 1024 * 1024}
                        />
                      </div>

                      {/* Leave Balance Warning */}
                      {leaveBalance && leaveForm.startDate && leaveForm.endDate && calculateDays(leaveForm.startDate, leaveForm.endDate) > leaveBalance.remaining && (
                        <div className="p-3 bg-error-subtle border border-error rounded-lg">
                          <p className="text-sm font-medium text-error flex items-center gap-2"><AlertCircle className="h-4 w-4" /> Insufficient Absence Balance</p>
                          <p className="text-xs text-error mt-1">You only have {leaveBalance.remaining} days remaining. This request requires {calculateDays(leaveForm.startDate, leaveForm.endDate)} days.</p>
                        </div>
                      )}

                      {/* Submit Button */}
                      <div className="flex gap-2 pt-2">
                        <Button onClick={handleLeaveSubmit} className="flex-1" disabled={createLeaveMutation.isPending}>
                          {createLeaveMutation.isPending ? 'Submitting…' : 'Submit Request'}
                        </Button>
                        <Button variant="outline" onClick={() => setLeaveDialogOpen(false)} className="flex-1">Cancel</Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Pending Requests</p>
                    <p className="text-2xl font-semibold mt-1">{leaves.filter((l: Leave) => l.status === 'pending').length}</p>
                  </div>
                  <AlertCircle className="h-8 w-8 text-muted-foreground" />
                </div>
                <div className="space-y-1 mt-3">
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Approved</span>
                    <span className="font-medium text-success">{leaves.filter((l: Leave) => l.status === 'approved').length}</span>
                  </div>
                  <div className="flex justify-between text-xs">
                    <span className="text-muted-foreground">Rejected</span>
                    <span className="font-medium text-error">{leaves.filter((l: Leave) => l.status === 'rejected').length}</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Upcoming Absences */}
          {upcomingLeaves.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Target className="h-4 w-4" />
                  Upcoming Leaves
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex gap-3 overflow-x-auto">
                  {upcomingLeaves.map((leave: Leave) => (
                    <div key={leave._id} className="border rounded-lg p-3 min-w-48">
                      <p className="text-sm font-medium capitalize">{leave.type}</p>
                      <p className="text-xs text-muted-foreground">{formatDate(leave.startDate)} - {formatDate(leave.endDate)}</p>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Tabs */}
          <Tabs defaultValue="leaves" className="space-y-4" onValueChange={setActiveTab}>
            <TabsList>
              <TabsTrigger value="leaves">Absences</TabsTrigger>
              <TabsTrigger value="attendance">Attendance</TabsTrigger>
              <TabsTrigger value="stats">Stats</TabsTrigger>
              <TabsTrigger value="self-service">Self Service</TabsTrigger>
              <TabsTrigger value="team">Team</TabsTrigger>
              {canApprove && (
                <TabsTrigger value="approvals" className="relative">
                  Approvals
                  {(allPendingInfo.length + allPendingReimbursements.length + allPendingCertificates.length) > 0 && (
                    <Badge className="ml-2 text-xs px-1.5 py-0.5 bg-red-500 text-white">
                      {allPendingInfo.length + allPendingReimbursements.length + allPendingCertificates.length}
                    </Badge>
                  )}
                </TabsTrigger>
              )}
            </TabsList>

            <TabsContent value="leaves" className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                      <CardTitle>My Absence Requests</CardTitle>
                      <CardDescription>View and track your absence requests</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                      <div className="relative flex-1 sm:flex-initial">
                        <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
                        <Input
                          aria-label="Search absences"
                          placeholder="Search absences..."
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          className="pl-9 w-full sm:w-56 border-border"
                        />
                      </div>
                      <Select value={quickFilter} onValueChange={setQuickFilter}>
                        <SelectTrigger className="w-32" aria-label="Time range">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Time</SelectItem>
                          <SelectItem value="thisWeek">This Week</SelectItem>
                          <SelectItem value="thisMonth">This Month</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value={filterStatus} onValueChange={setFilterStatus}>
                        <SelectTrigger className="w-32" aria-label="Absence status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="approved">Approved</SelectItem>
                          <SelectItem value="rejected">Rejected</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="outline" size="sm" onClick={handleExportLeaves}>
                        <Download className="h-4 w-4 mr-2" />
                        Export
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {calendarView ? (
                    <div className="grid grid-cols-7 gap-2">
                      {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
                        <div key={day} className="text-center font-semibold text-sm p-2">{day}</div>
                      ))}
                      {Array.from({ length: 35 }, (_, i) => {
                        const date = new Date();
                        date.setDate(date.getDate() - date.getDay() + i - 7);
                        const dateStr = toDateInputValue(date);
                        const dayLeaves = filteredLeaves.filter((l: Leave) =>
                          dateStr >= String(l.startDate).slice(0, 10) && dateStr <= String(l.endDate).slice(0, 10) && l.status === 'approved'
                        );
                        return (
                          <div key={i} className={`border rounded p-2 min-h-20 text-xs ${dayLeaves.length > 0 ? 'bg-info-subtle border-info' : ''
                            }`}>
                            <div className="font-semibold">{date.getDate()}</div>
                            {dayLeaves.map((l: Leave) => (
                              <div key={l._id} className="text-xs bg-info-subtle text-info rounded px-1 mt-1 truncate">
                                {l.type}
                              </div>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  ) : filteredLeaves.length === 0 ? (
                    <EmptyState
                      icon={ClipboardList}
                      title="No absence requests found"
                      description="Try adjusting your filters or create a new request"
                    />
                  ) : (
                    <div className="space-y-3">
                      {filteredLeaves.map((leave: Leave) => (
                        <div key={leave._id} className="flex flex-col sm:flex-row items-start justify-between p-4 border rounded-lg hover:bg-accent transition-colors gap-4">
                          <div className="flex-1 w-full">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                              <Badge className={`${getLeaveTypeColor(leave.type)} border`}>{(leave.type || '').replace('_', ' ')}</Badge>
                              {getStatusBadge(leave.status)}
                              {leave.halfDay && <Badge variant="outline" className="text-xs">Half Day</Badge>}
                            </div>
                            <div className="space-y-1">
                              <p className="text-sm text-muted-foreground flex items-center gap-2 flex-wrap">
                                <Calendar className="h-3 w-3" />
                                {formatDate(leave.startDate)} - {formatDate(leave.endDate)}
                                <span className="text-xs">({calculateDays(leave.startDate, leave.endDate)} days)</span>
                              </p>
                              <p className="text-sm">{leave.reason}</p>
                              {leave.emergencyContact && (
                                <p className="text-xs text-muted-foreground">Emergency: {leave.emergencyContact}</p>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {leave.status === "approved" && <CheckCircle className="h-5 w-5 text-success" />}
                            {leave.status === "rejected" && <XCircle className="h-5 w-5 text-error" />}
                            {leave.status === "pending" && (
                              <>
                                <AlertCircle className="h-5 w-5 text-warning" />
                                <Button size="sm" variant="destructive" onClick={() => handleCancelLeave(leave._id)}>Cancel</Button>
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="attendance" className="space-y-4">
              <Card>
                <CardHeader>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div>
                      <CardTitle>Attendance History</CardTitle>
                      <CardDescription>Your check-in and check-out records</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2 w-full sm:w-auto">
                      <Input
                        type="date"
                        aria-label="From date"
                        value={dateRange.start}
                        onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
                        className="w-full sm:w-36"
                        placeholder="Start date"
                      />
                      <Input
                        type="date"
                        aria-label="To date"
                        value={dateRange.end}
                        onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
                        className="w-full sm:w-36"
                        placeholder="End date"
                      />
                      <Select value={attendanceFilter} onValueChange={setAttendanceFilter}>
                        <SelectTrigger className="w-32" aria-label="Attendance status">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All</SelectItem>
                          <SelectItem value="present">Present</SelectItem>
                          <SelectItem value="absent">Absent</SelectItem>
                          <SelectItem value="late">Late</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button variant="outline" size="sm" onClick={handleExportAttendance}>
                        <Download className="h-4 w-4 mr-2" />
                        Export
                      </Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  {filteredAttendance.length === 0 ? (
                    <EmptyState
                      icon={Clock}
                      title="No attendance records found"
                      description="Try adjusting your date range or filters"
                    />
                  ) : (
                    <>
                      <div className="space-y-3">
                        {paginatedAttendance.map((record: Attendance) => (
                          <div key={record._id} className="flex flex-col sm:flex-row items-start sm:items-center justify-between p-4 border rounded-lg hover:bg-accent transition-colors gap-4">
                            <div className="flex-1 w-full">
                              <p className="font-semibold">{formatDate(record.date)}</p>
                              <div className="flex flex-wrap gap-4 mt-1 text-sm text-muted-foreground">
                                <span>In: {record.checkIn ? formatTime(record.checkIn) : "N/A"}</span>
                                <span>Out: {record.checkOut ? formatTime(record.checkOut) : "N/A"}</span>
                                {record.checkIn && record.checkOut && (
                                  <span className="text-primary font-medium">
                                    Duration: {calculateHours(record.checkIn, record.checkOut)}h
                                  </span>
                                )}
                              </div>
                            </div>
                            <Badge variant={record.status === "present" ? "default" : record.status === "late" ? "secondary" : "destructive"} className="capitalize">{record.status}</Badge>
                          </div>
                        ))}
                      </div>
                      {totalPages > 1 && (
                        <div className="flex items-center justify-between mt-4 pt-4 border-t">
                          <p className="text-sm text-muted-foreground">
                            Showing {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, filteredAttendance.length)} of {filteredAttendance.length}
                          </p>
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                              disabled={currentPage === 1}
                            >
                              Previous
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                              disabled={currentPage === totalPages}
                            >
                              Next
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="stats" className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Attendance Rate</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold">{attendance.length > 0 ? Math.round((attendance.filter((a: Attendance) => a.status === 'present').length / attendance.length) * 100) : 0}%</p>
                    <p className="text-sm text-muted-foreground">Last 30 days</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Current Streak</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold flex items-center gap-2">{attendanceStreak}<Award className="h-6 w-6 text-yellow-500" /></p>
                    <p className="text-sm text-muted-foreground">Consecutive days</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Avg Work Hours</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold">{avgWorkHours}h</p>
                    <p className="text-sm text-muted-foreground">Per working day</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Pending Requests</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-3xl font-bold">{leaves.filter((l: Leave) => l.status === 'pending').length}</p>
                    <p className="text-sm text-muted-foreground">Awaiting approval</p>
                  </CardContent>
                </Card>
              </div>

              <Suspense fallback={<Skeleton className="h-64" />}>
                <AttendanceHeatmap attendance={attendance} />
              </Suspense>

              <Suspense fallback={<Skeleton className="h-96" />}>
                <TeamMemberCharts chartData={chartData} weeklyData={weeklyData} leaves={leaves} />
              </Suspense>
            </TabsContent>

            <TabsContent value="self-service" className="space-y-6">
              <Tabs defaultValue="personal" className="space-y-4">
                <TabsList>
                  <TabsTrigger value="personal"><User className="h-4 w-4 mr-2" />Personal Info</TabsTrigger>
                  <TabsTrigger value="payslips"><IndianRupee className="h-4 w-4 mr-2" />Payslips</TabsTrigger>
                  <TabsTrigger value="reimbursements"><FileText className="h-4 w-4 mr-2" />Reimbursements</TabsTrigger>
                  <TabsTrigger value="certificates"><FileCheck className="h-4 w-4 mr-2" />Certificates</TabsTrigger>
                  <TabsTrigger value="assets"><Laptop className="h-4 w-4 mr-2" />Assets</TabsTrigger>
                </TabsList>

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
              </Tabs>
            </TabsContent>

            <TabsContent value="team">
              <Suspense fallback={<Skeleton className="h-96" />}>
                <TeamHierarchy />
              </Suspense>
            </TabsContent>

            {canApprove && (
              <TabsContent value="approvals" className="space-y-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-lg font-semibold">Pending Approvals</h2>
                    <p className="text-sm text-muted-foreground">Review and act on team member self-service requests</p>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => { setApprovalsLoaded(false); }}>
                    Refresh
                  </Button>
                </div>

                {/* Personal Info Updates */}
                {canReviewInfo && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <User className="h-4 w-4" />
                      Personal Info Updates
                      {allPendingInfo.length > 0 && <Badge className="ml-1">{allPendingInfo.length}</Badge>}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {allPendingInfo.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">No pending requests</p>
                    ) : (
                      <div className="space-y-3">
                        {allPendingInfo.map((item) => (
                          <div key={item._id} className="flex items-start justify-between p-4 border rounded-lg gap-4">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <Badge className="capitalize">{item.updateType}</Badge>
                                <span className="text-xs text-muted-foreground">{memberLabel(item)}</span>
                              </div>
                              <p className="text-sm">{item.reason}</p>
                              {item.proposedData && <p className="text-xs text-muted-foreground mt-1">Proposed: {item.proposedData}</p>}
                              <p className="text-xs text-muted-foreground mt-1">{formatDate(item.createdAt)}</p>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <Button size="sm" onClick={() => handleApproval(item._id, 'personal', 'approved')}>
                                <CheckCircle className="h-4 w-4 mr-1" />Approve
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => handleApproval(item._id, 'personal', 'rejected')}>
                                <XCircle className="h-4 w-4 mr-1" />Reject
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                )}

                {/* Reimbursements */}
                {canReviewReimbursements && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <FileText className="h-4 w-4" />
                      Reimbursement Requests
                      {allPendingReimbursements.length > 0 && <Badge className="ml-1">{allPendingReimbursements.length}</Badge>}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {allPendingReimbursements.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">No pending requests</p>
                    ) : (
                      <div className="space-y-3">
                        {allPendingReimbursements.map((item) => (
                          <div key={item._id} className="flex items-start justify-between p-4 border rounded-lg gap-4">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <Badge className="capitalize">{item.category}</Badge>
                                <span className="text-xs text-muted-foreground">{memberLabel(item)}</span>
                              </div>
                              <p className="text-sm font-medium">
                                {typeof item.amountPaise === 'number'
                                  ? formatINR(item.amountPaise, { fromPaise: true, decimals: 2 })
                                  : formatINR(item.amount ?? 0, { decimals: 2 })}
                              </p>
                              <p className="text-sm text-muted-foreground">{item.description}</p>
                              <p className="text-xs text-muted-foreground mt-1">{formatDate(item.date || item.createdAt)}</p>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <Button size="sm" onClick={() => handleApproval(item._id, 'reimbursement', 'approved')}>
                                <CheckCircle className="h-4 w-4 mr-1" />Approve
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => handleApproval(item._id, 'reimbursement', 'rejected')}>
                                <XCircle className="h-4 w-4 mr-1" />Reject
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>

                )}

                {/* Certificate Requests */}
                {canReviewCertificates && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base flex items-center gap-2">
                      <FileCheck className="h-4 w-4" />
                      Certificate Requests
                      {allPendingCertificates.length > 0 && <Badge className="ml-1">{allPendingCertificates.length}</Badge>}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    {allPendingCertificates.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">No pending requests</p>
                    ) : (
                      <div className="space-y-3">
                        {allPendingCertificates.map((item) => (
                          <div key={item._id} className="flex items-start justify-between p-4 border rounded-lg gap-4">
                            <div className="flex-1">
                              <div className="flex items-center gap-2 mb-1">
                                <Badge className="capitalize">{item.type}</Badge>
                                <span className="text-xs text-muted-foreground">{memberLabel(item)}</span>
                              </div>
                              <p className="text-sm">{item.purpose}</p>
                              {item.addressedTo && <p className="text-xs text-muted-foreground mt-1">Addressed to: {item.addressedTo}</p>}
                              <p className="text-xs text-muted-foreground mt-1">{formatDate(item.createdAt)}</p>
                            </div>
                            <div className="flex gap-2 shrink-0">
                              <Button size="sm" onClick={() => handleApproval(item._id, 'certificate', 'approved')}>
                                <CheckCircle className="h-4 w-4 mr-1" />Approve
                              </Button>
                              <Button size="sm" variant="destructive" onClick={() => handleApproval(item._id, 'certificate', 'rejected')}>
                                <XCircle className="h-4 w-4 mr-1" />Reject
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
                )}
              </TabsContent>
            )}
          </Tabs>
        </div>
      </PageShell>
      <AttendanceReasonDialog
        code={reasonPrompt?.code ?? null}
        message={reasonPrompt?.message}
        submitting={submittingReason}
        onCancel={() => setReasonPrompt(null)}
        onSubmit={handleReasonSubmit}
      />
    </>
  );
}
