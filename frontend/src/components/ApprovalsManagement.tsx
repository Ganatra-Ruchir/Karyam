'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { StatusBadge } from '@/components/ui/status-badge';
import { ErrorState } from '@/components/ui/error-state';
import { EmptyState } from '@/components/ui/empty-state';
import { Spinner } from '@/components/ui/spinner';
import {
  AlertTriangle, ArrowRight, Banknote, CalendarDays, CheckCircle, ClipboardCheck, Clock, FileCheck, HandCoins,
  LogOut, Receipt, RefreshCw, UserCheck, Wallet, XCircle, type LucideIcon,
} from 'lucide-react';
import { leaveAPI } from '@/lib/api/leaveAPI';
import approvalsAPI, { type AllApprovalsResponse, type ApprovalRecord, type ApprovalSection } from '@/lib/api/approvalsAPI';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import ApprovalTab from './approvals/ApprovalTab';
import { AttendanceReviewTab } from './approvals/AttendanceReviewTab';
import { EncashmentsQueue, ExpensesQueue, PayrollRunsQueue, ReimbursementsQueue, ReleasesQueue, SettlementsQueue } from './approvals/MoneyQueues';
import { MemberLine, QueueCard, QueueRow, formatDay, memberName, useQueueActions } from './approvals/shared';
import { useTimeQueueLinks } from './approvals/timeQueues';

const SECTION_META: Record<ApprovalSection, { label: string; icon: LucideIcon }> = {
  leaves: { label: 'Absences', icon: CalendarDays },
  attendance: { label: 'Attendance', icon: UserCheck },
  overtime: { label: 'Overtime', icon: Clock },
  reimbursements: { label: 'Reimbursements', icon: Receipt },
  encashments: { label: 'Encashments', icon: HandCoins },
  settlements: { label: 'Settlements', icon: Banknote },
  releases: { label: 'Releases', icon: FileCheck },
  payrollRuns: { label: 'Payroll', icon: Wallet },
  expenses: { label: 'Expenses', icon: Receipt },
  separations: { label: 'Separations', icon: LogOut },
  probations: { label: 'Probations', icon: ClipboardCheck },
};

const TAB_ORDER: ApprovalSection[] = [
  'leaves', 'attendance', 'overtime', 'reimbursements', 'encashments',
  'settlements', 'releases', 'payrollRuns', 'expenses', 'separations', 'probations',
];

// Any of these means "something in a queue moved"; the payload is ids only, so
// the Center refetches rather than patching its lists.
const REFRESH_EVENTS = [
  'leave:created', 'leave:updated', 'leave:cancelled',
  'attendance:checkin', 'attendance:checkout', 'attendance:approved', 'attendance:rejected', 'attendance:updated',
  'reimbursement:created', 'reimbursement:statusChanged',
  'leaveEncashment:created', 'leaveEncashment:updated',
  'settlement:updated',
  'financialDocumentRelease:created', 'financialDocumentRelease:actioned', 'financialDocumentRelease:sent',
  'payroll:runUpdated',
  'expense:statusChanged',
];

const priorityTone: Record<string, 'danger' | 'warning' | 'neutral'> = {
  sos: 'danger',
  critical: 'danger',
  urgent: 'warning',
  normal: 'neutral',
};

