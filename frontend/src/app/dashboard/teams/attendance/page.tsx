"use client";

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtime } from '@/hooks/useRealtime';
import { useAttendanceSettings } from '@/hooks/useAttendanceSettings';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  ArrowLeft, ArrowUpDown, BarChart3, Calendar, CheckCircle, ClipboardCheck, Clock, Download, Filter,
  Pencil, Percent, Plus, Search, TrendingUp, Users, Wifi, WifiOff, XCircle,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import AttendanceReasonDialog, {
  ATTENDANCE_REASON_FIELD,
  attendanceReasonCode,
  attendanceReasonMessage,
  type AttendanceReasonCode,
} from '@/components/shared/AttendanceReasonDialog';
import attendanceAPI, { Attendance, AttendanceQuery, AttendanceStats, TodayStats, WorkHoursAlert } from '@/lib/api/attendanceAPI';
import teamMemberAPI from '@/lib/api/teamMemberAPI';
import { describeRequestError } from '@/lib/api/requestError';
import { csvCell } from '@/lib/leaveDates';
import {
  addDaysToKey, describeOffset, formatDayKey, formatTimeInZone, hhmmInZone, hhmmToMinutes,
  minutesInZone, monthEndKey, monthStartKey, todayKey, weekdayOfKey,
} from '@/lib/utils/orgTime';
import { formatDateTime } from '@/lib/format';

interface TeamMemberOption {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId: string;
}

const PAGE_SIZE = 25;
const REFRESH_DEBOUNCE_MS = 800;

const STATUS_LABEL: Record<string, string> = {
  present: 'Present',
  late: 'Late',
  'half-day': 'Half day',
  absent: 'Absent',
  early_departure: 'Left early',
};

const STATUS_CLASS: Record<string, string> = {
  present: 'bg-success-subtle text-success',
  late: 'bg-warning-subtle text-warning',
  'half-day': 'bg-info-subtle text-info',
  absent: 'bg-error-subtle text-error',
  early_departure: 'bg-warning-subtle text-warning',
};

const PUNCTUALITY_LABEL: Record<string, { text: string; className: string }> = {
  early: { text: 'Early', className: 'text-success' },
  on_time: { text: 'On time', className: 'text-success' },
  late: { text: 'Late', className: 'text-warning' },
  unscheduled: { text: 'Outside the start windows', className: 'text-error' },
};

const EMPTY_STATS: AttendanceStats = { totalDays: 0, presentDays: 0, lateDays: 0, halfDays: 0, totalHours: 0, averageHours: 0 };
const EMPTY_TODAY: TodayStats = { totalTeamMembers: 0, presentToday: 0, lateArrivals: 0, totalHours: 0, avgHours: 0, attendanceRecords: [] };

interface EntryForm {
  teamMember: string;
  date: string;
  status: string;
  checkIn: string;
  checkOut: string;
  reason: string;
}

