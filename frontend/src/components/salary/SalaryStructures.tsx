"use client";

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SubmitButton } from '@/components/ui/submit-button';
import { ErrorState } from '@/components/ui/error-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { FileText, History, Loader2, Plus, Search } from 'lucide-react';
import { toast } from '@/components/ui/use-toast';
import { usePermissions } from '@/contexts/PermissionContext';
import api from '@/lib/api/client';
import salaryAPI from '@/lib/api/salaryAPI';
import { downloadAuthed } from '@/lib/downloadAuth';
import { formatDate, formatDateTime, formatINR, todayInputValue } from '@/lib/format';

interface MemberRow {
  _id: string;
  teamMemberId?: string;
  firstName?: string;
  lastName?: string;
  position?: string;
  salary?: number;
  salaryType?: 'annual' | 'monthly';
}

interface SalaryRecord {
  _id: string;
  basicSalary: number;
  allowances: { hra: number; transport: number; medical: number; other: number };
  deductions: { tax: number; providentFund: number; insurance: number; other: number };
  grossSalary: number;
  netSalary: number;
  effectiveFrom: string;
  effectiveTo?: string;
  status: 'active' | 'inactive';
  reason?: string;
  updatedBy?: { name?: string };
  createdAt: string;
}

type Amounts = { basicSalary: string; hra: string; transport: string; medical: string; otherAllowance: string; tax: string; providentFund: string; insurance: string; otherDeduction: string };

const EMPTY_AMOUNTS: Amounts = {
  basicSalary: '', hra: '', transport: '', medical: '', otherAllowance: '',
  tax: '', providentFund: '', insurance: '', otherDeduction: '',
};

const MIN_REASON = 10;

const num = (v: string) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

const errorMessage = (error: unknown, fallback: string): string => {
  const e = error as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return e?.response?.data?.message || e?.message || fallback;
};

const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status;

const nameOf = (m?: MemberRow | null) => [m?.firstName, m?.lastName].filter(Boolean).join(' ') || m?.teamMemberId || 'Team member';

/**
 * Salary structures: pick a team member, read their history and audit trail,
 * record a revision. Used by the Salaries page and the Team Management tab.
 */
