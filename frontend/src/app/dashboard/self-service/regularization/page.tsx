"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardEdit, Plus } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import { useRealtime } from "@/hooks/useRealtime";
import { useAttendanceSettings } from "@/hooks/useAttendanceSettings";
import attendanceAPI, {
  REGULARIZATION_TYPE_LABEL,
  Regularization,
  RegularizationType,
  RequestStatus,
} from "@/lib/api/attendanceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { addDaysToKey, formatDayKey, formatTimeInZone, hhmmToMinutes, todayKey } from "@/lib/utils/orgTime";

const WINDOW_DAYS = 30;

const STATUS_CLASS: Record<RequestStatus, string> = {
  pending: "bg-warning-subtle text-warning",
  approved: "bg-success-subtle text-success",
  rejected: "bg-error-subtle text-error",
  cancelled: "bg-muted text-muted-foreground",
};

/** Which times each kind of correction needs. */
const NEEDS: Record<RegularizationType, { checkIn: boolean; checkOut: boolean; hint: string }> = {
  missed_check_in: { checkIn: true, checkOut: false, hint: "Give the time you actually started. Add the check-out too if you also missed it." },
  missed_check_out: { checkIn: false, checkOut: true, hint: "Give the time you actually finished. A time earlier than your check-in is read as the next morning." },
  wrong_time: { checkIn: false, checkOut: false, hint: "Give whichever time was recorded wrongly — check-in, check-out or both." },
  on_duty: { checkIn: true, checkOut: true, hint: "For a day worked away from any office location, e.g. at a client site." },
};

interface FormState {
  date: string;
  type: RegularizationType;
  checkIn: string;
  checkOut: string;
  reason: string;
}

