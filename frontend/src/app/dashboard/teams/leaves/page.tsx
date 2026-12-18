"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRealtime } from '@/hooks/useRealtime';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import {
  Plus, Calendar, CheckCircle, XCircle, Clock, Search, Filter, Download, Users, FileText,
  AlertCircle, Wifi, WifiOff, CalendarDays, Loader2,
} from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import leaveAPI, {
  Leave, LeaveBalance, LeaveStats, LeaveType, TeamLeaveBalanceRow, leaveStatusLabel,
} from '@/lib/api/leaveAPI';
import { teamMembersAPI } from '@/lib/api/teamMembersAPI';
import api from '@/lib/api/client';
import { describeRequestError } from '@/lib/api/requestError';
import { csvCell, formatDay } from '@/lib/leaveDates';
import { addDaysToKey, monthEndKey, monthStartKey, todayKey } from '@/lib/utils/orgTime';

interface MemberOption {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId: string;
  department?: string;
}

interface Holiday {
  _id: string;
  name: string;
  date: string;
  type: string;
}

const STATUS_COLORS: Record<string, string> = {
  approved: 'bg-success-subtle text-success',
  rejected: 'bg-error-subtle text-error',
  pending: 'bg-warning-subtle text-warning',
  cancelled: 'bg-muted text-muted-foreground',
};

const EMPTY_STATS: LeaveStats = { total: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0, onLeaveToday: 0 };