export default function SalaryStructures({ initialMembers }: { initialMembers?: MemberRow[] }) {
  const { hasPermission } = usePermissions();
  const canEdit = hasPermission('update_salary') || hasPermission('create_salary');

  const [members, setMembers] = useState<MemberRow[]>(initialMembers ?? []);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [loadingMembers, setLoadingMembers] = useState(!initialMembers);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<MemberRow | null>(null);

  const [history, setHistory] = useState<SalaryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [amounts, setAmounts] = useState<Amounts>(EMPTY_AMOUNTS);
  const [effectiveFrom, setEffectiveFrom] = useState(todayInputValue());
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMembers = useCallback(async () => {
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const response = await api.get('/team-members', { params: { limit: 500, status: 'active' } });
      const data = response.data;
      setMembers(Array.isArray(data) ? data : (Array.isArray(data?.data) ? data.data : []));
    } catch (error) {
      setMembers([]);
      setMembersError(statusOf(error) === 403
        ? 'You do not have permission to list team members.'
        : errorMessage(error, 'Could not load team members'));
    } finally {
      setLoadingMembers(false);
    }
  }, []);

  useEffect(() => {
    if (!initialMembers) loadMembers();
  }, [initialMembers, loadMembers]);

  const loadHistory = useCallback(async (memberId: string) => {
    setLoadingHistory(true);
    setHistoryError(null);
    try {
      const data = await salaryAPI.getHistory(memberId);
      setHistory(Array.isArray(data) ? data : []);
    } catch (error) {
      setHistory([]);
      setHistoryError(errorMessage(error, 'Could not load salary history'));
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  const select = (member: MemberRow) => {
    setSelected(member);
    loadHistory(member._id);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => `${nameOf(m)} ${m.teamMemberId ?? ''} ${m.position ?? ''}`.toLowerCase().includes(q));
  }, [members, query]);

  const gross = num(amounts.basicSalary) + num(amounts.hra) + num(amounts.transport) + num(amounts.medical) + num(amounts.otherAllowance);
  const deductions = num(amounts.tax) + num(amounts.providentFund) + num(amounts.insurance) + num(amounts.otherDeduction);
  const net = gross - deductions;
  const reasonOk = reason.trim().length >= MIN_REASON;
  const canSubmit = !!selected && amounts.basicSalary !== '' && net >= 0 && reasonOk && !!effectiveFrom && !saving;

  const openRevision = () => {
    const current = history.find((h) => h.status === 'active');
    setAmounts(current ? {
      basicSalary: String(current.basicSalary ?? ''),
      hra: String(current.allowances?.hra ?? ''),
      transport: String(current.allowances?.transport ?? ''),
      medical: String(current.allowances?.medical ?? ''),
      otherAllowance: String(current.allowances?.other ?? ''),
      tax: String(current.deductions?.tax ?? ''),
      providentFund: String(current.deductions?.providentFund ?? ''),
      insurance: String(current.deductions?.insurance ?? ''),
      otherDeduction: String(current.deductions?.other ?? ''),
    } : EMPTY_AMOUNTS);
    setEffectiveFrom(todayInputValue());
    setReason('');
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !canSubmit) return;
    setSaving(true);
    try {
      await salaryAPI.create({
        teamMember: selected._id,
        basicSalary: num(amounts.basicSalary),
        allowances: { hra: num(amounts.hra), transport: num(amounts.transport), medical: num(amounts.medical), other: num(amounts.otherAllowance) },
        deductions: { tax: num(amounts.tax), providentFund: num(amounts.providentFund), insurance: num(amounts.insurance), other: num(amounts.otherDeduction) },
        effectiveFrom,
        reason: reason.trim(),
      });
      toast({ title: 'Salary structure saved' });
      setOpen(false);
      loadHistory(selected._id);
      setMembers((prev) => prev.map((m) => (m._id === selected._id ? { ...m, salary: gross, salaryType: 'monthly' } : m)));
    } catch (error) {
      toast({ title: 'Could not save salary', description: errorMessage(error, ''), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const field = (key: keyof Amounts, label: string) => (
    <div>
      <Label htmlFor={`salary-${key}`}>{label}</Label>
      <Input
        id={`salary-${key}`}
        type="number"
        min={0}
        step="0.01"
        inputMode="decimal"
        value={amounts[key]}
        onChange={(e) => setAmounts((prev) => ({ ...prev, [key]: e.target.value }))}
      />
    </div>
  );

  const downloadStructure = async (record: SalaryRecord) => {
    try {
      await downloadAuthed(
        `${process.env.NEXT_PUBLIC_API_URL}/api/salaries/slip/${record._id}/download`,
        `salary-structure-${record._id}.pdf`,
      );
    } catch (error) {
      toast({ title: 'Download failed', description: errorMessage(error, ''), variant: 'destructive' });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <Card className="lg:col-span-1">
        <CardHeader className="space-y-3">
          <CardTitle>Team members</CardTitle>
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <Input
              aria-label="Search team members"
              placeholder="Search by name, ID or position"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
        </CardHeader>
        <CardContent>
          {loadingMembers ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : membersError ? (
            <ErrorState title="Could not load team members" message={membersError} onRetry={loadMembers} />
          ) : filtered.length === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-6">No team members found</p>
          ) : (
            <ul className="space-y-2 max-h-[60vh] overflow-y-auto pr-1">
              {filtered.map((member) => (
                <li key={member._id}>
                  <button
                    type="button"
                    onClick={() => select(member)}
                    className={`w-full text-left p-3 border rounded-md transition-colors hover:bg-muted ${selected?._id === member._id ? 'border-primary bg-muted' : 'border-border'}`}
                  >
                    <p className="font-medium">{nameOf(member)}</p>
                    <p className="text-sm text-muted-foreground">{member.position || '—'}</p>
                    {typeof member.salary === 'number' && member.salary > 0 && (
                      <p className="text-sm font-semibold">
                        {formatINR(member.salary)}{member.salaryType === 'annual' ? ' a year' : ' a month'}
                      </p>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="lg:col-span-2">
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <CardTitle>{selected ? nameOf(selected) : 'Salary details'}</CardTitle>
          {selected && canEdit && (
            <Button onClick={openRevision} disabled={loadingHistory}>
              <Plus className="w-4 h-4 mr-2" />Revise salary
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {!selected ? (
            <p className="text-center text-muted-foreground py-8">Select a team member to view their salary structure</p>
          ) : loadingHistory ? (
            <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
          ) : historyError ? (
            <ErrorState title="Could not load salary history" message={historyError} onRetry={() => loadHistory(selected._id)} />
          ) : (
            <div className="space-y-6">
              <section>
                <h3 className="font-semibold mb-3 flex items-center gap-2"><History className="w-4 h-4" />Structures</h3>
                {history.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No salary structure recorded yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {history.map((record) => (
                      <li key={record._id} className="p-3 border border-border rounded-md flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium">Gross {formatINR(record.grossSalary)} a month</p>
                          <p className="text-sm text-muted-foreground">
                            Basic {formatINR(record.basicSalary)} · from {formatDate(record.effectiveFrom)}
                            {record.effectiveTo ? ` to ${formatDate(record.effectiveTo)}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge status={record.status} label={record.status === 'active' ? 'Current' : 'Superseded'} />
                          <Button size="sm" variant="outline" onClick={() => downloadStructure(record)}>
                            <FileText className="w-4 h-4 mr-1" />PDF
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section>
                <h3 className="font-semibold mb-3">Change log</h3>
                <ul className="space-y-2">
                  {history.map((record) => (
                    <li key={`log-${record._id}`} className="p-3 border border-border rounded-md text-sm">
                      <p><strong>{record.updatedBy?.name ?? 'Someone'}</strong> set gross to {formatINR(record.grossSalary)}</p>
                      <p className="text-muted-foreground">{formatDateTime(record.createdAt)}</p>
                      {record.reason && <p className="text-muted-foreground italic">{record.reason}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Revise salary — {nameOf(selected)}</DialogTitle>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {field('basicSalary', 'Basic (monthly, ₹)')}
              {field('hra', 'HRA')}
              {field('transport', 'Transport allowance')}
              {field('medical', 'Medical allowance')}
              {field('otherAllowance', 'Other allowances')}
            </div>
            <div>
              <p className="text-sm font-medium mb-2">Planned monthly deductions</p>
              <p className="text-xs text-muted-foreground mb-2">Tax and PF here are estimates; payroll computes the statutory figures each month.</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {field('tax', 'Income tax (estimate)')}
                {field('providentFund', 'Provident fund (estimate)')}
                {field('insurance', 'Insurance')}
                {field('otherDeduction', 'Other deductions')}
              </div>
            </div>
            <div className="p-4 bg-muted rounded-md text-sm space-y-1">
              <p>Gross: <strong>{formatINR(gross, { decimals: 2 })}</strong></p>
              <p>Estimated net: <strong className={net < 0 ? 'text-destructive' : ''}>{formatINR(net, { decimals: 2 })}</strong></p>
              {net < 0 && <p className="text-destructive">Deductions cannot exceed gross salary.</p>}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="salary-effective">Effective from</Label>
                <Input id="salary-effective" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} required />
              </div>
            </div>
            <div>
              <Label htmlFor="salary-reason">Reason for the change</Label>
              <Textarea id="salary-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required />
              <p className={`text-xs mt-1 ${reasonOk ? 'text-muted-foreground' : 'text-destructive'}`}>
                {reason.trim().length}/{MIN_REASON} characters minimum
              </p>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={saving}>Cancel</Button>
              <SubmitButton pending={saving} pendingText="Saving…" disabled={!canSubmit}>Save structure</SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
