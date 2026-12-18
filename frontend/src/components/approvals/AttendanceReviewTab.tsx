"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/error-state";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { CalendarCheck, CheckCircle, Clock, MapPin, MapPinOff, XCircle } from "lucide-react";
import { getErrorMessage } from "@/lib/errorHandler";
import { attendanceAPI } from "@/lib/api/attendanceAPI";
import approvalsAPI, { type ApprovalRecord, type AttendanceException, type AttendanceResolution } from "@/lib/api/approvalsAPI";
import { useRealtimeRefetch } from "@/hooks/useRealtimeRefetch";
import { MIN_REASON, MemberLine, QueueCard, QueueRow, formatClock, formatDay, memberName, useQueueActions } from "./shared";

// ─── Check-in location ──────────────────────────────────────────────────────

interface CheckInFix { latitude: number; longitude: number; accuracy?: number }

const checkInFix = (record?: ApprovalRecord | null): CheckInFix | null => {
  const latitude = Number(record?.gpsLocation?.latitude);
  const longitude = Number(record?.gpsLocation?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude, accuracy: record?.gpsLocation?.accuracy };
};

/**
 * Where a check-in was made, on an OpenStreetMap embed. Loaded only when a
 * reviewer asks, since opening it sends the point to openstreetmap.org.
 */
