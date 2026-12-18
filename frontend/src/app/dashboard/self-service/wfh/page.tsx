"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Home, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
import wfhAPI, { WFHEligibility, WFHPolicy, WFHRequest, WFHStatus } from "@/lib/api/wfhAPI";
import { formatDayOnly, localDayKey } from "@/lib/utils/dayKey";

const STATUS_VARIANT: Record<WFHStatus, "default" | "secondary" | "destructive" | "outline"> = {
  pending: "secondary",
  approved: "default",
  rejected: "destructive",
  cancelled: "outline",
};
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function MyWorkFromHomePage() {
  const [requests, setRequests] = useState<WFHRequest[]>([]);
  const [policy, setPolicy] = useState<WFHPolicy | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ startDate: "", endDate: "", reason: "", workPlan: "" });
  const [eligibility, setEligibility] = useState<WFHEligibility | null>(null);
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [cancelling, setCancelling] = useState<WFHRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const today = useMemo(() => localDayKey(), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [mine, policies] = await Promise.all([wfhAPI.list({ scope: "mine" }), wfhAPI.policies()]);
      setRequests(mine);
      setPolicy(policies.find(p => p.isActive) ?? null);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load your work-from-home requests"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // The server counts the working days and applies the policy; ask it as the dates change.
  useEffect(() => {
    if (!open || !form.startDate) { setEligibility(null); return; }
    const end = form.endDate || form.startDate;
    if (end < form.startDate) { setEligibility({ eligible: false, reason: "End date cannot be before start date" }); return; }
    let live = true;
    setChecking(true);
    const handle = setTimeout(() => {
      wfhAPI.eligibility(form.startDate, end)
        .then(result => { if (live) setEligibility(result); })
        .catch(error => { if (live) setEligibility({ eligible: false, reason: describeRequestError(error, "Could not check eligibility") }); })
        .finally(() => { if (live) setChecking(false); });
    }, 300);
    return () => { live = false; clearTimeout(handle); };
  }, [open, form.startDate, form.endDate]);

  const submit = async () => {
    if (!form.startDate || !form.reason.trim()) {
      return toast({ title: "Dates and a reason are required", variant: "destructive" });
    }
    setSubmitting(true);
    try {
      const created = await wfhAPI.request({
        startDate: form.startDate,
        endDate: form.endDate || form.startDate,
        reason: form.reason.trim(),
        workPlan: form.workPlan.trim() || undefined,
      });
      toast({
        title: created.status === "approved" ? "Work from home approved" : "Request sent",
        description: created.status === "approved" ? "Your policy does not need approval for this." : "Your manager has been asked to approve it.",
      });
      setOpen(false);
      setForm({ startDate: "", endDate: "", reason: "", workPlan: "" });
      load();
    } catch (error) {
      toast({ title: "Not submitted", description: describeRequestError(error, "Could not submit the request"), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const cancel = async () => {
    if (!cancelling) return;
    setBusy(true);
    try {
      await wfhAPI.cancel(cancelling._id);
      toast({ title: "Request cancelled" });
      load();
    } catch (error) {
      toast({ title: "Not cancelled", description: describeRequestError(error, "Could not cancel the request"), variant: "destructive" });
    } finally {
      setBusy(false);
      setCancelling(null);
    }
  };

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Work From Home"
            description="Ask to work from home on working days; on approved days your check-in is not held for being away from the office."
            icon={Home}
            actions={<Button onClick={() => setOpen(true)} disabled={!policy}><Plus className="mr-2 h-4 w-4" /> Request</Button>}
          />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Your policy</CardTitle>
              <CardDescription>
                {policy
                  ? `${policy.name}: up to ${policy.maxWFHDaysPerWeek} day(s) a week and ${policy.maxWFHDaysPerMonth} a month, ${policy.advanceNoticeDays} day(s) notice`
                    + (policy.mandatoryOfficeDays?.length ? `; in the office on ${policy.mandatoryOfficeDays.map(d => WEEKDAYS[d]).join(", ")}` : "")
                    + (policy.requiresApproval ? "; needs your manager's approval." : ".")
                  : loading ? "Loading…" : "No work-from-home policy covers you yet. Ask HR to set one up."}
              </CardDescription>
            </CardHeader>
          </Card>

          <Card>
            <CardHeader><CardTitle>My requests</CardTitle></CardHeader>
            <CardContent>
              {loading ? <p className="text-sm text-muted-foreground">Loading…</p>
                : loadError ? (
                  <div className="space-y-2">
                    <p className="text-sm text-destructive">{loadError}</p>
                    <Button variant="outline" size="sm" onClick={load}>Try again</Button>
                  </div>
                ) : requests.length === 0 ? <p className="text-sm text-muted-foreground">No requests yet.</p>
                : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Dates</TableHead>
                        <TableHead>Working days</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {requests.map(r => {
                        const cancellable = r.status === "pending" || (r.status === "approved" && r.startDate.slice(0, 10) > today);
                        return (
                          <TableRow key={r._id}>
                            <TableCell>{formatDayOnly(r.startDate)}{r.endDate !== r.startDate ? ` – ${formatDayOnly(r.endDate)}` : ""}</TableCell>
                            <TableCell>{r.totalDays}</TableCell>
                            <TableCell className="max-w-xs">
                              <p className="truncate">{r.reason}</p>
                              {r.rejectionReason && <p className="text-xs text-destructive">Rejected: {r.rejectionReason}</p>}
                            </TableCell>
                            <TableCell><Badge variant={STATUS_VARIANT[r.status]} className="capitalize">{r.status}</Badge></TableCell>
                            <TableCell className="text-right">
                              {cancellable && <Button variant="outline" size="sm" onClick={() => setCancelling(r)}>Cancel</Button>}
                            </TableCell>
                          </TableRow>
                        );
                      })}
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
            <DialogTitle>Request work from home</DialogTitle>
            <DialogDescription>Only working days count; weekly offs and holidays in the range are not WFH days.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="wfh-start">From</Label>
                <Input id="wfh-start" type="date" min={today} value={form.startDate} onChange={e => setForm({ ...form, startDate: e.target.value })} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="wfh-end">To</Label>
                <Input id="wfh-end" type="date" min={form.startDate || today} value={form.endDate} onChange={e => setForm({ ...form, endDate: e.target.value })} />
              </div>
            </div>
            {form.startDate && (
              <p className={`text-sm ${eligibility && !eligibility.eligible ? "text-destructive" : "text-muted-foreground"}`}>
                {checking ? "Checking…"
                  : !eligibility ? ""
                  : eligibility.eligible ? `${eligibility.workingDays} working day(s)${eligibility.requiresApproval ? ", sent to your manager for approval" : ", approved automatically"}.`
                  : eligibility.reason}
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="wfh-reason">Reason</Label>
              <Textarea id="wfh-reason" rows={2} maxLength={1000} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="wfh-plan">Work plan (optional)</Label>
              <Textarea id="wfh-plan" rows={3} maxLength={2000} value={form.workPlan} onChange={e => setForm({ ...form, workPlan: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={submitting}>Cancel</Button>
            <Button onClick={submit} disabled={submitting || checking || (eligibility !== null && !eligibility.eligible)}>
              {submitting ? "Submitting…" : "Submit request"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!cancelling} onOpenChange={next => { if (!next && !busy) setCancelling(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this request?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelling ? `Work from home from ${formatDayOnly(cancelling.startDate)} to ${formatDayOnly(cancelling.endDate)} will be withdrawn.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={e => { e.preventDefault(); cancel(); }}>Cancel request</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
