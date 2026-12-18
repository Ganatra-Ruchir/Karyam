"use client";

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { SubmitButton } from '@/components/ui/submit-button';
import { ErrorState } from '@/components/ui/error-state';
import { Spinner } from '@/components/ui/spinner';
import { toast } from '@/components/ui/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import { formatDateTime } from '@/lib/format';
import payrollAPI, { apiErrorMessage, PayrollSettings } from '@/lib/api/payrollAPI';

/* Every amount is edited in rupees as text and sent as paise. */
type Gender = '' | 'male' | 'female';
interface PtSlabDraft { min: string; max: string; monthly: string; february: string; gender: Gender }
interface PtStateDraft { state: string; verified: boolean; note: string; slabs: PtSlabDraft[] }
interface TaxSlabDraft { upto: string; rate: string }
interface RegimeDraft {
  regime: 'old' | 'new';
  standardDeduction: string;
  rebateLimit: string;
  rebateMax: string;
  cessRate: string;
  slabs: TaxSlabDraft[];
}
interface Draft {
  pf: { enabled: boolean; employeeRate: string; employerRate: string; wageCeiling: string; capAtCeiling: boolean };
  esi: { enabled: boolean; employeeRate: string; employerRate: string; wageCeiling: string };
  overtime: { multiplier: string; basis: 'basic' | 'gross'; daysPerMonth: string; hoursPerDay: string };
  pt: { defaultState: string; states: PtStateDraft[] };
  tds: { defaultRegime: 'old' | 'new'; verified: boolean; regimes: RegimeDraft[] };
  settlement: { dayDivisor: string; gratuityMinYears: string; gratuityCeiling: string };
}

const rupees = (paise: number | null | undefined): string =>
  paise === null || paise === undefined ? '' : String(Math.round(paise) / 100);
const paise = (value: string): number => Math.round(Number(value) * 100);
const optionalPaise = (value: string): number | null => (value.trim() === '' ? null : paise(value));

function toDraft(s: PayrollSettings): Draft {
  return {
    pf: {
      enabled: s.pf.enabled, employeeRate: String(s.pf.employeeRate), employerRate: String(s.pf.employerRate),
      wageCeiling: rupees(s.pf.wageCeilingPaise), capAtCeiling: s.pf.capAtCeiling,
    },
    esi: {
      enabled: s.esi.enabled, employeeRate: String(s.esi.employeeRate), employerRate: String(s.esi.employerRate),
      wageCeiling: rupees(s.esi.wageCeilingPaise),
    },
    overtime: {
      multiplier: String(s.overtime.multiplier), basis: s.overtime.basis,
      daysPerMonth: String(s.overtime.daysPerMonth), hoursPerDay: String(s.overtime.hoursPerDay),
    },
    pt: {
      defaultState: s.pt.defaultState ?? '',
      states: s.pt.states.map((st) => ({
        state: st.state, verified: st.verified, note: st.note ?? '',
        slabs: st.slabs.map((sl) => ({
          min: rupees(sl.minPaise), max: rupees(sl.maxPaise), monthly: rupees(sl.monthlyPaise),
          february: rupees(sl.februaryPaise), gender: sl.gender ?? '',
        })),
      })),
    },
    tds: {
      defaultRegime: s.tds.defaultRegime, verified: s.tds.verified,
      regimes: s.tds.regimes.map((r) => ({
        regime: r.regime, standardDeduction: rupees(r.standardDeductionPaise), rebateLimit: rupees(r.rebateLimitPaise),
        rebateMax: rupees(r.rebateMaxPaise), cessRate: String(r.cessRate),
        slabs: r.slabs.map((sl) => ({ upto: rupees(sl.uptoPaise), rate: String(sl.rate) })),
      })),
    },
    settlement: {
      dayDivisor: String(s.settlement.dayDivisor), gratuityMinYears: String(s.settlement.gratuityMinYears),
      gratuityCeiling: rupees(s.settlement.gratuityCeilingPaise),
    },
  };
}