function CheckInLocationDialog({ record, onClose }: { record: ApprovalRecord | null; onClose: () => void }) {
  const fix = record ? checkInFix(record) : null;
  const span = 0.003;
  const embedSrc = fix
    ? `https://www.openstreetmap.org/export/embed.html?bbox=${[fix.longitude - span, fix.latitude - span, fix.longitude + span, fix.latitude + span].join(",")}&layer=mapnik&marker=${fix.latitude},${fix.longitude}`
    : "";

  return (
    <Dialog open={!!record} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Check-in location — {memberName(record?.teamMember)}</DialogTitle>
          <DialogDescription>{record?.checkIn ? `Recorded at ${formatDay(record.checkIn)} ${formatClock(record.checkIn)}` : "Check-in"}</DialogDescription>
        </DialogHeader>
        {!fix ? (
          <p className="text-sm text-muted-foreground py-6 text-center">No location was recorded for this check-in.</p>
        ) : (
          <div className="space-y-3">
            <iframe
              key={`${fix.latitude},${fix.longitude}`}
              title="Check-in location"
              src={embedSrc}
              className="w-full h-72 rounded-lg border border-border"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
            <div className="text-sm space-y-1">
              <p className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-muted-foreground flex-shrink-0" aria-hidden="true" />
                <span className="font-medium">{record?.checkInLocationName || "Outside every allowed zone"}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {fix.latitude.toFixed(6)}, {fix.longitude.toFixed(6)}
                {Number(fix.accuracy) > 0 ? ` — accurate to about ${Math.round(Number(fix.accuracy))} m` : ""}
              </p>
            </div>
          </div>
        )}
        <DialogFooter className="sm:justify-between">
          {fix && (
            <a
              className="text-sm underline text-muted-foreground hover:text-foreground"
              href={`https://www.google.com/maps/search/?api=1&query=${fix.latitude},${fix.longitude}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              Open in Google Maps
            </a>
          )}
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Day-type decision ──────────────────────────────────────────────────────

const RESOLUTIONS: Array<{ value: AttendanceResolution; label: string; hint: string }> = [
  { value: "full_day", label: "Full day", hint: "Counts as a full working day." },
  { value: "half_day", label: "Half day", hint: "Counts as half a day; the rest is unpaid unless leave covers it." },
  { value: "absent", label: "Absent", hint: "The day is not paid unless leave covers it." },
];

/** Decide what a flagged day counts as, with the reviewer's own reason. */
export function ResolveReviewDialog({
  record, onOpenChange, onDone,
}: { record: ApprovalRecord | null; onOpenChange: (open: boolean) => void; onDone: () => void }) {
  const [resolution, setResolution] = useState<AttendanceResolution>("full_day");
  const [notes, setNotes] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (record) {
      setResolution("full_day");
      setNotes("");
      setError(null);
    }
  }, [record]);

  const trimmed = notes.trim();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!record || trimmed.length < MIN_REASON) return;
    setPending(true);
    setError(null);
    try {
      await approvalsAPI.attendanceReview.resolve(record._id, resolution, trimmed);
      onOpenChange(false);
      toast({ title: "Attendance decided" });
      onDone();
    } catch (err) {
      setError(getErrorMessage(err, "The decision could not be saved"));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={!!record} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>Decide this day</DialogTitle>
            <DialogDescription>
              {memberName(record?.teamMember)} · {formatDay(record?.date)}
              {record?.checkIn ? ` · in ${formatClock(record.checkIn)}` : ""}
              {record?.checkOut ? ` · out ${formatClock(record.checkOut)}` : ""}
            </DialogDescription>
          </DialogHeader>
          <RadioGroup value={resolution} onValueChange={(v) => setResolution(v as AttendanceResolution)} aria-label="Day type">
            {RESOLUTIONS.map((r) => (
              <div key={r.value} className="flex items-start gap-3 rounded-lg border border-border p-3">
                <RadioGroupItem value={r.value} id={`resolution-${r.value}`} className="mt-0.5" />
                <Label htmlFor={`resolution-${r.value}`} className="grid gap-0.5 cursor-pointer">
                  <span className="font-medium">{r.label}</span>
                  <span className="text-xs text-muted-foreground font-normal">{r.hint}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
          <div className="grid gap-1.5">
            <Label htmlFor="resolution-notes">Reason <span className="text-destructive" aria-hidden="true">*</span></Label>
            <Textarea id="resolution-notes" rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            <p className={`text-xs ${trimmed.length && trimmed.length < MIN_REASON ? "text-destructive" : "text-muted-foreground"}`}>
              At least {MIN_REASON} characters. {trimmed.length}/1000
            </p>
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" loading={pending} disabled={trimmed.length < MIN_REASON} variant={resolution === "absent" ? "destructive" : "default"}>
              Save decision
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── The tab ────────────────────────────────────────────────────────────────

const EXCEPTION_LABEL: Record<AttendanceException["type"], string> = {
  early_check_in: "Early check-in",
  late_check_out: "Late check-out",
  early_check_out: "Early check-out",
};

interface AttendanceReviewTabProps {
  records: ApprovalRecord[];
  loading: boolean;
  onRefresh: () => void;
}

/**
 * Attendance review: days flagged for a decision (GPS outside every zone,
 * outside the working window), and working-hours exceptions a member explained.
 */
export function AttendanceReviewTab({ records, loading, onRefresh }: AttendanceReviewTabProps) {
  const { reasonAction } = useQueueActions(onRefresh);
  const [view, setView] = useState<"pending" | "all">("pending");
  const [search, setSearch] = useState("");
  const [deciding, setDeciding] = useState<ApprovalRecord | null>(null);
  const [locationRecord, setLocationRecord] = useState<ApprovalRecord | null>(null);
  const [exceptions, setExceptions] = useState<AttendanceException[]>([]);
  const [exceptionsLoading, setExceptionsLoading] = useState(true);
  const [exceptionsError, setExceptionsError] = useState<unknown>(null);

  const loadExceptions = useCallback(async () => {
    try {
      setExceptions(await approvalsAPI.attendanceReview.exceptions("pending"));
      setExceptionsError(null);
    } catch (err) {
      setExceptionsError(err);
    } finally {
      setExceptionsLoading(false);
    }
  }, []);

  useEffect(() => { loadExceptions(); }, [loadExceptions]);
  useRealtimeRefetch(["attendance:exceptionDecided", "attendance:checkout"], loadExceptions, { debounceMs: 1000 });

  const { confirmAction: confirmException, reasonAction: rejectException } = useQueueActions(loadExceptions);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records
      .filter((r) => view === "all" || r.approvalStatus === "pending")
      .filter((r) => !q || memberName(r.teamMember).toLowerCase().includes(q) || String(r.teamMember?.teamMemberId ?? "").toLowerCase().includes(q));
  }, [records, view, search]);

  const pendingCount = records.filter((r) => r.approvalStatus === "pending").length;

  return (
    <div className="space-y-4">
      <QueueCard
        title="Days awaiting a decision"
        icon={CalendarCheck}
        description="Decide what each flagged day counts as. A reason is always recorded."
        loading={loading}
        count={filtered.length}
        emptyText={view === "pending" ? "No days waiting for review" : "No attendance in the last 90 days"}
        actions={
          <div className="flex gap-2 flex-wrap items-center">
            <Input
              aria-label="Search by name or ID"
              placeholder="Search by name or ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-48"
            />
            <Button size="sm" variant={view === "pending" ? "default" : "outline"} onClick={() => setView("pending")}>
              <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Pending {pendingCount > 0 ? `(${pendingCount})` : ""}
            </Button>
            <Button size="sm" variant={view === "all" ? "default" : "outline"} onClick={() => setView("all")}>All (90 days)</Button>
          </div>
        }
      >
        {filtered.map((record) => {
          const isPending = record.approvalStatus === "pending";
          const outside = typeof record.notes === "string" && record.notes.toLowerCase().includes("outside");
          return (
            <QueueRow
              key={record._id}
              actions={
                <>
                  {checkInFix(record) && (
                    <Button size="sm" variant="outline" onClick={() => setLocationRecord(record)}>
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" /> Location
                    </Button>
                  )}
                  {isPending && (
                    <Button size="sm" onClick={() => setDeciding(record)}>
                      <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Decide
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => reasonAction({
                      title: "Revoke attendance",
                      description: `${memberName(record.teamMember)} · ${formatDay(record.date)}. The record is removed.`,
                      label: "Why is it being revoked?",
                      destructive: true,
                      confirmLabel: "Revoke",
                      run: (reason) => attendanceAPI.reject(record._id, reason),
                      success: "Attendance revoked",
                    })}
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Revoke
                  </Button>
                </>
              }
            >
              <MemberLine member={record.teamMember}>
                <StatusBadge status={record.status} className="text-xs" />
                <StatusBadge status={record.approvalStatus} label={isPending ? "Needs review" : undefined} className="text-xs" />
                {record.entrySource && <Badge variant="outline" className="text-xs capitalize">{record.entrySource}</Badge>}
              </MemberLine>
              <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
                <span>{formatDay(record.date)}</span>
                {record.checkIn && <span>In {formatClock(record.checkIn)}</span>}
                {record.checkOut && <span>Out {formatClock(record.checkOut)}</span>}
                {Number(record.totalHours) > 0 && <Badge variant="secondary" className="text-xs">{Number(record.totalHours).toFixed(1)}h</Badge>}
              </div>
              {record.notes && (
                <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                  {outside
                    ? <MapPinOff className="h-3 w-3 text-warning flex-shrink-0" aria-hidden="true" />
                    : <MapPin className="h-3 w-3 text-success flex-shrink-0" aria-hidden="true" />}
                  {record.notes}
                </p>
              )}
            </QueueRow>
          );
        })}
      </QueueCard>

      {exceptionsError ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Working-hours exceptions</CardTitle></CardHeader>
          <CardContent><ErrorState compact error={exceptionsError} onRetry={loadExceptions} /></CardContent>
        </Card>
      ) : (
        <QueueCard
          title="Working-hours exceptions"
          icon={Clock}
          description="Early check-ins and check-outs outside the working day, with the member's explanation."
          loading={exceptionsLoading}
          count={exceptions.length}
          emptyText="No exceptions waiting"
        >
          {exceptions.map((ex) => (
            <QueueRow
              key={`${ex.attendanceId}-${ex.index}`}
              actions={
                <>
                  <Button
                    size="sm"
                    variant="success"
                    onClick={() => confirmException({
                      title: `Approve ${EXCEPTION_LABEL[ex.type].toLowerCase()}?`,
                      description: `${memberName(ex.teamMember)} · ${formatDay(ex.date)} at ${formatClock(ex.at)}`,
                      confirmLabel: "Approve",
                      run: () => approvalsAPI.attendanceReview.decideException(ex.attendanceId, ex.index, "approved"),
                      success: "Exception approved",
                    })}
                  >
                    <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" /> Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => rejectException({
                      title: `Reject ${EXCEPTION_LABEL[ex.type].toLowerCase()}`,
                      description: `${memberName(ex.teamMember)} · ${formatDay(ex.date)}`,
                      label: "Why is it being rejected?",
                      destructive: true,
                      confirmLabel: "Reject",
                      run: (note) => approvalsAPI.attendanceReview.decideException(ex.attendanceId, ex.index, "rejected", note),
                      success: "Exception rejected",
                    })}
                  >
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" /> Reject
                  </Button>
                </>
              }
            >
              <MemberLine member={ex.teamMember}>
                <Badge variant="outline" className="text-xs">{EXCEPTION_LABEL[ex.type]}</Badge>
              </MemberLine>
              <div className="flex items-center gap-3 text-sm text-muted-foreground flex-wrap">
                <span>{formatDay(ex.date)}</span>
                <span>at {formatClock(ex.at)}</span>
              </div>
              <p className="text-xs text-muted-foreground mt-1">{ex.reason}</p>
            </QueueRow>
          ))}
        </QueueCard>
      )}

      <ResolveReviewDialog record={deciding} onOpenChange={(open) => { if (!open) setDeciding(null); }} onDone={onRefresh} />
      <CheckInLocationDialog record={locationRecord} onClose={() => setLocationRecord(null)} />
    </div>
  );
}

export default AttendanceReviewTab;
