"use client";

import { useState, useEffect } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/use-toast";
import Link from "next/link";
import { Activity, CheckCircle, Clock, Loader2, MapPin, MapPinOff, Zap } from "lucide-react";
import api from "@/lib/api/client";
import { describeRequestError } from "@/lib/api/requestError";
import { useAttendanceSettings } from "@/hooks/useAttendanceSettings";
import { formatDayKey, formatTimeInZone, storedDayKey, todayKey } from "@/lib/utils/orgTime";
import { getCurrentPosition, geoStatusMessage, type GeoStatus, type GpsFix } from "@/lib/utils/geolocation";
import AttendanceReasonDialog, {
  ATTENDANCE_REASON_FIELD,
  attendanceReasonCode,
  attendanceReasonMessage,
  type AttendanceReasonCode,
} from "@/components/shared/AttendanceReasonDialog";

interface TodayAttendance {
  _id: string;
  date?: string;
  checkIn?: string;
  checkOut?: string;
  status: string;
  approvalStatus: string;
  /** The server's verdict on the arrival, decided in the organisation's zone. */
  punctuality?: 'early' | 'on_time' | 'late' | 'unscheduled';
  /** What the completed day was judged to be worth. */
  dayType?: 'full_day' | 'half_day' | 'needs_review';
  notes?: string;
}

/**
 * How each arrival verdict reads to the person who made it.
 *
 * The verdict is the server's, not this component's. It used to re-derive one
 * here against a hardcoded 11:00, which disagreed with the rule the server was
 * actually applying — so the card could say "on time" about a day the server had
 * already flagged as late.
 */
const PUNCTUALITY_LABEL: Record<NonNullable<TodayAttendance['punctuality']>, { text: string; className: string }> = {
  early: { text: 'Early', className: 'text-success' },
  on_time: { text: 'On time', className: 'text-success' },
  late: { text: 'Late — sent for review', className: 'text-error' },
  unscheduled: { text: 'Outside working hours — sent for review', className: 'text-warning' },
};

const DAY_TYPE_LABEL: Record<NonNullable<TodayAttendance['dayType']>, { text: string; className: string }> = {
  full_day: { text: 'Full day', className: 'text-success' },
  half_day: { text: 'Half day', className: 'text-warning' },
  needs_review: { text: 'Awaiting review', className: 'text-warning' },
};

interface MarkAttendanceProps {
  onCheckedIn?: () => void;
  onCheckedOut?: () => void;
}

