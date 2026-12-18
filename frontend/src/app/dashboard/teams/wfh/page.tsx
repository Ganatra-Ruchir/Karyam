"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle, Home, Plus, XCircle } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import wfhAPI, { WFHPolicy, WFHPolicyInput, WFHRequest, WFHStatus } from "@/lib/api/wfhAPI";
import { ReasonDialog } from "@/components/time/ReasonDialog";
import { formatDayOnly } from "@/lib/utils/dayKey";
import { getSocket } from "@/lib/socket";

const STATUS_VARIANT: Record<WFHStatus, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
  cancelled: "outline",
};
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const EMPTY_POLICY: WFHPolicyInput = {
  name: "",
  department: "",
  maxWFHDaysPerWeek: 2,
  maxWFHDaysPerMonth: 8,
  requiresApproval: true,
  mandatoryOfficeDays: [],
  advanceNoticeDays: 1,
  isDefault: false,
  isActive: true,
};

const nameOf = (m: WFHRequest["teamMember"]) =>
  typeof m === "string" ? m : `${m.firstName} ${m.lastName} (${m.teamMemberId})`;

export default function TeamWorkFromHomePage() {
  const { hasPermission } = useAuth();
  const canManagePolicies = hasPermission("update_leave_policy");
  const [queue, setQueue] = useState<WFHRequest[]>([]);
  const [history, setHistory] = useState<WFHRequest[]>([]);
  const [policies, setPolicies] = useState<WFHPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<WFHRequest | null>(null);

  const [editing, setEditing] = useState<{ id?: string; data: WFHPolicyInput } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [pending, all, policyList] = await Promise.all([
        wfhAPI.list({ scope: "team", status: "pending" }),
        wfhAPI.list({ scope: "all" }),
        canManagePolicies ? wfhAPI.policies() : Promise.resolve([] as WFHPolicy[]),
      ]);
      setQueue(pending);
      setHistory(all);
      setPolicies(policyList);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load work-from-home requests"));
    } finally {
      setLoading(false);
    }
  }, [canManagePolicies]);

  useEffect(() => { load(); }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const refetch = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(load, 500);
    };
    socket.on("wfh:created", refetch);
    socket.on("wfh:updated", refetch);
    return () => {
      socket.off("wfh:created", refetch);
      socket.off("wfh:updated", refetch);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const decide = async (request: WFHRequest, decision: "approved" | "rejected", note = "") => {
    setActing(request._id);
    try {
      await wfhAPI.decide(request._id, decision, note);
      toast({ title: decision === "approved" ? "Approved" : "Rejected" });
      setRejecting(null);
      load();
    } catch (error) {
      toast({ title: "Not saved", description: describeRequestError(error, "Could not record the decision"), variant: "destructive" });
    } finally {
      setActing(null);
    }
  };

  const savePolicy = async () => {
    if (!editing) return;
    if (!editing.data.name.trim()) return toast({ title: "A policy name is required", variant: "destructive" });
    setSaving(true);
    try {
      const body = { ...editing.data, name: editing.data.name.trim(), department: editing.data.department?.trim() || undefined };
      if (editing.id) await wfhAPI.updatePolicy(editing.id, body);
      else await wfhAPI.createPolicy(body);
      toast({ title: "Policy saved" });
      setEditing(null);
      load();
    } catch (error) {
      toast({ title: "Not saved", description: describeRequestError(error, "Could not save the policy"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const requestRows = (list: WFHRequest[], withActions: boolean) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Team Member</TableHead>
          <TableHead>Dates</TableHead>
          <TableHead>Days</TableHead>
          <TableHead>Reason / plan</TableHead>
          <TableHead>Status</TableHead>
          {withActions && <TableHead className="text-right">Decision</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.map(r => (
          <TableRow key={r._id}>
            <TableCell className="font-medium text-foreground">{nameOf(r.teamMember)}</TableCell>
            <TableCell>{formatDayOnly(r.startDate)}{r.endDate !== r.startDate ? ` – ${formatDayOnly(r.endDate)}` : ""}</TableCell>
            <TableCell>{r.totalDays}</TableCell>
            <TableCell className="max-w-sm">
              <p className="truncate">{r.reason}</p>
              {r.workPlan && <p className="truncate text-xs text-muted-foreground">{r.workPlan}</p>}
              {r.rejectionReason && <p className="text-xs text-destructive">Rejected: {r.rejectionReason}</p>}
            </TableCell>
            <TableCell><Badge variant={STATUS_VARIANT[r.status]} className="capitalize">{r.status}</Badge></TableCell>
            {withActions && (
              <TableCell className="space-x-2 text-right">
                <Button size="sm" onClick={() => decide(r, "approved")} disabled={acting === r._id}><CheckCircle className="mr-1 h-4 w-4" /> Approve</Button>
                <Button size="sm" variant="outline" onClick={() => setRejecting(r)} disabled={acting === r._id}><XCircle className="mr-1 h-4 w-4" /> Reject</Button>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  const toggleDay = (day: number) => {
    if (!editing) return;
    const days = editing.data.mandatoryOfficeDays.includes(day)
      ? editing.data.mandatoryOfficeDays.filter(d => d !== day)
      : [...editing.data.mandatoryOfficeDays, day].sort();
    setEditing({ ...editing, data: { ...editing.data, mandatoryOfficeDays: days } });
  };

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader title="Team Work From Home" description="Decide your team's work-from-home requests and manage the policies they are checked against." icon={Home} />

          {loadError ? (
            <Card><CardContent className="space-y-2 pt-6">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={load}>Try again</Button>
            </CardContent></Card>
          ) : (
            <Tabs defaultValue="queue">
              <TabsList>
                <TabsTrigger value="queue">Awaiting my decision ({queue.length})</TabsTrigger>
                <TabsTrigger value="history">All requests</TabsTrigger>
                {canManagePolicies && <TabsTrigger value="policies">Policies</TabsTrigger>}
              </TabsList>
              <TabsContent value="queue">
                <Card><CardContent className="pt-6">
                  {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
                    : queue.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>
                    : requestRows(queue, true)}
                </CardContent></Card>
              </TabsContent>
              <TabsContent value="history">
                <Card><CardContent className="pt-6">
                  {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
                    : history.length === 0 ? <p className="text-sm text-muted-foreground">No requests.</p>
                    : requestRows(history, false)}
                </CardContent></Card>
              </TabsContent>
              {canManagePolicies && (
                <TabsContent value="policies">
                  <Card>
                    <CardHeader className="flex flex-row items-center justify-between space-y-0">
                      <CardTitle className="text-base">Policies</CardTitle>
                      <Button size="sm" onClick={() => setEditing({ data: { ...EMPTY_POLICY } })}><Plus className="mr-1 h-4 w-4" /> New policy</Button>
                    </CardHeader>
                    <CardContent>
                      {policies.length === 0 ? <p className="text-sm text-muted-foreground">No policies yet. Without one, nobody can request work from home.</p> : (
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Name</TableHead>
                              <TableHead>Applies to</TableHead>
                              <TableHead>Limits</TableHead>
                              <TableHead>Office days</TableHead>
                              <TableHead>Status</TableHead>
                              <TableHead className="text-right">Edit</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {policies.map(p => (
                              <TableRow key={p._id}>
                                <TableCell className="font-medium text-foreground">{p.name}</TableCell>
                                <TableCell>{p.isDefault ? "Everyone (default)" : p.department || "—"}</TableCell>
                                <TableCell>{p.maxWFHDaysPerWeek}/week, {p.maxWFHDaysPerMonth}/month, {p.advanceNoticeDays}d notice</TableCell>
                                <TableCell>{p.mandatoryOfficeDays?.length ? p.mandatoryOfficeDays.map(d => WEEKDAYS[d]).join(", ") : "—"}</TableCell>
                                <TableCell><Badge variant={p.isActive ? "default" : "outline"}>{p.isActive ? "Active" : "Inactive"}</Badge></TableCell>
                                <TableCell className="text-right">
                                  <Button size="sm" variant="outline" onClick={() => setEditing({ id: p._id, data: { ...EMPTY_POLICY, ...p, department: p.department ?? "" } })}>Edit</Button>
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
              )}
            </Tabs>
          )}
        </div>
      </PageShell>

      <ReasonDialog
        open={!!rejecting}
        title="Reject work from home"
        description={rejecting ? `${nameOf(rejecting.teamMember)} — ${formatDayOnly(rejecting.startDate)} to ${formatDayOnly(rejecting.endDate)}` : undefined}
        confirmLabel="Reject"
        busy={!!rejecting && acting === rejecting._id}
        onConfirm={note => rejecting && decide(rejecting, "rejected", note)}
        onCancel={() => setRejecting(null)}
      />

      <Dialog open={!!editing} onOpenChange={next => { if (!next && !saving) setEditing(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing?.id ? "Edit policy" : "New policy"}</DialogTitle>
            <DialogDescription>A department&apos;s policy applies to its team members; the default applies to everyone else.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="pol-name">Name</Label>
                  <Input id="pol-name" value={editing.data.name} onChange={e => setEditing({ ...editing, data: { ...editing.data, name: e.target.value } })} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pol-dept">Department</Label>
                  <Input id="pol-dept" value={editing.data.department ?? ""} disabled={editing.data.isDefault} placeholder={editing.data.isDefault ? "All departments" : "e.g. Engineering"}
                    onChange={e => setEditing({ ...editing, data: { ...editing.data, department: e.target.value } })} />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                {([['maxWFHDaysPerWeek', 'Days a week'], ['maxWFHDaysPerMonth', 'Days a month'], ['advanceNoticeDays', 'Notice (days)']] as const).map(([field, label]) => (
                  <div key={field} className="space-y-2">
                    <Label htmlFor={`pol-${field}`}>{label}</Label>
                    <Input id={`pol-${field}`} type="number" min={0} max={31} value={editing.data[field]}
                      onChange={e => setEditing({ ...editing, data: { ...editing.data, [field]: Number(e.target.value) } })} />
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <Label id="wfh-office-days">Mandatory office days</Label>
                <div className="flex flex-wrap gap-2" role="group" aria-labelledby="wfh-office-days">
                  {WEEKDAYS.map((label, day) => (
                    <Button key={label} type="button" size="sm" variant={editing.data.mandatoryOfficeDays.includes(day) ? "default" : "outline"} onClick={() => toggleDay(day)}>{label}</Button>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {([['requiresApproval', 'Needs approval'], ['isDefault', 'Default policy'], ['isActive', 'Active']] as const).map(([field, label]) => (
                  <label key={field} className="flex items-center gap-2 text-sm text-foreground">
                    <Switch checked={editing.data[field]} onCheckedChange={checked => setEditing({ ...editing, data: { ...editing.data, [field]: checked } })} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={savePolicy} disabled={saving}>{saving ? "Saving…" : "Save policy"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