const AttendanceManagement = () => {
  const { isAuthenticated, hasPermission } = useAuth();
  const { settings } = useAttendanceSettings();
  const tz = settings.timeZone;

  const canMark = hasPermission('create_attendance');
  const canEdit = hasPermission('update_attendance');
  const canReview = hasPermission('approve_attendance');

  const [rows, setRows] = useState<Attendance[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [teamMembers, setTeamMembers] = useState<TeamMemberOption[]>([]);
  const [stats, setStats] = useState<AttendanceStats>(EMPTY_STATS);
  const [todayStats, setTodayStats] = useState<TodayStats>(EMPTY_TODAY);
  const [workHoursAlerts, setWorkHoursAlerts] = useState<WorkHoursAlert[]>([]);

  // A bounded window by default: the whole history is never fetched in one go.
  const [startDate, setStartDate] = useState(() => monthStartKey(todayKey()));
  const [endDate, setEndDate] = useState(() => todayKey());
  const [selectedTeamMember, setSelectedTeamMember] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [checkInStart, setCheckInStart] = useState('');
  const [checkInEnd, setCheckInEnd] = useState('');
  const [checkOutStart, setCheckOutStart] = useState('');
  const [checkOutEnd, setCheckOutEnd] = useState('');
  const [sortBy, setSortBy] = useState('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [searchQuery, setSearchQuery] = useState('');

  const [entry, setEntry] = useState<{ mode: 'mark' | 'edit'; recordId?: string; form: EntryForm } | null>(null);
  const [savingEntry, setSavingEntry] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busyMember, setBusyMember] = useState<string | null>(null);

  // A refused check-in or check-out, held open so the reason it wants can be typed and the call replayed.
  const [reasonPrompt, setReasonPrompt] = useState<{
    code: AttendanceReasonCode;
    message?: string;
    retry: (reason: Record<string, string>) => Promise<boolean>;
  } | null>(null);
  const [submittingReason, setSubmittingReason] = useState(false);

  const query = useCallback((): AttendanceQuery => {
    const params: AttendanceQuery = { sortBy, sortOrder };
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    if (selectedTeamMember !== 'all') params.teamMember = selectedTeamMember;
    if (selectedStatus !== 'all') params.status = selectedStatus;
    if (checkInStart) params.checkInStart = checkInStart;
    if (checkInEnd) params.checkInEnd = checkInEnd;
    if (checkOutStart) params.checkOutStart = checkOutStart;
    if (checkOutEnd) params.checkOutEnd = checkOutEnd;
    return params;
  }, [sortBy, sortOrder, startDate, endDate, selectedTeamMember, selectedStatus, checkInStart, checkInEnd, checkOutStart, checkOutEnd]);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const result = await attendanceAPI.getPage({ ...query(), page, limit: PAGE_SIZE });
      setRows(result.data);
      setTotal(result.pagination.total ?? result.data.length);
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, 'Could not load attendance records'));
    } finally {
      setLoading(false);
    }
  }, [query, page]);

  const fetchTodayStats = useCallback(async () => {
    try {
      setTodayStats(await attendanceAPI.getTodayStats());
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, "Could not load today's attendance"), variant: 'destructive' });
    }
  }, []);

  const fetchStats = useCallback(async () => {
    const [year, month] = todayKey(tz).split('-');
    try {
      const data = await attendanceAPI.getStats({
        teamMemberId: selectedTeamMember !== 'all' ? selectedTeamMember : undefined,
        month: String(Number(month)),
        year,
      });
      setStats(data ?? EMPTY_STATS);
    } catch (error) {
      setStats(EMPTY_STATS);
      toast({ title: 'Error', description: describeRequestError(error, 'Could not load monthly figures'), variant: 'destructive' });
    }
  }, [selectedTeamMember, tz]);

  const fetchWorkHoursAlerts = useCallback(async () => {
    try {
      setWorkHoursAlerts(await attendanceAPI.getWorkHoursAlerts());
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Could not load work hours alerts'), variant: 'destructive' });
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return;
    teamMemberAPI.getAll()
      .then((data: TeamMemberOption[]) => setTeamMembers(Array.isArray(data) ? data : []))
      .catch((error: unknown) => toast({ title: 'Error', description: describeRequestError(error, 'Could not load team members'), variant: 'destructive' }));
    fetchTodayStats();
    fetchWorkHoursAlerts();
  }, [isAuthenticated, fetchTodayStats, fetchWorkHoursAlerts]);

  useEffect(() => { if (isAuthenticated) fetchRecords(); }, [isAuthenticated, fetchRecords]);
  useEffect(() => { if (isAuthenticated) fetchStats(); }, [isAuthenticated, fetchStats]);
  useEffect(() => { setPage(1); }, [startDate, endDate, selectedTeamMember, selectedStatus, checkInStart, checkInEnd, checkOutStart, checkOutEnd, sortBy, sortOrder]);

  // Socket events carry ids only; a burst of them becomes one refetch of what is on screen.
  const loaders = useRef({ fetchRecords, fetchTodayStats, fetchStats });
  loaders.current = { fetchRecords, fetchTodayStats, fetchStats };
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      loaders.current.fetchRecords();
      loaders.current.fetchTodayStats();
      loaders.current.fetchStats();
    }, REFRESH_DEBOUNCE_MS);
  }, []);
  useEffect(() => () => { if (refreshTimer.current) clearTimeout(refreshTimer.current); }, []);

  const { connected } = useRealtime({
    events: {
      'attendance:checkin': scheduleRefresh,
      'attendance:checkout': scheduleRefresh,
      'attendance:marked': scheduleRefresh,
      'attendance:updated': scheduleRefresh,
      'attendance:approved': scheduleRefresh,
      'attendance:rejected': scheduleRefresh,
      'attendance:review-resolved': scheduleRefresh,
      'attendance:deleted': scheduleRefresh,
    },
    pollingFn: async () => { scheduleRefresh(); },
  });

  const refreshAll = () => {
    loaders.current.fetchRecords();
    loaders.current.fetchTodayStats();
    loaders.current.fetchStats();
  };

  const clearFilters = () => {
    setStartDate(monthStartKey(todayKey(tz)));
    setEndDate(todayKey(tz));
    setSelectedTeamMember('all');
    setSelectedStatus('all');
    setCheckInStart('');
    setCheckInEnd('');
    setCheckOutStart('');
    setCheckOutEnd('');
  };

  const toggleSort = (field: string) => {
    if (sortBy === field) setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    else { setSortBy(field); setSortOrder('desc'); }
  };

  const setDatePreset = (preset: 'today' | 'yesterday' | 'thisWeek' | 'lastWeek' | 'thisMonth' | 'lastMonth') => {
    const today = todayKey(tz);
    const weekStart = addDaysToKey(today, -((weekdayOfKey(today) + 6) % 7));
    switch (preset) {
      case 'today': setStartDate(today); setEndDate(today); break;
      case 'yesterday': setStartDate(addDaysToKey(today, -1)); setEndDate(addDaysToKey(today, -1)); break;
      case 'thisWeek': setStartDate(weekStart); setEndDate(today); break;
      case 'lastWeek': setStartDate(addDaysToKey(weekStart, -7)); setEndDate(addDaysToKey(weekStart, -1)); break;
      case 'thisMonth': setStartDate(monthStartKey(today)); setEndDate(today); break;
      case 'lastMonth': {
        const lastMonthEnd = addDaysToKey(monthStartKey(today), -1);
        setStartDate(monthStartKey(lastMonthEnd));
        setEndDate(monthEndKey(lastMonthEnd));
        break;
      }
    }
  };

  const exportToCSV = async () => {
    setExporting(true);
    try {
      const data = await attendanceAPI.getAll(query());
      const records: Attendance[] = Array.isArray(data) ? data : (data?.data ?? []);
      const header = ['Team Member', 'Team Member ID', 'Date', 'Check-in', 'Check-out', 'Hours', 'Status', 'Review', 'Notes'];
      const lines = records.filter(r => r.teamMember).map(r => [
        `${r.teamMember.firstName} ${r.teamMember.lastName}`,
        r.teamMember.teamMemberId,
        formatDayKey(r.date),
        r.status === 'absent' ? '' : formatTimeInZone(r.checkIn, tz),
        r.checkOut ? formatTimeInZone(r.checkOut, tz) : '',
        (r.totalHours ?? 0).toFixed(2),
        STATUS_LABEL[r.status] ?? r.status,
        r.approvalStatus ?? '',
        r.notes ?? '',
      ]);
      const csv = [header, ...lines].map(line => line.map(csvCell).join(',')).join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_${startDate || 'all'}_${endDate || todayKey(tz)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      toast({ title: 'Export failed', description: describeRequestError(error, 'Could not export attendance'), variant: 'destructive' });
    } finally {
      setExporting(false);
    }
  };

  // Returns whether the day was recorded, so a retry refused again keeps the dialog open on the new question.
  const handleCheckIn = async (teamMemberId: string, extra: Record<string, string> = {}): Promise<boolean> => {
    setBusyMember(teamMemberId);
    try {
      await attendanceAPI.checkIn(teamMemberId, undefined, undefined, undefined, extra);
      toast({ title: 'Checked in', description: 'Check-in recorded' });
      refreshAll();
      return true;
    } catch (error) {
      const reasonCode = attendanceReasonCode(error);
      if (reasonCode) {
        setReasonPrompt({ code: reasonCode, message: attendanceReasonMessage(error), retry: reason => handleCheckIn(teamMemberId, reason) });
        return false;
      }
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to check in'), variant: 'destructive' });
      return false;
    } finally {
      setBusyMember(null);
    }
  };

  const handleCheckOut = async (teamMemberId: string, extra: Record<string, string> = {}): Promise<boolean> => {
    setBusyMember(teamMemberId);
    try {
      await attendanceAPI.checkOut(teamMemberId, undefined, extra);
      toast({ title: 'Checked out', description: 'Check-out recorded' });
      refreshAll();
      return true;
    } catch (error) {
      const reasonCode = attendanceReasonCode(error);
      if (reasonCode) {
        setReasonPrompt({ code: reasonCode, message: attendanceReasonMessage(error), retry: reason => handleCheckOut(teamMemberId, reason) });
        return false;
      }
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to check out'), variant: 'destructive' });
      return false;
    } finally {
      setBusyMember(null);
    }
  };

  const handleReasonSubmit = async (reason: string) => {
    if (!reasonPrompt) return;
    setSubmittingReason(true);
    try {
      const recorded = await reasonPrompt.retry({ [ATTENDANCE_REASON_FIELD[reasonPrompt.code]]: reason });
      if (recorded) setReasonPrompt(null);
    } finally {
      setSubmittingReason(false);
    }
  };

  const openMark = () => setEntry({
    mode: 'mark',
    form: { teamMember: '', date: todayKey(tz), status: 'present', checkIn: settings.checkInOpensAt, checkOut: settings.dayEndsAt, reason: '' },
  });

  const openEdit = (record: Attendance) => setEntry({
    mode: 'edit',
    recordId: record._id,
    form: {
      teamMember: record.teamMember?._id ?? '',
      date: record.date.slice(0, 10),
      status: record.status,
      checkIn: record.status === 'absent' ? '' : hhmmInZone(record.checkIn, tz),
      checkOut: record.checkOut ? hhmmInZone(record.checkOut, tz) : '',
      reason: '',
    },
  });

  const saveEntry = async () => {
    if (!entry) return;
    const { form } = entry;
    const reason = form.reason.trim();
    const absent = form.status === 'absent';
    if (entry.mode === 'mark' && !form.teamMember) {
      toast({ title: 'Choose a team member', variant: 'destructive' });
      return;
    }
    if (!reason) {
      toast({ title: 'Reason required', description: 'Say why this attendance is being recorded or changed by hand', variant: 'destructive' });
      return;
    }
    if (!absent && hhmmToMinutes(form.checkIn) === null) {
      toast({ title: 'Check-in time required', description: 'Enter the check-in time as HH:mm', variant: 'destructive' });
      return;
    }
    if (!absent && form.checkOut && hhmmToMinutes(form.checkOut) === null) {
      toast({ title: 'Invalid check-out time', description: 'Enter the check-out time as HH:mm', variant: 'destructive' });
      return;
    }
    setSavingEntry(true);
    try {
      const times = absent ? {} : { checkIn: form.checkIn, checkOut: form.checkOut || undefined };
      if (entry.mode === 'mark') {
        await attendanceAPI.markAttendance({ teamMember: form.teamMember, date: form.date, status: form.status, ...times, notes: reason, reason });
        toast({ title: 'Attendance recorded' });
      } else if (entry.recordId) {
        await attendanceAPI.updateAttendance(entry.recordId, { status: form.status, ...times, reason });
        toast({ title: 'Attendance updated' });
      }
      setEntry(null);
      refreshAll();
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to save attendance'), variant: 'destructive' });
    } finally {
      setSavingEntry(false);
    }
  };

  const filteredRows = rows.filter(record => {
    if (!record.teamMember) return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return [record.teamMember.firstName, record.teamMember.lastName, record.teamMember.teamMemberId]
      .some(v => v?.toLowerCase().includes(q));
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const attendanceRate = todayStats.totalTeamMembers > 0
    ? ((todayStats.presentToday / todayStats.totalTeamMembers) * 100).toFixed(1)
    : '0';

  const dayEndMinutes = hhmmToMinutes(settings.dayEndsAt) ?? 18 * 60 + 30;
  const checkOutNote = (iso: string) => describeOffset(minutesInZone(iso, tz), dayEndMinutes, 'after the day ends', 'before the day ends');
  const punctuality = (record: Attendance) => (record.punctuality ? PUNCTUALITY_LABEL[record.punctuality] : null);

  const statusBadge = (record: Attendance) => (
    <div className="flex flex-wrap items-center gap-1">
      <Badge variant="outline" className={`border-transparent ${STATUS_CLASS[record.status] ?? 'bg-muted text-muted-foreground'}`}>
        {STATUS_LABEL[record.status] ?? record.status}
      </Badge>
      {record.approvalStatus === 'pending' && (
        <Badge variant="outline" className="border-transparent bg-warning-subtle text-warning">Awaiting review</Badge>
      )}
      {record.approvalStatus === 'rejected' && (
        <Badge variant="outline" className="border-transparent bg-error-subtle text-error">Rejected</Badge>
      )}
    </div>
  );

  const todayRecordFor = (memberId: string) => todayStats.attendanceRecords.find(a => a.teamMember?._id === memberId);

  if (!isAuthenticated) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Access Required</h2>
              <p className="text-muted-foreground mb-4">Please log in to access Attendance Management</p>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  const form = entry?.form;
  const setForm = (patch: Partial<EntryForm>) => setEntry(prev => (prev ? { ...prev, form: { ...prev.form, ...patch } } : prev));

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Attendance Management"
            description={`Working day ${settings.checkInOpensAt}–${settings.dayEndsAt} (${tz}); on time until ${settings.lateAfter}.`}
            icon={Clock}
            breadcrumb={
              <Link href="/dashboard/teams">
                <Button variant="ghost" size="sm" className="-ml-2">
                  <ArrowLeft className="w-4 h-4 mr-1" />
                  Back to Team
                </Button>
              </Link>
            }
            actions={
              <>
                <div className={`flex items-center gap-1 px-2 py-1 rounded text-xs ${connected ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning'}`}>
                  {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                  <span>{connected ? 'Live' : 'Polling'}</span>
                </div>
                {canReview && (
                  <Link href="/dashboard/teams/attendance-review">
                    <Button variant="outline" size="sm">
                      <ClipboardCheck className="h-4 w-4 mr-1" />
                      Review queue
                    </Button>
                  </Link>
                )}
                <Button variant="outline" size="sm" onClick={refreshAll}>Refresh</Button>
              </>
            }
          />

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
            <StatCard label="Present Today" value={String(todayStats.presentToday)} hint={`of ${todayStats.totalTeamMembers} team members`} icon={<CheckCircle className="h-8 w-8 text-success" />} />
            <Card>
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div className="w-full pr-2">
                    <p className="text-sm font-medium text-muted-foreground">Attendance Rate</p>
                    <p className="text-2xl font-bold">{attendanceRate}%</p>
                    <div className="w-full bg-muted rounded-full h-2 mt-2">
                      <div className="bg-success h-2 rounded-full" style={{ width: `${Math.min(Number(attendanceRate), 100)}%` }} />
                    </div>
                  </div>
                  <Percent className="h-8 w-8 text-success" />
                </div>
              </CardContent>
            </Card>
            <StatCard label="Late Arrivals" value={String(todayStats.lateArrivals)} hint="today" icon={<Clock className="h-8 w-8 text-warning" />} />
            <StatCard label="Hours This Month" value={stats.totalHours.toFixed(1)} hint={`${stats.presentDays} day(s) present`} icon={<BarChart3 className="h-8 w-8 text-info" />} />
            <StatCard label="Avg Hours/Day" value={todayStats.avgHours.toFixed(1)} hint="today" icon={<TrendingUp className="h-8 w-8 text-primary" />} />
          </div>

          <Tabs defaultValue="today" className="space-y-6">
            <TabsList>
              <TabsTrigger value="today">Today</TabsTrigger>
              <TabsTrigger value="records">Records</TabsTrigger>
              {canMark && <TabsTrigger value="checkin">Quick Check-in/out</TabsTrigger>}
              <TabsTrigger value="alerts">
                Work Hours Alerts
                {workHoursAlerts.filter(a => !a.isRead).length > 0 && (
                  <span className="ml-2 h-5 min-w-5 px-1 rounded-full bg-error text-[10px] text-primary-foreground flex items-center justify-center font-bold">
                    {workHoursAlerts.filter(a => !a.isRead).length}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="today">
              <Card>
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <CardTitle>Today&apos;s Attendance</CardTitle>
                    {canMark && (
                      <Button onClick={openMark}>
                        <Plus className="h-4 w-4 mr-2" />
                        Mark Attendance
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent>
                  {todayStats.attendanceRecords.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground">
                      <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
                      <p>No attendance recorded today yet</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {todayStats.attendanceRecords.filter(r => r.teamMember).map(record => (
                        <div key={record._id} className="flex flex-col gap-2 p-4 border border-border rounded-lg sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <h3 className="font-medium text-foreground">{record.teamMember.firstName} {record.teamMember.lastName}</h3>
                            <p className="text-sm text-muted-foreground">{record.teamMember.teamMemberId}</p>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-sm">
                              {record.status !== 'absent' && (
                                <span>
                                  In: {formatTimeInZone(record.checkIn, tz)}
                                  {punctuality(record) && <span className={`ml-1 font-medium ${punctuality(record)!.className}`}>({punctuality(record)!.text})</span>}
                                </span>
                              )}
                              {record.checkOut ? (
                                <span>Out: {formatTimeInZone(record.checkOut, tz)} <span className="text-muted-foreground">({checkOutNote(record.checkOut)})</span></span>
                              ) : record.status !== 'absent' ? (
                                <span className="text-success font-medium">At work</span>
                              ) : null}
                              <span>Hours: {(record.totalHours ?? 0).toFixed(1)}</span>
                            </div>
                          </div>
                          {statusBadge(record)}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="records">
              <Card>
                <CardHeader>
                  <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                    <CardTitle>Attendance Records</CardTitle>
                    <Button variant="outline" size="sm" onClick={exportToCSV} disabled={exporting}>
                      <Download className="h-4 w-4 mr-2" />
                      {exporting ? 'Exporting…' : 'Export CSV'}
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-2 mb-4">
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('today')}>Today</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('yesterday')}>Yesterday</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('thisWeek')}>This Week</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('lastWeek')}>Last Week</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('thisMonth')}>This Month</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('lastMonth')}>Last Month</Button>
                  </div>

                  <div className="relative mb-4">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search this page by name or ID…"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="pl-10"
                      aria-label="Search records on this page"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <Label htmlFor="att-start">Start Date</Label>
                      <Input id="att-start" type="date" value={startDate} max={endDate || undefined} onChange={(e) => setStartDate(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="att-end">End Date</Label>
                      <Input id="att-end" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="att-team-member">Team Member</Label>
                      <Select value={selectedTeamMember} onValueChange={setSelectedTeamMember}>
                        <SelectTrigger id="att-team-member"><SelectValue placeholder="All team members" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All team members</SelectItem>
                          {teamMembers.map(m => (
                            <SelectItem key={m._id} value={m._id}>{m.firstName} {m.lastName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="att-status">Status</Label>
                      <Select value={selectedStatus} onValueChange={setSelectedStatus}>
                        <SelectTrigger id="att-status"><SelectValue placeholder="All statuses" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All statuses</SelectItem>
                          {Object.entries(STATUS_LABEL).map(([value, label]) => (
                            <SelectItem key={value} value={value}>{label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="att-in-from">Check-in from</Label>
                      <Input id="att-in-from" type="time" value={checkInStart} onChange={(e) => setCheckInStart(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="att-in-to">Check-in until</Label>
                      <Input id="att-in-to" type="time" value={checkInEnd} onChange={(e) => setCheckInEnd(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="att-out-from">Check-out from</Label>
                      <Input id="att-out-from" type="time" value={checkOutStart} onChange={(e) => setCheckOutStart(e.target.value)} />
                    </div>
                    <div>
                      <Label htmlFor="att-out-to">Check-out until</Label>
                      <Input id="att-out-to" type="time" value={checkOutEnd} onChange={(e) => setCheckOutEnd(e.target.value)} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 mt-4">
                    <Button variant="outline" onClick={() => setDatePreset('thisMonth')}>
                      <Calendar className="h-4 w-4 mr-2" />
                      This month
                    </Button>
                    <Button variant="outline" onClick={clearFilters}>
                      <Filter className="h-4 w-4 mr-2" />
                      Reset filters
                    </Button>
                  </div>
                </CardHeader>
                <CardContent>
                  {loadError ? (
                    <div className="rounded-lg border border-error bg-error-subtle p-4 text-sm text-error">
                      <p>{loadError}</p>
                      <Button variant="outline" size="sm" className="mt-3" onClick={() => fetchRecords()}>Try again</Button>
                    </div>
                  ) : (
                    <>
                      <div className="mb-4 text-sm text-muted-foreground">
                        {total} record{total === 1 ? '' : 's'}{startDate || endDate ? ` from ${startDate ? formatDayKey(startDate) : 'the start'} to ${endDate ? formatDayKey(endDate) : 'today'}` : ''}
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-border text-left">
                              <SortHeader label="Team Member" field="teamMember" onSort={toggleSort} />
                              <SortHeader label="Date" field="date" onSort={toggleSort} />
                              <SortHeader label="Check-in" field="checkIn" onSort={toggleSort} />
                              <SortHeader label="Check-out" field="checkOut" onSort={toggleSort} />
                              <SortHeader label="Hours" field="totalHours" onSort={toggleSort} />
                              <SortHeader label="Status" field="status" onSort={toggleSort} />
                              <th className="p-2">Notes</th>
                              {canEdit && <th className="p-2"><span className="sr-only">Actions</span></th>}
                            </tr>
                          </thead>
                          <tbody>
                            {loading ? (
                              <tr><td colSpan={8} className="text-center p-8 text-muted-foreground">Loading…</td></tr>
                            ) : filteredRows.length === 0 ? (
                              <tr><td colSpan={8} className="text-center p-8 text-muted-foreground">No attendance records found</td></tr>
                            ) : filteredRows.map(record => (
                              <tr key={record._id} className="border-b border-border hover:bg-muted/50 align-top">
                                <td className="p-2">
                                  <p className="font-medium text-foreground">{record.teamMember.firstName} {record.teamMember.lastName}</p>
                                  <p className="text-xs text-muted-foreground">{record.teamMember.teamMemberId}</p>
                                </td>
                                <td className="p-2 whitespace-nowrap">{formatDayKey(record.date)}</td>
                                <td className="p-2 whitespace-nowrap">
                                  {record.status === 'absent' ? '—' : (
                                    <>
                                      {formatTimeInZone(record.checkIn, tz)}
                                      {punctuality(record) && <p className={`text-xs font-medium ${punctuality(record)!.className}`}>{punctuality(record)!.text}</p>}
                                    </>
                                  )}
                                </td>
                                <td className="p-2 whitespace-nowrap">
                                  {record.checkOut ? (
                                    <>
                                      {formatTimeInZone(record.checkOut, tz)}
                                      <p className="text-xs text-muted-foreground">{checkOutNote(record.checkOut)}</p>
                                    </>
                                  ) : '—'}
                                </td>
                                <td className="p-2">{(record.totalHours ?? 0).toFixed(1)}h</td>
                                <td className="p-2">{statusBadge(record)}</td>
                                <td className="p-2 max-w-xs text-muted-foreground">{record.notes || '—'}</td>
                                {canEdit && (
                                  <td className="p-2">
                                    <Button variant="ghost" size="icon" onClick={() => openEdit(record)} aria-label={`Edit attendance for ${record.teamMember.firstName} on ${formatDayKey(record.date)}`}>
                                      <Pencil className="h-4 w-4" />
                                    </Button>
                                  </td>
                                )}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {totalPages > 1 && (
                        <div className="flex justify-between items-center mt-4">
                          <div className="text-sm text-muted-foreground">Page {page} of {totalPages}</div>
                          <div className="flex gap-2">
                            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1 || loading}>Previous</Button>
                            <Button variant="outline" size="sm" onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page >= totalPages || loading}>Next</Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {canMark && (
              <TabsContent value="checkin">
                <Card>
                  <CardHeader>
                    <CardTitle>Quick Check-in/Check-out</CardTitle>
                    <p className="text-sm text-muted-foreground">Records the time now for a team member who cannot check in themselves. You cannot use this for your own day.</p>
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {teamMembers.map(member => {
                        const record = todayRecordFor(member._id);
                        const busy = busyMember === member._id;
                        return (
                          <div key={member._id} className="border border-border rounded-lg p-4 space-y-2">
                            <div>
                              <h3 className="font-medium text-foreground">{member.firstName} {member.lastName}</h3>
                              <p className="text-sm text-muted-foreground">{member.teamMemberId}</p>
                            </div>
                            {!record ? (
                              <div className="grid grid-cols-2 gap-2">
                                <Button disabled={busy} onClick={() => handleCheckIn(member._id)}>
                                  <CheckCircle className="h-4 w-4 mr-2" />
                                  Check In
                                </Button>
                                <Button variant="outline" disabled={busy} onClick={() => handleCheckOut(member._id)} title="Closes a day still open from a night shift">
                                  <XCircle className="h-4 w-4 mr-2" />
                                  Check Out
                                </Button>
                              </div>
                            ) : !record.checkOut && record.status !== 'absent' ? (
                              <>
                                {statusBadge(record)}
                                <p className="text-sm text-muted-foreground">In: {formatTimeInZone(record.checkIn, tz)}</p>
                                <Button variant="outline" className="w-full" disabled={busy} onClick={() => handleCheckOut(member._id)}>
                                  <XCircle className="h-4 w-4 mr-2" />
                                  Check Out
                                </Button>
                              </>
                            ) : (
                              <>
                                {statusBadge(record)}
                                {record.status !== 'absent' && (
                                  <p className="text-sm text-muted-foreground">
                                    In: {formatTimeInZone(record.checkIn, tz)}{record.checkOut ? ` · Out: ${formatTimeInZone(record.checkOut, tz)}` : ''} · {(record.totalHours ?? 0).toFixed(1)}h
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            )}

            <TabsContent value="alerts">
              <Card>
                <CardHeader>
                  <div className="flex justify-between items-center">
                    <CardTitle>Work Hours Alerts</CardTitle>
                    <Button variant="outline" size="sm" onClick={fetchWorkHoursAlerts}>Refresh</Button>
                  </div>
                  <p className="text-sm text-muted-foreground mt-1">
                    Managers are told when a team member works fewer than {settings.minWorkHours} or more than {settings.maxWorkHours} hours in a day, or does not check out.
                  </p>
                </CardHeader>
                <CardContent>
                  {workHoursAlerts.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground">
                      <CheckCircle className="h-12 w-12 mx-auto mb-4 opacity-40" />
                      <p>No work hours alerts</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {workHoursAlerts.map(alert => {
                        const title = alert.title.toLowerCase();
                        const kind = title.includes('not checked out') || title.includes('missing') ? 'missing' : title.includes('under') ? 'under' : 'over';
                        const tone = kind === 'missing' ? 'bg-warning-subtle text-warning' : kind === 'under' ? 'bg-info-subtle text-info' : 'bg-error-subtle text-error';
                        return (
                          <div key={alert._id} className={`p-4 rounded-lg border border-border ${alert.isRead ? 'opacity-60 bg-muted/30' : 'bg-card'}`}>
                            <div className="flex items-center gap-2 mb-1">
                              <Badge variant="outline" className={`border-transparent text-xs ${tone}`}>
                                {kind === 'missing' ? 'No check-out' : kind === 'under' ? 'Under hours' : 'Over hours'}
                              </Badge>
                              {!alert.isRead && <Badge variant="outline" className="border-transparent bg-warning-subtle text-warning text-xs">New</Badge>}
                            </div>
                            <p className="text-sm font-medium text-foreground">{alert.title}</p>
                            <p className="text-sm text-muted-foreground mt-0.5">{alert.message}</p>
                            <p className="text-xs text-muted-foreground mt-1">{formatDateTime(alert.createdAt, 'medium', tz)}</p>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          <Dialog open={!!entry} onOpenChange={(open) => { if (!open && !savingEntry) setEntry(null); }}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{entry?.mode === 'edit' ? 'Edit Attendance' : 'Mark Attendance'}</DialogTitle>
                <DialogDescription>
                  Times are on the organisation&apos;s clock ({tz}). A check-out earlier than the check-in is read as the next morning. The reason is kept with the record.
                </DialogDescription>
              </DialogHeader>
              {form && (
                <div className="space-y-4">
                  {entry?.mode === 'mark' && (
                    <div>
                      <Label htmlFor="att-team-member-2">Team Member</Label>
                      <Select value={form.teamMember} onValueChange={(value) => setForm({ teamMember: value })}>
                        <SelectTrigger id="att-team-member-2"><SelectValue placeholder="Select team member" /></SelectTrigger>
                        <SelectContent>
                          {teamMembers.map(m => (
                            <SelectItem key={m._id} value={m._id}>{m.firstName} {m.lastName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                  <div>
                    <Label htmlFor="entry-date">Date</Label>
                    <Input id="entry-date" type="date" value={form.date} max={todayKey(tz)} disabled={entry?.mode === 'edit'} onChange={(e) => setForm({ date: e.target.value })} />
                  </div>
                  <div>
                    <Label htmlFor="att-status-2">Status</Label>
                    <Select value={form.status} onValueChange={(value) => setForm({ status: value })}>
                      <SelectTrigger id="att-status-2"><SelectValue placeholder="Select status" /></SelectTrigger>
                      <SelectContent>
                        {Object.entries(STATUS_LABEL).map(([value, label]) => (
                          <SelectItem key={value} value={value}>{label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  {form.status !== 'absent' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="entry-in">Check-in</Label>
                        <Input id="entry-in" type="time" value={form.checkIn} onChange={(e) => setForm({ checkIn: e.target.value })} />
                      </div>
                      <div>
                        <Label htmlFor="entry-out">Check-out</Label>
                        <Input id="entry-out" type="time" value={form.checkOut} onChange={(e) => setForm({ checkOut: e.target.value })} />
                      </div>
                    </div>
                  )}
                  <div>
                    <Label htmlFor="entry-reason">Reason</Label>
                    <Textarea
                      id="entry-reason"
                      value={form.reason}
                      onChange={(e) => setForm({ reason: e.target.value })}
                      placeholder="Why is this being recorded or corrected by hand?"
                      rows={3}
                    />
                  </div>
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setEntry(null)} disabled={savingEntry}>Cancel</Button>
                <Button onClick={saveEntry} disabled={savingEntry || !form?.reason.trim()}>
                  {savingEntry ? 'Saving…' : entry?.mode === 'edit' ? 'Save changes' : 'Mark Attendance'}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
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
};

function StatCard({ label, value, hint, icon }: { label: string; value: string; hint: string; icon: React.ReactNode }) {
  return (
    <Card>
      <CardContent className="p-6">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-muted-foreground">{label}</p>
            <p className="text-2xl font-bold text-foreground">{value}</p>
            <p className="text-xs text-muted-foreground">{hint}</p>
          </div>
          {icon}
        </div>
      </CardContent>
    </Card>
  );
}

function SortHeader({ label, field, onSort }: { label: string; field: string; onSort: (field: string) => void }) {
  return (
    <th className="p-2">
      <button type="button" className="flex items-center gap-1 font-medium" onClick={() => onSort(field)}>
        {label} <ArrowUpDown className="h-3 w-3" aria-hidden />
      </button>
    </th>
  );
}

export default AttendanceManagement;
