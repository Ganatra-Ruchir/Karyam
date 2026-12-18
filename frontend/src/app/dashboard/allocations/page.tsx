"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Pencil, Plus, Users, X, XCircle } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { usePermissions } from "@/contexts/PermissionContext";
import { useSocketEvent } from "@/lib/socket";
import { formatDate, toDateInputValue, todayInputValue } from "@/lib/format";
import allocationsAPI, {
  Allocation,
  AllocationConflict,
  AllocationStatus,
  CapacityRefusal,
  MemberUtilisation,
  UtilisationPeriod,
  capacityRefusalFrom,
} from "@/lib/api/allocationsAPI";

/**
 * Resource allocation: who is committed to which project, how much of them,
 * and when. Utilisation is per period — two 60% allocations a month apart are
 * no conflict — so every figure here is shown against dates.
 */

const DAY_MS = 86_400_000;
/** Today as YYYY-MM-DD on the organisation's calendar. */
const todayKey = () => todayInputValue();
/** Calendar arithmetic on a YYYY-MM-DD day, done at UTC midnight so it never shifts. */
const addDays = (day: string, n: number) =>
  toDateInputValue(new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS), "UTC");
/** Allocation dates are calendar days stored at UTC midnight. */
const formatDay = (iso: string) => formatDate(iso, "medium", "UTC");
const formatSpan = (from: string, to: string) =>
  from.slice(0, 10) === to.slice(0, 10) ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;

