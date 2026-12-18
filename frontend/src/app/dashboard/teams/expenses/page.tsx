"use client";

import { useCallback, useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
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
import { useAuth } from '@/contexts/AuthContext';
import { usePermissions } from '@/contexts/PermissionContext';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import { formatDate, formatDateTime, formatINR } from '@/lib/format';
import expenseAPI, { type Expense } from '@/lib/api/expenseAPI';
import ExpenseFormDialog from '@/components/expenses/ExpenseFormDialog';

const PAGE_SIZE = 20;
const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', submitted: 'Awaiting approval', approved: 'Approved, unpaid', rejected: 'Rejected', paid: 'Paid', cancelled: 'Withdrawn',
};

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const inr = (paise?: number) => formatINR(paise ?? 0, { fromPaise: true, decimals: 2 });
const chargedTo = (e: Expense) => [e.project?.name, e.budget?.name || (e.budget ? `Budget ${e.budget.fiscalYear ?? ''}` : '')].filter(Boolean).join(' · ');

export default function ExpensesPage() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canApprove = hasPermission('approve_expense');
  const canPay = hasPermission('process_expense');
  const canRaise = hasPermission('create_expense');
  const seesAll = canApprove || canPay || hasPermission('view_project_finance');
  const myId = String((user as { _id?: string; id?: string } | null)?._id ?? (user as { id?: string } | null)?.id ?? '');

  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Expense[]>([]);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const [editing, setEditing] = useState<Expense | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [selected, setSelected] = useState<Expense | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'submit' | 'withdraw' | 'approve'; expense: Expense } | null>(null);
  const [rejecting, setRejecting] = useState<Expense | null>(null);
  const [paying, setPaying] = useState<Expense | null>(null);
  const [reference, setReference] = useState('');
  const [savingPayment, setSavingPayment] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await expenseAPI.list({ page, limit: PAGE_SIZE, ...(status === 'all' ? {} : { status }) });
      setRows(result.items);
      setPages(Math.max(1, result.pages));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useEffect(() => { setLoading(true); load(); }, [load]);
  useRealtimeRefetch('expense:statusChanged', load);

  const openDetail = async (expense: Expense) => {
    setSelected(expense);
    try {
      setSelected(await expenseAPI.get(expense._id));
    } catch (e) {
      toast({ title: 'Could not load the expense', description: errorMessage(e, ''), variant: 'destructive' });
    }
  };

  const run = async (fn: () => Promise<Expense>, done: string) => {
    await fn();
    toast({ title: done });
    setSelected(null);
    load();
  };

  const confirmAction = () => {
    if (!confirm) return;
    const { kind, expense } = confirm;
    if (kind === 'submit') return run(() => expenseAPI.submit(expense._id), 'Submitted for approval');
    if (kind === 'withdraw') return run(() => expenseAPI.cancel(expense._id), 'Expense withdrawn');
    return run(() => expenseAPI.approve(expense._id), 'Expense approved');
  };

  const recordPayment = async () => {
    if (!paying) return;
    setSavingPayment(true);
    try {
      await run(() => expenseAPI.pay(paying._id, reference.trim()), 'Payment recorded');
      setPaying(null);
    } catch (e) {
      toast({ title: 'Could not record payment', description: errorMessage(e, ''), variant: 'destructive' });
    } finally {
      setSavingPayment(false);
    }
  };

  const isMine = (e: Expense) => String(e.submittedBy?._id ?? '') === myId;

  return (
    <PageShell>
      <div className="space-y-6">
        <PageHeader
          title="Expenses"
          description="Company spend charged to a project or budget. Money you paid yourself is claimed as a reimbursement."
          icon={Receipt}
          actions={canRaise ? <Button onClick={() => { setEditing(null); setFormOpen(true); }}><Plus className="h-4 w-4 mr-2" />New expense</Button> : undefined}
        />

        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-4">
            <CardTitle className="text-base">{seesAll ? 'All expenses' : 'My expenses'}</CardTitle>
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="w-48" aria-label="Filter by status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All</SelectItem>
                {Object.entries(STATUS_LABEL).map(([value, text]) => <SelectItem key={value} value={value}>{text}</SelectItem>)}
              </SelectContent>
            </Select>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex justify-center py-10"><Spinner /></div>
            ) : error ? (
              <ErrorState error={error} fallback="Could not load expenses" onRetry={load} />
            ) : rows.length === 0 ? (
              <p className="text-center text-muted-foreground py-10">No expenses</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-2 pr-3 font-medium">Expense</th>
                      <th className="py-2 pr-3 font-medium">Charged to</th>
                      <th className="py-2 pr-3 font-medium">Raised by</th>
                      <th className="py-2 pr-3 font-medium text-right">Amount</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium"><span className="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row._id} className="border-b border-border last:border-0">
                        <td className="py-2 pr-3">
                          <p className="font-medium">{row.title || 'Untitled'}</p>
                          <p className="text-xs text-muted-foreground capitalize">{row.category}{row.vendor ? ` · ${row.vendor}` : ''}</p>
                        </td>
                        <td className="py-2 pr-3">{chargedTo(row) || '—'}</td>
                        <td className="py-2 pr-3">{row.submittedBy?.name ?? '—'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{inr(row.amountPaise)}</td>
                        <td className="py-2 pr-3"><StatusBadge status={row.status} label={STATUS_LABEL[row.status] ?? row.status} /></td>
                        <td className="py-2 text-right"><Button size="sm" variant="outline" onClick={() => openDetail(row)}>View</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pages > 1 && (
              <div className="flex items-center justify-between pt-4">
                <Button variant="outline" size="sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</Button>
                <span className="text-sm text-muted-foreground">Page {page} of {pages}</span>
                <Button variant="outline" size="sm" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={!!selected} onOpenChange={(next) => !next && setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          {selected && (
            <>
              <DialogHeader><DialogTitle>{selected.title || 'Expense'}</DialogTitle></DialogHeader>
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center gap-3 text-muted-foreground">
                  <StatusBadge status={selected.status} label={STATUS_LABEL[selected.status] ?? selected.status} />
                  <span className="capitalize">{selected.category}</span>
                  {selected.vendor && <span>{selected.vendor}</span>}
                  {selected.invoiceNumber && <span>Invoice {selected.invoiceNumber}</span>}
                  {selected.expenseDate && <span>{formatDate(selected.expenseDate)}</span>}
                </div>
                {chargedTo(selected) && <p>Charged to <strong>{chargedTo(selected)}</strong></p>}
                <table className="w-full">
                  <thead>
                    <tr className="text-left text-muted-foreground border-b border-border">
                      <th className="py-1 font-medium">Item</th>
                      <th className="py-1 font-medium text-right">Qty</th>
                      <th className="py-1 font-medium text-right">Unit</th>
                      <th className="py-1 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.lineItems.map((line, i) => (
                      <tr key={line._id ?? i} className="border-b border-border last:border-0">
                        <td className="py-1">{line.description}</td>
                        <td className="py-1 text-right">{line.quantity}</td>
                        <td className="py-1 text-right tabular-nums">{inr(line.unitPaise)}</td>
                        <td className="py-1 text-right tabular-nums">{inr(line.amountPaise)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><td colSpan={3} className="pt-2 font-semibold">Total</td><td className="pt-2 text-right font-semibold tabular-nums">{inr(selected.amountPaise)}</td></tr>
                  </tfoot>
                </table>
                {selected.description && <p className="text-muted-foreground">{selected.description}</p>}
                {!!selected.receipts?.length && (
                  <p className="text-muted-foreground">{selected.receipts.length} invoice/receipt file(s) attached</p>
                )}
                {selected.rejectionReason && <p className="text-destructive">Rejected: {selected.rejectionReason}</p>}
                {selected.paymentReference && <p className="text-muted-foreground">Paid {formatDate(selected.paidAt)} (ref {selected.paymentReference})</p>}
                {!!selected.history?.length && (
                  <ul className="text-xs text-muted-foreground space-y-1 border-t border-border pt-3">
                    {selected.history.map((h, i) => (
                      <li key={i}>{formatDateTime(h.at)} — {h.action} by {h.by?.name ?? 'someone'}{h.reason ? `: ${h.reason}` : ''}</li>
                    ))}
                  </ul>
                )}
              </div>
              <DialogFooter className="gap-2 flex-wrap">
                {canRaise && isMine(selected) && selected.status === 'draft' && (
                  <>
                    <Button variant="outline" onClick={() => { setEditing(selected); setFormOpen(true); }}>Edit</Button>
                    <Button onClick={() => setConfirm({ kind: 'submit', expense: selected })}>Submit for approval</Button>
                  </>
                )}
                {isMine(selected) && (selected.status === 'draft' || selected.status === 'submitted') && (
                  <Button variant="outline" onClick={() => setConfirm({ kind: 'withdraw', expense: selected })}>Withdraw</Button>
                )}
                {canApprove && !isMine(selected) && selected.status === 'submitted' && (
                  <>
                    <Button variant="outline" onClick={() => setRejecting(selected)}>Reject</Button>
                    <Button onClick={() => setConfirm({ kind: 'approve', expense: selected })}>Approve</Button>
                  </>
                )}
                {canPay && !isMine(selected) && selected.status === 'approved' && (
                  <Button onClick={() => { setReference(''); setPaying(selected); }}>Record payment</Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ExpenseFormDialog open={formOpen} onOpenChange={setFormOpen} expense={editing} onSaved={() => { setSelected(null); load(); }} />

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(next) => !next && setConfirm(null)}
        title={confirm?.kind === 'submit' ? 'Submit for approval?' : confirm?.kind === 'withdraw' ? 'Withdraw this expense?' : 'Approve this expense?'}
        description={confirm ? `${confirm.expense.title || 'Expense'} — ${inr(confirm.expense.amountPaise)}` : undefined}
        destructive={confirm?.kind === 'withdraw'}
        confirmLabel={confirm?.kind === 'submit' ? 'Submit' : confirm?.kind === 'withdraw' ? 'Withdraw' : 'Approve'}
        onConfirm={confirmAction}
      />
      <ReasonDialog
        open={!!rejecting}
        onOpenChange={(next) => !next && setRejecting(null)}
        destructive
        title="Reject this expense"
        label="Why is it being rejected?"
        minLength={10}
        confirmLabel="Reject"
        onSubmit={(reason) => rejecting && run(() => expenseAPI.reject(rejecting._id, reason), 'Expense rejected')}
      />
      <Dialog open={!!paying} onOpenChange={(next) => !next && !savingPayment && setPaying(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle>Record payment</DialogTitle></DialogHeader>
          <div>
            <Label htmlFor="exp-ref">Payment reference (UTR / cheque number)</Label>
            <Input id="exp-ref" value={reference} maxLength={200} onChange={(e) => setReference(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPaying(null)} disabled={savingPayment}>Cancel</Button>
            <SubmitButton type="button" pending={savingPayment} disabled={!reference.trim()} onClick={recordPayment}>Record payment</SubmitButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
