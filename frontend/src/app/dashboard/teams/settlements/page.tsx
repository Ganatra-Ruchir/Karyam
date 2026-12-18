"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { HandCoins, Plus } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ConfirmDialog, ReasonDialog } from '@/components/ui/confirm-dialog';
import { SubmitButton } from '@/components/ui/submit-button';
import { ErrorState } from '@/components/ui/error-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { formatDate, formatINR } from '@/lib/format';
import settlementAPI, { type PaymentMode, type Settlement } from '@/lib/api/settlementAPI';
import SettlementBreakdown from '@/components/settlements/SettlementBreakdown';
import NewSettlementDialog from '@/components/settlements/NewSettlementDialog';

const STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'calculated', label: 'Awaiting approval' },
  { value: 'approved', label: 'Approved, unpaid' },
  { value: 'processed', label: 'Paid' },
  { value: 'rejected', label: 'Rejected' },
];

const STATUS_LABEL: Record<string, string> = {
  calculated: 'Awaiting approval', approved: 'Approved', processed: 'Paid', rejected: 'Rejected', pending: 'Pending',
};

const PAYMENT_MODES: Array<{ value: PaymentMode; label: string }> = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
];

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const nameOf = (s: Settlement) =>
  [s.teamMember?.firstName, s.teamMember?.lastName].filter(Boolean).join(' ') || s.teamMember?.teamMemberId || 'Team member';

const totalPaise = (s: Settlement) => s.amounts?.totalPaise ?? Math.round((s.totalAmount ?? 0) * 100);