export default function RegularizationPage() {
  const { settings } = useAttendanceSettings();
  const tz = settings.timeZone;
  const [requests, setRequests] = useState<Regularization[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<Regularization | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRequests(await attendanceAPI.regularizations.list({ scope: "mine" }));
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load your requests"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useRealtime({
    events: { "attendance:regularization": () => { load(); }, "attendance:updated": () => { load(); } },
  });

  const today = todayKey(tz);
  const earliest = addDaysToKey(today, -WINDOW_DAYS);

  const openForm = () => setForm({ date: addDaysToKey(today, -1), type: "missed_check_out", checkIn: "", checkOut: "", reason: "" });
  const patch = (next: Partial<FormState>) => setForm(prev => (prev ? { ...prev, ...next } : prev));

  const submit = async () => {
    if (!form) return;
    const need = NEEDS[form.type];
    const reason = form.reason.trim();
    const problems: string[] = [];
    if (!form.date || form.date > today || form.date < earliest) problems.push(`Choose a day within the last ${WINDOW_DAYS} days`);
    if (need.checkIn && !form.checkIn) problems.push("Give the check-in time");
    if (need.checkOut && !form.checkOut) problems.push("Give the check-out time");
    if (form.type === "wrong_time" && !form.checkIn && !form.checkOut) problems.push("Give the corrected check-in or check-out time");
    if (form.checkIn && hhmmToMinutes(form.checkIn) === null) problems.push("Check-in must be HH:mm");
    if (form.checkOut && hhmmToMinutes(form.checkOut) === null) problems.push("Check-out must be HH:mm");
    if (!reason) problems.push("Say why the record needs correcting");
    if (problems.length) {
      toast({ title: "Check the request", description: problems.join(". "), variant: "destructive" });
      return;
    }
    setSubmitting(true);
    try {
      await attendanceAPI.regularizations.create({
        date: form.date,
        type: form.type,
        checkIn: form.checkIn || undefined,
        checkOut: form.checkOut || undefined,
        reason,
      });
      toast({ title: "Request sent", description: "Your manager has been asked to approve the correction." });
      setForm(null);
      load();
    } catch (error) {
      toast({ title: "Could not send the request", description: describeRequestError(error, "Request failed"), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await attendanceAPI.regularizations.cancel(cancelTarget._id);
      toast({ title: "Request withdrawn" });
      load();
    } catch (error) {
      toast({ title: "Could not withdraw", description: describeRequestError(error, "Withdraw failed"), variant: "destructive" });
    } finally {
      setCancelling(false);
      setCancelTarget(null);
    }
  };

  const timeOrDash = (value?: string) => (value ? formatTimeInZone(value, tz) : "—");
  const need = form ? NEEDS[form.type] : null;

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Attendance Corrections"
            description="Ask for a past day's attendance to be corrected — a missed check-in or check-out, a wrong time, or a day on duty away from the office."
            icon={ClipboardEdit}
            actions={
              <Button onClick={openForm}>
                <Plus className="h-4 w-4 mr-2" />
                Request a correction
              </Button>
            }
          />

          <Card>
            <CardHeader>
              <CardTitle>My requests</CardTitle>
              <CardDescription>Nothing changes on your record until your manager approves the request.</CardDescription>
            </CardHeader>
            <CardContent>
              {loadError ? (
                <div className="rounded-lg border border-error bg-error-subtle p-4 text-sm text-error">
                  <p>{loadError}</p>
                  <Button variant="outline" size="sm" className="mt-3" onClick={load}>Try again</Button>
                </div>
              ) : loading ? (
                <p className="py-8 text-center text-muted-foreground">Loading…</p>
              ) : requests.length === 0 ? (
                <p className="py-8 text-center text-muted-foreground">You have not asked for any corrections.</p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Day</TableHead>
                        <TableHead>Correction</TableHead>
                        <TableHead>Check-in</TableHead>
                        <TableHead>Check-out</TableHead>
                        <TableHead>Reason</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead><span className="sr-only">Actions</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {requests.map(r => (
                        <TableRow key={r._id}>
                          <TableCell className="whitespace-nowrap">{formatDayKey(r.date)}</TableCell>
                          <TableCell>{REGULARIZATION_TYPE_LABEL[r.type] ?? r.type}</TableCell>
                          <TableCell>{timeOrDash(r.requestedCheckIn)}</TableCell>
                          <TableCell>{timeOrDash(r.requestedCheckOut)}</TableCell>
                          <TableCell className="max-w-xs text-muted-foreground">{r.reason}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className={`border-transparent capitalize ${STATUS_CLASS[r.status]}`}>{r.status}</Badge>
                            {r.decisionNote && <p className="mt-1 text-xs text-muted-foreground">{r.decisionNote}</p>}
                          </TableCell>
                          <TableCell>
                            {r.status === "pending" && (
                              <Button variant="outline" size="sm" onClick={() => setCancelTarget(r)}>Withdraw</Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </PageShell>

      <Dialog open={!!form} onOpenChange={(open) => { if (!open && !submitting) setForm(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request a correction</DialogTitle>
            <DialogDescription>Times are on the organisation&apos;s clock ({tz}).</DialogDescription>
          </DialogHeader>
          {form && need && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="reg-date">Day</Label>
                  <Input id="reg-date" type="date" value={form.date} min={earliest} max={today} onChange={(e) => patch({ date: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="reg-what-needs-correcting">What needs correcting</Label>
                  <Select value={form.type} onValueChange={(value) => patch({ type: value as RegularizationType })}>
                    <SelectTrigger id="reg-what-needs-correcting"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(REGULARIZATION_TYPE_LABEL) as RegularizationType[]).map(type => (
                        <SelectItem key={type} value={type}>{REGULARIZATION_TYPE_LABEL[type]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">{need.hint}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="reg-in">Check-in{need.checkIn ? "" : " (optional)"}</Label>
                  <Input id="reg-in" type="time" value={form.checkIn} onChange={(e) => patch({ checkIn: e.target.value })} />
                </div>
                <div>
                  <Label htmlFor="reg-out">Check-out{need.checkOut ? "" : " (optional)"}</Label>
                  <Input id="reg-out" type="time" value={form.checkOut} onChange={(e) => patch({ checkOut: e.target.value })} />
                </div>
              </div>
              <div>
                <Label htmlFor="reg-reason">Reason</Label>
                <Textarea id="reg-reason" rows={3} value={form.reason} onChange={(e) => patch({ reason: e.target.value })} placeholder="What happened?" />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)} disabled={submitting}>Cancel</Button>
            <Button onClick={submit} disabled={submitting || !form?.reason.trim()}>{submitting ? "Sending…" : "Send request"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!cancelTarget} onOpenChange={(open) => { if (!open && !cancelling) setCancelTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Withdraw this request?</AlertDialogTitle>
            <AlertDialogDescription>
              {cancelTarget ? `${REGULARIZATION_TYPE_LABEL[cancelTarget.type]} for ${formatDayKey(cancelTarget.date)}` : ""} will no longer go to your manager.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Keep it</AlertDialogCancel>
            <AlertDialogAction disabled={cancelling} onClick={(e) => { e.preventDefault(); confirmCancel(); }}>
              {cancelling ? "Withdrawing…" : "Withdraw"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
