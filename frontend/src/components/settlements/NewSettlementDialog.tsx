"use client";

import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SubmitButton } from '@/components/ui/submit-button';
import { toast } from '@/components/ui/use-toast';
import { formatDate } from '@/lib/format';
import settlementAPI, { type SeparationOption, type SettlementPreview } from '@/lib/api/settlementAPI';
import SettlementBreakdown from './SettlementBreakdown';

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const rupees = (v: string): number | undefined => {
  if (!v.trim()) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const nameOf = (s: SeparationOption) =>
  [s.teamMember?.firstName, s.teamMember?.lastName].filter(Boolean).join(' ') || s.teamMember?.teamMemberId || 'Team member';

export default function NewSettlementDialog({ open, onOpenChange, existingSeparations, onCreated }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Separation ids that already have a live settlement. */
  existingSeparations: Set<string>;
  onCreated: () => void;
}) {
  const [separations, setSeparations] = useState<SeparationOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [separation, setSeparation] = useState('');
  const [bonus, setBonus] = useState('');
  const [otherPayments, setOtherPayments] = useState('');
  const [deductions, setDeductions] = useState('');
  const [waive, setWaive] = useState(false);
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<SettlementPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setLoading(true);
    settlementAPI.settleableSeparations()
      .then((rows) => setSeparations(rows.filter((s) => !existingSeparations.has(s._id))))
      .catch((error) => toast({ title: 'Could not load separations', description: errorMessage(error, ''), variant: 'destructive' }))
      .finally(() => setLoading(false));
  }, [open, existingSeparations]);

  const input = () => ({
    separation,
    bonus: rupees(bonus),
    otherPayments: rupees(otherPayments),
    deductions: rupees(deductions),
    waiveNoticeRecovery: waive,
    notes: notes.trim() || undefined,
  });

  // Any change to the inputs invalidates the preview that was shown.
  useEffect(() => { setPreview(null); }, [separation, bonus, otherPayments, deductions, waive]);

  const runPreview = async () => {
    if (!separation) return;
    setPreviewing(true);
    try {
      setPreview(await settlementAPI.preview(input()));
    } catch (error) {
      toast({ title: 'Could not compute the settlement', description: errorMessage(error, ''), variant: 'destructive' });
    } finally {
      setPreviewing(false);
    }
  };

  const create = async () => {
    setSaving(true);
    try {
      await settlementAPI.create(input());
      toast({ title: 'Settlement prepared', description: 'It now needs approval by someone else.' });
      onOpenChange(false);
      onCreated();
    } catch (error) {
      toast({ title: 'Could not create the settlement', description: errorMessage(error, ''), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const amount = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={0} step="0.01" inputMode="decimal" value={value} onChange={(e) => set(e.target.value)} placeholder="0" />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>New full and final settlement</DialogTitle>
          <DialogDescription>
            Salary, leave encashment, gratuity and notice recovery are computed from the separation and salary structure.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>Separation</Label>
            <Select value={separation} onValueChange={setSeparation} disabled={loading}>
              <SelectTrigger>
                <SelectValue placeholder={loading ? 'Loading…' : separations.length ? 'Choose an approved separation' : 'No approved separations without a settlement'} />
              </SelectTrigger>
              <SelectContent>
                {separations.map((s) => (
                  <SelectItem key={s._id} value={s._id}>
                    {nameOf(s)} — last day {formatDate(s.lastWorkingDate)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {amount('ffs-bonus', 'Bonus (₹)', bonus, setBonus)}
            {amount('ffs-other', 'Other payments (₹)', otherPayments, setOtherPayments)}
            {amount('ffs-deductions', 'Other deductions (₹)', deductions, setDeductions)}
          </div>
          <div className="flex items-center gap-2">
            <Switch id="ffs-waive" checked={waive} onCheckedChange={setWaive} />
            <Label htmlFor="ffs-waive">Waive notice period recovery</Label>
          </div>
          <div>
            <Label htmlFor="ffs-notes">Notes</Label>
            <Textarea id="ffs-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          {preview && (
            <div className="border border-border rounded-md p-4">
              <SettlementBreakdown amounts={preview.amounts} breakdown={preview.breakdown} warnings={preview.warnings} />
            </div>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <SubmitButton type="button" variant="outline" pending={previewing} disabled={!separation || saving} onClick={runPreview}>
            Preview
          </SubmitButton>
          <SubmitButton type="button" pending={saving} disabled={!preview || previewing} onClick={create}>
            Create settlement
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