function toPayload(d: Draft): Partial<PayrollSettings> {
  return {
    pf: {
      enabled: d.pf.enabled, employeeRate: Number(d.pf.employeeRate), employerRate: Number(d.pf.employerRate),
      wageCeilingPaise: paise(d.pf.wageCeiling), capAtCeiling: d.pf.capAtCeiling,
    },
    esi: {
      enabled: d.esi.enabled, employeeRate: Number(d.esi.employeeRate), employerRate: Number(d.esi.employerRate),
      wageCeilingPaise: paise(d.esi.wageCeiling),
    },
    overtime: {
      multiplier: Number(d.overtime.multiplier), basis: d.overtime.basis,
      daysPerMonth: Number(d.overtime.daysPerMonth), hoursPerDay: Number(d.overtime.hoursPerDay),
    },
    pt: {
      defaultState: d.pt.defaultState.trim() || undefined,
      states: d.pt.states.map((st) => ({
        state: st.state.trim(), verified: st.verified, note: st.note.trim() || undefined,
        slabs: st.slabs.map((sl) => ({
          minPaise: paise(sl.min || '0'), maxPaise: optionalPaise(sl.max), monthlyPaise: paise(sl.monthly || '0'),
          ...(sl.february.trim() ? { februaryPaise: paise(sl.february) } : {}),
          ...(sl.gender ? { gender: sl.gender } : {}),
        })),
      })),
    },
    tds: {
      defaultRegime: d.tds.defaultRegime, verified: d.tds.verified,
      regimes: d.tds.regimes.map((r) => ({
        regime: r.regime, standardDeductionPaise: paise(r.standardDeduction || '0'), rebateLimitPaise: paise(r.rebateLimit || '0'),
        rebateMaxPaise: paise(r.rebateMax || '0'), cessRate: Number(r.cessRate),
        slabs: r.slabs.map((sl) => ({ uptoPaise: optionalPaise(sl.upto), rate: Number(sl.rate) })),
      })),
    },
    settlement: {
      dayDivisor: Number(d.settlement.dayDivisor), gratuityMinYears: Number(d.settlement.gratuityMinYears),
      gratuityCeilingPaise: paise(d.settlement.gratuityCeiling),
    },
  };
}