const LeaveManagement = () => {
  const { isAuthenticated, hasPermission } = useAuth();
  const canAdminister = hasPermission('adjust_leave_balance');
  const today = todayKey();
  const currentYear = Number(today.slice(0, 4));

  const [activeTab, setActiveTab] = useState('queue');

  const [leaves, setLeaves] = useState<Leave[]>([]);
  const [queue, setQueue] = useState<Leave[]>([]);
  const [stats, setStats] = useState<LeaveStats>(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  const [balanceYear, setBalanceYear] = useState(currentYear);
  const [balanceRows, setBalanceRows] = useState<TeamLeaveBalanceRow[]>([]);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [balanceMember, setBalanceMember] = useState<TeamLeaveBalanceRow['teamMember'] | null>(null);
  const [memberBalance, setMemberBalance] = useState<LeaveBalance | null>(null);

  const [acting, setActing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Leave | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [accrualOpen, setAccrualOpen] = useState(false);
  const [carryOpen, setCarryOpen] = useState(false);
  const [carryYear, setCarryYear] = useState(String(currentYear - 1));
  const [running, setRunning] = useState(false);

  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [leaveForm, setLeaveForm] = useState({ teamMember: '', leaveType: '', startDate: '', endDate: '', reason: '' });

  const typeName = useCallback(
    (type: string) => leaveTypes.find(lt => lt.type === type)?.displayName || type,
    [leaveTypes],
  );

  const fetchLeaves = useCallback(async () => {
    setLoadError(null);
    try {
      const params: { status?: string; startDate?: string; endDate?: string } = {};
      if (statusFilter !== 'all') params.status = statusFilter;
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      const [list, pending, counts] = await Promise.all([
        leaveAPI.getAll(params),
        leaveAPI.getPendingApprovals(),
        leaveAPI.getStats(),
      ]);
      setLeaves(Array.isArray(list) ? list : (list?.data ?? []));
      setQueue(pending);
      setStats(counts);
    } catch (error) {
      setLoadError(describeRequestError(error, 'Failed to load leave requests'));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, startDate, endDate]);

  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => { fetchLeaves(); }, 600);
  }, [fetchLeaves]);
  useEffect(() => () => { if (refetchTimer.current) clearTimeout(refetchTimer.current); }, []);

  const fetchBalances = useCallback(async (year: number) => {
    setBalanceError(null);
    try {
      setBalanceRows(await leaveAPI.getAllBalances(year));
    } catch (error) {
      setBalanceError(describeRequestError(error, 'Failed to load balances'));
    }
  }, []);


  useEffect(() => {
    if (!isAuthenticated) return;
    fetchLeaves();
  }, [isAuthenticated, fetchLeaves]);

  useEffect(() => {
    if (!isAuthenticated) return;
    leaveAPI.getLeaveTypes()
      .then(setLeaveTypes)
      .catch(error => toast({ title: 'Leave types unavailable', description: describeRequestError(error, 'Failed to load leave types'), variant: 'destructive' }));
    api.get('/holidays', { params: { year: currentYear } })
      .then(res => setHolidays(Array.isArray(res.data) ? res.data : []))
      .catch(error => toast({ title: 'Holidays unavailable', description: describeRequestError(error, 'Failed to load holidays'), variant: 'destructive' }));
    if (canAdminister) {
      teamMembersAPI.getAll({ status: 'active', limit: 1000 })
        .then(data => setMembers(data))
        .catch(error => toast({ title: 'Team members unavailable', description: describeRequestError(error, 'Failed to load team members'), variant: 'destructive' }));
    }
  }, [isAuthenticated, canAdminister, currentYear]);

  useEffect(() => {
    if (isAuthenticated && activeTab === 'balance') fetchBalances(balanceYear);
  }, [isAuthenticated, activeTab, balanceYear, fetchBalances]);

  useEffect(() => {
    if (!balanceMember) { setMemberBalance(null); return; }
    leaveAPI.getBalance(balanceMember._id, balanceYear)
      .then(setMemberBalance)
      .catch(error => {
        setMemberBalance(null);
        toast({ title: 'Balance unavailable', description: describeRequestError(error, 'Failed to load the balance'), variant: 'destructive' });
      });
  }, [balanceMember, balanceYear]);

  // Socket events carry ids only: refetch, debounced, rather than read the payload.
  const { connected } = useRealtime({
    events: {
      'leave:created': scheduleRefetch,
      'leave:updated': scheduleRefetch,
      'leave:cancelled': scheduleRefetch,
    },
    pollingFn: fetchLeaves,
  });

  const handleApprove = async (leave: Leave) => {
    setActing(leave._id);
    try {
      const updated = await leaveAPI.updateStatus(leave._id, { status: 'approved' });
      toast({
        title: updated?.status === 'approved' ? 'Leave approved' : 'Step approved',
        description: updated?.status === 'approved' ? 'The balance has been charged.' : 'It has moved to the next approver.',
      });
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Not approved', description: describeRequestError(error, 'Failed to approve the leave'), variant: 'destructive' });
    } finally {
      setActing(null);
    }
  };

  const handleReject = async () => {
    if (!rejecting || !rejectionReason.trim()) return;
    setActing(rejecting._id);
    try {
      await leaveAPI.updateStatus(rejecting._id, { status: 'rejected', comments: rejectionReason.trim() });
      toast({ title: 'Leave rejected', description: 'The team member has been told why.' });
      setRejecting(null);
      setRejectionReason('');
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Not rejected', description: describeRequestError(error, 'Failed to reject the leave'), variant: 'destructive' });
    } finally {
      setActing(null);
    }
  };

  const runAccrual = async () => {
    setRunning(true);
    try {
      const result = await leaveAPI.runMonthlyAccrual();
      toast({ title: 'Accrual processed', description: result.message });
      setAccrualOpen(false);
      if (activeTab === 'balance') fetchBalances(balanceYear);
    } catch (error) {
      toast({ title: 'Accrual failed', description: describeRequestError(error, 'Failed to process the monthly accrual'), variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const carryYearNumber = Number(carryYear);
  const carryYearValid = /^\d{4}$/.test(carryYear) && carryYearNumber < currentYear && carryYearNumber >= 2000;

  const runCarryForward = async () => {
    if (!carryYearValid) return;
    setRunning(true);
    try {
      const result = await leaveAPI.carryForward(carryYearNumber);
      toast({ title: 'Carry-forward processed', description: `${result.message} (${result.count} team member(s)).` });
      setCarryOpen(false);
      if (activeTab === 'balance') fetchBalances(balanceYear);
    } catch (error) {
      toast({ title: 'Carry-forward failed', description: describeRequestError(error, 'Failed to process carry-forward'), variant: 'destructive' });
    } finally {
      setRunning(false);
    }
  };

  const handleCreateLeave = async () => {
    const { teamMember, leaveType, startDate: from, endDate: to, reason } = leaveForm;
    if (!teamMember || !leaveType || !from || !to || !reason.trim()) {
      toast({ title: 'Incomplete request', description: 'Team member, leave type, dates and a reason are all required.', variant: 'destructive' });
      return;
    }
    if (to < from) {
      toast({ title: 'Invalid dates', description: 'The end date cannot be before the start date.', variant: 'destructive' });
      return;
    }
    setCreating(true);
    try {
      const created = await leaveAPI.create({ teamMember, leaveType, startDate: from, endDate: to, reason: reason.trim() });
      const notice = created.overflowNotice;
      toast({
        title: 'Leave request recorded',
        description: notice && notice.overflowDays > 0
          ? `${notice.overflowDays} day(s) are beyond the allowance and will count as ${notice.overflowLeaveType} leave.`
          : 'It is now with the approver.',
      });
      setIsCreateOpen(false);
      setLeaveForm({ teamMember: '', leaveType: '', startDate: '', endDate: '', reason: '' });
      await fetchLeaves();
    } catch (error) {
      toast({ title: 'Not recorded', description: describeRequestError(error, 'Failed to record the leave request'), variant: 'destructive' });
    } finally {
      setCreating(false);
    }
  };

  const filteredLeaves = useMemo(() => leaves.filter(leave => {
    const query = searchQuery.trim().toLowerCase();
    const name = `${leave.teamMember?.firstName ?? ''} ${leave.teamMember?.lastName ?? ''}`.toLowerCase();
    const matchesSearch = !query || name.includes(query) || (leave.teamMember?.teamMemberId ?? '').toLowerCase().includes(query);
    const matchesType = typeFilter === 'all' || leave.leaveType === typeFilter;
    return matchesSearch && matchesType;
  }), [leaves, searchQuery, typeFilter]);

  const exportToCSV = () => {
    const headers = ['Team Member', 'Team Member ID', 'Department', 'Leave Type', 'Start Date', 'End Date', 'Days', 'Beyond allowance', 'Status', 'Reason'];
    const rows = filteredLeaves.map(leave => [
      `${leave.teamMember?.firstName ?? ''} ${leave.teamMember?.lastName ?? ''}`.trim(),
      leave.teamMember?.teamMemberId,
      leave.teamMember?.department,
      typeName(leave.leaveType),
      formatDay(leave.startDate),
      formatDay(leave.endDate),
      leave.totalDays,
      leave.overflowDays ? `${leave.overflowDays} (${leave.overflowLeaveType})` : '',
      leaveStatusLabel(leave),
      leave.reason,
    ]);
    const csv = [headers, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n');
    const url = window.URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `leave-requests-${today}.csv`;
    a.click();
    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
  };

  const setDatePreset = (preset: 'thisMonth' | 'lastMonth' | 'thisYear') => {
    if (preset === 'thisMonth') {
      setStartDate(monthStartKey(today));
      setEndDate(monthEndKey(today));
    } else if (preset === 'lastMonth') {
      const lastMonthEnd = addDaysToKey(monthStartKey(today), -1);
      setStartDate(monthStartKey(lastMonthEnd));
      setEndDate(lastMonthEnd);
    } else {
      setStartDate(`${currentYear}-01-01`);
      setEndDate(`${currentYear}-12-31`);
    }
  };

  if (!isAuthenticated) return null;

  const leaveSummary = (leave: Leave) => (
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-3 mb-2">
        <div className="w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-bold shrink-0">
          {leave.teamMember?.firstName?.[0]}{leave.teamMember?.lastName?.[0]}
        </div>
        <div className="min-w-0">
          <h3 className="font-semibold text-foreground truncate">{leave.teamMember?.firstName} {leave.teamMember?.lastName}</h3>
          <p className="text-sm text-muted-foreground truncate">
            {leave.teamMember?.teamMemberId}{leave.teamMember?.department ? ` • ${leave.teamMember.department}` : ''}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mt-3">
        <div>
          <p className="text-xs text-muted-foreground">Leave type</p>
          <Badge variant="outline">{typeName(leave.leaveType)}</Badge>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">Days charged</p>
          <p className="text-sm font-medium text-foreground">
            {leave.totalDays}{leave.sandwichDays ? ` (incl. ${leave.sandwichDays} weekly off/holiday)` : ''}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">From</p>
          <p className="text-sm font-medium text-foreground">{formatDay(leave.startDate)}</p>
        </div>
        <div>
          <p className="text-xs text-muted-foreground">To</p>
          <p className="text-sm font-medium text-foreground">{formatDay(leave.endDate)}{leave.halfDay ? ' (half day)' : ''}</p>
        </div>
      </div>
      <div className="mt-3">
        <p className="text-xs text-muted-foreground">Reason</p>
        <p className="text-sm text-foreground break-words">{leave.reason}</p>
      </div>
      {!!leave.overflowDays && (
        <p className="mt-2 text-xs text-warning">{leave.overflowDays} day(s) beyond the allowance, counted as {leave.overflowLeaveType} leave.</p>
      )}
      {leave.rejectionReason && (
        <div className="mt-2 p-2 bg-error-subtle rounded">
          <p className="text-xs text-error flex items-center gap-1"><AlertCircle className="h-3 w-3" />Rejected: {leave.rejectionReason}</p>
        </div>
      )}
      {leave.cancellationReason && (
        <p className="mt-2 text-xs text-muted-foreground">Cancelled: {leave.cancellationReason}</p>
      )}
    </div>
  );

  const content = (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Leave Management"
          description="Decide leave requests, review your team's leave and balances"
          icon={CalendarDays}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <div className={`flex items-center gap-1 px-2 py-1 rounded text-xs ${connected ? 'bg-success-subtle text-success' : 'bg-warning-subtle text-warning'}`}>
                {connected ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
                <span>{connected ? 'Live' : 'Polling'}</span>
              </div>
              {canAdminister && (
                <>
                  <Button variant="outline" onClick={() => setAccrualOpen(true)}>
                    <Clock className="h-4 w-4 mr-2" />Monthly Accrual
                  </Button>
                  <Button variant="outline" onClick={() => { setCarryYear(String(currentYear - 1)); setCarryOpen(true); }}>
                    <CalendarDays className="h-4 w-4 mr-2" />Carry Forward
                  </Button>
                </>
              )}
              <Button variant="outline" onClick={exportToCSV} disabled={filteredLeaves.length === 0}>
                <Download className="h-4 w-4 mr-2" />Export CSV
              </Button>
              {canAdminister && (
                <Button onClick={() => setIsCreateOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" />Record Leave
                </Button>
              )}
            </div>
          }
        />

        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          {[
            { label: 'Total requests', value: stats.total, icon: FileText },
            { label: 'Awaiting your decision', value: queue.length, icon: Clock },
            { label: 'Approved', value: stats.approved, icon: CheckCircle },
            { label: 'Rejected', value: stats.rejected, icon: XCircle },
            { label: 'On leave today', value: stats.onLeaveToday, icon: Users },
          ].map(tile => (
            <Card key={tile.label}>
              <CardContent className="p-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">{tile.label}</p>
                    <p className="text-2xl font-bold text-foreground">{tile.value}</p>
                  </div>
                  <tile.icon className="h-6 w-6 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {loadError && (
          <Card>
            <CardContent className="p-4 flex items-center justify-between gap-4">
              <p className="text-sm text-destructive flex items-center gap-2"><AlertCircle className="h-4 w-4" />{loadError}</p>
              <Button variant="outline" size="sm" onClick={() => { setLoading(true); fetchLeaves(); }}>Retry</Button>
            </CardContent>
          </Card>
        )}

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="queue">Awaiting My Decision ({queue.length})</TabsTrigger>
            <TabsTrigger value="requests">Leave Requests</TabsTrigger>
            <TabsTrigger value="balance">Balances</TabsTrigger>
            <TabsTrigger value="holidays">Holidays</TabsTrigger>
          </TabsList>

          <TabsContent value="queue">
            <Card>
              <CardHeader>
                <CardTitle>Awaiting My Decision</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {loading ? (
                  <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                ) : queue.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <CheckCircle className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p>Nothing is waiting on you.</p>
                  </div>
                ) : queue.map(leave => (
                  <Card key={leave._id}>
                    <CardContent className="p-4">
                      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                        {leaveSummary(leave)}
                        <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
                          <Badge className={STATUS_COLORS[leave.status]}>{leaveStatusLabel(leave)}</Badge>
                          <div className="flex gap-2">
                            <Button size="sm" onClick={() => handleApprove(leave)} disabled={acting === leave._id}>
                              <CheckCircle className="h-4 w-4 mr-1" />Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="destructive"
                              onClick={() => { setRejecting(leave); setRejectionReason(''); }}
                              disabled={acting === leave._id}
                            >
                              <XCircle className="h-4 w-4 mr-1" />Reject
                            </Button>
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="requests">
            <Card>
              <CardHeader>
                <div className="space-y-4">
                  <CardTitle>Leave Requests ({filteredLeaves.length})</CardTitle>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('thisMonth')}>This Month</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('lastMonth')}>Last Month</Button>
                    <Button variant="outline" size="sm" onClick={() => setDatePreset('thisYear')}>This Year</Button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    <div className="relative">
                      <Search className="w-4 h-4 absolute left-3 top-3 text-muted-foreground" />
                      <Input
                        placeholder="Search team members..."
                        aria-label="Search team members"
                        value={searchQuery}
                        onChange={e => setSearchQuery(e.target.value)}
                        className="pl-10"
                      />
                    </div>
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger aria-label="Status"><SelectValue placeholder="All statuses" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                        <SelectItem value="cancelled">Cancelled</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select value={typeFilter} onValueChange={setTypeFilter}>
                      <SelectTrigger aria-label="Leave type"><SelectValue placeholder="All types" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Types</SelectItem>
                        {leaveTypes.map(lt => (
                          <SelectItem key={lt.type} value={lt.type}>{lt.displayName || lt.type}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input type="date" aria-label="From" value={startDate} onChange={e => setStartDate(e.target.value)} />
                    <Input type="date" aria-label="To" value={endDate} min={startDate || undefined} onChange={e => setEndDate(e.target.value)} />
                  </div>
                  <p className="text-xs text-muted-foreground">Dates show any leave that overlaps the range.</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => { setSearchQuery(''); setStatusFilter('all'); setTypeFilter('all'); setStartDate(''); setEndDate(''); }}
                  >
                    <Filter className="h-4 w-4 mr-2" />Clear Filters
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {loading ? (
                    <div className="flex justify-center py-8"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
                  ) : filteredLeaves.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground">
                      <Calendar className="h-12 w-12 mx-auto mb-4 opacity-50" />
                      <p>No leave requests found</p>
                    </div>
                  ) : filteredLeaves.map(leave => (
                    <Card key={leave._id}>
                      <CardContent className="p-4">
                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                          {leaveSummary(leave)}
                          <Badge className={`${STATUS_COLORS[leave.status]} self-start shrink-0`}>{leaveStatusLabel(leave)}</Badge>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="balance">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle>Leave Balances</CardTitle>
                  <Select value={String(balanceYear)} onValueChange={v => { setBalanceYear(Number(v)); setBalanceMember(null); }}>
                    <SelectTrigger className="w-32" aria-label="Year"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {[currentYear + 1, currentYear, currentYear - 1, currentYear - 2].map(y => (
                        <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                {balanceError ? (
                  <p className="text-sm text-destructive flex items-center gap-2"><AlertCircle className="h-4 w-4" />{balanceError}</p>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Team Member</TableHead>
                          <TableHead className="text-right">Entitlement</TableHead>
                          <TableHead className="text-right">Used</TableHead>
                          <TableHead className="text-right">Remaining</TableHead>
                          <TableHead />
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {balanceRows.map(row => (
                          <TableRow key={row.teamMember._id}>
                            <TableCell>
                              <span className="text-foreground">{row.teamMember.firstName} {row.teamMember.lastName}</span>
                              {!row.seeded && <span className="ml-2 text-xs text-muted-foreground">(not yet opened)</span>}
                            </TableCell>
                            <TableCell className="text-right">{row.total}</TableCell>
                            <TableCell className="text-right">{row.used}</TableCell>
                            <TableCell className={`text-right ${row.remaining < 0 ? 'text-destructive' : ''}`}>{row.remaining}</TableCell>
                            <TableCell className="text-right">
                              <Button variant="ghost" size="sm" onClick={() => setBalanceMember(row.teamMember)}>Details</Button>
                            </TableCell>
                          </TableRow>
                        ))}
                        {balanceRows.length === 0 && (
                          <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">No balances to show</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {balanceMember && (
                  <div className="space-y-3">
                    <h3 className="font-semibold text-foreground">
                      {balanceMember.firstName} {balanceMember.lastName} — {balanceYear}
                    </h3>
                    {!memberBalance ? (
                      <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
                    ) : memberBalance.balances.map(b => (
                      <Card key={b.leaveType}>
                        <CardContent className="p-4">
                          <h4 className="font-medium mb-2 text-foreground">{typeName(b.leaveType)}</h4>
                          {b.isOverflow ? (
                            <p className="text-sm text-muted-foreground">{b.used} day(s) taken beyond an allowance. This category has no allowance of its own.</p>
                          ) : b.unlimited ? (
                            <p className="text-sm text-muted-foreground">{b.used} day(s) used. No annual limit.</p>
                          ) : (
                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-sm">
                              <div><span className="text-muted-foreground">Entitled:</span> {b.total}</div>
                              <div><span className="text-muted-foreground">Carried:</span> {b.carriedForward}</div>
                              <div><span className="text-muted-foreground">Received:</span> {b.received ?? 0}</div>
                              <div><span className="text-muted-foreground">Used:</span> {b.used}</div>
                              <div><span className="text-muted-foreground">Encashed:</span> {b.encashed}</div>
                              <div><span className="text-muted-foreground">Donated / expired:</span> {(b.donated ?? 0) + (b.expired ?? 0)}</div>
                              <div className="font-medium"><span className="text-muted-foreground">Available:</span> {b.available}</div>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="holidays">
            <Card>
              <CardHeader><CardTitle>Holiday Calendar {currentYear}</CardTitle></CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {holidays.map(h => (
                    <Card key={h._id}>
                      <CardContent className="p-3">
                        <div className="flex justify-between items-center">
                          <div>
                            <p className="font-medium text-foreground">{h.name}</p>
                            <p className="text-sm text-muted-foreground">{formatDay(h.date)}</p>
                          </div>
                          <Badge variant="outline">{h.type}</Badge>
                        </div>
                      </CardContent>
                    </Card>
                  ))}
                  {holidays.length === 0 && <p className="text-sm text-muted-foreground">No holidays for {currentYear}.</p>}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Dialog open={isCreateOpen} onOpenChange={open => { if (!creating) setIsCreateOpen(open); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Leave for a Team Member</DialogTitle>
              <DialogDescription>It follows the same day count and approval chain as a request the team member files.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="create-member">Team Member</Label>
                <Select value={leaveForm.teamMember} onValueChange={value => setLeaveForm({ ...leaveForm, teamMember: value })}>
                  <SelectTrigger id="create-member"><SelectValue placeholder="Select team member" /></SelectTrigger>
                  <SelectContent>
                    {members.map(m => (
                      <SelectItem key={m._id} value={m._id}>{m.firstName} {m.lastName} ({m.teamMemberId})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="create-type">Leave Type</Label>
                {leaveTypes.length === 0 ? (
                  <p className="text-sm text-warning mt-1">No leave types are configured. Create a leave policy first.</p>
                ) : (
                  <Select value={leaveForm.leaveType} onValueChange={value => setLeaveForm({ ...leaveForm, leaveType: value })}>
                    <SelectTrigger id="create-type"><SelectValue placeholder="Select leave type" /></SelectTrigger>
                    <SelectContent>
                      {leaveTypes.map(lt => (
                        <SelectItem key={lt.type} value={lt.type}>{lt.displayName || lt.type}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="create-start">Start Date</Label>
                  <Input id="create-start" type="date" value={leaveForm.startDate} onChange={e => setLeaveForm({ ...leaveForm, startDate: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="create-end">End Date</Label>
                  <Input id="create-end" type="date" min={leaveForm.startDate || undefined} value={leaveForm.endDate} onChange={e => setLeaveForm({ ...leaveForm, endDate: e.target.value })} />
                </div>
              </div>
              <div>
                <Label htmlFor="create-reason">Reason</Label>
                <Textarea id="create-reason" value={leaveForm.reason} onChange={e => setLeaveForm({ ...leaveForm, reason: e.target.value })} maxLength={2000} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)} disabled={creating}>Cancel</Button>
              <Button onClick={handleCreateLeave} disabled={creating}>{creating ? 'Recording…' : 'Record Leave'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={!!rejecting} onOpenChange={open => { if (!open && acting === null) setRejecting(null); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Reject Leave Request</DialogTitle>
              <DialogDescription>
                {rejecting && `${rejecting.teamMember?.firstName} ${rejecting.teamMember?.lastName}: ${typeName(rejecting.leaveType)}, ${formatDay(rejecting.startDate)} – ${formatDay(rejecting.endDate)}. The reason is sent to them.`}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <Label htmlFor="reject-reason">Reason (required)</Label>
              <Textarea id="reject-reason" value={rejectionReason} onChange={e => setRejectionReason(e.target.value)} rows={4} maxLength={2000} />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRejecting(null)} disabled={acting !== null}>Cancel</Button>
              <Button variant="destructive" onClick={handleReject} disabled={acting !== null || !rejectionReason.trim()}>
                {acting ? 'Rejecting…' : 'Reject'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <AlertDialog open={accrualOpen} onOpenChange={open => { if (!running) setAccrualOpen(open); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Run this month&apos;s accrual?</AlertDialogTitle>
              <AlertDialogDescription>
                Monthly-accruing leave types are credited for every month up to this one, for every active team member.
                Each month is recorded once, so running it again changes nothing; balances that had been credited twice
                are corrected to the ledger.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={running}>Cancel</AlertDialogCancel>
              <AlertDialogAction disabled={running} onClick={e => { e.preventDefault(); runAccrual(); }}>
                {running ? 'Processing…' : 'Run accrual'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={carryOpen} onOpenChange={open => { if (!running) setCarryOpen(open); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Carry forward a finished year</AlertDialogTitle>
              <AlertDialogDescription>
                Each team member&apos;s unused allowance in the chosen year moves into the next one, up to each leave
                type&apos;s carry-forward limit. Running it again replaces the earlier figure rather than adding to it.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-2">
              <Label htmlFor="carry-year">Year to carry forward from</Label>
              <Input
                id="carry-year"
                inputMode="numeric"
                value={carryYear}
                onChange={e => setCarryYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
              />
              {!carryYearValid && (
                <p className="text-xs text-destructive">Choose a year that has finished (before {currentYear}).</p>
              )}
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={running}>Cancel</AlertDialogCancel>
              <AlertDialogAction disabled={running || !carryYearValid} onClick={e => { e.preventDefault(); runCarryForward(); }}>
                {running ? 'Processing…' : `Carry ${carryYearValid ? carryYear : ''} forward`}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </PageShell>
  );

  return content;
};

export default LeaveManagement;
