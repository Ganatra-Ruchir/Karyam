"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarCheck, Check, X } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import compOffAPI, { CompOff, CompOffAnalytics, CompOffMember } from "@/lib/api/compOffAPI";
import { formatDayOnly } from "@/lib/utils/dayKey";

const memberOf = (c: CompOff): CompOffMember | null => (typeof c.teamMember === "object" ? c.teamMember : null);
const nameOf = (c: CompOff) => {
  const m = memberOf(c);
  return m ? `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "Team Member" : "Team Member";
};

export default function CompOffApprovalsPage() {
  const [queue, setQueue] = useState<CompOff[]>([]);
  const [analytics, setAnalytics] = useState<CompOffAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busyId, setBusyId] = useState<string | null>(null);

  const [rejecting, setRejecting] = useState<CompOff | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [rows, stats] = await Promise.all([
        compOffAPI.getPendingQueue(),
        compOffAPI.getAnalytics().catch(() => null),
      ]);
      setQueue(rows);
      setAnalytics(stats);
      setSelected(prev => new Set([...prev].filter(id => rows.some(r => r._id === id))));
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load comp-off claims"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const allSelected = queue.length > 0 && selected.size === queue.length;
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(queue.map(c => c._id)));
  const toggle = (id: string) => setSelected(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const approve = async (c: CompOff) => {
    setBusyId(c._id);
    try {
      await compOffAPI.decide(c._id, "approved");
      toast({ title: "Approved", description: `${c.daysEarned} day(s) credited to ${nameOf(c)}.` });
      load();
    } catch (error) {
      toast({ title: "Not approved", description: describeRequestError(error, "Could not approve the claim"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const confirmReject = async () => {
    if (!rejecting) return;
    if (!rejectReason.trim()) {
      toast({ title: "Reason required", description: "Tell the team member why the claim is rejected.", variant: "destructive" });
      return;
    }
    setBusyId(rejecting._id);
    try {
      await compOffAPI.decide(rejecting._id, "rejected", rejectReason.trim());
      toast({ title: "Rejected", description: `${nameOf(rejecting)} has been told why.` });
      setRejecting(null);
      setRejectReason("");
      load();
    } catch (error) {
      toast({ title: "Not rejected", description: describeRequestError(error, "Could not reject the claim"), variant: "destructive" });
    } finally {
      setBusyId(null);
    }
  };

  const confirmBulk = async () => {
    setBulkBusy(true);
    try {
      const result = await compOffAPI.bulkApprove([...selected]);
      toast({
        title: `Approved ${result.approved} claim(s)`,
        description: result.failed > 0 ? `${result.failed} could not be approved: ${result.errors.map(e => e.error).slice(0, 3).join("; ")}` : undefined,
        variant: result.failed > 0 ? "destructive" : undefined,
      });
      setSelected(new Set());
      load();
    } catch (error) {
      toast({ title: "Bulk approval failed", description: describeRequestError(error, "Could not approve the selected claims"), variant: "destructive" });
    } finally {
      setBulkBusy(false);
      setBulkOpen(false);
    }
  };

  const selectedDays = useMemo(
    () => queue.filter(c => selected.has(c._id)).reduce((s, c) => s + c.daysEarned, 0),
    [queue, selected],
  );

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Comp-Off Approvals"
            description="Claims for working a weekly off or holiday, from the team members you approve for."
            icon={CalendarCheck}
            actions={
              <Button disabled={selected.size === 0 || bulkBusy} onClick={() => setBulkOpen(true)}>
                <Check className="mr-2 h-4 w-4" /> Approve selected ({selected.size})
              </Button>
            }
          />

          {analytics && (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Card>
                <CardHeader className="pb-2"><CardDescription>Pending</CardDescription><CardTitle className="text-2xl">{analytics.byStatus.pending}</CardTitle></CardHeader>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardDescription>Days earned</CardDescription><CardTitle className="text-2xl">{analytics.totalDaysEarned}</CardTitle></CardHeader>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardDescription>Days used</CardDescription><CardTitle className="text-2xl">{analytics.totalDaysUsed}</CardTitle></CardHeader>
              </Card>
              <Card>
                <CardHeader className="pb-2"><CardDescription>Lapsed unused</CardDescription><CardTitle className="text-2xl">{analytics.totalDaysExpired}</CardTitle></CardHeader>
                <CardContent className="text-xs text-muted-foreground">{analytics.utilizationRate}% of earned days used</CardContent>
              </Card>
            </div>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Awaiting your decision</CardTitle>
              <CardDescription>Approving books the days as comp-off the team member can spend until the expiry date.</CardDescription>
            </CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : loadError ? (
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-4">
                  <p className="text-sm text-destructive">{loadError}</p>
                  <Button variant="outline" size="sm" onClick={load}>Retry</Button>
                </div>
              ) : queue.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing is waiting on you.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="Select all" />
                      </TableHead>
                      <TableHead>Team Member</TableHead>
                      <TableHead>Worked on</TableHead>
                      <TableHead>Days</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Attendance</TableHead>
                      <TableHead className="text-right">Decision</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {queue.map(c => (
                      <TableRow key={c._id}>
                        <TableCell>
                          <Checkbox checked={selected.has(c._id)} onCheckedChange={() => toggle(c._id)} aria-label={`Select ${nameOf(c)}`} />
                        </TableCell>
                        <TableCell>
                          <div className="font-medium text-foreground">{nameOf(c)}</div>
                          <div className="text-xs text-muted-foreground">{memberOf(c)?.teamMemberId}{memberOf(c)?.department ? ` · ${memberOf(c)?.department}` : ""}</div>
                        </TableCell>
                        <TableCell>{formatDayOnly(c.workedDate)}</TableCell>
                        <TableCell>
                          {c.daysEarned}
                          {c.autoGenerated && c.overtimeHours ? <span className="block text-xs text-muted-foreground">from {c.overtimeHours}h overtime</span> : null}
                        </TableCell>
                        <TableCell className="max-w-xs"><p className="truncate" title={c.reason}>{c.reason}</p></TableCell>
                        <TableCell>
                          {c.attendanceVerified
                            ? <Badge variant="default">Recorded</Badge>
                            : <Badge variant="outline">Not recorded</Badge>}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-2">
                            <Button size="sm" disabled={busyId === c._id} onClick={() => approve(c)}>
                              <Check className="mr-1 h-4 w-4" /> Approve
                            </Button>
                            <Button size="sm" variant="outline" disabled={busyId === c._id} onClick={() => { setRejecting(c); setRejectReason(""); }}>
                              <X className="mr-1 h-4 w-4" /> Reject
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      </PageShell>

      <Dialog open={!!rejecting} onOpenChange={(open) => { if (!open && !busyId) setRejecting(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject comp-off claim</DialogTitle>
            <DialogDescription>
              {rejecting ? `${nameOf(rejecting)} — ${formatDayOnly(rejecting.workedDate)}, ${rejecting.daysEarned} day(s).` : ""} The reason is sent to them.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="reject-reason">Reason</Label>
            <Textarea id="reject-reason" rows={3} maxLength={1000} value={rejectReason} onChange={e => setRejectReason(e.target.value)} />
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={!!busyId} onClick={() => setRejecting(null)}>Cancel</Button>
            <Button variant="destructive" disabled={!!busyId || !rejectReason.trim()} onClick={confirmReject}>Reject claim</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={bulkOpen} onOpenChange={(open) => { if (!open && !bulkBusy) setBulkOpen(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Approve {selected.size} claim(s)?</AlertDialogTitle>
            <AlertDialogDescription>
              {selectedDays} day(s) of comp-off will be credited. Each claim is still checked on its own — any you may not decide are reported back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={bulkBusy} onClick={(e) => { e.preventDefault(); confirmBulk(); }}>
              {bulkBusy ? "Approving…" : "Approve"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
