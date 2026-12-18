"use client";

import { useRouter } from 'next/navigation';
import { useRef, useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import {
  Plus, X, ArrowLeft, Save, AlertTriangle, Flame,
  ShieldAlert, CheckCircle2, ArrowRight, Copy, Users, HelpCircle,
  CalendarClock,
} from 'lucide-react';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import api from '@/lib/api/client';

// Inline help tooltip helper
const Tip = ({ text }: { text: string }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="inline-flex items-center cursor-help">
        <HelpCircle className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground transition-colors" />
      </span>
    </TooltipTrigger>
    <TooltipContent>{text}</TooltipContent>
  </Tooltip>
);

export interface LeaveType {
  type: string;
  displayName: string;
  totalDays: number;
  /** No annual ceiling. Balance checks skip the category entirely. */
  unlimited: boolean;
  accrualType: 'annual' | 'monthly';
  carryForwardLimit: number;
  encashmentAllowed: boolean;
  maxEncashmentDays: number;
  requiresApproval: boolean;
  maxConsecutiveDays: number;
  documentRequired: boolean;
  priorityLevel: 'normal' | 'urgent' | 'critical' | 'sos';
  sandwichRuleApplies: boolean;
  extendedSandwichRuleApplies: boolean;
}

export interface ApprovalLevel {
  label: string;
  role: string;
}

export interface AnnualLeavePool {
  enabled: boolean;
  totalDays: number;
  categories: string[];
  /** What days beyond the allowance count as. */
  overflowLeaveType: 'paid' | 'unpaid';
}

export interface PolicyForm {
  department: string;
  isDefault: boolean;
  validFrom: string;
  validTo: string;
  leaveTypes: LeaveType[];
  approvalLevels: ApprovalLevel[];
  /** One shared allowance across several categories. Off keeps per-category totals. */
  annualLeavePool?: AnnualLeavePool;
}

export const emptyLeaveType = (): LeaveType => ({
  type: '',
  displayName: '',
  totalDays: 0,
  unlimited: false,
  accrualType: 'annual',
  carryForwardLimit: 0,
  encashmentAllowed: false,
  maxEncashmentDays: 0,
  requiresApproval: true,
  maxConsecutiveDays: 0,
  documentRequired: false,
  priorityLevel: 'normal',
  sandwichRuleApplies: false,
  extendedSandwichRuleApplies: false,
});

const PRIORITY_OPTIONS = [
  { value: 'normal',   label: 'Normal',   icon: CheckCircle2,  color: 'text-muted-foreground', border: 'border-l-border',       badge: 'bg-muted text-muted-foreground' },
  { value: 'urgent',   label: 'Urgent',   icon: AlertTriangle, color: 'text-warning',        border: 'border-l-warning',      badge: 'bg-warning-subtle text-warning' },
  { value: 'critical', label: 'Critical', icon: Flame,         color: 'text-orange-600 dark:text-orange-400', border: 'border-l-orange-400', badge: 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300' },
  { value: 'sos',      label: 'SOS',      icon: ShieldAlert,   color: 'text-error',           border: 'border-l-error',        badge: 'bg-error-subtle text-error' },
];

/** The catalogue entry a policy author picks from, as served by the API. */
interface LeaveCategoryOption {
  key: string;
  label: string;
  defaultDays: number;
  unlimited?: boolean;
  requiresApproval?: boolean;
  documentRequired?: boolean;
  priorityLevel?: LeaveType['priorityLevel'];
}

/** Sentinel for "not in the catalogue" — a policy may still name its own type. */
const CUSTOM_TYPE = '__custom';

const STEPS = ['Policy Details', 'Absence Types', 'Review'];

interface Props {
  title: string;
  subtitle?: string;
  form: PolicyForm;
  setForm: (f: PolicyForm) => void;
  saving: boolean;
  onSave: () => void;
  saveLabel: string;
  errors?: Record<string, string>;
}

export default function LeavePolicyForm({ title, subtitle, form, setForm, saving, onSave, saveLabel, errors: externalErrors }: Props) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Approval steps are chain positions the server validates against a closed
  // list, NOT RBAC roles. Offering /roles here produced steps that were rejected
  // on save, so the options come from the same catalogue the server checks.
  const [approvalRoles, setApprovalRoles] = useState<{ value: string; label: string }[]>([]);
  // Categories come from the server catalogue rather than being retyped here, so
  // Grace, Critical and SOS are offered wherever a policy is written.
  const [categories, setCategories] = useState<LeaveCategoryOption[]>([]);
  // Rows the author explicitly switched to a name of their own.
  const [customRows, setCustomRows] = useState<Set<number>>(new Set());
  const nameRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    api.get('/leave-policies/options')
      .then(r => {
        const list = r.data?.data?.approvalRoles;
        if (Array.isArray(list)) setApprovalRoles(list);
        const cats = r.data?.data?.categories;
        if (Array.isArray(cats)) setCategories(cats);
      })
      .catch(() => { /* selector renders its own empty note below */ });
  }, []);

  /**
   * Drops pooled categories that no longer exist or have become unlimited.
   *
   * The server refuses a pool naming either, so letting the form hold one would
   * turn renaming a category into an unexplained save failure.
   */
  const prunePool = (types: LeaveType[]) => {
    const current = form.annualLeavePool;
    if (!current) return current;
    const eligible = new Set(types.filter(lt => lt.type.trim() && !lt.unlimited).map(lt => lt.type));
    return { ...current, categories: current.categories.filter(c => eligible.has(c)) };
  };

  const pool = form.annualLeavePool ?? { enabled: false, totalDays: 12, categories: [], overflowLeaveType: 'unpaid' as const };
  const setPool = (patch: Partial<typeof pool>) =>
    setForm({ ...form, annualLeavePool: { ...pool, ...patch } });

  // Only a category with an allowance of its own can contribute to a shared
  // one; an unlimited category has no ceiling to pool.
  const poolableTypes = form.leaveTypes.filter(lt => lt.type.trim() && !lt.unlimited);

  const togglePoolCategory = (type: string) =>
    setPool({
      categories: pool.categories.includes(type)
        ? pool.categories.filter(c => c !== type)
        : [...pool.categories, type],
    });

  // An unlimited category has no allowance to add up.
  const totalDays = form.leaveTypes.reduce((s, lt) => s + (lt.unlimited ? 0 : lt.totalDays), 0);

  // Derive current step from form state
  const currentStep = (() => {
    if (!form.isDefault && !form.department.trim()) return 0;
    if (form.leaveTypes.some(lt => !lt.type.trim() || (!lt.unlimited && lt.totalDays === 0))) return 1;
    return 2;
  })();

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (!form.isDefault && !form.department.trim()) e['department'] = 'Department name is required';
    if (form.validFrom && form.validTo && form.validFrom > form.validTo) e['validTo'] = 'Must be after Valid From';
    form.leaveTypes.forEach((lt, i) => {
      if (!lt.type.trim()) e[`lt_${i}_type`] = 'Name is required';
      // SOS-style categories carry no allowance, so a zero there is correct.
      if (!lt.unlimited && lt.totalDays <= 0) e[`lt_${i}_totalDays`] = 'Must be greater than 0';
    });
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const handleSave = () => {
    if (validate()) onSave();
  };

  const updateLeaveType = (index: number, field: keyof LeaveType, value: any) => {
    const updated = [...form.leaveTypes];
    updated[index] = { ...updated[index], [field]: value };
    setForm({ ...form, leaveTypes: updated, annualLeavePool: prunePool(updated) });
    // clear inline error on change
    if (errors[`lt_${index}_${field}`]) {
      const e = { ...errors };
      delete e[`lt_${index}_${field}`];
      setErrors(e);
    }
  };

  const applyCategory = (index: number, key: string) => {
    const updated = [...form.leaveTypes];

    if (key === CUSTOM_TYPE) {
      setCustomRows(prev => new Set(prev).add(index));
      updated[index] = { ...updated[index], type: '' };
      setForm({ ...form, leaveTypes: updated });
      setTimeout(() => nameRefs.current[index]?.focus(), 50);
      return;
    }

    const category = categories.find(c => c.key === key);
    setCustomRows(prev => {
      const next = new Set(prev);
      next.delete(index);
      return next;
    });
    updated[index] = {
      ...updated[index],
      type: key,
      displayName: category?.label ?? updated[index].displayName,
      unlimited: !!category?.unlimited,
      totalDays: category?.unlimited ? 0 : category?.defaultDays ?? updated[index].totalDays,
      requiresApproval: category?.requiresApproval ?? updated[index].requiresApproval,
      documentRequired: category?.documentRequired ?? updated[index].documentRequired,
      priorityLevel: category?.priorityLevel ?? updated[index].priorityLevel,
    };
    setForm({ ...form, leaveTypes: updated });

    const e = { ...errors };
    delete e[`lt_${index}_type`];
    delete e[`lt_${index}_totalDays`];
    setErrors(e);
  };

  const addLeaveType = () => {
    setForm({ ...form, leaveTypes: [...form.leaveTypes, emptyLeaveType()] });
    setTimeout(() => nameRefs.current[form.leaveTypes.length]?.focus(), 50);
  };

  const duplicateLeaveType = (index: number) => {
    const copy = { ...form.leaveTypes[index], type: `${form.leaveTypes[index].type} (Copy)` };
    const updated = [...form.leaveTypes];
    updated.splice(index + 1, 0, copy);
    setForm({ ...form, leaveTypes: updated });
  };

  const removeLeaveType = (index: number) => {
    if (form.leaveTypes.length === 1) return;
    const remaining = form.leaveTypes.filter((_, i) => i !== index);
    setForm({ ...form, leaveTypes: remaining, annualLeavePool: prunePool(remaining) });
    setCustomRows(prev => {
      const next = new Set<number>();
      prev.forEach(row => {
        if (row < index) next.add(row);
        else if (row > index) next.add(row - 1);
      });
      return next;
    });
  };

  const handleNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (index === form.leaveTypes.length - 1) addLeaveType();
      else nameRefs.current[index + 1]?.focus();
    }
  };

  const clearFieldError = (key: string) => {
    if (errors[key]) {
      const e = { ...errors };
      delete e[key];
      setErrors(e);
    }
  };

  return (
    <TooltipProvider>
    <div className="flex flex-col min-h-full">
      <PageShell maxWidth="md" className="flex-1 w-full">
        <div className="space-y-6">

          {/* Header */}
          <PageHeader
            title={title}
            description={subtitle}
            icon={CalendarClock}
            breadcrumb={
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2"
                onClick={() => router.push('/dashboard/teams/leave-policy')}
              >
                <ArrowLeft className="h-4 w-4 mr-1" />Back
              </Button>
            }
          />

          {/* Step Progress */}
          <div className="flex items-center gap-0">
            {STEPS.map((step, i) => {
              const done = i < currentStep;
              const active = i === currentStep;
              return (
                <div key={step} className="flex items-center flex-1 last:flex-none">
                  <div className="flex items-center gap-2">
                    <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 transition-colors
                      ${done ? 'bg-primary text-primary-foreground' : active ? 'border-2 border-primary text-primary' : 'border-2 border-muted text-muted-foreground'}`}>
                      {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
                    </div>
                    <span className={`text-sm whitespace-nowrap ${active ? 'font-semibold text-foreground' : done ? 'text-foreground' : 'text-muted-foreground'}`}>
                      {step}
                    </span>
                  </div>
                  {i < STEPS.length - 1 && (
                    <div className={`flex-1 h-px mx-3 transition-colors ${done ? 'bg-primary' : 'bg-border'}`} />
                  )}
                </div>
              );
            })}
          </div>

          {/* Policy Details */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Policy Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between rounded-lg border p-3">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">Default Policy <Tip text="When enabled, this policy applies to all team members whose department has no specific policy assigned. No department name is needed." /></p>
                  <p className="text-xs text-muted-foreground">Applied to team members with no department-specific policy</p>
                </div>
                <Switch checked={form.isDefault} onCheckedChange={v => setForm({ ...form, isDefault: v, department: v ? 'default' : '' })} />
              </div>

              {!form.isDefault && (
                <div>
                  <Label htmlFor="policy-department-name" className="flex items-center gap-1.5">Department Name <Tip text="The department this policy applies to. Each department can have one policy." /></Label>
                  <Input id="policy-department-name"
                    value={form.department || ''}
                    onChange={e => { setForm({ ...form, department: e.target.value }); clearFieldError('department'); }}
                    placeholder="e.g. Engineering, HR, Sales"
                    className={`mt-1 ${errors.department ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                  />
                  {errors.department && <p className="text-xs text-destructive mt-1">{errors.department}</p>}
                </div>
              )}

              <div>
                <Label className="mb-1 flex items-center gap-1.5">
                  Validity Period <span className="text-muted-foreground text-xs font-normal">(optional)</span>
                  <Tip text="Restrict this policy to a date range. Leave blank to keep it always active." />
                </Label>
                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <Input
                      type="date"
                      value={form.validFrom || ''}
                      onChange={e => { setForm({ ...form, validFrom: e.target.value }); clearFieldError('validTo'); }}
                    />
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  <div className="flex-1">
                    <Input
                      type="date"
                      value={form.validTo || ''}
                      onChange={e => { setForm({ ...form, validTo: e.target.value }); clearFieldError('validTo'); }}
                      className={errors.validTo ? 'border-destructive focus-visible:ring-destructive' : ''}
                    />
                  </div>
                </div>
                {errors.validTo
                  ? <p className="text-xs text-destructive mt-1">{errors.validTo}</p>
                  : <p className="text-xs text-muted-foreground mt-1">Leave blank for an always-active policy</p>
                }
              </div>
            </CardContent>
          </Card>

          {/* Leave Types */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-base font-semibold">Absence Types</h2>
                <p className="text-xs text-muted-foreground">
                  {form.leaveTypes.length} type{form.leaveTypes.length !== 1 ? 's' : ''} · {totalDays} days/year total
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={addLeaveType}>
                <Plus className="h-4 w-4 mr-1" />Add Leave Type
              </Button>
            </div>

            {form.leaveTypes.map((lt, i) => {
              const pc = PRIORITY_OPTIONS.find(p => p.value === lt.priorityLevel) ?? PRIORITY_OPTIONS[0];
              const PIcon = pc.icon;
              // A stored type the catalogue does not know is custom by definition,
              // so an existing policy keeps rendering its own names.
              const isCustomRow = customRows.has(i) || (!!lt.type && !categories.some(c => c.key === lt.type));
              return (
                <Card key={i} className={`border-l-4 ${pc.border}`}>
                  <CardHeader className="pb-2">
                    <div className="flex justify-between items-start">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <CardTitle className="text-sm">
                            {lt.type.trim() || `Leave Type #${i + 1}`}
                          </CardTitle>
                          <span className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full ${pc.badge}`}>
                            <PIcon className="h-3 w-3" />{pc.label}
                          </span>
                          {lt.unlimited
                            ? <span className="text-xs text-muted-foreground">Unlimited</span>
                            : lt.totalDays > 0 && (
                              <span className="text-xs text-muted-foreground">{lt.totalDays} days/year</span>
                            )}
                        </div>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <Button
                          size="sm" variant="ghost"
                          className="text-muted-foreground hover:text-foreground h-7 w-7 p-0"
                          onClick={() => duplicateLeaveType(i)}
                          title="Duplicate"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        {form.leaveTypes.length > 1 && (
                          <Button
                            size="sm" variant="ghost"
                            className="text-muted-foreground hover:text-destructive h-7 w-7 p-0"
                            onClick={() => removeLeaveType(i)}
                            title="Remove"
                          >
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">

                    {/* Name + Display Name + Priority */}
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <Label htmlFor={`lt-${i}-type`} className="flex items-center gap-1.5">Absence Type <Tip text="Pick a category the system already knows, or name one of your own. Picking a category fills in its usual allowance and handling." /></Label>
                        <Select
                          value={isCustomRow ? CUSTOM_TYPE : (lt.type || undefined)}
                          onValueChange={v => applyCategory(i, v)}
                        >
                          <SelectTrigger id={`lt-${i}-type`} className={`mt-1 ${errors[`lt_${i}_type`] ? 'border-destructive focus-visible:ring-destructive' : ''}`}>
                            <SelectValue placeholder="Select an absence type" />
                          </SelectTrigger>
                          <SelectContent>
                            {categories.map(c => (
                              <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>
                            ))}
                            <SelectItem value={CUSTOM_TYPE}>Custom…</SelectItem>
                          </SelectContent>
                        </Select>
                        {isCustomRow && (
                          <Input
                            ref={el => { nameRefs.current[i] = el; }}
                            value={lt.type || ''}
                            onChange={e => updateLeaveType(i, 'type', e.target.value.toLowerCase().replace(/\s+/g, '-'))}
                            onKeyDown={e => handleNameKeyDown(e, i)}
                            placeholder="e.g. sick"
                            className={`mt-1 ${errors[`lt_${i}_type`] ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                          />
                        )}
                        {errors[`lt_${i}_type`]
                          ? <p className="text-xs text-destructive mt-1">{errors[`lt_${i}_type`]}</p>
                          : isCustomRow
                            ? <p className="text-xs text-muted-foreground mt-1">Auto-lowercased, spaces → hyphens</p>
                            : null
                        }
                      </div>
                      <div>
                        <Label htmlFor={`lt-${i}-display-name`} className="flex items-center gap-1.5">Display Name <Tip text="The name shown to team members in dropdowns and leave requests. e.g. 'Sick Absence', 'Casual Absence'." /></Label>
                        <Input id={`lt-${i}-display-name`}
                          value={lt.displayName || ''}
                          onChange={e => updateLeaveType(i, 'displayName', e.target.value)}
                          placeholder="e.g. Sick Absence"
                          className="mt-1"
                        />
                        <p className="text-xs text-muted-foreground mt-1">Shown to team members</p>
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5">Priority <Tip text="Normal: standard flow. Urgent: flagged for faster review. Critical: escalated immediately. SOS: auto-approved, documents required within 7 days." /></Label>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {PRIORITY_OPTIONS.map(p => {
                            const Icon = p.icon;
                            const selected = lt.priorityLevel === p.value;
                            return (
                              <button
                                key={p.value}
                                type="button"
                                onClick={() => updateLeaveType(i, 'priorityLevel', p.value)}
                                className={`inline-flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-full border transition-all ${
                                  selected ? `${p.badge} border-transparent ring-2 ring-offset-1 ring-current` : 'bg-background border-border text-muted-foreground hover:bg-muted'
                                }`}
                              >
                                <Icon className={`h-3 w-3 ${selected ? '' : 'opacity-50'}`} />{p.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Days + Accrual */}
                    <div className="grid grid-cols-4 gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor={`lt-${i}-days`} className="flex items-center gap-1.5">Days / Year <Tip text="Total absence days granted per year for this absence type." /></Label>
                          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Checkbox
                              checked={lt.unlimited}
                              onCheckedChange={checked => {
                                const on = checked === true;
                                const updated = [...form.leaveTypes];
                                updated[i] = { ...updated[i], unlimited: on, totalDays: on ? 0 : updated[i].totalDays };
                                setForm({ ...form, leaveTypes: updated });
                                if (on && errors[`lt_${i}_totalDays`]) {
                                  const e = { ...errors }; delete e[`lt_${i}_totalDays`]; setErrors(e);
                                }
                              }}
                            />
                            Unlimited
                          </label>
                        </div>
                        <div className="relative mt-1">
                          <Input
                            id={`lt-${i}-days`}
                            type="number" min={0} value={lt.unlimited ? '' : lt.totalDays || 0}
                            disabled={lt.unlimited}
                            placeholder={lt.unlimited ? 'No limit' : undefined}
                            onChange={e => {
                              const val = parseInt(e.target.value) || 0;
                              const updated = [...form.leaveTypes];
                              updated[i] = {
                                ...updated[i],
                                totalDays: val,
                                carryForwardLimit: Math.min(updated[i].carryForwardLimit, val),
                                maxConsecutiveDays: updated[i].maxConsecutiveDays > 0 ? Math.min(updated[i].maxConsecutiveDays, val) : 0,
                                maxEncashmentDays: Math.min(updated[i].maxEncashmentDays, val),
                              };
                              setForm({ ...form, leaveTypes: updated });
                              if (errors[`lt_${i}_totalDays`]) {
                                const e = { ...errors }; delete e[`lt_${i}_totalDays`]; setErrors(e);
                              }
                            }}
                            className={`pr-14 ${errors[`lt_${i}_totalDays`] ? 'border-destructive focus-visible:ring-destructive' : ''}`}
                          />
                          {!lt.unlimited && lt.totalDays > 0 && (
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              {lt.totalDays}d
                            </span>
                          )}
                        </div>
                        {errors[`lt_${i}_totalDays`] && (
                          <p className="text-xs text-destructive mt-1">{errors[`lt_${i}_totalDays`]}</p>
                        )}
                      </div>
                      <div>
                        <Label className="flex items-center gap-1.5">Accrual <Tip text="Annual: all days credited on Jan 1. Monthly: days ÷ 12 credited on the 1st of each month — useful for new joiners who join mid-year." /></Label>
                        <div className="mt-1 flex gap-1">
                          {(['annual', 'monthly'] as const).map(opt => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => updateLeaveType(i, 'accrualType', opt)}
                              className={`flex-1 text-xs px-2 py-1.5 rounded-md border font-medium transition-all ${
                                lt.accrualType === opt
                                  ? 'bg-primary text-primary-foreground border-primary'
                                  : 'bg-background border-border text-muted-foreground hover:bg-muted'
                              }`}
                            >
                              {opt === 'annual' ? 'Annual' : `Monthly (${!lt.unlimited && lt.totalDays > 0 ? (lt.totalDays / 12).toFixed(1) : '0'}/mo)`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <Label htmlFor={`lt-${i}-max-consecutive`} className="flex items-center gap-1.5">Max Consecutive <Tip text="Maximum working days allowed in a single leave stretch. Must not exceed Days/Year. Set 0 for no limit." /></Label>
                        <div className="relative mt-1">
                          <Input
                            id={`lt-${i}-max-consecutive`}
                            type="number" min={0} max={lt.totalDays || undefined} value={lt.maxConsecutiveDays || 0}
                            onChange={e => {
                              const val = parseInt(e.target.value) || 0;
                              updateLeaveType(i, 'maxConsecutiveDays', lt.totalDays > 0 ? Math.min(val, lt.totalDays) : val);
                            }}
                            className={lt.maxConsecutiveDays > 0 ? 'pr-14' : ''}
                          />
                          {lt.maxConsecutiveDays > 0 && (
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              {lt.maxConsecutiveDays}d
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">0 = no limit{lt.totalDays > 0 ? ` · max ${lt.totalDays}` : ''}</p>
                      </div>
                      <div>
                        <Label htmlFor={`lt-${i}-carry-forward`} className="flex items-center gap-1.5">Carry Forward <Tip text="Maximum unused days that roll over to the next year on Jan 1. Cannot exceed Days/Year. Set 0 to disallow carry-forward." /></Label>
                        <div className="relative mt-1">
                          <Input
                            id={`lt-${i}-carry-forward`}
                            type="number" min={0} max={lt.totalDays || undefined} value={lt.carryForwardLimit || 0}
                            onChange={e => {
                              const val = parseInt(e.target.value) || 0;
                              updateLeaveType(i, 'carryForwardLimit', lt.totalDays > 0 ? Math.min(val, lt.totalDays) : val);
                            }}
                            className={lt.carryForwardLimit > 0 ? 'pr-14' : ''}
                          />
                          {lt.carryForwardLimit > 0 && (
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              {lt.carryForwardLimit}d
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">0 = none{lt.totalDays > 0 ? ` · max ${lt.totalDays}` : ''}</p>
                      </div>
                    </div>

                    <Separator />

                    {/* Toggles */}
                    <div className="space-y-1">
                      {([
                        ['requiresApproval', 'Requires Approval',  'Absence requests need manager approval',         'If off, absence is auto-approved immediately upon submission.'],
                        ['documentRequired', 'Document Required',  'Team member must upload a supporting document',   'Team member will be prompted to upload a document (e.g. medical certificate) when applying.'],
                        ['sandwichRuleApplies', 'Sandwich Rule', 'All weekends/holidays in date range are counted', 'Simple Sandwich Rule: ALL weekends and holidays within the absence date range will be counted as absence days. Example: Absence Fri-Mon = 4 days (includes Sat-Sun).'],
                        ['extendedSandwichRuleApplies', 'Extended Sandwich Rule', 'Only sandwiched weekends/holidays are counted', 'Extended Sandwich Rule: Only weekends/holidays sandwiched between working leave days are counted. Example: Fri(leave) + Sat-Sun + Mon(leave) = 4 days. But Fri(leave) + Sat-Sun (no Mon leave) = 1 day only.'],
                        ['encashmentAllowed','Encashment Allowed', 'Unused days can be encashed',                  'Allows team members to convert unused absence days into a cash payout.'],
                      ] as [keyof LeaveType, string, string, string][]).map(([field, label, desc, tip]) => (
                        <div key={field} className="flex items-center justify-between rounded-md px-3 py-2 hover:bg-muted/50 transition-colors">
                          <div>
                            <p className="text-sm font-medium flex items-center gap-1.5">{label} <Tip text={tip} /></p>
                            <p className="text-xs text-muted-foreground">{desc}</p>
                          </div>
                          <Switch
                            checked={lt[field] as boolean}
                            onCheckedChange={v => updateLeaveType(i, field, v)}
                          />
                        </div>
                      ))}
                    </div>

                    {lt.encashmentAllowed && (
                      <div className="pl-3 border-l-2 border-muted">
                        <Label htmlFor={`lt-${i}-max-encashment`} className="flex items-center gap-1.5">Max Encashment Days <Tip text="Maximum days a team member can encash per year. Cannot exceed Days/Year. Set 0 for no cap." /></Label>
                        <div className="relative mt-1 max-w-[160px]">
                          <Input
                            id={`lt-${i}-max-encashment`}
                            type="number" min={0} max={lt.totalDays || undefined} value={lt.maxEncashmentDays || 0}
                            onChange={e => {
                              const val = parseInt(e.target.value) || 0;
                              updateLeaveType(i, 'maxEncashmentDays', lt.totalDays > 0 ? Math.min(val, lt.totalDays) : val);
                            }}
                            className={lt.maxEncashmentDays > 0 ? 'pr-10' : ''}
                          />
                          {lt.maxEncashmentDays > 0 && (
                            <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                              {lt.maxEncashmentDays}d
                            </span>
                          )}
                        </div>
                        {lt.totalDays > 0 && <p className="text-xs text-muted-foreground mt-0.5">max {lt.totalDays} days</p>}
                      </div>
                    )}

                  </CardContent>
                </Card>
              );
            })}
          </div>
          {/* Shared annual allowance */}
          <div className="space-y-3">
            <div>
              <h2 className="text-base font-semibold flex items-center gap-1.5">
                Shared Annual Allowance
                <Tip text="One pool of days across several categories, instead of each category having its own. Turn this on to count sick leave inside the yearly total rather than giving it a separate balance." />
              </h2>
              <p className="text-xs text-muted-foreground">
                Off, every category keeps its own total. On, the chosen categories spend from one allowance.
              </p>
            </div>
            <Card>
              <CardContent className="space-y-3 p-4">
                <label className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    checked={pool.enabled}
                    onCheckedChange={() => setPool({ enabled: !pool.enabled })}
                  />
                  <span className="text-sm font-medium">Use one shared allowance</span>
                </label>

                {pool.enabled && (
                  <>
                    <div className="max-w-[200px]">
                      <Label className="flex items-center gap-1.5">
                        Total days per year
                        <Tip text="The whole allowance the chosen categories share. The report's rule is 12." />
                      </Label>
                      <Input
                        type="number"
                        min={0}
                        value={pool.totalDays}
                        onChange={e => setPool({ totalDays: Number(e.target.value) || 0 })}
                      />
                    </div>
                    <div>
                      <Label>Categories drawing from it</Label>
                      <div className="mt-1 space-y-1 rounded-lg border p-2">
                        {poolableTypes.length === 0 ? (
                          <p className="p-1 text-sm text-muted-foreground">
                            Add a category with an allowance above first.
                          </p>
                        ) : (
                          poolableTypes.map(lt => (
                            <label
                              key={lt.type}
                              className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-accent"
                            >
                              <Checkbox
                                checked={pool.categories.includes(lt.type)}
                                onCheckedChange={() => togglePoolCategory(lt.type)}
                              />
                              <span className="text-sm">{lt.displayName || lt.type}</span>
                            </label>
                          ))
                        )}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Unlimited categories are left out: they have no ceiling to share.
                      </p>
                    </div>

                    <div className="max-w-[240px]">
                      <Label className="flex items-center gap-1.5">
                        Leave beyond the allowance
                        <Tip text="Running out does not block the absence. Days past the allowance are recorded as this instead, so somebody who has genuinely used their leave can still be away and payroll can see on what terms." />
                      </Label>
                      <select
                        value={pool.overflowLeaveType}
                        onChange={e => setPool({ overflowLeaveType: e.target.value as 'paid' | 'unpaid' })}
                        className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
                      >
                        <option value="unpaid">Treated as unpaid leave</option>
                        <option value="paid">Treated as paid leave</option>
                      </select>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Approval Levels */}
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <div>
                <h2 className="text-base font-semibold flex items-center gap-1.5">Approval Levels <Tip text="Define a sequential approval chain for absence requests. Each level must approve before the next is notified." /></h2>
                <p className="text-xs text-muted-foreground">Define who approves absence requests in order</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => setForm({ ...form, approvalLevels: [...form.approvalLevels, { label: '', role: '' }] })}>
                <Plus className="h-4 w-4 mr-1" />Add Level
              </Button>
            </div>
            {form.approvalLevels.length === 0 && (
              <p className="text-xs text-muted-foreground border rounded-md p-3">No approval levels configured — direct manager will be used as fallback.</p>
            )}
            {form.approvalLevels.map((al, i) => (
              <Card key={i}>
                <CardContent className="p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-xs font-bold shrink-0">{i + 1}</div>
                    <div className="grid grid-cols-2 gap-3 flex-1">
                      <div>
                        <Label htmlFor={`approval-${i}-label`} className="flex items-center gap-1.5">Label <Tip text="A descriptive name for this approval step, shown in the approval workflow UI. e.g. 'Manager Approval', 'HR Review'." /></Label>
                        <Input id={`approval-${i}-label`}
                          value={al.label || ''}
                          onChange={e => {
                            const updated = [...form.approvalLevels];
                            updated[i] = { ...updated[i], label: e.target.value };
                            setForm({ ...form, approvalLevels: updated });
                          }}
                          placeholder="e.g. Manager Approval"
                          className="mt-1"
                        />
                      </div>
                      <div>
                        <Label htmlFor={`approval-${i}-role`} className="flex items-center gap-1.5">Approver Role <Tip text="Which position signs off this step. These are approval-chain positions, not account roles." /></Label>
                        <Select
                          value={al.role || ''}
                          onValueChange={v => {
                            const updated = [...form.approvalLevels];
                            updated[i] = { ...updated[i], role: v };
                            setForm({ ...form, approvalLevels: updated });
                          }}
                        >
                          <SelectTrigger id={`approval-${i}-role`} className="mt-1">
                            <SelectValue placeholder="Select a role" />
                          </SelectTrigger>
                          <SelectContent>
                            {approvalRoles.length === 0 ? (
                              <SelectItem value="__none" disabled>No approver roles available</SelectItem>
                            ) : (
                              approvalRoles.map(r => (
                                <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                              ))
                            )}
                          </SelectContent>
                        </Select>
                        {approvalRoles.length === 0 && <p className="text-xs text-warning mt-0.5">Approver roles could not be loaded.</p>}
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive h-7 w-7 p-0 shrink-0"
                      onClick={() => setForm({ ...form, approvalLevels: form.approvalLevels.filter((_, idx) => idx !== i) })}>
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </PageShell>

      {/* Sticky Save Bar */}
      <div className="sticky bottom-0 z-10 border-t bg-background/95 backdrop-blur px-6 py-3 flex justify-end gap-3">
        <Button variant="outline" onClick={() => router.push('/dashboard/teams/leave-policy')}>Cancel</Button>
        <Button onClick={handleSave} disabled={saving}>
          <Save className="h-4 w-4 mr-2" />{saving ? 'Saving...' : saveLabel}
        </Button>
      </div>
    </div>
    </TooltipProvider>
  );
}
