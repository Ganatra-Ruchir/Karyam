"use client";

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { SubmitButton } from '@/components/ui/submit-button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from '@/components/ui/use-toast';
import payrollAPI, { apiErrorMessage, monthLabel, PayrollRun, PayrollRunType } from '@/lib/api/payrollAPI';
import { ReasonField, reasonOk } from './shared';

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

export function NewRunDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (run: PayrollRun) => void;
}) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [type, setType] = useState<PayrollRunType>('regular');
  const [parentRun, setParentRun] = useState('');
  const [reason, setReason] = useState('');
  const [parents, setParents] = useState<PayrollRun[]>([]);
  const [loadingParents, setLoadingParents] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setType('regular');
    setParentRun('');
    setReason('');
  }, [open]);

  useEffect(() => {
    if (!open || type !== 'adjustment') return;
    let cancelled = false;
    setLoadingParents(true);
    setParentRun('');
    payrollAPI.listRuns({ year, status: 'approved,paid', limit: 100 })
      .then((page) => {
        if (!cancelled) setParents(page.data.filter((r) => r.month === month));
      })
      .catch((error) => {
        if (!cancelled) toast({ title: 'Could not load payroll runs', description: apiErrorMessage(error, 'Please try again'), variant: 'destructive' });
      })
      .finally(() => { if (!cancelled) setLoadingParents(false); });
    return () => { cancelled = true; };
  }, [open, type, year, month]);

  const years = [now.getFullYear() + 1, now.getFullYear(), now.getFullYear() - 1, now.getFullYear() - 2];
  const valid = type === 'regular' || (!!parentRun && reasonOk(reason));

  const submit = async () => {
    setSaving(true);
    try {
      const run = await payrollAPI.createRun(
        type === 'regular' ? { year, month, type } : { year, month, type, parentRun, reason: reason.trim() },
      );
      toast({ title: `Payroll run created for ${monthLabel(month, year)}` });
      onCreated(run);
      onOpenChange(false);
    } catch (error) {
      toast({ title: 'Could not create the run', description: apiErrorMessage(error, 'Please try again'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New payroll run</DialogTitle>
          <DialogDescription>
            A regular run pays a month. An adjustment run corrects an approved or paid month with manual lines.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Month</Label>
              <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTHS.map((m) => <SelectItem key={m} value={String(m)}>{monthLabel(m)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Year</Label>
              <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {years.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as PayrollRunType)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="regular">Regular</SelectItem>
                <SelectItem value="adjustment">Adjustment</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {type === 'adjustment' && (
            <>
              <div className="space-y-1.5">
                <Label>Run being corrected</Label>
                <Select value={parentRun} onValueChange={setParentRun} disabled={loadingParents || parents.length === 0}>
                  <SelectTrigger>
                    <SelectValue placeholder={loadingParents ? 'Loading…' : parents.length ? 'Choose a run' : 'No approved or paid run for this month'} />
                  </SelectTrigger>
                  <SelectContent>
                    {parents.map((r) => (
                      <SelectItem key={r._id} value={r._id}>
                        {monthLabel(r.month, r.year)} · {r.type === 'adjustment' ? 'Adjustment' : 'Regular'} · {r.status}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <ReasonField id="new-run-reason" value={reason} onChange={setReason} disabled={saving} placeholder="What is being corrected and why" />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <SubmitButton type="button" onClick={submit} pending={saving} disabled={!valid}>
            Create run
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