function LeavesQueue({ data, loading, onRefresh }: { data: ApprovalRecord[]; loading: boolean; onRefresh: () => void }) {
  const { reasonAction } = useQueueActions(onRefresh);

  return (
    <QueueCard title="Absence requests" icon={CalendarDays} loading={loading} count={data.length} emptyText="No absence requests waiting">
      {data.map((leave) => {
        const summary = `${leave.leaveType} · ${formatDay(leave.startDate)} – ${formatDay(leave.endDate)} (${leave.totalDays} day${leave.totalDays === 1 ? '' : 's'})`;
        return (
          <QueueRow
            key={leave._id}
            actions={
              <>
                <Button
                  size="sm"
                  variant="success"
                  onClick={() => reasonAction({
                    title: 'Approve absence',
                    description: `${memberName(leave.teamMember)} · ${summary}`,
                    label: 'Comment (optional)',
                    minLength: 0,
                    confirmLabel: 'Approve',
                    run: (comments) => leaveAPI.updateStatus(leave._id, { status: 'approved', comments }),
                    success: 'Absence approved',
                  })}
                >
                  <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => reasonAction({
                    title: 'Reject absence',
                    description: `${memberName(leave.teamMember)} · ${summary}`,
                    label: 'Why is it being rejected?',
                    destructive: true,
                    confirmLabel: 'Reject',
                    run: (comments) => leaveAPI.updateStatus(leave._id, { status: 'rejected', comments }),
                    success: 'Absence rejected',
                  })}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                </Button>
              </>
            }
          >
            <MemberLine member={leave.teamMember}>
              <StatusBadge status={leave.status} className="text-xs" />
              {leave.isSOS && <StatusBadge status="sos" tone="danger" label="SOS" className="text-xs" />}
              {leave.priority && leave.priority !== 'normal' && (
                <StatusBadge status={leave.priority} tone={priorityTone[leave.priority] ?? 'neutral'} className="text-xs" />
              )}
            </MemberLine>
            <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
              <span className="font-medium text-foreground">{leave.leaveType}</span>
              <span>{formatDay(leave.startDate)} – {formatDay(leave.endDate)}</span>
              <Badge variant="secondary" className="text-xs">{leave.totalDays} day{leave.totalDays === 1 ? '' : 's'}</Badge>
            </div>
            {leave.reason && <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{leave.reason}</p>}
            {leave.isSOS && leave.sosDetails && <p className="text-xs text-destructive mt-1">{leave.sosDetails}</p>}
            <p className="text-xs text-muted-foreground mt-1">Applied {formatDay(leave.appliedDate || leave.createdAt)}</p>
          </QueueRow>
        );
      })}
    </QueueCard>
  );
}

/**
 * The Approvals hub. The server returns only the queues the caller holds a
 * permission for (`sections`); a tab or card is shown for exactly those.
 */
