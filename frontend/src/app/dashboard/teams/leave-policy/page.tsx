"use client";

import { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  Plus, Pencil, Trash2, Copy, Search, Calendar,
  ChevronDown, ChevronUp, AlertTriangle, Flame, ShieldAlert,
  LayoutList, Clock, CheckCircle2, CalendarClock,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/PageHeader';
import { PageShell } from '@/components/shared/PageShell';
import EmptyState from '@/components/shared/EmptyState';
import { toast } from '@/components/ui/use-toast';
import api from '@/lib/api/client';
import { formatDate as formatDateIN } from '@/lib/format';
import { getErrorMessage } from '@/lib/errorHandler';
import { ErrorState } from '@/components/ui/error-state';
import { SubmitButton } from '@/components/ui/submit-button';

interface LeaveType {
  type: string;
  totalDays: number;
  carryForwardLimit: number;
  encashmentAllowed: boolean;
  maxEncashmentDays: number;
  unlimited?: boolean;
  requiresApproval: boolean;
  maxConsecutiveDays: number;
  documentRequired: boolean;
  priorityLevel: 'normal' | 'urgent' | 'critical' | 'sos';
}

interface LeavePolicy {
  _id: string;
  department: string;
  isDefault: boolean;
  leaveTypes: LeaveType[];
  validFrom?: string;
  validTo?: string;
  createdAt: string;
  updatedAt: string;
}

const PRIORITY_CONFIG = {
  normal:   { label: 'Normal',   icon: CheckCircle2,  className: 'text-muted-foreground' },
  urgent:   { label: 'Urgent',   icon: AlertTriangle, className: 'text-warning' },
  critical: { label: 'Critical', icon: Flame,         className: 'text-orange-600 dark:text-orange-400' },
  sos:      { label: 'SOS',      icon: ShieldAlert,   className: 'text-error' },
};

const formatDate = (d?: string) => (d ? formatDateIN(d) : null);

const getPolicyStatus = (policy: LeavePolicy): { label: string; variant: 'secondary' | 'outline' | 'destructive' } => {
  const now = new Date();
  if (!policy.validFrom && !policy.validTo) return { label: 'Always Active', variant: 'secondary' };
  const from = policy.validFrom ? new Date(policy.validFrom) : null;
  const to = policy.validTo ? new Date(policy.validTo) : null;
  if (from && from > now) return { label: 'Upcoming', variant: 'outline' };
  if (to && to < now) return { label: 'Expired', variant: 'destructive' };
  return { label: 'Active', variant: 'secondary' };
};

const totalDays = (policy: LeavePolicy) =>
  policy.leaveTypes.reduce((s, lt) => s + (lt.unlimited ? 0 : lt.totalDays), 0);

export default function LeavePolicyPage() {
  const router = useRouter();
  const [policies, setPolicies] = useState<LeavePolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [cloneId, setCloneId] = useState<string | null>(null);
  const [cloneDept, setCloneDept] = useState('');
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const fetchPolicies = async () => {
    try {
      setLoadError(null);
      const res = await api.get('/leave-policies');
      setPolicies(Array.isArray(res.data) ? res.data : (res.data?.data ?? []));
    } catch (error) {
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchPolicies(); }, []);

  const stats = useMemo(() => ({
    total: policies.length,
    totalLeaveTypes: policies.reduce((s, p) => s + p.leaveTypes.length, 0),
    active: policies.filter(p => getPolicyStatus(p).label === 'Active' || getPolicyStatus(p).label === 'Always Active').length,
  }), [policies]);

  const filtered = useMemo(() => {
    const list = policies.filter(p => {
      const dept = p.isDefault ? 'Default Policy' : (p.department || '');
      return dept.toLowerCase().includes(search.toLowerCase());
    });
    return [...list].sort((a, b) => {
      const deptA = a.isDefault ? 'Default Policy' : (a.department || '');
      const deptB = b.isDefault ? 'Default Policy' : (b.department || '');
      if (sort === 'az') return deptA.localeCompare(deptB);
      if (sort === 'za') return deptB.localeCompare(deptA);
      if (sort === 'oldest') return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [policies, search, sort]);

  const toggleExpand = (id: string) => setExpanded(prev => ({ ...prev, [id]: !prev[id] }));

  const handleDelete = async () => {
    if (!deleteId) return;
    setBusy(true);
    try {
      await api.delete(`/leave-policies/${deleteId}`);
      toast({ title: 'Success', description: 'Policy deleted' });
      setDeleteId(null);
      fetchPolicies();
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to delete policy'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const handleClone = async () => {
    if (!cloneId || !cloneDept.trim()) return toast({ title: 'Error', description: 'Department name is required', variant: 'destructive' });
    setBusy(true);
    try {
      await api.post(`/leave-policies/${cloneId}/clone`, { department: cloneDept });
      toast({ title: 'Success', description: 'Policy cloned successfully' });
      setCloneId(null);
      setCloneDept('');
      fetchPolicies();
    } catch (error) {
      toast({ title: 'Error', description: getErrorMessage(error, 'Failed to clone policy'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <TooltipProvider>
      <PageShell>
        <div className="space-y-6">

          {/* Header */}
          <PageHeader
            title="Absence Policies"
            description="Configure custom absence types and limits per department"
            icon={CalendarClock}
            actions={
              <Button onClick={() => router.push('/dashboard/teams/leave-policy/create')}>
                <Plus className="h-4 w-4 mr-2" />New Policy
              </Button>
            }
          />

          {/* Stats */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { label: 'Total Policies', value: stats.total, icon: LayoutList, color: 'text-info' },
              { label: 'Absence Types Configured', value: stats.totalLeaveTypes, icon: CalendarClock, color: 'text-primary' },
              { label: 'Active Policies', value: stats.active, icon: CheckCircle2, color: 'text-success' },
            ].map(s => (
              <Card key={s.label}>
                <CardContent className="p-4 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted-foreground">{s.label}</p>
                    <p className="text-2xl font-bold">{loading ? '—' : s.value}</p>
                  </div>
                  <s.icon className={`h-6 w-6 ${s.color}`} />
                </CardContent>
              </Card>
            ))}
          </div>

          {/* Search + Sort */}
          <div className="flex gap-3 items-center">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Search by department..."
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="newest">Newest First</SelectItem>
                <SelectItem value="oldest">Oldest First</SelectItem>
                <SelectItem value="az">A → Z</SelectItem>
                <SelectItem value="za">Z → A</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* List */}
          {loading ? (
            <div className="grid gap-4">
              {[1, 2, 3].map(i => (
                <Card key={i}>
                  <CardHeader>
                    <Skeleton className="h-6 w-48" />
                    <Skeleton className="h-4 w-72 mt-2" />
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-3 gap-3">
                      {[1, 2, 3].map(j => <Skeleton key={j} className="h-20 rounded-lg" />)}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : loadError !== null ? (
            <ErrorState error={loadError} fallback="Could not load absence policies" onRetry={fetchPolicies} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={Calendar}
              title={search ? 'No policies match your search.' : 'No absence policies configured yet.'}
              action={
                search
                  ? undefined
                  : {
                      label: 'Create First Policy',
                      onClick: () => router.push('/dashboard/teams/leave-policy/create'),
                    }
              }
            />
          ) : (
            <div className="grid gap-4">
              {filtered.map(policy => {
                const status = getPolicyStatus(policy);
                const isExpanded = expanded[policy._id] ?? false;
                const days = totalDays(policy);

                return (
                  <Card key={policy._id} className="transition-shadow hover:shadow-md">
                    <CardHeader className="pb-3">
                      <div className="flex justify-between items-start">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <CardTitle className="text-lg">{policy.isDefault ? 'Default Policy' : policy.department}</CardTitle>
                            {policy.isDefault && <Badge variant="secondary">Default</Badge>}
                            <Badge variant={status.variant}>{status.label}</Badge>
                          </div>
                          <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
                            <span className="flex items-center gap-1">
                              <CalendarClock className="h-3 w-3" />
                              {policy.leaveTypes.length} leave type{policy.leaveTypes.length !== 1 ? 's' : ''} · {days} days/year total
                            </span>
                            {(policy.validFrom || policy.validTo) && (
                              <span className="flex items-center gap-1">
                                <Calendar className="h-3 w-3" />
                                {formatDate(policy.validFrom) ?? '∞'} → {formatDate(policy.validTo) ?? '∞'}
                              </span>
                            )}
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              Updated {formatDate(policy.updatedAt)}
                            </span>
                          </div>
                        </div>
                        <div className="flex gap-1.5 shrink-0">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button size="sm" variant="outline" onClick={() => { setCloneId(policy._id); setCloneDept(''); }}>
                                <Copy className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Clone policy</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button size="sm" variant="outline" onClick={() => router.push(`/dashboard/teams/leave-policy/${policy._id}/edit`)}>
                                <Pencil className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Edit policy</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button size="sm" variant="destructive" onClick={() => setDeleteId(policy._id)}>
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Delete policy</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button size="sm" variant="ghost" onClick={() => toggleExpand(policy._id)}>
                                {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{isExpanded ? 'Collapse' : 'Expand'} leave types</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                    </CardHeader>

                    {isExpanded && (
                      <CardContent className="pt-0">
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                          {policy.leaveTypes.map((lt, i) => {
                            const pc = PRIORITY_CONFIG[lt.priorityLevel];
                            const PIcon = pc.icon;
                            return (
                              <div key={i} className="border rounded-lg p-3 space-y-2">
                                <div className="flex items-center justify-between">
                                  <p className="font-semibold text-sm">{lt.type}</p>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <span className={`flex items-center gap-1 text-xs font-medium ${pc.className}`}>
                                        <PIcon className="h-3.5 w-3.5" />
                                        {pc.label}
                                      </span>
                                    </TooltipTrigger>
                                    <TooltipContent>Priority: {pc.label}</TooltipContent>
                                  </Tooltip>
                                </div>
                                <p className="text-sm text-muted-foreground">
                                  {lt.unlimited ? 'No annual limit' : `${lt.totalDays} days/year`}
                                </p>
                                <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                                  {lt.maxConsecutiveDays > 0 && <span>Max consecutive: {lt.maxConsecutiveDays}d</span>}
                                  {lt.carryForwardLimit > 0 && <span>Carry forward: {lt.carryForwardLimit}d</span>}
                                </div>
                                <div className="flex flex-wrap gap-1">
                                  {lt.requiresApproval && <Badge variant="outline" className="text-xs">Approval</Badge>}
                                  {lt.documentRequired && <Badge variant="outline" className="text-xs">Doc required</Badge>}
                                  {lt.encashmentAllowed && (
                                    <Badge variant="outline" className="text-xs text-success">Encashable ({lt.maxEncashmentDays}d)</Badge>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </CardContent>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          {/* Clone Dialog */}
          <Dialog open={!!cloneId} onOpenChange={() => setCloneId(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Clone Absence Policy</DialogTitle>
              </DialogHeader>
              <p className="text-sm text-muted-foreground">All leave types will be copied. Enter a new department name for the cloned policy.</p>
              <div className="pt-2">
                <Label htmlFor="policy-new-department-name">New Department Name</Label>
                <Input id="policy-new-department-name"
                  value={cloneDept}
                  onChange={e => setCloneDept(e.target.value)}
                  placeholder="e.g. Marketing"
                />
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setCloneId(null)}>Cancel</Button>
                <SubmitButton type="button" pending={busy} onClick={handleClone}>Clone Policy</SubmitButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* Delete Dialog */}
          <Dialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete Absence Policy</DialogTitle>
              </DialogHeader>
              <p>Are you sure? This will remove all leave types configured under this policy.</p>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDeleteId(null)}>Cancel</Button>
                <SubmitButton type="button" variant="destructive" pending={busy} onClick={handleDelete}>Delete</SubmitButton>
              </DialogFooter>
            </DialogContent>
          </Dialog>

        </div>
      </PageShell>
    </TooltipProvider>
  );
}
