"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { useRealtime } from "@/hooks/useRealtime";
import { useAttendanceSettings } from "@/hooks/useAttendanceSettings";
import attendanceAPI, {
  Attendance,
  AttendanceException,
  REGULARIZATION_TYPE_LABEL,
  Regularization,
} from "@/lib/api/attendanceAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { formatDayKey, formatTimeInZone } from "@/lib/utils/orgTime";

const REVIEW_REASON_LABEL: Record<string, string> = {
  early_check_in: "Early arrival",
  late_check_in: "Late or outside the start windows",
  outside_geofence: "Outside an allowed location",
  manual: "Hours did not settle the day",
};

const RESOLUTION_LABEL: Record<string, string> = {
  full_day: "Full day",
  half_day: "Half day",
  absent: "Absent",
};

const EXCEPTION_LABEL: Record<AttendanceException["type"], string> = {
  early_check_in: "Started before the working day",
  late_check_out: "Worked past the end of the day",
  early_check_out: "Left before the end of the day",
};

type Decision =
  | { kind: "review"; record: Attendance; resolution: string; note: string }
  | { kind: "exception"; row: AttendanceException; decision: "approved" | "rejected"; note: string }
  | { kind: "regularization"; row: Regularization; decision: "approved" | "rejected"; note: string };