const memberName = (m: Allocation["teamMember"]) =>
  typeof m === "object" && m ? `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "Team member" : "Team member";
const projectName = (p: Allocation["project"]) =>
  typeof p === "object" && p ? p.name || "Untitled project" : "Project";
const idOf = (v: { _id: string } | string) => (typeof v === "object" ? v._id : v);

const STATUS_VARIANT: Record<AllocationStatus, "success" | "warning" | "secondary" | "outline"> = {
  active: "success",
  pending: "warning",
  completed: "secondary",
  cancelled: "outline",
};
const STATUS_LABEL: Record<AllocationStatus, string> = {
  active: "Active",
  pending: "Pending",
  completed: "Completed",
  cancelled: "Cancelled",
};

function UtilisationBar({ total }: { total: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <div
        className={`h-full rounded-full ${total > 100 ? "bg-destructive" : "bg-primary"}`}
        style={{ width: `${Math.min(total, 100)}%` }}
      />
    </div>
  );
}

function PeakBadge({ peak }: { peak: number }) {
  const variant = peak > 100 ? "destructive" : peak >= 80 ? "warning" : "secondary";
  return <Badge variant={variant}>{peak}% peak</Badge>;
}

function PeriodList({ periods }: { periods: UtilisationPeriod[] }) {
  if (periods.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing allocated in this range.</p>;
  }
  return (
    <ul className="space-y-3">
      {periods.map((p) => (
        <li key={`${p.from}-${p.to}`} className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-foreground">{formatSpan(p.from, p.to)}</span>
            <span className={p.total > 100 ? "font-semibold text-destructive" : "text-muted-foreground"}>
              {p.total}%
            </span>
          </div>
          <UtilisationBar total={p.total} />
          <p className="text-xs text-muted-foreground">
            {p.allocations
              .map((a) => `${a.projectName ?? "Project"} ${a.percentage}%${a.role ? ` (${a.role})` : ""}`)
              .join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}

interface PickedOption {
  _id: string;
  name: string;
}

/** Search-as-you-type picker over the members or projects an allocation can name. */
function OptionPicker({
  kind,
  value,
  onChange,
  placeholder,
  disabled,
  id,
}: {
  kind: "members" | "projects";
  value: PickedOption | null;
  onChange: (value: PickedOption | null) => void;
  placeholder: string;
  disabled?: boolean;
  id?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PickedOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await allocationsAPI.options({ search: query.trim(), kind, limit: 20 });
        if (!cancelled) {
          setResults(kind === "members" ? data.members : data.projects);
          setFailed(false);
        }
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, kind]);

  if (value) {
    return (
      <div className="flex h-10 items-center justify-between rounded-md border border-border bg-background px-3 text-sm">
        <span className="truncate text-foreground">{value.name}</span>
        {!disabled && (
          <button
            type="button"
            className="ml-2 text-muted-foreground hover:text-foreground"
            onClick={() => onChange(null)}
            aria-label={`Clear ${kind === "members" ? "team member" : "project"}`}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative">
      <Input
        id={id}
        value={query}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        autoComplete="off"
        aria-label={id ? undefined : placeholder}
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border bg-popover shadow-md">
          {searching && results.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">Searching…</p>
          ) : failed ? (
            <p className="p-2 text-sm text-destructive">Could not load the list. Try again.</p>
          ) : results.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">No matches</p>
          ) : (
            results.map((r) => (
              <button
                key={r._id}
                type="button"
                className="block w-full px-3 py-2 text-left text-sm text-foreground hover:bg-muted"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange({ _id: r._id, name: r.name });
                  setQuery("");
                  setOpen(false);
                }}
              >
                {r.name}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

interface FormState {
  member: PickedOption | null;
  project: PickedOption | null;
  percentage: string;
  startDate: string;
  endDate: string;
  role: string;
  notes: string;
  status: Exclude<AllocationStatus, "cancelled">;
}

const emptyForm = (): FormState => ({
  member: null,
  project: null,
  percentage: "100",
  startDate: todayKey(),
  endDate: addDays(todayKey(), 29),
  role: "",
  notes: "",
  status: "active",
});

const formFrom = (a: Allocation): FormState => ({
  member: { _id: idOf(a.teamMember), name: memberName(a.teamMember) },
  project: { _id: idOf(a.project), name: projectName(a.project) },
  percentage: String(a.percentage),
  startDate: a.startDate.slice(0, 10),
  endDate: a.endDate.slice(0, 10),
  role: a.role ?? "",
  notes: a.notes ?? "",
  status: a.status === "cancelled" ? "active" : a.status,
});

function AllocationDialog({
  open,
  editing,
  onClose,
  onSaved,
}: {
  open: boolean;
  editing: Allocation | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<FormState>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capacity, setCapacity] = useState<CapacityRefusal | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(editing ? formFrom(editing) : emptyForm());
    setError(null);
    setCapacity(null);
  }, [open, editing]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setCapacity(null);
    setError(null);
  };

  const submit = async () => {
    const pct = Number(form.percentage);
    if (!form.member || !form.project) return setError("Choose a team member and a project.");
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) return setError("Percentage must be a whole number from 1 to 100.");
    if (!form.startDate || !form.endDate) return setError("Choose a start and an end date.");
    if (form.endDate < form.startDate) return setError("The end date cannot be before the start date.");

    const body = {
      project: form.project._id,
      percentage: pct,
      startDate: form.startDate,
      endDate: form.endDate,
      role: form.role.trim(),
      notes: form.notes.trim(),
      status: form.status,
    };

    setSaving(true);
    try {
      if (editing) {
        await allocationsAPI.update(editing._id, body);
        toast({ title: "Allocation updated" });
      } else {
        await allocationsAPI.create({ ...body, teamMember: form.member._id });
        toast({ title: "Allocation created" });
      }
      onSaved();
      onClose();
    } catch (err) {
      const refusal = capacityRefusalFrom(err);
      if (refusal) setCapacity(refusal);
      else setError(describeRequestError(err, "Could not save the allocation"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit Allocation" : "New Allocation"}</DialogTitle>
          <DialogDescription>
            Allocations that overlap in time may commit at most 100% of a team member.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="alloc-member">Team Member</Label>
            <OptionPicker
              id="alloc-member"
              kind="members"
              value={form.member}
              onChange={(v) => set("member", v)}
              placeholder="Search team members"
              disabled={!!editing}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="alloc-project">Project</Label>
            <OptionPicker
              id="alloc-project"
              kind="projects"
              value={form.project}
              onChange={(v) => set("project", v)}
              placeholder="Search projects"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="alloc-pct">Allocation %</Label>
              <Input
                id="alloc-pct"
                type="number"
                min={1}
                max={100}
                step={1}
                value={form.percentage}
                onChange={(e) => set("percentage", e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alloc-start">Start</Label>
              <Input id="alloc-start" type="date" value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alloc-end">End</Label>
              <Input
                id="alloc-end"
                type="date"
                min={form.startDate || undefined}
                value={form.endDate}
                onChange={(e) => set("endDate", e.target.value)}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="alloc-role">Role (optional)</Label>
              <Input id="alloc-role" maxLength={100} value={form.role} onChange={(e) => set("role", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alloc-status">Status</Label>
              <Select value={form.status} onValueChange={(v) => set("status", v as FormState["status"])}>
                <SelectTrigger id="alloc-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="alloc-notes">Notes (optional)</Label>
            <Textarea id="alloc-notes" rows={2} maxLength={1000} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </div>

          {capacity && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm" role="alert">
              <p className="flex items-start gap-2 font-medium text-destructive">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {capacity.message}
              </p>
              {capacity.conflicts.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 pl-6 text-muted-foreground">
                  {capacity.conflicts.map((c) => (
                    <li key={c.allocationId}>
                      {c.projectName ?? "Project"}: {c.percentage}%{c.role ? ` (${c.role})` : ""}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {editing ? "Save Changes" : "Create Allocation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useLoader<T>(load: () => Promise<T>, fallback: string, deps: React.DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    load()
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(describeRequestError(err, fallback));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error };
}

function LoadState({ loading, error }: { loading: boolean; error: string | null }) {
  if (loading) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (error) return <p className="py-6 text-center text-sm text-destructive">{error}</p>;
  return null;
}

function MyWorkload({ from, to, refreshKey }: { from: string; to: string; refreshKey: number }) {
  const { data, loading, error } = useLoader(
    () => allocationsAPI.mine({ from, to }),
    "Could not load your allocations",
    [from, to, refreshKey],
  );

  if (loading || error || !data) return <LoadState loading={loading} error={error} />;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            Your Utilisation
            <PeakBadge peak={data.peak} />
          </CardTitle>
          <CardDescription>{formatSpan(from, to)}</CardDescription>
        </CardHeader>
        <CardContent>
          <PeriodList periods={data.periods} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your Allocations</CardTitle>
        </CardHeader>
        <CardContent>
          {data.allocations.length === 0 ? (
            <p className="text-sm text-muted-foreground">You have no project allocations in this range.</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.allocations.map((a) => (
                <li key={a._id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-foreground">{projectName(a.project)}</p>
                    <p className="text-muted-foreground">
                      {formatSpan(a.startDate, a.endDate)}{a.role ? ` · ${a.role}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground">{a.percentage}%</span>
                    <Badge variant={STATUS_VARIANT[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function AllocationList({
  from,
  to,
  refreshKey,
  canUpdate,
  canDelete,
  onEdit,
  onCancel,
}: {
  from: string;
  to: string;
  refreshKey: number;
  canUpdate: boolean;
  canDelete: boolean;
  onEdit: (a: Allocation) => void;
  onCancel: (a: Allocation) => void;
}) {
  const [member, setMember] = useState<PickedOption | null>(null);
  const [project, setProject] = useState<PickedOption | null>(null);
  const [status, setStatus] = useState<AllocationStatus | "all">("all");
  const [page, setPage] = useState(1);

  useEffect(() => setPage(1), [member, project, status, from, to]);

  const { data, loading, error } = useLoader(
    () =>
      allocationsAPI.list({
        teamMember: member?._id,
        project: project?._id,
        status: status === "all" ? undefined : status,
        from,
        to,
        page,
        limit: 25,
      }),
    "Could not load allocations",
    [member, project, status, from, to, page, refreshKey],
  );

  const pages = data?.pagination?.pages ?? 1;

  return (
    <Card>
      <CardContent className="space-y-4 pt-6">
        <div className="grid gap-3 sm:grid-cols-3">
          <OptionPicker kind="members" value={member} onChange={setMember} placeholder="Filter by team member" />
          <OptionPicker kind="projects" value={project} onChange={setProject} placeholder="Filter by project" />
          <Select value={status} onValueChange={(v) => setStatus(v as AllocationStatus | "all")}>
            <SelectTrigger aria-label="Filter by status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All except cancelled</SelectItem>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="completed">Completed</SelectItem>
              <SelectItem value="cancelled">Cancelled</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {loading || error || !data ? (
          <LoadState loading={loading} error={error} />
        ) : data.data.length === 0 ? (
          <EmptyState icon={Users} title="No allocations" description="Nothing matches these filters in this date range." />
        ) : (
          <>
            <div className="divide-y divide-border rounded-md border border-border">
              {data.data.map((a) => (
                <div key={a._id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">
                      {memberName(a.teamMember)} <span className="text-muted-foreground">on</span> {projectName(a.project)}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {formatSpan(a.startDate, a.endDate)}{a.role ? ` · ${a.role}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-12 text-right font-semibold text-foreground">{a.percentage}%</span>
                    <Badge variant={STATUS_VARIANT[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                    {canUpdate && a.status !== "cancelled" && (
                      <Button size="sm" variant="ghost" onClick={() => onEdit(a)} aria-label="Edit allocation">
                        <Pencil className="h-4 w-4" />
                      </Button>
                    )}
                    {canDelete && a.status !== "cancelled" && (
                      <Button size="sm" variant="ghost" onClick={() => onCancel(a)} aria-label="Cancel allocation">
                        <XCircle className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-between text-sm text-muted-foreground">
              <span>
                {data.pagination.total} allocation{data.pagination.total === 1 ? "" : "s"} · page {page} of {Math.max(1, pages)}
              </span>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function MemberCard({ member }: { member: { teamMember: MemberUtilisation["teamMember"]; peak: number; periods: UtilisationPeriod[] } }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="truncate">{member.teamMember.name}</span>
          <PeakBadge peak={member.peak} />
        </CardTitle>
        {member.teamMember.department && <CardDescription>{member.teamMember.department}</CardDescription>}
      </CardHeader>
      <CardContent>
        <PeriodList periods={member.periods} />
      </CardContent>
    </Card>
  );
}

function UtilisationView({ from, to, refreshKey }: { from: string; to: string; refreshKey: number }) {
  const [project, setProject] = useState<PickedOption | null>(null);
  const { data, loading, error } = useLoader(
    () => allocationsAPI.utilisation({ from, to, project: project?._id }),
    "Could not load utilisation",
    [from, to, project, refreshKey],
  );

  return (
    <div className="space-y-4">
      <div className="max-w-sm">
        <OptionPicker kind="projects" value={project} onChange={setProject} placeholder="Only people on a project" />
      </div>
      {loading || error || !data ? (
        <LoadState loading={loading} error={error} />
      ) : data.members.length === 0 ? (
        <EmptyState icon={Users} title="No one is allocated" description="No committed allocations fall in this range." />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.members.map((m) => <MemberCard key={m.teamMember._id} member={m} />)}
        </div>
      )}
    </div>
  );
}

function ConflictView({ from, to, refreshKey }: { from: string; to: string; refreshKey: number }) {
  const { data, loading, error } = useLoader(
    () => allocationsAPI.conflicts({ from, to }),
    "Could not load conflicts",
    [from, to, refreshKey],
  );

  if (loading || error || !data) return <LoadState loading={loading} error={error} />;
  if (data.conflicts.length === 0) {
    return <EmptyState icon={Users} title="No one is over-allocated" description="Every team member stays at or under 100% in this range." />;
  }
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {data.conflicts.map((c: AllocationConflict) => <MemberCard key={c.teamMember._id} member={c} />)}
    </div>
  );
}

export default function AllocationsPage() {
  const { hasPermission } = usePermissions();
  const canView = hasPermission("view_allocations");
  const canCreate = hasPermission("create_allocation");
  const canUpdate = hasPermission("update_allocation");
  const canDelete = hasPermission("delete_allocation");

  const [from, setFrom] = useState(todayKey);
  const [to, setTo] = useState(() => addDays(todayKey(), 89));
  const [refreshKey, setRefreshKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Allocation | null>(null);
  const [cancelling, setCancelling] = useState<Allocation | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  // Someone else created, changed or cancelled an allocation: refetch.
  useSocketEvent("allocation:changed", refresh, [refresh], true);

  const rangeValid = !!from && !!to && to >= from;

  const confirmCancel = async () => {
    if (!cancelling) return;
    setCancelBusy(true);
    try {
      await allocationsAPI.cancel(cancelling._id);
      toast({ title: "Allocation cancelled" });
      setCancelling(null);
      refresh();
    } catch (err) {
      toast({ title: "Could not cancel the allocation", description: describeRequestError(err, "Try again."), variant: "destructive" });
    } finally {
      setCancelBusy(false);
    }
  };

  const rangeControls = (
    <div className="flex flex-wrap items-end gap-3">
      <div className="space-y-1">
        <Label htmlFor="range-from" className="text-xs text-muted-foreground">From</Label>
        <Input id="range-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-40" />
      </div>
      <div className="space-y-1">
        <Label htmlFor="range-to" className="text-xs text-muted-foreground">To</Label>
        <Input id="range-to" type="date" min={from || undefined} value={to} onChange={(e) => setTo(e.target.value)} className="w-40" />
      </div>
      {!rangeValid && <p className="pb-2 text-sm text-destructive">The end of the range must not be before its start.</p>}
    </div>
  );

  return (
    <>
      <PageShell>
        <PageHeader
          title="Resource Allocation"
          description="Who is committed to which project, how much, and when."
          icon={Users}
          actions={canCreate ? (
            <Button onClick={() => { setEditing(null); setDialogOpen(true); }}>
              <Plus className="mr-2 h-4 w-4" /> New Allocation
            </Button>
          ) : undefined}
        />

        <div className="mb-4">{rangeControls}</div>

        {!rangeValid ? null : canView ? (
          <Tabs defaultValue="allocations" className="space-y-4">
            <TabsList>
              <TabsTrigger value="allocations">Allocations</TabsTrigger>
              <TabsTrigger value="utilisation">Utilisation</TabsTrigger>
              <TabsTrigger value="conflicts">Conflicts</TabsTrigger>
              <TabsTrigger value="mine">My Workload</TabsTrigger>
            </TabsList>
            <TabsContent value="allocations">
              <AllocationList
                from={from}
                to={to}
                refreshKey={refreshKey}
                canUpdate={canUpdate}
                canDelete={canDelete}
                onEdit={(a) => { setEditing(a); setDialogOpen(true); }}
                onCancel={setCancelling}
              />
            </TabsContent>
            <TabsContent value="utilisation">
              <UtilisationView from={from} to={to} refreshKey={refreshKey} />
            </TabsContent>
            <TabsContent value="conflicts">
              <ConflictView from={from} to={to} refreshKey={refreshKey} />
            </TabsContent>
            <TabsContent value="mine">
              <MyWorkload from={from} to={to} refreshKey={refreshKey} />
            </TabsContent>
          </Tabs>
        ) : (
          <MyWorkload from={from} to={to} refreshKey={refreshKey} />
        )}
      </PageShell>

      <AllocationDialog
        open={dialogOpen}
        editing={editing}
        onClose={() => { setDialogOpen(false); setEditing(null); }}
        onSaved={refresh}
      />

      <AlertDialog open={!!cancelling} onOpenChange={(o) => { if (!o && !cancelBusy) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this allocation?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling
                ? `${memberName(cancelling.teamMember)} on ${projectName(cancelling.project)}, ${cancelling.percentage}% from ${formatSpan(cancelling.startDate, cancelling.endDate)}. It stays in history and stops counting towards their capacity.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelBusy}>Keep It</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); confirmCancel(); }}
              disabled={cancelBusy}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {cancelBusy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Cancel Allocation
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