function Field({ id, label, value, onChange, disabled, suffix, placeholder }: {
  id: string; label: string; value: string; onChange: (v: string) => void; disabled: boolean; suffix?: string; placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}{suffix && <span className="text-muted-foreground"> ({suffix})</span>}</Label>
      <Input id={id} inputMode="decimal" value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function PayrollSettingsPanel() {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission('approve_payroll');
  const [settings, setSettings] = useState<PayrollSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await payrollAPI.getSettings();
      setSettings(data);
      setDraft(toDraft(data));
    } catch (error) {
      setLoadError(error);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (loadError) return <ErrorState error={loadError} fallback="Could not load payroll settings" onRetry={load} />;
  if (!draft || !settings) return <div className="flex justify-center py-10"><Spinner label="Loading payroll settings" /></div>;

  const disabled = !canEdit || saving;
  const update = (fn: (d: Draft) => void) => setDraft((prev) => {
    if (!prev) return prev;
    const next = structuredClone(prev);
    fn(next);
    return next;
  });

  const save = async () => {
    setSaving(true);
    try {
      const data = await payrollAPI.updateSettings(toPayload(draft));
      setSettings(data);
      setDraft(toDraft(data));
      toast({ title: 'Payroll settings saved', description: 'They apply to runs computed from now on.' });
    } catch (error) {
      toast({ title: 'Could not save payroll settings', description: apiErrorMessage(error, 'Please check the values and try again'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const unverifiedPt = draft.pt.states.filter((s) => !s.verified).map((s) => s.state || 'Unnamed state');

  return (
    <div className="space-y-4">
      {(!draft.tds.verified || unverifiedPt.length > 0) && (
        <Alert className="border-warning/50 [&>svg]:text-warning">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Verify before relying on these figures</AlertTitle>
          <AlertDescription>
            {!draft.tds.verified && <p>Income-tax slabs are the shipped defaults. Verify them with a CA for the year being paid, then mark them verified.</p>}
            {unverifiedPt.length > 0 && <p>Professional tax tables not yet verified: {unverifiedPt.join(', ')}.</p>}
          </AlertDescription>
        </Alert>
      )}
      {!canEdit && (
        <p className="text-sm text-muted-foreground">You can view these settings. Changing them needs the approve payroll permission.</p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Provident fund and ESI</CardTitle>
          <CardDescription>Rates are percentages; ceilings are monthly wages in rupees.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2">
                <Switch id="pf-enabled" checked={draft.pf.enabled} disabled={disabled} onCheckedChange={(v) => update((d) => { d.pf.enabled = v; })} />
                <Label htmlFor="pf-enabled">Deduct provident fund</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch id="pf-cap" checked={draft.pf.capAtCeiling} disabled={disabled} onCheckedChange={(v) => update((d) => { d.pf.capAtCeiling = v; })} />
                <Label htmlFor="pf-cap">Cap PF wages at the ceiling</Label>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field id="pf-ee" label="Team member share" suffix="%" value={draft.pf.employeeRate} disabled={disabled} onChange={(v) => update((d) => { d.pf.employeeRate = v; })} />
              <Field id="pf-er" label="Employer share" suffix="%" value={draft.pf.employerRate} disabled={disabled} onChange={(v) => update((d) => { d.pf.employerRate = v; })} />
              <Field id="pf-ceiling" label="Wage ceiling" suffix="₹" value={draft.pf.wageCeiling} disabled={disabled} onChange={(v) => update((d) => { d.pf.wageCeiling = v; })} />
            </div>
          </div>
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex items-center gap-2">
              <Switch id="esi-enabled" checked={draft.esi.enabled} disabled={disabled} onCheckedChange={(v) => update((d) => { d.esi.enabled = v; })} />
              <Label htmlFor="esi-enabled">Deduct ESI while gross is within the ceiling</Label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Field id="esi-ee" label="Team member share" suffix="%" value={draft.esi.employeeRate} disabled={disabled} onChange={(v) => update((d) => { d.esi.employeeRate = v; })} />
              <Field id="esi-er" label="Employer share" suffix="%" value={draft.esi.employerRate} disabled={disabled} onChange={(v) => update((d) => { d.esi.employerRate = v; })} />
              <Field id="esi-ceiling" label="Gross ceiling" suffix="₹" value={draft.esi.wageCeiling} disabled={disabled} onChange={(v) => update((d) => { d.esi.wageCeiling = v; })} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Overtime</CardTitle>
          <CardDescription>Hourly rate = monthly basis ÷ days ÷ hours, paid at the multiplier.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <Field id="ot-mult" label="Multiplier" suffix="×" value={draft.overtime.multiplier} disabled={disabled} onChange={(v) => update((d) => { d.overtime.multiplier = v; })} />
          <div className="space-y-1.5">
            <Label>Basis</Label>
            <Select value={draft.overtime.basis} disabled={disabled} onValueChange={(v) => update((d) => { d.overtime.basis = v as 'basic' | 'gross'; })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="basic">Basic</SelectItem>
                <SelectItem value="gross">Gross</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Field id="ot-days" label="Days per month" value={draft.overtime.daysPerMonth} disabled={disabled} onChange={(v) => update((d) => { d.overtime.daysPerMonth = v; })} />
          <Field id="ot-hours" label="Hours per day" value={draft.overtime.hoursPerDay} disabled={disabled} onChange={(v) => update((d) => { d.overtime.hoursPerDay = v; })} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Professional tax</CardTitle>
          <CardDescription>
            Monthly slabs by state, on earned gross. Leave &quot;up to&quot; blank for the top slab; set a February amount where the state levies one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="max-w-xs">
            <Field id="pt-default" label="Default state" placeholder="Used when a team member has none" value={draft.pt.defaultState} disabled={disabled} onChange={(v) => update((d) => { d.pt.defaultState = v; })} />
          </div>
          {draft.pt.states.map((st, si) => (
            <div key={si} className="rounded-lg border border-border p-4 space-y-3">
              <div className="flex flex-wrap items-end gap-4">
                <div className="flex-1 min-w-[180px]">
                  <Field id={`pt-${si}-state`} label="State" value={st.state} disabled={disabled} onChange={(v) => update((d) => { d.pt.states[si].state = v; })} />
                </div>
                <div className="flex items-center gap-2 pb-2">
                  <Switch id={`pt-${si}-verified`} checked={st.verified} disabled={disabled} onCheckedChange={(v) => update((d) => { d.pt.states[si].verified = v; })} />
                  <Label htmlFor={`pt-${si}-verified`}>Verified for this year</Label>
                </div>
                {canEdit && (
                  <Button variant="ghost" size="sm" disabled={saving} onClick={() => update((d) => { d.pt.states.splice(si, 1); })}>
                    <Trash2 className="h-4 w-4 mr-1" /> Remove state
                  </Button>
                )}
              </div>
              {st.note && <p className="text-xs text-muted-foreground">{st.note}</p>}
              <div className="space-y-2">
                {st.slabs.map((sl, li) => (
                  <div key={li} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                    <Field id={`pt-${si}-${li}-min`} label="From" suffix="₹" value={sl.min} disabled={disabled} onChange={(v) => update((d) => { d.pt.states[si].slabs[li].min = v; })} />
                    <Field id={`pt-${si}-${li}-max`} label="Up to" suffix="₹" placeholder="No limit" value={sl.max} disabled={disabled} onChange={(v) => update((d) => { d.pt.states[si].slabs[li].max = v; })} />
                    <Field id={`pt-${si}-${li}-monthly`} label="Monthly" suffix="₹" value={sl.monthly} disabled={disabled} onChange={(v) => update((d) => { d.pt.states[si].slabs[li].monthly = v; })} />
                    <Field id={`pt-${si}-${li}-feb`} label="February" suffix="₹" placeholder="Same" value={sl.february} disabled={disabled} onChange={(v) => update((d) => { d.pt.states[si].slabs[li].february = v; })} />
                    <div className="space-y-1.5">
                      <Label>Applies to</Label>
                      <Select value={sl.gender || 'all'} disabled={disabled} onValueChange={(v) => update((d) => { d.pt.states[si].slabs[li].gender = (v === 'all' ? '' : v) as Gender; })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">Everyone</SelectItem>
                          <SelectItem value="male">Men</SelectItem>
                          <SelectItem value="female">Women</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {canEdit && (
                      <Button variant="ghost" size="sm" disabled={saving} aria-label="Remove slab" onClick={() => update((d) => { d.pt.states[si].slabs.splice(li, 1); })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {canEdit && (
                <Button variant="outline" size="sm" disabled={saving} onClick={() => update((d) => { d.pt.states[si].slabs.push({ min: '', max: '', monthly: '', february: '', gender: '' }); })}>
                  <Plus className="h-4 w-4 mr-1" /> Add slab
                </Button>
              )}
            </div>
          ))}
          {canEdit && (
            <Button variant="outline" size="sm" disabled={saving} onClick={() => update((d) => { d.pt.states.push({ state: '', verified: false, note: '', slabs: [] }); })}>
              <Plus className="h-4 w-4 mr-1" /> Add state
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Income tax (TDS)</CardTitle>
          <CardDescription>
            Monthly TDS is the projected annual tax under the team member&apos;s regime, less tax already deducted, spread over the months left in the financial year.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap items-end gap-6">
            <div className="space-y-1.5 w-48">
              <Label>Default regime</Label>
              <Select value={draft.tds.defaultRegime} disabled={disabled} onValueChange={(v) => update((d) => { d.tds.defaultRegime = v as 'old' | 'new'; })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New regime</SelectItem>
                  <SelectItem value="old">Old regime</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2 pb-2">
              <Switch id="tds-verified" checked={draft.tds.verified} disabled={disabled} onCheckedChange={(v) => update((d) => { d.tds.verified = v; })} />
              <Label htmlFor="tds-verified">Slabs verified with a CA for this year</Label>
            </div>
          </div>
          {draft.tds.regimes.map((r, ri) => (
            <div key={r.regime} className="rounded-lg border border-border p-4 space-y-3">
              <p className="font-medium capitalize">{r.regime} regime</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <Field id={`tds-${ri}-sd`} label="Standard deduction" suffix="₹" value={r.standardDeduction} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].standardDeduction = v; })} />
                <Field id={`tds-${ri}-rl`} label="87A rebate up to income" suffix="₹" value={r.rebateLimit} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].rebateLimit = v; })} />
                <Field id={`tds-${ri}-rm`} label="Maximum rebate" suffix="₹" value={r.rebateMax} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].rebateMax = v; })} />
                <Field id={`tds-${ri}-cess`} label="Cess" suffix="%" value={r.cessRate} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].cessRate = v; })} />
              </div>
              <div className="space-y-2">
                {r.slabs.map((sl, li) => (
                  <div key={li} className="grid grid-cols-3 gap-2 items-end max-w-xl">
                    <Field id={`tds-${ri}-${li}-upto`} label="Income up to" suffix="₹" placeholder="No limit" value={sl.upto} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].slabs[li].upto = v; })} />
                    <Field id={`tds-${ri}-${li}-rate`} label="Rate" suffix="%" value={sl.rate} disabled={disabled} onChange={(v) => update((d) => { d.tds.regimes[ri].slabs[li].rate = v; })} />
                    {canEdit && (
                      <Button variant="ghost" size="sm" disabled={saving} aria-label="Remove slab" onClick={() => update((d) => { d.tds.regimes[ri].slabs.splice(li, 1); })}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {canEdit && (
                <Button variant="outline" size="sm" disabled={saving} onClick={() => update((d) => { d.tds.regimes[ri].slabs.push({ upto: '', rate: '' }); })}>
                  <Plus className="h-4 w-4 mr-1" /> Add slab
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Full and final settlement</CardTitle>
          <CardDescription>Used for leave encashment, notice recovery and gratuity.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field id="st-div" label="Day divisor" value={draft.settlement.dayDivisor} disabled={disabled} onChange={(v) => update((d) => { d.settlement.dayDivisor = v; })} />
          <Field id="st-years" label="Gratuity after (years)" value={draft.settlement.gratuityMinYears} disabled={disabled} onChange={(v) => update((d) => { d.settlement.gratuityMinYears = v; })} />
          <Field id="st-ceiling" label="Gratuity ceiling" suffix="₹" value={draft.settlement.gratuityCeiling} disabled={disabled} onChange={(v) => update((d) => { d.settlement.gratuityCeiling = v; })} />
        </CardContent>
      </Card>

      <div className="flex items-center justify-between gap-4">
        <p className="text-xs text-muted-foreground">
          {settings.updatedAt ? `Last changed ${formatDateTime(settings.updatedAt)}` : 'Shipped defaults'}
        </p>
        {canEdit && (
          <div className="flex gap-2">
            <Button variant="outline" disabled={saving} onClick={() => setDraft(toDraft(settings))}>Discard changes</Button>
            <SubmitButton type="button" pending={saving} onClick={save}>Save settings</SubmitButton>
          </div>
        )}
      </div>
    </div>
  );
}

export default PayrollSettingsPanel;