export default function MarkAttendance({ onCheckedIn, onCheckedOut }: MarkAttendanceProps) {
  const { settings } = useAttendanceSettings();
  const tz = settings.timeZone;
  const schedule = settings.mySchedule ?? settings;
  const [today, setToday] = useState<TodayAttendance | null>(null);
  const [lastFix, setLastFix] = useState<GpsFix | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingIn, setCheckingIn] = useState(false);
  const [checkingOut, setCheckingOut] = useState(false);
  const [locationStatus, setLocationStatus] = useState<GeoStatus>("idle");
  // A refused call, held open so the reason it asked for can be typed and the
  // same call retried with it. The body is kept as it was sent: re-reading the
  // GPS for the retry would file the day against a second, later fix.
  const [reasonPrompt, setReasonPrompt] = useState<{
    code: AttendanceReasonCode;
    message?: string;
    retry: (reason: Record<string, string>) => Promise<void>;
  } | null>(null);
  const [submittingReason, setSubmittingReason] = useState(false);

  useEffect(() => {
    fetchToday();
  }, []);

  // The server answers with the record still open (a night shift begun yesterday counts), else today's.
  const fetchToday = async () => {
    setLoading(true);
    try {
      const { data } = await api.get("/attendance/today");
      setToday(data);
    } catch (error) {
      setToday(null);
      toast({ title: "Could not load your attendance", description: describeRequestError(error, "Please refresh"), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const getGPS = async (): Promise<GpsFix | null> => {
    setLocationStatus("fetching");
    const { fix, status } = await getCurrentPosition();
    setLocationStatus(status);
    setLastFix(fix);
    return fix;
  };

  /**
   * The check-in call itself, separated from the button so a refusal that only
   * wants a reason can be answered and the very same call replayed — same
   * fix, same verdict, one extra field.
   */
  // Whether the fix is inside an allowed area is the server's call: only it knows the fences.
  const submitCheckIn = async (gpsLocation: GpsFix | undefined, extra: Record<string, string> = {}) => {
    const { data } = await api.post("/attendance/checkin", { gpsLocation, ...extra });

    setToday(data);

    if (data.locationVerified) {
      toast({
        title: "Checked in",
        description: data.locationName ? `Location verified: ${data.locationName}` : "Location verified",
      });
    } else if (!gpsLocation) {
      toast({
        title: "Checked in without a location",
        description: `${geoStatusMessage(locationStatus) ?? "No location was recorded."} Your check-in is submitted for manager review.`,
        variant: "destructive",
      });
    } else {
      toast({
        title: "Check-in submitted for review",
        description: "Your location could not be matched to an allowed area (or the fix was too imprecise). Your manager will review the day.",
      });
    }

    onCheckedIn?.();
  };

  const handleCheckIn = async () => {
    setCheckingIn(true);
    let gpsLocation: GpsFix | undefined;
    try {
      gpsLocation = (await getGPS()) ?? undefined;
      await submitCheckIn(gpsLocation);
    } catch (err: unknown) {
      // Working outside the agreed day is not a failure either: the server is
      // asking for the reason it needs, so ask for it and send the call again.
      const reasonCode = attendanceReasonCode(err);
      if (reasonCode) {
        const fixAtRefusal = gpsLocation;
        setReasonPrompt({
          code: reasonCode,
          message: attendanceReasonMessage(err),
          retry: reason => submitCheckIn(fixAtRefusal, reason),
        });
      } else if ((err as { response?: { status?: number } })?.response?.status === 409) {
        // A conflict is not a failure: the day is already recorded. Refresh so
        // the card shows that record instead of continuing to offer a check-in
        // the server will keep refusing — the state disagreeing with the server
        // is what made this read as "the second account cannot check in".
        await fetchToday();
        toast({
          title: "Already checked in",
          description: describeRequestError(err, "Today is already recorded for you."),
        });
      } else {
        toast({
          title: "Check-in failed",
          description: describeRequestError(err, "Unable to check in"),
          variant: "destructive",
        });
      }
    } finally {
      setCheckingIn(false);
      setLocationStatus("idle");
    }
  };

  const submitCheckOut = async (
    gpsLocation: GpsFix | undefined,
    extra: Record<string, string> = {},
  ) => {
    const { data } = await api.post("/attendance/checkout", { gpsLocation, ...extra });
    setToday(data);
    toast({ title: "Checked out", description: "Your workday has been closed." });
    onCheckedOut?.();
  };

  const handleCheckOut = async () => {
    setCheckingOut(true);
    let gpsLocation: GpsFix | undefined;
    try {
      // Where the day was closed from. Check-out never captured a fix before,
      // so a field day's record showed where someone arrived and nothing else.
      gpsLocation = (await getGPS()) ?? undefined;
      await submitCheckOut(gpsLocation);
    } catch (err: unknown) {
      const reasonCode = attendanceReasonCode(err);
      if (reasonCode) {
        const fixAtRefusal = gpsLocation;
        setReasonPrompt({
          code: reasonCode,
          message: attendanceReasonMessage(err),
          retry: reason => submitCheckOut(fixAtRefusal, reason),
        });
      } else {
        toast({
          title: "Check-out failed",
          description: describeRequestError(err, "Unable to check out"),
          variant: "destructive",
        });
      }
    } finally {
      setCheckingOut(false);
    }
  };

  /** Replays the refused call with the reason that was asked for. */
  const handleReasonSubmit = async (reason: string) => {
    if (!reasonPrompt) return;
    setSubmittingReason(true);
    try {
      await reasonPrompt.retry({ [ATTENDANCE_REASON_FIELD[reasonPrompt.code]]: reason });
      setReasonPrompt(null);
    } catch (err) {
      toast({
        title: "Could not record that",
        description: attendanceReasonMessage(err) || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSubmittingReason(false);
    }
  };

  const isAbsent = today?.status === "absent";
  const isCheckedIn = !!today?.checkIn && !isAbsent;
  const isCheckedOut = !!today?.checkOut;
  const isPending = today?.approvalStatus === "pending";
  const todayDay = todayKey(tz);
  // A night shift begun yesterday and still open: the card is about that day until it is closed.
  const openFromEarlierDay = !!today?.date && !isCheckedOut && isCheckedIn && storedDayKey(today.date) < todayDay;
  const finishedEarlierDay = !!today?.date && storedDayKey(today.date) < todayDay && isCheckedOut;

  return (
    <>
      <Card className="border-0 bg-background/80 shadow-none ring-1 ring-border backdrop-blur">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-lg">
          <Activity className="h-5 w-5" />
          Mark My Attendance
        </CardTitle>
        <CardDescription>
          {"shiftName" in schedule && schedule.shiftName ? `${schedule.shiftName}: ` : 'Working day '}
          {schedule.checkInOpensAt}–{schedule.dayEndsAt}, on time until {schedule.lateAfter} ({tz}).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Status block */}
        <div className="rounded-2xl bg-muted/50 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Workday status</p>
              {loading ? (
                <p className="mt-2 text-lg text-muted-foreground">Loading...</p>
              ) : (
                <p className="mt-2 text-2xl font-semibold capitalize">
                  {finishedEarlierDay ? "Not marked" : (today?.status?.replace(/[-_]/g, ' ') || "Not marked")}
                </p>
              )}
              {openFromEarlierDay && today?.date && (
                <p className="mt-1 text-xs text-warning">
                  Shift started on {formatDayKey(today.date)} is still open — check out to close it.
                </p>
              )}
              {isPending && !finishedEarlierDay && (
                <p className="mt-1 flex items-center gap-1 text-xs text-warning">
                  <Clock className="h-3 w-3" />
                  Awaiting your manager&apos;s review
                </p>
              )}
            </div>
            <div className="rounded-2xl bg-background p-3 shadow-sm ring-1 ring-border">
              <Clock className="h-5 w-5" />
            </div>
          </div>

          <div className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
            <div className="rounded-xl bg-background px-3 py-2 ring-1 ring-border">
              <p className="text-xs text-muted-foreground">Check in</p>
              <p className="font-medium">
                {today?.checkIn && !isAbsent && !finishedEarlierDay ? formatTimeInZone(today.checkIn, tz) : "—"}
              </p>
              {today?.checkIn && !finishedEarlierDay && today.punctuality && (
                <p className={`text-xs font-medium mt-0.5 ${PUNCTUALITY_LABEL[today.punctuality].className}`}>
                  {PUNCTUALITY_LABEL[today.punctuality].text}
                </p>
              )}
            </div>
            <div className="rounded-xl bg-background px-3 py-2 ring-1 ring-border">
              <p className="text-xs text-muted-foreground">Check out</p>
              <p className="font-medium">
                {today?.checkOut && !finishedEarlierDay ? formatTimeInZone(today.checkOut, tz) : "—"}
              </p>
              {today?.checkOut && !finishedEarlierDay && today.dayType && (
                <p className={`text-xs font-medium mt-0.5 ${DAY_TYPE_LABEL[today.dayType].className}`}>
                  {DAY_TYPE_LABEL[today.dayType].text}
                </p>
              )}
            </div>
          </div>

          {today?.notes && !finishedEarlierDay && (
            <p className="mt-3 text-xs text-muted-foreground">{today.notes}</p>
          )}
        </div>

        {/* Location status indicator */}
        {locationStatus !== "idle" && (
          <div className="flex items-center gap-2 rounded-xl border px-3 py-2 text-xs">
            {locationStatus === "fetching" && (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin text-info" />
                <span className="text-muted-foreground">Getting your location...</span>
              </>
            )}
            {locationStatus === "granted" && (
              <>
                <MapPin className="h-3.5 w-3.5 text-success" />
                <span className="text-success">
                  Location obtained{lastFix ? ` (accurate to about ${Math.round(lastFix.accuracy)} m)` : ''}
                </span>
              </>
            )}
            {locationStatus === "denied" && (
              <>
                <MapPinOff className="h-3.5 w-3.5 text-error" />
                <span className="text-error">Location denied — check-in will go for review</span>
              </>
            )}
            {locationStatus === "unavailable" && (
              <>
                <MapPinOff className="h-3.5 w-3.5 text-warning" />
                <span className="text-warning">Location unavailable — check-in will go for review</span>
              </>
            )}
            {locationStatus === "insecure" && (
              <>
                <MapPinOff className="h-3.5 w-3.5 text-warning" />
                <span className="text-warning">Location needs a secure (https) connection — none recorded</span>
              </>
            )}
          </div>
        )}

        {/* Action buttons */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Button
            size="lg"
            className="rounded-2xl"
            disabled={loading || ((isCheckedIn || isAbsent) && !finishedEarlierDay) || openFromEarlierDay || checkingIn}
            onClick={handleCheckIn}
          >
            {checkingIn ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                {locationStatus === "fetching" ? "Getting location..." : "Checking in..."}
              </>
            ) : (
              <>
                <Zap className="mr-2 h-4 w-4" />
                Check in
              </>
            )}
          </Button>

          <Button
            size="lg"
            variant="outline"
            className="rounded-2xl"
            disabled={loading || !isCheckedIn || isCheckedOut || checkingOut}
            onClick={handleCheckOut}
          >
            {checkingOut ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Checking out...
              </>
            ) : (
              <>
                <CheckCircle className="mr-2 h-4 w-4" />
                Check out
              </>
            )}
          </Button>
        </div>

        {today && !finishedEarlierDay && (
          <div className="flex justify-center">
            {today.approvalStatus === "approved" && (
              <Badge variant="outline" className="rounded-full border-transparent bg-success-subtle text-success">
                <CheckCircle className="mr-1 h-3 w-3" /> Approved
              </Badge>
            )}
            {today.approvalStatus === "pending" && (
              <Badge variant="outline" className="rounded-full border-transparent bg-warning-subtle text-warning">
                <Clock className="mr-1 h-3 w-3" /> Awaiting manager review
              </Badge>
            )}
            {today.approvalStatus === "rejected" && (
              <Badge variant="destructive" className="rounded-full">
                Attendance rejected
              </Badge>
            )}
          </div>
        )}

        <p className="text-center text-xs text-muted-foreground">
          Missed a check-in or check-out, or worked away from the office?{' '}
          <Link href="/dashboard/self-service/regularization" className="font-medium text-primary underline-offset-2 hover:underline">
            Request a correction
          </Link>
        </p>
      </CardContent>
      </Card>
      <AttendanceReasonDialog
        code={reasonPrompt?.code ?? null}
        message={reasonPrompt?.message}
        submitting={submittingReason}
        onCancel={() => setReasonPrompt(null)}
        onSubmit={handleReasonSubmit}
      />
    </>
  );
}