const ApprovalsManagement = () => {
  const [approvals, setApprovals] = useState<AllApprovalsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [tab, setTab] = useState<string>(() =>
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('tab') ?? '' : '',
  );

  const fetchAll = useCallback(async () => {
    try {
      const data = await approvalsAPI.getAllPending();
      setApprovals(data);
      setError(null);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  const sections = useMemo(
    () => TAB_ORDER.filter((s) => approvals?.sections?.includes(s)),
    [approvals],
  );
  const timeQueues = useTimeQueueLinks(approvals ? sections : undefined);
  const reloadTimeQueues = timeQueues.reload;

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchAll(), reloadTimeQueues()]);
  }, [fetchAll, reloadTimeQueues]);

  useEffect(() => { fetchAll(); }, [fetchAll]);
  useRealtimeRefetch(REFRESH_EVENTS, refreshAll, { debounceMs: 800 });

  const timeLinks = approvals ? timeQueues.links : [];
  const timeTotal = timeLinks.reduce((sum, q) => sum + q.count, 0);

  // Land on the requested tab if the caller has it, else the first one they have.
  const activeTab = sections.includes(tab as ApprovalSection) ? tab : sections[0] ?? '';

  const rows = (section: ApprovalSection): ApprovalRecord[] => approvals?.[section] ?? [];
  const count = (section: ApprovalSection): number => approvals?.summary?.[section] ?? 0;

  if (error && !approvals) {
    return <ErrorState error={error} title="Approvals could not be loaded" onRetry={fetchAll} />;
  }

  if (!loading && !timeQueues.loading && sections.length === 0 && timeLinks.length === 0) {
    return (
      <EmptyState
        card
        icon={CheckCircle}
        title="No approval queues"
        description="You do not hold a permission for any approval queue."
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {loading && !approvals ? (
          <Card className="col-span-full"><CardContent className="p-6 flex justify-center"><Spinner label="Loading approvals" /></CardContent></Card>
        ) : (
          <>
            {sections.map((section) => {
              const { label, icon: Icon } = SECTION_META[section];
              return (
                <button
                  key={section}
                  type="button"
                  onClick={() => setTab(section)}
                  className={`text-left rounded-lg border bg-card p-4 transition-colors hover:border-primary ${activeTab === section ? 'border-primary' : 'border-border'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs text-muted-foreground">{label}</p>
                      <p className="text-2xl font-bold text-foreground">{count(section)}</p>
                    </div>
                    <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  </div>
                </button>
              );
            })}
            <div className="rounded-lg border border-primary/40 bg-primary/10 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs text-muted-foreground">Total awaiting you</p>
                  <p className="text-2xl font-bold text-foreground">{(approvals?.summary?.total ?? 0) + timeTotal}</p>
                </div>
                <AlertTriangle className="h-5 w-5 text-primary" aria-hidden="true" />
              </div>
            </div>
          </>
        )}
      </div>

      {timeLinks.length > 0 && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div>
              <p className="text-sm font-medium text-foreground">Time &amp; attendance requests</p>
              <p className="text-xs text-muted-foreground">Decided on their own pages.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {timeLinks.map(({ key, label, href, icon: Icon, count: n }) => (
                <Link
                  key={key}
                  href={href}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 transition-colors hover:border-primary hover:bg-muted/50"
                >
                  <Icon className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="flex-1 text-sm font-medium text-foreground">{label}</span>
                  <Badge variant={n > 0 ? 'default' : 'secondary'}>{n}</Badge>
                  <ArrowRight className="h-4 w-4 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={() => { setLoading(true); refreshAll(); }} loading={loading}>
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Refresh
        </Button>
      </div>

      {sections.length > 0 && (
        <Tabs value={activeTab} onValueChange={setTab}>
          <TabsList className="flex-wrap h-auto">
            {sections.map((section) => (
              <TabsTrigger key={section} value={section}>
                {SECTION_META[section].label}
                {count(section) > 0 && <Badge variant="secondary" className="ml-2 h-5 px-1.5 text-xs">{count(section)}</Badge>}
              </TabsTrigger>
            ))}
          </TabsList>

          {sections.includes('leaves') && (
            <TabsContent value="leaves"><LeavesQueue data={rows('leaves')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('attendance') && (
            <TabsContent value="attendance"><AttendanceReviewTab records={rows('attendance')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('overtime') && (
            <TabsContent value="overtime"><ApprovalTab type="overtime" data={rows('overtime')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('reimbursements') && (
            <TabsContent value="reimbursements"><ReimbursementsQueue data={rows('reimbursements')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('encashments') && (
            <TabsContent value="encashments"><EncashmentsQueue data={rows('encashments')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('settlements') && (
            <TabsContent value="settlements"><SettlementsQueue data={rows('settlements')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('releases') && (
            <TabsContent value="releases"><ReleasesQueue data={rows('releases')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('payrollRuns') && (
            <TabsContent value="payrollRuns"><PayrollRunsQueue data={rows('payrollRuns')} loading={loading} /></TabsContent>
          )}
          {sections.includes('expenses') && (
            <TabsContent value="expenses"><ExpensesQueue data={rows('expenses')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('separations') && (
            <TabsContent value="separations"><ApprovalTab type="separations" data={rows('separations')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
          {sections.includes('probations') && (
            <TabsContent value="probations"><ApprovalTab type="probations" data={rows('probations')} loading={loading} onRefresh={fetchAll} /></TabsContent>
          )}
        </Tabs>
      )}
    </div>
  );
};

export default ApprovalsManagement;
