"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Clock, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
import overtimeAPI, { Overtime, OvertimeStatus } from "@/lib/api/overtimeAPI";
import { addDaysKey, formatDayOnly, localDayKey } from "@/lib/utils/dayKey";

const STATUS_VARIANT: Record<OvertimeStatus, "default" | "secondary" | "destructive"> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
};
const CLAIM_WINDOW_DAYS = 30;

export default function MyOvertimePage() {
  const [claims, setClaims] = useState<Overtime[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ date: "", hours: "1", reason: "" });
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState<Overtime | null>(null);
  const [busy, setBusy] = useState(false);

  const today = useMemo(() => localDayKey(), []);
  const earliest = useMemo(() => addDaysKey(today, -CLAIM_WINDOW_DAYS), [today]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setClaims(await overtimeAPI.list({ scope: "mine" }));
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load your overtime"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const submit = async () => {
    const hours = Number(form.hours);
    if (!form.date) return toast({ title: "Choose a date", variant: "destructive" });
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 16) return toast({ title: "Hours must be between 0.5 and 16", variant: "destructive" });
    if (!form.reason.trim()) return toast({ title: "Reason required", description: "Say what the extra time was for.", variant: "destructive" });
    setSubmitting(true);
    try {
      await overtimeAPI.claim({ date: form.date, hours, reason: form.reason.trim() });
      toast({ title: "Overtime claimed", description: "Your manager has been asked to approve it." });
      setOpen(false);
      setForm({ date: "", hours: "1", reason: "" });
      load();
    } catch (error) {
      toast({ title: "Not submitted", description: describeRequestError(error, "Could not submit the claim"), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const withdraw = async () => {
    if (!withdrawing) return;
    setBusy(true);
    try {
      await overtimeAPI.withdraw(withdrawing._id);
      toast({ title: "Claim withdrawn" });
      load();
    } catch (error) {
      toast({ title: "Not withdrawn", description: describeRequestError(error, "Could not withdraw the claim"), variant: "destructive" });
    } finally {
      setBusy(false);
      setWithdrawing(null);
    }
  };

  const approvedHours = claims.filter(c => c.status === "approved").reduce((s, c) => s + c.hours, 0);

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="My Overtime"
            description="Claim extra hours you worked; approved hours go to payroll with the month's attendance."
            icon={Clock}
            actions={<Button onClick={() => setOpen(true)}><Plus className="mr-2 h-4 w-4" /> Claim overtime</Button>}
          />

          <div className="grid gap-4 sm:grid-cols-3">
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Pending</CardTitle></CardHeader>
              <CardContent className="text-2xl font-semibold text-foreground">{claims.filter(c => c.status === "pending").length}</CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Approved hours</CardTitle></CardHeader>
              <CardContent className="text-2xl font-semibold text-foreground">{approvedHours}</CardContent></Card>
            <Card><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Claims</CardTitle></CardHeader>
              <CardContent className="text-2xl font-semibold text-foreground">{claims.length}</CardContent></Card>
          </div>

          <Card>
            <CardHeader><CardTitle>My claims</CardTitle></CardHeader>
            <CardContent>
              {loading ? (
                <p className="text-sm text-muted-foreground">Loading…</p>
              ) : loadError ? (
                <div className="space-y-2">
                  <p className="text-sm text-destructive">{loadError}</p>
                  <Button variant="outline" size="sm" onClick={load}>Try again</Button>
                </div>
              ) : claims.length === 0 ? (
                <p className="text-sm text-muted-foreground">No overtime claimed yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Hours</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {claims.map(c => (
                      <TableRow key={c._id}>
                        <TableCell>{formatDayOnly(c.date)}</TableCell>
                        <TableCell>{c.hours}</TableCell>
                        <TableCell className="max-w-xs">
                          <p className="truncate text-foreground">{c.reason}</p>
                          {c.status === "rejected" && c.rejectionReason && <p className="text-xs text-destructive">Rejected: {c.rejectionReason}</p>}
                        </TableCell>
                        <TableCell><Badge variant={STATUS_VARIANT[c.status]} className="capitalize">{c.status}</Badge></TableCell>
                        <TableCell className="text-right">
                          {c.status === "pending" && <Button variant="outline" size="sm" onClick={() => setWithdrawing(c)}>Withdraw</Button>}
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

      <Dialog open={open} onOpenChange={next => { if (!submitting) setOpen(next); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Claim overtime</DialogTitle>
            <DialogDescription>For a day already worked, within the last {CLAIM_WINDOW_DAYS} days. One claim per day.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="ot-date">Date</Label>
                <Input id="ot-date" type="date" min={earliest} max={today} value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="ot-hours">Hours</Label>
                <Input id="ot-hours" type="number" min={0.5} max={16} step={0.25} value={form.hours} onChange={e => setForm({ ...form, hours: e.target.value })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ot-reason">Reason</Label>
              <Textarea id="ot-reason" rows={3} maxLength={1000} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
            <Button onClick={submit} disabled={submitting}>{submitting ? "Submitting…" : "Submit claim"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!withdrawing} onOpenChange={next => { if (!next && !busy) setWithdrawing(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw this claim?</AlertDialogTitle>
            <AlertDialogDescription>
              {withdrawing ? `${withdrawing.hours} hour(s) on ${formatDayOnly(withdrawing.date)} will no longer be sent for approval.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={e => { e.preventDefault(); withdraw(); }}>Withdraw</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
