"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Calculator, CheckCircle2, Download, FileCheck, IndianRupee, Lock, UserPlus, XCircle } from 'lucide-react';
import { PageShell } from '@/components/shared/PageShell';
import { PageHeader } from '@/components/shared/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SubmitButton } from '@/components/ui/submit-button';
import { ErrorState } from '@/components/ui/error-state';
import { Spinner } from '@/components/ui/spinner';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { useConfirm, useReasonPrompt } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { fetchAllPages } from '@/lib/api/pagination';
import api from '@/lib/api/client';
import { formatDateTime } from '@/lib/format';
import payrollAPI, {
  apiErrorMessage, apiErrorStatus, ExportKind, inr, monthLabel, PayrollRun, Payslip,
} from '@/lib/api/payrollAPI';
import { PayslipDialog } from '@/components/payroll/PayslipDialog';
import { ReleaseBadge, RunStatusBadge, Stat, userName } from '@/components/payroll/shared';

interface MemberRow { _id: string; firstName?: string; lastName?: string; teamMemberId?: string; status?: string }

const HISTORY_LABEL: Record<string, string> = {
  draft: 'Created', computed: 'Computed', approved: 'Approved', paid: 'Payment recorded', locked: 'Locked', cancelled: 'Cancelled',
};

export default function PayrollRunPage() {
  const params = useParams<{ id: string }>();
  const id = String(params?.id ?? '');
  const { hasPermission } = usePermissions();
  const canProcess = hasPermission('process_payroll');
  const canApprove = hasPermission('approve_payroll');
  const confirm = useConfirm();
  const askReason = useReasonPrompt();

  const [run, setRun] = useState<PayrollRun | null>(null);
  const [payslips, setPayslips] = useState<Payslip[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [computing, setComputing] = useState(false);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [newMember, setNewMember] = useState<ComboboxOption | null>(null);
  const [adding, setAdding] = useState(false);
  const membersCache = useRef<MemberRow[] | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoadError(null);
    try {
      const data = await payrollAPI.getRun(id);
      setRun(data.run);
      setPayslips(data.payslips);
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefetch<{ _id?: string }>('payroll:runUpdated', load, { filter: (p) => p?._id === id });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return payslips;
    return payslips.filter((p) =>
      `${p.member?.name ?? ''} ${p.member?.teamMemberId ?? ''} ${p.member?.department ?? ''}`.toLowerCase().includes(q));
  }, [payslips, search]);

  const selected = payslips.find((p) => p._id === selectedId) ?? null;

  if (loadError && !run) {
    return (
      <PageShell>
        <ErrorState error={loadError} fallback="Could not load this payroll run" onRetry={load}
          actions={<Button variant="outline" asChild><Link href="/dashboard/teams/payroll">Back to payroll</Link></Button>} />
      </PageShell>
    );
  }
  if (loading || !run) {
    return <PageShell><div className="flex justify-center py-16"><Spinner label="Loading payroll run" /></div></PageShell>;
  }

  const label = monthLabel(run.month, run.year);
  const frozen = ['approved', 'paid', 'locked'].includes(run.status);
  const canEditPayslips = canProcess && run.status === 'computed' && !run.computing;
  const negativeCount = payslips.filter((p) => p.netPaise < 0).length;

  const replaceRun = (next: PayrollRun) => setRun((prev) => (prev ? { ...prev, ...next } : next));

  const compute = async () => {
    if (run.status === 'computed') {
      const ok = await confirm({
        title: 'Recompute this run?',
        description: 'Figures are recalculated from current salary structures, attendance and settings. Manual overrides and added lines are kept. Anyone reviewing it will need to review the new revision.',
        confirmLabel: 'Recompute',
      });
      if (!ok) return;
    }
    setComputing(true);
    try {
      replaceRun(await payrollAPI.compute(run._id));
      await load();
      toast({ title: `Payroll computed for ${label}` });
    } catch (error) {
      toast({ title: 'Could not compute payroll', description: apiErrorMessage(error, 'Please try again'), variant: 'destructive' });
    } finally {
      setComputing(false);
    }
  };

  const approve = () => confirm({
    title: `Approve payroll for ${label}?`,
    description: `Revision ${run.revision}: ${run.memberCount} payslip${run.memberCount === 1 ? '' : 's'}, net pay ${inr(run.totals?.netPaise)}. Once approved the run is frozen; corrections go in an adjustment run.`,
    confirmLabel: 'Approve payroll',
    onConfirm: async () => {
      try {
        replaceRun(await payrollAPI.approve(run._id, run.revision));
        toast({ title: `Payroll for ${label} approved` });
        await load();
      } catch (error) {
        if (apiErrorStatus(error) === 409) {
          await load();
          throw new Error('The run changed after you opened it. The latest figures are now shown; review them and approve again.');
        }
        throw new Error(apiErrorMessage(error, 'Could not approve payroll'));
      }
    },
  });

  const pay = async () => {
    const reference = await askReason({
      title: `Record payment for ${label}`,
      description: `Net pay ${inr(run.totals?.netPaise)}. Enter the bank batch number or UTR of the transfer.`,
      label: 'Payment reference',
      minLength: 3,
      maxLength: 200,
      confirmLabel: 'Record payment',
      onSubmit: async (value) => {
        try {
          replaceRun(await payrollAPI.pay(run._id, value));
        } catch (error) {
          throw new Error(apiErrorMessage(error, 'Could not record the payment'));
        }
      },
    });
    if (reference) {
      toast({ title: 'Payment recorded' });
      await load();
    }
  };

  const lock = () => confirm({
    title: `Lock payroll for ${label}?`,
    description: 'A locked month is closed: it can no longer be adjusted, even with an adjustment run.',
    confirmLabel: 'Lock run',
    onConfirm: async () => {
      try {
        replaceRun(await payrollAPI.lock(run._id));
        toast({ title: `Payroll for ${label} locked` });
      } catch (error) {
        throw new Error(apiErrorMessage(error, 'Could not lock the run'));
      }
    },
  });

  const cancel = async () => {
    const reason = await askReason({
      title: `Cancel payroll for ${label}?`,
      description: 'The run and its payslips are discarded. A new run can be created for the month afterwards.',
      label: 'Why is it being cancelled?',
      minLength: 10,
      destructive: true,
      confirmLabel: 'Cancel run',
      cancelLabel: 'Keep run',
      onSubmit: async (value) => {
        try {
          replaceRun(await payrollAPI.cancel(run._id, value));
        } catch (error) {
          throw new Error(apiErrorMessage(error, 'Could not cancel the run'));
        }
      },
    });
    if (reason) {
      toast({ title: 'Payroll run cancelled' });
      await load();
    }
  };

  const exportCsv = async (kind: ExportKind) => {
    setExporting(kind);
    try {
      await payrollAPI.downloadExport(run, kind);
    } catch (error) {
      toast({ title: 'Export failed', description: apiErrorMessage(error, 'Could not download the file'), variant: 'destructive' });
    } finally {
      setExporting(null);
    }
  };

  const loadMembers = async (query: string, { signal }: { signal: AbortSignal }): Promise<ComboboxOption[]> => {
    if (!membersCache.current) {
      const all = await fetchAllPages<MemberRow>(
        ({ page, limit }) => api.get('/team-members', { params: { page, limit }, signal }),
        { signal },
      );
      membersCache.current = all.items;
    }
    const q = query.toLowerCase();
    const included = new Set(payslips.map((p) => p.teamMember));
    return membersCache.current
      .filter((m) => !included.has(m._id))
      .filter((m) => !q || `${m.firstName ?? ''} ${m.lastName ?? ''} ${m.teamMemberId ?? ''}`.toLowerCase().includes(q))
      .slice(0, 30)
      .map((m) => ({ value: m._id, label: `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() || m.teamMemberId || m._id, description: m.teamMemberId }));
  };

  const addMember = async () => {
    if (!newMember) return;
    setAdding(true);
    try {
      await payrollAPI.addMember(run._id, newMember.value);
      setNewMember(null);
      toast({ title: `${newMember.label} added`, description: run.status === 'draft' ? 'Compute the run, then add lines to their payslip.' : 'Open their payslip to add lines.' });
      await load();
    } catch (error) {
      toast({ title: 'Could not add the team member', description: apiErrorMessage(error, 'Please try again'), variant: 'destructive' });
    } finally {
      setAdding(false);
    }
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title={`Payroll — ${label}${run.type === 'adjustment' ? ' (adjustment)' : ''}`}
          description={run.type === 'adjustment' && run.reason ? run.reason : `Revision ${run.revision}`}
          icon={IndianRupee}
          breadcrumb={
            <Button variant="ghost" size="sm" className="-ml-2" asChild>
              <Link href="/dashboard/teams/payroll"><ArrowLeft className="h-4 w-4 mr-1" aria-hidden="true" />All payroll runs</Link>
            </Button>
          }
          actions={<RunStatusBadge status={run.status} />}
        />

        <Card>
          <CardContent className="p-4 flex flex-wrap items-center gap-2">
            {canProcess && (run.status === 'draft' || run.status === 'computed') && (
              <SubmitButton type="button" pending={computing || !!run.computing} onClick={compute}>
                <Calculator className="h-4 w-4 mr-2" />{run.status === 'draft' ? 'Compute' : 'Recompute'}
              </SubmitButton>
            )}
            {canApprove && run.status === 'computed' && (
              <Button variant="success" onClick={approve} disabled={computing || !!run.computing}>
                <CheckCircle2 className="h-4 w-4 mr-2" />Approve revision {run.revision}
              </Button>
            )}
            {canProcess && run.status === 'approved' && (
              <Button onClick={pay}><IndianRupee className="h-4 w-4 mr-2" />Record payment</Button>
            )}
            {canApprove && run.status === 'paid' && (
              <Button variant="outline" onClick={lock}><Lock className="h-4 w-4 mr-2" />Lock</Button>
            )}
            {canProcess && (run.status === 'draft' || run.status === 'computed') && (
              <Button variant="outline" onClick={cancel} disabled={computing}><XCircle className="h-4 w-4 mr-2" />Cancel run</Button>
            )}
            {frozen && (
              <Button variant="outline" asChild>
                <Link href="/dashboard/teams/financial-releases"><FileCheck className="h-4 w-4 mr-2" />Release payslips</Link>
              </Button>
            )}
            <div className="ml-auto flex flex-wrap gap-2">
              {(['register', 'statutory'] as ExportKind[]).map((kind) => (
                <SubmitButton key={kind} type="button" variant="outline" size="sm" pending={exporting === kind} disabled={!payslips.length} onClick={() => exportCsv(kind)}>
                  <Download className="h-4 w-4 mr-1" />{kind === 'register' ? 'Register' : 'Statutory'} CSV
                </SubmitButton>
              ))}
              {frozen && (
                <SubmitButton type="button" variant="outline" size="sm" pending={exporting === 'bank'} onClick={() => exportCsv('bank')}>
                  <Download className="h-4 w-4 mr-1" />Bank transfer CSV
                </SubmitButton>
              )}
            </div>
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <Stat label="Team members" value={run.memberCount ?? 0} />
          <Stat label="Gross" value={inr(run.totals?.grossPaise)} />
          <Stat label="Deductions" value={inr(run.totals?.deductionsPaise)} />
          <Stat label="Net pay" value={inr(run.totals?.netPaise)} hint={negativeCount ? `${negativeCount} negative` : undefined} />
          <Stat label="Employer contributions" value={inr(run.totals?.employerContributionsPaise)} />
        </div>

        {run.warnings?.length > 0 && (
          <Card className="border-warning/50">
            <CardHeader className="pb-2"><CardTitle className="text-base flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-warning" />Check before approving</CardTitle></CardHeader>
            <CardContent>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                {run.warnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </CardContent>
          </Card>
        )}

        {run.type === 'adjustment' && canProcess && (run.status === 'draft' || run.status === 'computed') && (
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">Add a team member to this adjustment</CardTitle></CardHeader>
            <CardContent className="flex flex-wrap items-end gap-3">
              <div className="w-full sm:w-80 space-y-1.5">
                <Label htmlFor="adj-member">Team member</Label>
                <Combobox id="adj-member" value={newMember} onChange={setNewMember} loadOptions={loadMembers} placeholder="Search team members" />
              </div>
              <SubmitButton type="button" pending={adding} disabled={!newMember} onClick={addMember}>
                <UserPlus className="h-4 w-4 mr-2" />Add
              </SubmitButton>
              <p className="w-full text-xs text-muted-foreground">
                Adjustment payslips carry only the lines you add (arrears, recoveries); statutory effects must be added as lines too.
              </p>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="pb-2 flex flex-row items-center justify-between gap-4">
            <CardTitle className="text-base">Payslips</CardTitle>
            <Input
              className="max-w-xs"
              placeholder="Search by name, ID or field"
              aria-label="Search payslips"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </CardHeader>
          <CardContent className="p-0">
            {payslips.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                {run.status === 'draft' ? 'Compute the run to create payslips.' : 'No payslips in this run.'}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Team member</TableHead>
                    {run.type === 'regular' && <TableHead className="text-right">Payable days</TableHead>}
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right">Deductions</TableHead>
                    <TableHead className="text-right">Net pay</TableHead>
                    <TableHead className="hidden md:table-cell">Release</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((slip) => (
                    <TableRow key={slip._id} className="cursor-pointer" onClick={() => setSelectedId(slip._id)}>
                      <TableCell>
                        <button type="button" className="text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); setSelectedId(slip._id); }}>
                          {slip.member?.name}
                        </button>
                        <span className="block text-xs text-muted-foreground">{slip.member?.teamMemberId}{slip.member?.department ? ` · ${slip.member.department}` : ''}</span>
                        <span className="flex flex-wrap gap-1 mt-1">
                          {slip.warnings?.length > 0 && <Badge variant="warning" size="sm">{slip.warnings.length} warning{slip.warnings.length === 1 ? '' : 's'}</Badge>}
                          {(slip.overrides?.length ?? 0) + (slip.adjustments?.length ?? 0) > 0 && <Badge variant="outline" size="sm">Manual changes</Badge>}
                        </span>
                      </TableCell>
                      {run.type === 'regular' && (
                        <TableCell className="text-right tabular-nums">
                          {slip.payableDaysOverride ? slip.payableDaysOverride.value : slip.attendance?.payableDays} / {slip.attendance?.calendarDays}
                        </TableCell>
                      )}
                      <TableCell className="text-right tabular-nums">{inr(slip.grossPaise)}</TableCell>
                      <TableCell className="text-right tabular-nums">{inr(slip.totalDeductionsPaise)}</TableCell>
                      <TableCell className={`text-right tabular-nums font-medium ${slip.netPaise < 0 ? 'text-destructive' : ''}`}>{inr(slip.netPaise)}</TableCell>
                      <TableCell className="hidden md:table-cell"><ReleaseBadge status={slip.releaseStatus} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {run.history && run.history.length > 0 && (
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-base">History</CardTitle></CardHeader>
            <CardContent>
              <ol className="space-y-2 text-sm">
                {[...run.history].reverse().map((h, i) => (
                  <li key={i} className="flex flex-wrap gap-x-2">
                    <span className="font-medium">{HISTORY_LABEL[h.to] ?? h.to}</span>
                    <span className="text-muted-foreground">{userName(h.by) ? `by ${userName(h.by)}` : ''} · {formatDateTime(h.at)}</span>
                    {h.reason && <span className="w-full text-muted-foreground">{h.reason}</span>}
                  </li>
                ))}
              </ol>
              {run.paymentReference && <p className="mt-3 text-xs text-muted-foreground">Payment reference: {run.paymentReference}</p>}
            </CardContent>
          </Card>
        )}
      </div>

      <PayslipDialog
        payslip={selected}
        run={run}
        canEdit={canEditPayslips}
        onOpenChange={(open) => { if (!open) setSelectedId(null); }}
        onChanged={({ payslip, run: nextRun }) => {
          setPayslips((prev) => prev.map((p) => (p._id === payslip._id ? payslip : p)));
          replaceRun(nextRun);
        }}
      />
    </PageShell>
  );
}