const memberOf = (value: unknown): { name: string; id: string } => {
  const m = value as { firstName?: string; lastName?: string; teamMemberId?: string } | null;
  return m && typeof m === "object"
    ? { name: `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "Team member", id: m.teamMemberId ?? "" }
    : { name: "Team member", id: "" };
};

export default function AttendanceReviewPage() {
  const { settings } = useAttendanceSettings();
  const tz = settings.timeZone;
  const [reviews, setReviews] = useState<Attendance[]>([]);
  const [exceptions, setExceptions] = useState<AttendanceException[]>([]);
  const [regularizations, setRegularizations] = useState<Regularization[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState("days");

  // Links (e.g. from the Approvals hub) can open a tab: ?tab=exceptions|corrections.
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tab");
    if (requested === "exceptions" || requested === "corrections") setTab(requested);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, e, g] = await Promise.all([
        attendanceAPI.getPendingApprovals(),
        attendanceAPI.getExceptions("pending"),
        attendanceAPI.regularizations.list({ scope: "team", status: "pending" }),
      ]);
      setReviews(r);
      setExceptions(e);
      setRegularizations(g);
      setLoadError(null);
    } catch (error) {
      setLoadError(describeRequestError(error, "Could not load the review queues"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleLoad = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { load(); }, 800);
  }, [load]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  useRealtime({
    events: {
      "attendance:checkin": scheduleLoad,
      "attendance:checkout": scheduleLoad,
      "attendance:updated": scheduleLoad,
      "attendance:review-resolved": scheduleLoad,
      "attendance:exceptionDecided": scheduleLoad,
      "attendance:regularization": scheduleLoad,
    },
    pollingFn: async () => { scheduleLoad(); },
  });

  const noteRequired = (d: Decision | null): boolean => {
    if (!d) return false;
    if (d.kind === "review") return d.resolution === "absent";
    return d.decision === "rejected";
  };

  const submit = async () => {
    if (!decision) return;
    const note = decision.note.trim();
    if (noteRequired(decision) && !note) {
      toast({ title: "Reason required", description: "Say why, so the team member knows", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      if (decision.kind === "review") {
        await attendanceAPI.resolveReview(decision.record._id, decision.resolution, note || undefined);
      } else if (decision.kind === "exception") {
        await attendanceAPI.decideException(decision.row.attendanceId, decision.row.index, decision.decision, note || undefined);
      } else {
        await attendanceAPI.regularizations.decide(decision.row._id, decision.decision, note || undefined);
      }
      toast({ title: "Decision recorded" });
      setDecision(null);
      load();
    } catch (error) {
      toast({ title: "Could not record the decision", description: describeRequestError(error, "Decision failed"), variant: "destructive" });
      // Somebody else may have decided it first; show the queue as it now is.
      load();
    } finally {
      setSaving(false);
    }
  };

  const time = (value?: string) => (value ? formatTimeInZone(value, tz) : "—");
  const empty = (text: string) => <p className="py-8 text-center text-muted-foreground">{text}</p>;

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Attendance Review"
            description="Days, working-hours exceptions and corrections waiting on your decision. Your own records never appear here."
            icon={ClipboardCheck}
            actions={<Button variant="outline" size="sm" onClick={load} disabled={loading}>Refresh</Button>}
          />

          {loadError && (
            <div className="rounded-lg border border-error bg-error-subtle p-4 text-sm text-error">
              <p>{loadError}</p>
              <Button variant="outline" size="sm" className="mt-3" onClick={load}>Try again</Button>
            </div>
          )}

          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList>
              <TabsTrigger value="days">Days to review ({reviews.length})</TabsTrigger>
              <TabsTrigger value="exceptions">Working hours ({exceptions.length})</TabsTrigger>
              <TabsTrigger value="corrections">Corrections ({regularizations.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="days">
              <Card>
                <CardHeader>
                  <CardTitle>Days awaiting review</CardTitle>
                  <CardDescription>Late or unscheduled arrivals, check-ins away from an allowed location, and days whose hours did not settle them.</CardDescription>
                </CardHeader>
                <CardContent>
                  {loading ? empty("Loading…") : reviews.length === 0 ? empty("Nothing waiting for review.") : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Team Member</TableHead>
                            <TableHead>Day</TableHead>
                            <TableHead>In</TableHead>
                            <TableHead>Out</TableHead>
                            <TableHead>Hours</TableHead>
                            <TableHead>Why</TableHead>
                            <TableHead><span className="sr-only">Actions</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {reviews.map(record => {
                            const member = memberOf(record.teamMember);
                            return (
                              <TableRow key={record._id}>
                                <TableCell>
                                  <p className="font-medium text-foreground">{member.name}</p>
                                  <p className="text-xs text-muted-foreground">{member.id}</p>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">{formatDayKey(record.date)}</TableCell>
                                <TableCell>{record.status === "absent" ? "—" : time(record.checkIn)}</TableCell>
                                <TableCell>{time(record.checkOut)}</TableCell>
                                <TableCell>{(record.totalHours ?? 0).toFixed(1)}</TableCell>
                                <TableCell className="max-w-xs">
                                  <Badge variant="outline" className="border-transparent bg-warning-subtle text-warning">
                                    {REVIEW_REASON_LABEL[record.reviewReason ?? ""] ?? "Needs a decision"}
                                  </Badge>
                                  {record.checkInLocationName && <p className="mt-1 text-xs text-muted-foreground">At {record.checkInLocationName}</p>}
                                  {record.notes && <p className="mt-1 text-xs text-muted-foreground">{record.notes}</p>}
                                </TableCell>
                                <TableCell>
                                  <Button size="sm" onClick={() => setDecision({ kind: "review", record, resolution: settings.reviewDayTypeOptions[0] ?? "full_day", note: "" })}>
                                    Decide
                                  </Button>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="exceptions">
              <Card>
                <CardHeader>
                  <CardTitle>Working-hours exceptions</CardTitle>
                  <CardDescription>Starting before the day, leaving before it ends, or working past it — each with the reason the team member gave.</CardDescription>
                </CardHeader>
                <CardContent>
                  {loading ? empty("Loading…") : exceptions.length === 0 ? empty("No exceptions waiting.") : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Team Member</TableHead>
                            <TableHead>Day</TableHead>
                            <TableHead>Exception</TableHead>
                            <TableHead>At</TableHead>
                            <TableHead>Their reason</TableHead>
                            <TableHead><span className="sr-only">Actions</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {exceptions.map(row => {
                            const member = memberOf(row.teamMember);
                            return (
                              <TableRow key={`${row.attendanceId}-${row.index}`}>
                                <TableCell>
                                  <p className="font-medium text-foreground">{member.name}</p>
                                  <p className="text-xs text-muted-foreground">{member.id}</p>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">{formatDayKey(row.date)}</TableCell>
                                <TableCell>{EXCEPTION_LABEL[row.type] ?? row.type}</TableCell>
                                <TableCell>{time(row.at)}</TableCell>
                                <TableCell className="max-w-xs text-muted-foreground">{row.reason}</TableCell>
                                <TableCell>
                                  <div className="flex gap-2">
                                    <Button size="sm" onClick={() => setDecision({ kind: "exception", row, decision: "approved", note: "" })}>Approve</Button>
                                    <Button size="sm" variant="outline" onClick={() => setDecision({ kind: "exception", row, decision: "rejected", note: "" })}>Reject</Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="corrections">
              <Card>
                <CardHeader>
                  <CardTitle>Attendance corrections</CardTitle>
                  <CardDescription>Approving a correction rewrites that day&apos;s attendance and keeps a record of the change.</CardDescription>
                </CardHeader>
                <CardContent>
                  {loading ? empty("Loading…") : regularizations.length === 0 ? empty("No corrections waiting.") : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Team Member</TableHead>
                            <TableHead>Day</TableHead>
                            <TableHead>Correction</TableHead>
                            <TableHead>In</TableHead>
                            <TableHead>Out</TableHead>
                            <TableHead>Their reason</TableHead>
                            <TableHead><span className="sr-only">Actions</span></TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {regularizations.map(row => {
                            const member = memberOf(row.teamMember);
                            return (
                              <TableRow key={row._id}>
                                <TableCell>
                                  <p className="font-medium text-foreground">{member.name}</p>
                                  <p className="text-xs text-muted-foreground">{member.id}</p>
                                </TableCell>
                                <TableCell className="whitespace-nowrap">{formatDayKey(row.date)}</TableCell>
                                <TableCell>{REGULARIZATION_TYPE_LABEL[row.type] ?? row.type}</TableCell>
                                <TableCell>{time(row.requestedCheckIn)}</TableCell>
                                <TableCell>{time(row.requestedCheckOut)}</TableCell>
                                <TableCell className="max-w-xs text-muted-foreground">{row.reason}</TableCell>
                                <TableCell>
                                  <div className="flex gap-2">
                                    <Button size="sm" onClick={() => setDecision({ kind: "regularization", row, decision: "approved", note: "" })}>Approve</Button>
                                    <Button size="sm" variant="outline" onClick={() => setDecision({ kind: "regularization", row, decision: "rejected", note: "" })}>Reject</Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </PageShell>

      <Dialog open={!!decision} onOpenChange={(open) => { if (!open && !saving) setDecision(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decision?.kind === "review" ? "Decide this day"
                : decision?.decision === "approved" ? "Approve" : "Reject"}
            </DialogTitle>
            <DialogDescription>
              {decision ? `${memberOf(decision.kind === "review" ? decision.record.teamMember : decision.row.teamMember).name} — ${formatDayKey(decision.kind === "review" ? decision.record.date : decision.row.date)}` : ""}
            </DialogDescription>
          </DialogHeader>
          {decision && (
            <div className="space-y-4">
              {decision.kind === "review" && (
                <div>
                  <Label htmlFor="review-the-day-counts">The day counts as</Label>
                  <Select value={decision.resolution} onValueChange={(value) => setDecision({ ...decision, resolution: value })}>
                    <SelectTrigger id="review-the-day-counts"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {settings.reviewDayTypeOptions.map(option => (
                        <SelectItem key={option} value={option}>{RESOLUTION_LABEL[option] ?? option}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div>
                <Label htmlFor="decision-note">{noteRequired(decision) ? "Reason (required)" : "Note (optional)"}</Label>
                <Textarea
                  id="decision-note"
                  rows={3}
                  value={decision.note}
                  onChange={(e) => setDecision({ ...decision, note: e.target.value } as Decision)}
                  placeholder={noteRequired(decision) ? "The team member will see this" : "Anything the team member should know"}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDecision(null)} disabled={saving}>Cancel</Button>
            <Button
              onClick={submit}
              disabled={saving || (noteRequired(decision) && !decision?.note.trim())}
              variant={decision && decision.kind !== "review" && decision.decision === "rejected" ? "destructive" : "default"}
            >
              {saving ? "Saving…" : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
