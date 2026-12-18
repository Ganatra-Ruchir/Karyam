"use client";

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { toast } from '@/components/ui/use-toast';
import { Clock, Edit, Moon, Plus, Trash2, Users } from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import SkeletonLoader from '@/components/shared/SkeletonLoader';
import EmptyState from '@/components/shared/EmptyState';
import api from '@/lib/api/client';
import { describeRequestError } from '@/lib/api/requestError';
import { hhmmToMinutes } from '@/lib/utils/orgTime';

type ShiftType = 'day' | 'night' | 'rotational' | 'flexible';

interface Shift {
  _id: string;
  name: string;
  type: ShiftType;
  startTime: string;
  endTime: string;
  workDays: number[];
  isActive: boolean;
  breakDuration?: number;
  gracePeriodMinutes?: number;
  overnight?: boolean;
  memberCount?: number;
}

interface MemberOption {
  _id: string;
  firstName: string;
  lastName: string;
  teamMemberId: string;
  department?: string;
  status?: string;
  shift?: string | { _id: string } | null;
}

interface ShiftForm {
  name: string;
  type: ShiftType;
  startTime: string;
  endTime: string;
  workDays: number[];
  breakDuration: number;
  gracePeriodMinutes: number;
  isActive: boolean;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TYPE_LABEL: Record<ShiftType, string> = { day: 'Day', night: 'Night', rotational: 'Rotational', flexible: 'Flexible' };
const TYPE_CLASS: Record<ShiftType, string> = {
  day: 'bg-info-subtle text-info',
  night: 'bg-secondary text-secondary-foreground',
  rotational: 'bg-warning-subtle text-warning',
  flexible: 'bg-success-subtle text-success',
};

const EMPTY_FORM: ShiftForm = {
  name: '', type: 'day', startTime: '10:00', endTime: '18:30', workDays: [1, 2, 3, 4, 5], breakDuration: 60, gracePeriodMinutes: 15, isActive: true,
};

const shiftIdOf = (value: MemberOption['shift']): string | null =>
  !value ? null : typeof value === 'string' ? value : value._id;

/** Length of a shift in minutes, across midnight when it ends earlier than it starts. */
function spanMinutes(start: string, end: string): number | null {
  const s = hhmmToMinutes(start);
  const e = hhmmToMinutes(end);
  if (s === null || e === null || s === e) return null;
  return e > s ? e - s : e + 1440 - s;
}

const describeSpan = (minutes: number) => `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;

export default function ShiftManagement() {
  const { isAuthenticated, hasPermission } = useAuth();
  const canCreate = hasPermission('create_shift');
  const canUpdate = hasPermission('update_shift');
  const canDelete = hasPermission('delete_shift');
  const canAssign = hasPermission('assign_shifts');

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id?: string; form: ShiftForm } | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Shift | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [assignTarget, setAssignTarget] = useState<Shift | null>(null);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [memberFilter, setMemberFilter] = useState('');
  const [assigning, setAssigning] = useState(false);

  const fetchShifts = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await api.get('/shifts');
      setShifts(Array.isArray(data) ? data : []);
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, 'Could not load shifts'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isAuthenticated) fetchShifts(); }, [isAuthenticated, fetchShifts]);

  // The team-member list is paged at 100; walk the pages so nobody is missing from the picker.
  const fetchMembers = useCallback(async () => {
    setMembersLoading(true);
    try {
      const all: MemberOption[] = [];
      for (let page = 1; page <= 20; page += 1) {
        const { data } = await api.get('/team-members', { params: { page, limit: 100 } });
        const rows: MemberOption[] = Array.isArray(data) ? data : (data?.data ?? []);
        all.push(...rows);
        const totalPages = data?.pagination?.totalPages ?? data?.pagination?.pages;
        if (rows.length < 100 || (totalPages && page >= totalPages)) break;
      }
      setMembers(all.filter(m => !m.status || m.status === 'active'));
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Could not load team members'), variant: 'destructive' });
    } finally {
      setMembersLoading(false);
    }
  }, []);

  const openAssign = (shift: Shift) => {
    setAssignTarget(shift);
    setSelected(new Set());
    setMemberFilter('');
    fetchMembers();
  };

  const formError = (form: ShiftForm): string | null => {
    if (!form.name.trim()) return 'Give the shift a name';
    if (hhmmToMinutes(form.startTime) === null || hhmmToMinutes(form.endTime) === null) return 'Start and end must be times (HH:mm)';
    const span = spanMinutes(form.startTime, form.endTime);
    if (span === null) return 'A shift cannot start and end at the same time';
    if (span > 16 * 60) return 'A shift can be at most 16 hours long';
    if (form.workDays.length === 0) return 'Choose at least one working day';
    if (!Number.isFinite(form.breakDuration) || form.breakDuration < 0 || form.breakDuration >= span) return 'The break must be shorter than the shift';
    if (!Number.isFinite(form.gracePeriodMinutes) || form.gracePeriodMinutes < 0 || form.gracePeriodMinutes > 120) return 'Grace must be between 0 and 120 minutes';
    return null;
  };

  const save = async () => {
    if (!editing) return;
    const problem = formError(editing.form);
    if (problem) {
      toast({ title: 'Check the shift', description: problem, variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const body = { ...editing.form, name: editing.form.name.trim() };
      if (editing.id) await api.put(`/shifts/${editing.id}`, body);
      else await api.post('/shifts', body);
      toast({ title: editing.id ? 'Shift updated' : 'Shift created' });
      setEditing(null);
      fetchShifts();
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to save shift'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/shifts/${deleteTarget._id}`);
      toast({ title: 'Shift deleted' });
      fetchShifts();
    } catch (error) {
      toast({ title: 'Could not delete', description: describeRequestError(error, 'Failed to delete shift'), variant: 'destructive' });
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  };

  const applyAssignment = async (mode: 'assign' | 'unassign') => {
    if (!assignTarget || selected.size === 0) return;
    setAssigning(true);
    try {
      const teamMemberIds = [...selected];
      const { data } = mode === 'assign'
        ? await api.put(`/shifts/${assignTarget._id}/assign`, { teamMemberIds })
        : await api.put('/shifts/unassign', { teamMemberIds });
      toast({ title: mode === 'assign' ? 'Shift assigned' : 'Returned to the default working day', description: data?.message });
      setSelected(new Set());
      await Promise.all([fetchMembers(), fetchShifts()]);
    } catch (error) {
      toast({ title: 'Error', description: describeRequestError(error, 'Failed to update assignments'), variant: 'destructive' });
    } finally {
      setAssigning(false);
    }
  };

  const shiftName = useMemo(() => new Map(shifts.map(s => [s._id, s.name])), [shifts]);
  const visibleMembers = members
    .filter(m => {
      const q = memberFilter.trim().toLowerCase();
      return !q || `${m.firstName} ${m.lastName} ${m.teamMemberId} ${m.department ?? ''}`.toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const onA = shiftIdOf(a.shift) === assignTarget?._id ? 0 : 1;
      const onB = shiftIdOf(b.shift) === assignTarget?._id ? 0 : 1;
      return onA - onB || `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
    });

  const toggleMember = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const form = editing?.form;
  const setForm = (patch: Partial<ShiftForm>) => setEditing(prev => (prev ? { ...prev, form: { ...prev.form, ...patch } } : prev));
  const formSpan = form ? spanMinutes(form.startTime, form.endTime) : null;
  const formOvernight = form ? (hhmmToMinutes(form.endTime) ?? 0) < (hhmmToMinutes(form.startTime) ?? 0) : false;

  if (!isAuthenticated) {
    return (
      <PageShell>
        <div className="flex h-[60vh] items-center justify-center">
          <Card>
            <CardContent className="pt-6 text-center">
              <h2 className="text-xl font-semibold mb-2">Access Required</h2>
              <p className="text-muted-foreground">Please log in to access Shift Management</p>
            </CardContent>
          </Card>
        </div>
      </PageShell>
    );
  }

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Shift Management"
            description="Working hours for team members who do not keep the organisation's standard day. A team member on a shift is checked in, judged and given weekly offs by that shift."
            icon={Clock}
            actions={canCreate ? (
              <Button onClick={() => setEditing({ form: { ...EMPTY_FORM } })}>
                <Plus className="h-4 w-4 mr-2" />
                Add Shift
              </Button>
            ) : undefined}
          />

          {loadError ? (
            <div className="rounded-lg border border-error bg-error-subtle p-4 text-sm text-error">
              <p>{loadError}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={fetchShifts}>Try again</Button>
            </div>
          ) : loading ? (
            <SkeletonLoader type="card" count={6} />
          ) : shifts.length === 0 ? (
            <EmptyState
              icon={Clock}
              title="No shifts configured"
              description="Everyone keeps the organisation's standard working day until a shift is created and assigned."
              action={canCreate ? { label: 'Add Shift', onClick: () => setEditing({ form: { ...EMPTY_FORM } }) } : undefined}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {shifts.map(shift => {
                const span = spanMinutes(shift.startTime, shift.endTime);
                return (
                  <Card key={shift._id} className={shift.isActive ? '' : 'opacity-70'}>
                    <CardHeader>
                      <CardTitle className="flex items-center justify-between gap-2">
                        <span>{shift.name}</span>
                        <Badge variant="outline" className={`border-transparent ${TYPE_CLASS[shift.type] ?? 'bg-muted text-muted-foreground'}`}>
                          {TYPE_LABEL[shift.type] ?? shift.type}
                        </Badge>
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="space-y-2 text-sm">
                        <p className="flex items-center gap-1">
                          <strong>Time:</strong> {shift.startTime}–{shift.endTime}
                          {shift.overnight && <span className="inline-flex items-center gap-1 text-muted-foreground"><Moon className="h-3 w-3" /> next day</span>}
                          {span && <span className="text-muted-foreground">({describeSpan(span)})</span>}
                        </p>
                        <p><strong>Work days:</strong> {(shift.workDays ?? []).map(d => DAYS[d]?.slice(0, 3)).join(', ') || '—'}</p>
                        <p><strong>Grace:</strong> {shift.gracePeriodMinutes ?? 15} min · <strong>Break:</strong> {shift.breakDuration ?? 60} min</p>
                        <p className="flex items-center gap-1"><Users className="h-3 w-3" /> {shift.memberCount ?? 0} team member(s)</p>
                        <p><strong>Status:</strong> {shift.isActive ? 'Active' : 'Inactive'}</p>
                      </div>
                      <div className="flex flex-wrap gap-2 mt-4">
                        {canAssign && (
                          <Button variant="outline" size="sm" onClick={() => openAssign(shift)}>
                            <Users className="h-4 w-4 mr-1" /> Team members
                          </Button>
                        )}
                        {canUpdate && (
                          <Button
                            variant="outline"
                            size="sm"
                            aria-label={`Edit ${shift.name}`}
                            onClick={() => setEditing({
                              id: shift._id,
                              form: {
                                name: shift.name,
                                type: shift.type,
                                startTime: shift.startTime,
                                endTime: shift.endTime,
                                workDays: shift.workDays ?? [],
                                breakDuration: shift.breakDuration ?? 60,
                                gracePeriodMinutes: shift.gracePeriodMinutes ?? 15,
                                isActive: shift.isActive,
                              },
                            })}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button variant="outline" size="sm" aria-label={`Delete ${shift.name}`} onClick={() => setDeleteTarget(shift)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </PageShell>

      <Dialog open={!!editing} onOpenChange={(open) => { if (!open && !saving) setEditing(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.id ? 'Edit Shift' : 'Add Shift'}</DialogTitle>
            <DialogDescription>An end time earlier than the start makes a night shift that ends the next morning.</DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="shift-name">Shift name</Label>
                <Input id="shift-name" value={form.name} onChange={(e) => setForm({ name: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="shift-shift-type">Shift type</Label>
                <Select value={form.type} onValueChange={(value) => setForm({ type: value as ShiftType })}>
                  <SelectTrigger id="shift-shift-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TYPE_LABEL) as ShiftType[]).map(type => (
                      <SelectItem key={type} value={type}>{TYPE_LABEL[type]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="shift-start">Start</Label>
                  <Input id="shift-start" type="time" value={form.startTime} onChange={(e) => setForm({ startTime: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="shift-end">End</Label>
                  <Input id="shift-end" type="time" value={form.endTime} onChange={(e) => setForm({ endTime: e.target.value })} />
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {formSpan === null ? 'Start and end must differ.' : `${describeSpan(formSpan)}${formOvernight ? ', ending the next day' : ''}.`}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="shift-grace">Grace before late (minutes)</Label>
                  <Input id="shift-grace" type="number" min={0} max={120} value={form.gracePeriodMinutes} onChange={(e) => setForm({ gracePeriodMinutes: Number(e.target.value) })} />
                </div>
                <div>
                  <Label htmlFor="shift-break">Break (minutes)</Label>
                  <Input id="shift-break" type="number" min={0} value={form.breakDuration} onChange={(e) => setForm({ breakDuration: Number(e.target.value) })} />
                </div>
              </div>
              <div>
                <Label id="shift-work-days">Work days</Label>
                <p className="text-xs text-muted-foreground">The other days are this shift&apos;s weekly offs.</p>
                <div className="grid grid-cols-4 gap-2 mt-2" role="group" aria-labelledby="shift-work-days">
                  {DAYS.map((day, index) => (
                    <label key={day} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={form.workDays.includes(index)}
                        onCheckedChange={() => setForm({
                          workDays: form.workDays.includes(index)
                            ? form.workDays.filter(d => d !== index)
                            : [...form.workDays, index].sort((a, b) => a - b),
                        })}
                      />
                      {day.slice(0, 3)}
                    </label>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={form.isActive} onCheckedChange={(checked) => setForm({ isActive: !!checked })} />
                Active
              </label>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!assignTarget} onOpenChange={(open) => { if (!open && !assigning) setAssignTarget(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Team members on {assignTarget?.name}</DialogTitle>
            <DialogDescription>
              Select team members, then move them onto this shift or back to the organisation&apos;s standard day. It applies from their next check-in.
            </DialogDescription>
          </DialogHeader>
          <Input placeholder="Filter by name, ID or department…" value={memberFilter} onChange={(e) => setMemberFilter(e.target.value)} aria-label="Filter team members" />
          <div className="max-h-80 overflow-y-auto rounded-md border border-border">
            {membersLoading ? (
              <p className="p-4 text-sm text-muted-foreground">Loading team members…</p>
            ) : visibleMembers.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">No team members match.</p>
            ) : visibleMembers.map(member => {
              const current = shiftIdOf(member.shift);
              return (
                <label key={member._id} className="flex items-center gap-3 border-b border-border px-3 py-2 text-sm last:border-b-0">
                  <Checkbox checked={selected.has(member._id)} onCheckedChange={() => toggleMember(member._id)} />
                  <span className="flex-1">
                    <span className="font-medium text-foreground">{member.firstName} {member.lastName}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{member.teamMemberId}{member.department ? ` · ${member.department}` : ''}</span>
                  </span>
                  <span className={`text-xs ${current === assignTarget?._id ? 'text-success font-medium' : 'text-muted-foreground'}`}>
                    {current ? (current === assignTarget?._id ? 'On this shift' : shiftName.get(current) ?? 'Another shift') : 'Standard day'}
                  </span>
                </label>
              );
            })}
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <span className="mr-auto self-center text-sm text-muted-foreground">{selected.size} selected</span>
            <Button variant="outline" onClick={() => applyAssignment('unassign')} disabled={assigning || selected.size === 0}>
              Back to standard day
            </Button>
            <Button onClick={() => applyAssignment('assign')} disabled={assigning || selected.size === 0 || !assignTarget?.isActive}>
              {assigning ? 'Saving…' : 'Move to this shift'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open && !deleting) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget?.memberCount
                ? `${deleteTarget.memberCount} team member(s) are on this shift; move them first.`
                : 'Attendance already recorded is kept.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={deleting} onClick={(e) => { e.preventDefault(); confirmDelete(); }}>
              {deleting ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
