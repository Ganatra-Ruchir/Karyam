"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, Clock, Plus, XCircle } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import overtimeAPI, { Overtime, OvertimeStatus } from "@/lib/api/overtimeAPI";
import teamMembersAPI from "@/lib/api/teamMemberAPI";
import { ReasonDialog } from "@/components/time/ReasonDialog";
import { formatDayOnly, localDayKey } from "@/lib/utils/dayKey";
import { getSocket } from "@/lib/socket";

const STATUS_VARIANT: Record<OvertimeStatus, "default" | "secondary" | "destructive"> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
};

interface MemberOption { _id: string; firstName: string; lastName: string; teamMemberId: string }

const memberLabel = (m: Overtime["teamMember"]) => (m ? `${m.firstName} ${m.lastName} (${m.teamMemberId})` : "—");

export default function TeamOvertimePage() {
  const { hasPermission } = useAuth();
  const canFileForOthers = hasPermission("create_overtime");
  const [tab, setTab] = useState<"queue" | "all">("queue");
  const [queue, setQueue] = useState<Overtime[]>([]);
  const [records, setRecords] = useState<Overtime[]>([]);
  const [status, setStatus] = useState<OvertimeStatus | "all">("all");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<Overtime | null>(null);

  const [fileOpen, setFileOpen] = useState(false);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [form, setForm] = useState({ teamMember: "", date: "", hours: "1", reason: "" });
  const [filing, setFiling] = useState(false);
  const today = useMemo(() => localDayKey(), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [pending, all] = await Promise.all([
        overtimeAPI.list({ scope: "team", status: "pending" }),
        overtimeAPI.list({ scope: "all", ...(status !== "all" ? { status } : {}) }),
      ]);
      setQueue(pending);
      setRecords(all);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load overtime"));
    } finally {
      setLoading(false);
    }
  }, [status]);

  useEffect(() => { load(); }, [load]);

  // Socket events carry ids only; refetch, debounced so a burst costs one request.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const refetch = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(load, 500);
    };
    socket.on("overtime:created", refetch);
    socket.on("overtime:updated", refetch);
    return () => {
      socket.off("overtime:created", refetch);
      socket.off("overtime:updated", refetch);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  const openFile = async () => {
    setFileOpen(true);
    if (members.length === 0) {
      try {
        setMembers(await teamMembersAPI.getAll({ status: "active" }));
      } catch (error) {
        toast({ title: "Could not load team members", description: describeRequestError(error, "Team members unavailable"), variant: "destructive" });
      }
    }
  };

  const approve = async (claim: Overtime) => {
    setActing(claim._id);
    try {
      await overtimeAPI.approve(claim._id);
      toast({ title: "Overtime approved" });
      load();
    } catch (error) {
      toast({ title: "Not approved", description: describeRequestError(error, "Could not approve"), variant: "destructive" });
    } finally {
      setActing(null);
    }
  };

  const reject = async (reason: string) => {
    if (!rejecting) return;
    setActing(rejecting._id);
    try {
      await overtimeAPI.reject(rejecting._id, reason);
      toast({ title: "Overtime rejected" });
      setRejecting(null);
      load();
    } catch (error) {
      toast({ title: "Not rejected", description: describeRequestError(error, "Could not reject"), variant: "destructive" });
    } finally {
      setActing(null);
    }
  };

  const file = async () => {
    const hours = Number(form.hours);
    if (!form.teamMember || !form.date || !form.reason.trim()) {
      return toast({ title: "Team member, date and reason are required", variant: "destructive" });
    }
    setFiling(true);
    try {
      await overtimeAPI.claim({ teamMember: form.teamMember, date: form.date, hours, reason: form.reason.trim() });
      toast({ title: "Overtime recorded", description: "It goes to the team member's approver like any claim." });
      setFileOpen(false);
      setForm({ teamMember: "", date: "", hours: "1", reason: "" });
      load();
    } catch (error) {
      toast({ title: "Not recorded", description: describeRequestError(error, "Could not record overtime"), variant: "destructive" });
    } finally {
      setFiling(false);
    }
  };

  const rows = (list: Overtime[], decide: boolean) => (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Team Member</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Hours</TableHead>
          <TableHead>Reason</TableHead>
          <TableHead>Status</TableHead>
          {decide && <TableHead className="text-right">Decision</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {list.map(c => (
          <TableRow key={c._id}>
            <TableCell className="font-medium text-foreground">{memberLabel(c.teamMember)}</TableCell>
            <TableCell>{formatDayOnly(c.date)}</TableCell>
            <TableCell>{c.hours}</TableCell>
            <TableCell className="max-w-xs">
              <p className="truncate">{c.reason}</p>
              {c.rejectionReason && <p className="text-xs text-destructive">Rejected: {c.rejectionReason}</p>}
            </TableCell>
            <TableCell><Badge variant={STATUS_VARIANT[c.status]} className="capitalize">{c.status}</Badge></TableCell>
            {decide && (
              <TableCell className="text-right space-x-2">
                <Button size="sm" onClick={() => approve(c)} disabled={acting === c._id}>
                  <CheckCircle className="mr-1 h-4 w-4" /> Approve
                </Button>
                <Button size="sm" variant="outline" onClick={() => setRejecting(c)} disabled={acting === c._id}>
                  <XCircle className="mr-1 h-4 w-4" /> Reject
                </Button>
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Team Overtime"
            description="Decide your team's overtime claims. Team Members claim their own from My Overtime."
            icon={Clock}
            actions={canFileForOthers ? <Button onClick={openFile}><Plus className="mr-2 h-4 w-4" /> Record for a team member</Button> : undefined}
          />

          {loadError ? (
            <Card><CardContent className="space-y-2 pt-6">
              <p className="text-sm text-destructive">{loadError}</p>
              <Button variant="outline" size="sm" onClick={load}>Try again</Button>
            </CardContent></Card>
          ) : (
            <Tabs value={tab} onValueChange={v => setTab(v as "queue" | "all")}>
              <TabsList>
                <TabsTrigger value="queue">Awaiting my decision ({queue.length})</TabsTrigger>
                <TabsTrigger value="all">All records</TabsTrigger>
              </TabsList>
              <TabsContent value="queue">
                <Card><CardContent className="pt-6">
                  {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
                    : queue.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>
                    : rows(queue, true)}
                </CardContent></Card>
              </TabsContent>
              <TabsContent value="all">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between space-y-0">
                    <CardTitle className="text-base">Overtime you can see</CardTitle>
                    <Select value={status} onValueChange={v => setStatus(v as OvertimeStatus | "all")}>
                      <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        <SelectItem value="pending">Pending</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                      </SelectContent>
                    </Select>
                  </CardHeader>
                  <CardContent>
                    {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
                      : records.length === 0 ? <p className="text-sm text-muted-foreground">No overtime records.</p>
                      : rows(records, false)}
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          )}
        </div>
      </PageShell>

      <ReasonDialog
        open={!!rejecting}
        title="Reject overtime"
        description={rejecting ? `${memberLabel(rejecting.teamMember)} — ${rejecting.hours} hour(s) on ${formatDayOnly(rejecting.date)}` : undefined}
        confirmLabel="Reject"
        busy={!!rejecting && acting === rejecting._id}
        onConfirm={reject}
        onCancel={() => setRejecting(null)}
      />

      <Dialog open={fileOpen} onOpenChange={next => { if (!filing) setFileOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record overtime for a team member</DialogTitle>
            <DialogDescription>The claim is filed in their name and still needs their approver&apos;s decision.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="ot-team-member">Team Member</Label>
              <Select value={form.teamMember} onValueChange={v => setForm({ ...form, teamMember: v })}>
                <SelectTrigger id="ot-team-member"><SelectValue placeholder="Choose a team member" /></SelectTrigger>
                <SelectContent>
                  {members.map(m => <SelectItem key={m._id} value={m._id}>{m.firstName} {m.lastName} ({m.teamMemberId})</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="team-ot-date">Date</Label>
                <Input id="team-ot-date" type="date" max={today} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="team-ot-hours">Hours</Label>
                <Input id="team-ot-hours" type="number" min={0.5} max={16} step={0.25} value={form.hours} onChange={e => setForm({ ...form, hours: e.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-ot-reason">Reason</Label>
              <Textarea id="team-ot-reason" rows={3} maxLength={1000} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFileOpen(false)} disabled={filing}>Cancel</Button>
            <Button onClick={file} disabled={filing}>{filing ? "Saving…" : "Record overtime"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