export default function SettlementsPage() {
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission('approve_settlement');
  const canProcess = hasPermission('process_settlement');

  const [status, setStatus] = useState('all');
  const [rows, setRows] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState<Settlement | null>(null);
  const [creating, setCreating] = useState(false);
  const [approving, setApproving] = useState<Settlement | null>(null);
  const [rejecting, setRejecting] = useState<Settlement | null>(null);
  const [paying, setPaying] = useState<Settlement | null>(null);
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [reference, setReference] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setRows(await settlementAPI.list(status === 'all' ? {} : { status }));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { setLoading(true); load(); }, [load]);
  useRealtimeRefetch('settlement:updated', load);

  const liveSeparations = useMemo(
    () => new Set(rows.filter((r) => r.status !== 'rejected').map((r) => String(r.separation))),
    [rows],
  );

  const replace = (updated: Settlement) => {
    setRows((prev) => prev.map((r) => (r._id === updated._id ? { ...r, ...updated } : r)));
    setSelected((prev) => (prev && prev._id === updated._id ? { ...prev, ...updated } : prev));
  };

  const act = async (fn: () => Promise<Settlement>, done: string) => {
    try {
      replace(await fn());
      toast({ title: done });
    } catch (e) {
      toast({ title: 'Action failed', description: errorMessage(e, ''), variant: 'destructive' });
      throw e;
    }
  };

  const recordPayment = async () => {
    if (!paying) return;
    setSavingPayment(true);
    try {
      await act(() => settlementAPI.markPaid(paying._id, mode, reference.trim()), 'Payment recorded');
      setPaying(null);
    } catch {
      // toast already shown; keep the dialog open so the person can correct it
    } finally {
      setSavingPayment(false);
    }
  };

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Full and final settlements"
          description="Settle what is owed to and by team members who are leaving"
          icon={HandCoins}
          actions={canProcess ? (
            <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4 mr-2" />New settlement</Button>
          ) : undefined}
        />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle className="text-base">Settlements</CardTitle>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-48" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                {STATUS_FILTERS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-10"><Spinner /></div>
            ) : error ? (
              <ErrorState error={error} fallback="Could not load settlements" onRetry={load} />
            ) : rows.length === 0 ? (
              <p className="text-center text-muted-foreground py-10">No settlements</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-2 pr-3 font-medium">Team member</th>
                      <th className="py-2 pr-3 font-medium">Last working day</th>
                      <th className="py-2 pr-3 font-medium text-right">Net</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium sr-only">Open</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row._id} className="border-b border-border last:border-0">
                        <td className="py-2 pr-3">
                          <p className="font-medium">{nameOf(row)}</p>
                          <p className="text-xs text-muted-foreground">{row.teamMember?.teamMemberId}</p>
                        </td>
                        <td className="py-2 pr-3">{formatDate(row.lastWorkingDate)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {totalPaise(row) < 0 ? 'Recover ' : ''}{formatINR(Math.abs(totalPaise(row)), { fromPaise: true, decimals: 2 })}
                        </td>
                        <td className="py-2 pr-3"><StatusBadge status={row.status} label={STATUS_LABEL[row.status] ?? row.status} /></td>
                        <td className="py-2 text-right">
                          <Button size="sm" variant="outline" onClick={() => setSelected(row)}>View</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!selected} onOpenChange={(next) => !next && setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader>
                <DialogTitle>{nameOf(selected)} — settlement</DialogTitle>
              </DialogHeader>
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                  <StatusBadge status={selected.status} label={STATUS_LABEL[selected.status] ?? selected.status} />
                  <span>Last working day {formatDate(selected.lastWorkingDate)}</span>
                  {selected.createdBy?.name && <span>Prepared by {selected.createdBy.name}</span>}
                  {selected.approvedBy?.name && <span>{selected.status === 'rejected' ? 'Rejected' : 'Approved'} by {selected.approvedBy.name}</span>}
                  {selected.processedBy?.name && <span>Paid by {selected.processedBy.name}</span>}
                </div>
                {selected.amounts ? (
                  <SettlementBreakdown amounts={selected.amounts} breakdown={selected.breakdown} warnings={selected.breakdown?.warnings} />
                ) : (
                  <p className="text-sm">Net {formatINR(selected.totalAmount, { decimals: 2 })}</p>
                )}
                {selected.rejectionReason && <p className="text-sm text-destructive">Rejected: {selected.rejectionReason}</p>}
                {selected.status === 'processed' && (
                  <p className="text-sm text-muted-foreground">
                    Paid {formatDate(selected.processedDate)} by {PAYMENT_MODES.find((m) => m.value === selected.paymentMode)?.label ?? selected.paymentMode}
                    {selected.paymentReference ? ` (ref ${selected.paymentReference})` : ''}
                  </p>
                )}
                {selected.notes && <p className="text-sm text-muted-foreground italic">{selected.notes}</p>}
              </div>
              {((canApprove && selected.status === 'calculated') || (canProcess && selected.status === 'approved')) && (
                <DialogFooter className="gap-2">
                  {selected.status === 'calculated' && (
                    <>
                      <Button variant="outline" onClick={() => setRejecting(selected)}>Reject</Button>
                      <Button onClick={() => setApproving(selected)}>Approve</Button>
                    </>
                  )}
                  {selected.status === 'approved' && (
                    <Button onClick={() => { setMode('bank_transfer'); setReference(''); setPaying(selected); }}>Record payment</Button>
                  )}
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <NewSettlementDialog open={creating} onOpenChange={setCreating} existingSeparations={liveSeparations} onCreated={load} />

      <ConfirmDialog
        open={!!approving}
        onOpenChange={(next) => !next && setApproving(null)}
        title="Approve this settlement?"
        description="It can then be paid by someone other than you. Approved figures cannot be changed."
        confirmLabel="Approve"
        onConfirm={() => approving && act(() => settlementAPI.approve(approving._id), 'Settlement approved')}
      />

      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(next) => !next && setRejecting(null)}
        destructive
        title="Reject this settlement"
        label="Why is it being rejected?"
        minLength={10}
        confirmLabel="Reject"
        onSubmit={(reason) => rejecting && act(() => settlementAPI.reject(rejecting._id, reason), 'Settlement rejected')}
      />

      <Dialog open={!!paying} onOpenChange={(next) => !next && !savingPayment && setPaying(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Record settlement payment</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="settle-payment-mode">Payment mode</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as PaymentMode)}>
                <SelectTrigger id="settle-payment-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PAYMENT_MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="ffs-ref">Reference (UTR / cheque number)</Label>
              <Input id="ffs-ref" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={200} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaying(null)} disabled={savingPayment}>Cancel</Button>
            <SubmitButton type="button" pending={savingPayment} onClick={recordPayment}>Record payment</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
