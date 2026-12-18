"use client";

import { useEffect, useState } from 'react';
import { AlertTriangle, Download, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SubmitButton } from '@/components/ui/submit-button';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/use-toast';
import { formatDateTime } from '@/lib/format';
import payrollAPI, {
  apiErrorMessage, inr, monthLabel, OVERRIDE_CODES, PayrollRun, Payslip, PayslipLine, rupeesToPaise,
} from '@/lib/api/payrollAPI';
import { parseRupees, ReasonField, reasonOk, ReleaseBadge, userName } from './shared';

type EditResult = { payslip: Payslip; run: PayrollRun };

function LineTable({ title, lines, overridden, emptyText }: {
  title: string;
  lines: PayslipLine[];
  overridden: Set<string>;
  emptyText: string;
}) {
  return (
    <div>
      <p className="text-sm font-medium mb-2">{title}</p>
      {lines.length === 0 ? (
        <p className="text-xs text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="divide-y divide-border rounded-md border border-border">
          {lines.map((line) => (
            <div key={line.code} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0">
                {line.label}
                {overridden.has(line.code) && <Badge variant="warning" size="sm" className="ml-2">Overridden</Badge>}
              </span>
              <span className="tabular-nums">{inr(line.amountPaise)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PayslipDialog({
  payslip,
  run,
  canEdit,
  onOpenChange,
  onChanged,
}: {
  payslip: Payslip | null;
  run: PayrollRun;
  canEdit: boolean;
  onOpenChange: (open: boolean) => void;
  onChanged: (result: EditResult) => void;
}) {
  const confirm = useConfirm();
  const [downloading, setDownloading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Override form
  const [code, setCode] = useState(OVERRIDE_CODES[0].code);
  const [overrideAmount, setOverrideAmount] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  // Adjustment form
  const [kind, setKind] = useState<'earning' | 'deduction'>('earning');
  const [adjLabel, setAdjLabel] = useState('');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjReason, setAdjReason] = useState('');
  // Payable days form
  const [days, setDays] = useState('');
  const [daysReason, setDaysReason] = useState('');

  useEffect(() => {
    setOverrideAmount(''); setOverrideReason('');
    setAdjLabel(''); setAdjAmount(''); setAdjReason('');
    setDays(''); setDaysReason('');
  }, [payslip?._id]);

  if (!payslip) return null;

  const isAdjustmentRun = run.type === 'adjustment';
  const overridden = new Set((payslip.overrides ?? []).map((o) => o.code));
  const att = payslip.attendance;

  /** For confirm dialogs: run the edit, surfacing the server's message inside the dialog. */
  const edit = (action: () => Promise<EditResult>) => async () => {
    try {
      onChanged(await action());
    } catch (error) {
      throw new Error(apiErrorMessage(error, 'Could not change the payslip'));
    }
  };

  const apply = async (action: () => Promise<EditResult>, success: string, reset: () => void) => {
    setBusy(true);
    try {
      const result = await action();
      onChanged(result);
      reset();
      toast({ title: success });
    } catch (error) {
      toast({ title: 'Could not change the payslip', description: apiErrorMessage(error, 'Please try again'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const overridePaise = parseRupees(overrideAmount);
  const adjustmentPaise = parseRupees(adjAmount);
  const daysValue = days.trim() === '' ? null : Number(days);
  const daysValid = daysValue !== null && Number.isFinite(daysValue) && daysValue >= 0
    && daysValue <= (att?.calendarDays ?? 31) && Math.round(daysValue * 2) === daysValue * 2;

  const download = async () => {
    setDownloading(true);
    try {
      await payrollAPI.downloadPayslipPdf(payslip);
    } catch (error) {
      toast({ title: 'Download failed', description: apiErrorMessage(error, 'Could not download the payslip'), variant: 'destructive' });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Dialog open={!!payslip} onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 flex-wrap">
            {payslip.member?.name}
            {payslip.member?.teamMemberId && <Badge variant="outline">{payslip.member.teamMemberId}</Badge>}
            <ReleaseBadge status={payslip.releaseStatus} />
          </DialogTitle>
          <DialogDescription>
            {monthLabel(payslip.month, payslip.year)}{isAdjustmentRun ? ' · adjustment' : ''}
            {payslip.member?.department ? ` · ${payslip.member.department}` : ''}
            {payslip.member?.position ? ` · ${payslip.member.position}` : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          {!isAdjustmentRun && att && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">Payable days</p>
                <p className="font-semibold">
                  {payslip.payableDaysOverride ? payslip.payableDaysOverride.value : att.payableDays} of {att.calendarDays}
                </p>
                {payslip.payableDaysOverride && <p className="text-xs text-muted-foreground">Attendance said {att.payableDays}</p>}
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">Loss of pay days</p>
                <p className="font-semibold">{att.lopDays}</p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">Overtime</p>
                <p className="font-semibold">{att.overtimeHours} h</p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-xs text-muted-foreground">Attendance</p>
                <p className="font-semibold">
                  {att.source === 'fallback' ? 'Unavailable' : att.isFinal ? 'Final' : 'Not final'}
                </p>
              </div>
            </div>
          )}

          {payslip.warnings?.length > 0 && (
            <div className="rounded-md border border-warning/50 bg-warning/5 p-3 text-sm space-y-1">
              {payslip.warnings.map((w, i) => (
                <p key={i} className="flex items-start gap-2"><AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" />{w}</p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <LineTable title="Earnings" lines={payslip.earnings ?? []} overridden={overridden} emptyText="No earnings" />
            <LineTable title="Deductions" lines={payslip.deductions ?? []} overridden={overridden} emptyText="No deductions" />
          </div>
          <div className="grid grid-cols-3 gap-3 text-sm">
            <div><p className="text-xs text-muted-foreground">Gross</p><p className="font-semibold tabular-nums">{inr(payslip.grossPaise)}</p></div>
            <div><p className="text-xs text-muted-foreground">Deductions</p><p className="font-semibold tabular-nums">{inr(payslip.totalDeductionsPaise)}</p></div>
            <div><p className="text-xs text-muted-foreground">Net pay</p><p className={`font-semibold tabular-nums ${payslip.netPaise < 0 ? 'text-destructive' : ''}`}>{inr(payslip.netPaise)}</p></div>
          </div>
          {(payslip.employerContributions?.length ?? 0) > 0 && (
            <LineTable title="Employer contributions (not part of net pay)" lines={payslip.employerContributions} overridden={overridden} emptyText="" />
          )}

          {(payslip.overrides?.length > 0 || payslip.adjustments?.length > 0 || payslip.payableDaysOverride) && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Manual changes</p>
              <div className="divide-y divide-border rounded-md border border-border text-sm">
                {payslip.payableDaysOverride && (
                  <div className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p>Payable days set to {payslip.payableDaysOverride.value}</p>
                      <p className="text-xs text-muted-foreground">
                        {payslip.payableDaysOverride.reason} — {userName(payslip.payableDaysOverride.by) || 'someone'}, {formatDateTime(payslip.payableDaysOverride.at)}
                      </p>
                    </div>
                    {canEdit && (
                      <Button variant="ghost" size="sm" disabled={busy} aria-label="Clear payable days override"
                        onClick={() => confirm({
                          title: 'Use attendance for payable days again?',
                          confirmLabel: 'Clear override',
                          onConfirm: edit(() => payrollAPI.setPayableDays(payslip._id, null, '')),
                        })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                )}
                {(payslip.overrides ?? []).map((o) => (
                  <div key={o.code} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p>{o.label ?? o.code}: {o.previousPaise !== undefined ? `${inr(o.previousPaise)} → ` : ''}{inr(o.amountPaise)}</p>
                      <p className="text-xs text-muted-foreground">{o.reason} — {userName(o.by) || 'someone'}, {formatDateTime(o.at)}</p>
                    </div>
                    {canEdit && (
                      <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove ${o.label ?? o.code} override`}
                        onClick={() => confirm({
                          title: `Remove the ${o.label ?? o.code} override?`,
                          description: 'The computed figure is used again.',
                          confirmLabel: 'Remove override',
                          destructive: true,
                          onConfirm: edit(() => payrollAPI.removeOverride(payslip._id, o.code)),
                        })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
                {(payslip.adjustments ?? []).map((a) => (
                  <div key={a._id} className="flex items-start justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p>{a.kind === 'earning' ? 'Earning' : 'Deduction'}: {a.label} — {inr(a.amountPaise)}</p>
                      <p className="text-xs text-muted-foreground">{a.reason} — {userName(a.by) || 'someone'}, {formatDateTime(a.at)}</p>
                    </div>
                    {canEdit && (
                      <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove adjustment ${a.label}`}
                        onClick={() => confirm({
                          title: `Remove the "${a.label}" line?`,
                          confirmLabel: 'Remove line',
                          destructive: true,
                          onConfirm: edit(() => payrollAPI.removeAdjustment(payslip._id, a._id)),
                        })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {canEdit && (
            <div className="border-t border-border pt-4">
              <p className="text-sm font-medium mb-3">Change this payslip</p>
              <Tabs defaultValue="adjustment">
                <TabsList className="flex-wrap h-auto">
                  <TabsTrigger value="adjustment">Add a line</TabsTrigger>
                  {!isAdjustmentRun && <TabsTrigger value="override">Override a figure</TabsTrigger>}
                  {!isAdjustmentRun && <TabsTrigger value="days">Payable days</TabsTrigger>}
                </TabsList>

                <TabsContent value="adjustment" className="space-y-3 pt-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="space-y-1.5">
                      <Label>Type</Label>
                      <Select value={kind} onValueChange={(v) => setKind(v as 'earning' | 'deduction')}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="earning">Earning (e.g. arrears, bonus)</SelectItem>
                          <SelectItem value="deduction">Deduction (e.g. recovery)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="adj-label">Label</Label>
                      <Input id="adj-label" value={adjLabel} maxLength={120} onChange={(e) => setAdjLabel(e.target.value)} disabled={busy} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="adj-amount">Amount (₹)</Label>
                      <Input id="adj-amount" inputMode="decimal" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} disabled={busy} />
                    </div>
                  </div>
                  <ReasonField id="adj-reason" value={adjReason} onChange={setAdjReason} disabled={busy} />
                  <SubmitButton
                    type="button"
                    pending={busy}
                    disabled={!adjLabel.trim() || !adjustmentPaise || !reasonOk(adjReason)}
                    onClick={() => apply(
                      () => payrollAPI.addAdjustment(payslip._id, { kind, label: adjLabel.trim(), amountPaise: rupeesToPaise(adjAmount), reason: adjReason.trim() }),
                      'Line added',
                      () => { setAdjLabel(''); setAdjAmount(''); setAdjReason(''); },
                    )}
                  >
                    Add line
                  </SubmitButton>
                </TabsContent>

                {!isAdjustmentRun && (
                  <TabsContent value="override" className="space-y-3 pt-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <Label>Figure</Label>
                        <Select value={code} onValueChange={setCode}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {OVERRIDE_CODES.map((c) => <SelectItem key={c.code} value={c.code}>{c.label}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="ovr-amount">New amount (₹)</Label>
                        <Input id="ovr-amount" inputMode="decimal" value={overrideAmount} onChange={(e) => setOverrideAmount(e.target.value)} disabled={busy} />
                      </div>
                    </div>
                    <ReasonField id="ovr-reason" value={overrideReason} onChange={setOverrideReason} disabled={busy} />
                    <SubmitButton
                      type="button"
                      pending={busy}
                      disabled={overridePaise === null || !reasonOk(overrideReason)}
                      onClick={() => apply(
                        () => payrollAPI.setOverride(payslip._id, { code, amountPaise: rupeesToPaise(overrideAmount), reason: overrideReason.trim() }),
                        'Figure overridden',
                        () => { setOverrideAmount(''); setOverrideReason(''); },
                      )}
                    >
                      Save override
                    </SubmitButton>
                  </TabsContent>
                )}

                {!isAdjustmentRun && (
                  <TabsContent value="days" className="space-y-3 pt-3">
                    <div className="max-w-xs space-y-1.5">
                      <Label htmlFor="pd-value">Payable days (steps of 0.5, up to {att?.calendarDays ?? 31})</Label>
                      <Input id="pd-value" inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} disabled={busy} />
                    </div>
                    <ReasonField id="pd-reason" value={daysReason} onChange={setDaysReason} disabled={busy} />
                    <SubmitButton
                      type="button"
                      pending={busy}
                      disabled={!daysValid || !reasonOk(daysReason)}
                      onClick={() => apply(
                        () => payrollAPI.setPayableDays(payslip._id, daysValue, daysReason.trim()),
                        'Payable days changed',
                        () => { setDays(''); setDaysReason(''); },
                      )}
                    >
                      Save payable days
                    </SubmitButton>
                  </TabsContent>
                )}
              </Tabs>
              <p className="text-xs text-muted-foreground mt-3">
                Every change moves the run to a new revision; it has to be reviewed again before approval.
              </p>
            </div>
          )}

          <div className="flex justify-end">
            <SubmitButton type="button" variant="outline" pending={downloading} onClick={download}>
              <Download className="h-4 w-4 mr-2" /> Download PDF
            </SubmitButton>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default PayslipDialog;
