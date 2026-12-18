"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { PageShell } from "@/components/shared/PageShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import {
  Ban, CalendarDays, CheckCircle, ChevronLeft, ChevronRight, Clock, Link2,
  Loader2, MapPin, Pencil, Plus, Search, X, XCircle, CheckCheck,
} from "lucide-react";
import { usePermissions } from "@/contexts/PermissionContext";
import { useAuth } from "@/contexts/AuthContext";
import meetingsAPI, {
  CreateMeetingData, Meeting, MeetingOverlap, MeetingPerson, meetingOverlapFrom,
} from "@/lib/api/meetingsAPI";
import plannerAPI, { PlannerAvailability } from "@/lib/api/plannerAPI";
import { safeHref } from "@/lib/safeUrl";
import { useSocketEvent } from "@/lib/socket";
import {
  formatDate, formatTime, toDateInputValue, toTimeInputValue, todayInputValue, zonedInputToDate,
} from "@/lib/format";

/**
 * Meeting scheduler: daily and monthly calendars, scheduling, editing,
 * rescheduling, completion, cancellation, reminders and status.
 *
 * Team Members see the meetings they organise or are invited to; a holder of
 * `view_all_meetings` sees everything. The server does the scoping, so this page
 * never has to decide what to hide.
 */

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "YYYY-MM-DD" of a calendar cell. The cells are built from year/month/day,
 *  so their own components are the date — no time zone is involved. */
const calendarKey = (d: Date): string => {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
};

/** A date and time typed in the organisation's zone, as the ISO instant to send. */
const toInstant = (date: string, time: string): string | null =>
  date && time ? zonedInputToDate(date, time)?.toISOString() ?? null : null;

const timeOf = (iso: string) => formatTime(iso);

const dateOf = (iso: string) => formatDate(iso);

const statusColor = (status: string) =>
  ({
    scheduled: "bg-info-subtle text-info",
    completed: "bg-success-subtle text-success",
    cancelled: "bg-error-subtle text-error",
  }[status] ?? "bg-muted text-muted-foreground");

const isWebLink = (value: string): boolean => {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const personOf = (value: MeetingPerson | { _id: string; name?: string; email?: string } | string): MeetingPerson =>
  typeof value === "string"
    ? { _id: value, name: "", email: "" }
    : { _id: value._id, name: value.name ?? "", email: value.email ?? "" };

interface MeetingForm {
  title: string;
  description: string;
  agenda: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  meetingLink: string;
  reminderMinutesBefore: string;
  participants: MeetingPerson[];
}

const emptyForm = (): MeetingForm => ({
  title: "",
  description: "",
  agenda: "",
  date: todayInputValue(),
  startTime: "10:30",
  endTime: "11:00",
  location: "",
  meetingLink: "",
  reminderMinutesBefore: "15",
  participants: [],
});

const formFromMeeting = (meeting: Meeting): MeetingForm => {
  return {
    title: meeting.title,
    description: meeting.description ?? "",
    agenda: meeting.agenda ?? "",
    date: toDateInputValue(meeting.startsAt),
    startTime: toTimeInputValue(meeting.startsAt),
    endTime: toTimeInputValue(meeting.endsAt),
    location: meeting.location ?? "",
    meetingLink: meeting.meetingLink ?? "",
    reminderMinutesBefore: String(meeting.reminderMinutesBefore ?? 15),
    participants: meeting.participants.map((p) => personOf(p.user)),
  };
};

/** Search-as-you-type picker over the people the caller may invite. */
function ParticipantPicker({
  selected,
  excludeId,
  onChange,
  inputId,
}: {
  selected: MeetingPerson[];
  excludeId?: string;
  onChange: (next: MeetingPerson[]) => void;
  inputId?: string;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MeetingPerson[]>([]);
  const [searching, setSearching] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const people = await meetingsAPI.searchPeople(query.trim(), 20);
        if (!cancelled) {
          setResults(people);
          setFailed(false);
        }
      } catch {
        if (!cancelled) {
          setResults([]);
          setFailed(true);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const selectedIds = new Set(selected.map((p) => p._id));
  const options = results.filter((p) => p._id !== excludeId && !selectedIds.has(p._id));

  return (
    <div className="space-y-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selected.map((p) => (
            <Badge key={p._id} variant="secondary" className="gap-1 pr-1">
              {p.name || p.email || "Participant"}
              <button
                type="button"
                className="rounded-full p-0.5 hover:bg-muted"
                aria-label={`Remove ${p.name || p.email || "participant"}`}
                onClick={() => onChange(selected.filter((s) => s._id !== p._id))}
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id={inputId}
          aria-label="Search people to invite"
          placeholder="Search by name or email"
          className="pl-9"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-border p-1">
        {searching ? (
          <p className="p-2 text-sm text-muted-foreground">Searching…</p>
        ) : failed ? (
          <p className="p-2 text-sm text-error">Could not load people. Try again.</p>
        ) : options.length === 0 ? (
          <p className="p-2 text-sm text-muted-foreground">No matching people</p>
        ) : (
          options.map((p) => (
            <button
              key={p._id}
              type="button"
              className="flex w-full flex-col rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
              onClick={() => onChange([...selected, p])}
            >
              <span className="font-medium">{p.name || p.email}</span>
              {p.name && <span className="text-xs text-muted-foreground">{p.email}</span>}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export default function MeetingsPage() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const canManageAll = hasPermission("manage_all_meetings");

  // Today on the organisation's calendar, which every meeting is shown in.
  const todayKey = useMemo(() => todayInputValue(), []);
  const [view, setView] = useState<"month" | "day">("month");
  const [year, setYear] = useState(() => Number(todayKey.slice(0, 4)));
  const [month, setMonth] = useState(() => Number(todayKey.slice(5, 7)));
  const [selectedDay, setSelectedDay] = useState(todayKey);

  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [loading, setLoading] = useState(true);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [form, setForm] = useState<MeetingForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [availability, setAvailability] = useState<PlannerAvailability | null>(null);
  const [overlap, setOverlap] = useState<MeetingOverlap | null>(null);
  const pendingPayload = useRef<CreateMeetingData | null>(null);

  const [cancelling, setCancelling] = useState<Meeting | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [completing, setCompleting] = useState<Meeting | null>(null);
  const [acting, setActing] = useState<string | null>(null);

  const fetchMeetings = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const data = view === "day"
        ? await meetingsAPI.getAll({ date: selectedDay })
        : await meetingsAPI.getAll({ month, year });
      setMeetings(data);
    } catch (error: unknown) {
      toast({
        title: "Error",
        description: describeRequestError(error, "Failed to load meetings"),
        variant: "destructive",
      });
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [view, selectedDay, month, year]);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  // Someone else scheduled, moved, cancelled or answered: the event carries
  // only ids, so refetch the calendar through the scoped endpoint.
  useSocketEvent("meeting:changed", () => { fetchMeetings(true); }, [fetchMeetings], true);
  useSocketEvent("meeting:responded", () => { fetchMeetings(true); }, [fetchMeetings], true);

  // The organiser's own busy blocks for the chosen day, so a slot can be picked
  // that does not clash. Silently absent if the planner is unreadable.
  useEffect(() => {
    if (!dialogOpen || !form.date) return;
    plannerAPI
      .getAvailability({ date: form.date })
      .then(setAvailability)
      .catch(() => setAvailability(null));
  }, [dialogOpen, form.date]);

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month - 1 + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth() + 1);
  };

  const shiftDay = (delta: number) => {
    const next = new Date(`${selectedDay}T00:00:00`);
    next.setDate(next.getDate() + delta);
    setSelectedDay(calendarKey(next));
  };

  /**
   * The server pads its windows by a day either side so no boundary meeting is
   * clipped. Narrow to the month (or day) on the organisation's calendar here —
   * the grid and the lists read from this.
   */
  const visibleMeetings = useMemo(() => {
    if (view === "day") {
      return meetings.filter((m) => toDateInputValue(m.startsAt) === selectedDay);
    }
    const monthKey = `${year}-${String(month).padStart(2, "0")}`;
    return meetings.filter((meeting) => toDateInputValue(meeting.startsAt).slice(0, 7) === monthKey);
  }, [meetings, view, year, month, selectedDay]);

  const meetingsByDay = useMemo(() => {
    const grouped = new Map<string, Meeting[]>();
    for (const meeting of visibleMeetings) {
      const key = toDateInputValue(meeting.startsAt);
      const bucket = grouped.get(key);
      if (bucket) bucket.push(meeting);
      else grouped.set(key, [meeting]);
    }
    return grouped;
  }, [visibleMeetings]);

  const monthGrid = useMemo(() => {
    const first = new Date(year, month - 1, 1);
    const daysInMonth = new Date(year, month, 0).getDate();
    const cells: Array<Date | null> = Array.from({ length: first.getDay() }, () => null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push(new Date(year, month - 1, day));
    }
    return cells;
  }, [year, month]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm());
    setDialogOpen(true);
  };

  const openEdit = (meeting: Meeting) => {
    setEditing(meeting);
    setForm(formFromMeeting(meeting));
    setDialogOpen(true);
  };

  const submitPayload = async (payload: CreateMeetingData) => {
    setSaving(true);
    try {
      if (editing) {
        await meetingsAPI.update(editing._id, payload);
        toast({ title: "Meeting updated" });
      } else {
        await meetingsAPI.create(payload);
        toast({ title: "Meeting scheduled" });
      }
      setDialogOpen(false);
      setEditing(null);
      setForm(emptyForm());
      pendingPayload.current = null;
      fetchMeetings();
    } catch (error: unknown) {
      const clash = meetingOverlapFrom(error);
      if (clash) {
        pendingPayload.current = payload;
        setOverlap(clash);
        return;
      }
      toast({
        title: editing ? "Could not update the meeting" : "Could not schedule the meeting",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!form.title.trim()) {
      toast({ title: "A title is required", variant: "destructive" });
      return;
    }
    const startsAt = toInstant(form.date, form.startTime);
    const endsAt = toInstant(form.date, form.endTime);
    if (!startsAt || !endsAt) {
      toast({ title: "A valid date and time are required", variant: "destructive" });
      return;
    }
    if (endsAt <= startsAt) {
      toast({ title: "End time must be after start time", variant: "destructive" });
      return;
    }
    if (!isWebLink(form.meetingLink)) {
      toast({ title: "The meeting link must start with http:// or https://", variant: "destructive" });
      return;
    }

    await submitPayload({
      title: form.title.trim(),
      description: form.description.trim() || (editing ? "" : undefined),
      agenda: form.agenda.trim() || (editing ? "" : undefined),
      startsAt,
      endsAt,
      location: form.location.trim() || (editing ? "" : undefined),
      meetingLink: form.meetingLink.trim() || (editing ? "" : undefined),
      reminderMinutesBefore: Number(form.reminderMinutesBefore),
      participants: form.participants.map((p) => p._id),
    });
  };

  const confirmOverlap = async () => {
    const payload = pendingPayload.current;
    setOverlap(null);
    if (payload) await submitPayload({ ...payload, allowOverlap: true });
  };

  const handleCancel = async () => {
    if (!cancelling) return;
    if (!cancelReason.trim()) {
      toast({ title: "A reason is required to cancel", variant: "destructive" });
      return;
    }
    setActing(cancelling._id);
    try {
      await meetingsAPI.cancel(cancelling._id, cancelReason.trim());
      toast({ title: "Meeting cancelled" });
      setCancelling(null);
      setCancelReason("");
      fetchMeetings();
    } catch (error: unknown) {
      toast({
        title: "Could not cancel",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setActing(null);
    }
  };

  const handleComplete = async () => {
    if (!completing) return;
    const target = completing;
    setActing(target._id);
    try {
      await meetingsAPI.complete(target._id);
      toast({ title: "Meeting marked as completed" });
      fetchMeetings();
    } catch (error: unknown) {
      toast({
        title: "Could not complete the meeting",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setActing(null);
      setCompleting(null);
    }
  };

  const handleRespond = async (meeting: Meeting, response: "accepted" | "declined") => {
    setActing(meeting._id);
    try {
      await meetingsAPI.respond(meeting._id, response);
      toast({ title: response === "accepted" ? "Accepted" : "Declined" });
      fetchMeetings();
    } catch (error: unknown) {
      toast({
        title: "Could not respond",
        description: describeRequestError(error, "Please try again"),
        variant: "destructive",
      });
    } finally {
      setActing(null);
    }
  };

  const organizerId = (meeting: Meeting): string =>
    typeof meeting.organizer === "string" ? meeting.organizer : meeting.organizer._id;

  const organizerName = (meeting: Meeting): string =>
    typeof meeting.organizer === "string"
      ? "Organiser"
      : meeting.organizer.name ?? meeting.organizer.email ?? "Organiser";

  const isOrganizer = (meeting: Meeting) => organizerId(meeting) === user?._id;
  const canModify = (meeting: Meeting) => isOrganizer(meeting) || canManageAll;
  const hasStarted = (meeting: Meeting) => new Date(meeting.startsAt).getTime() <= Date.now();

  const myResponse = (meeting: Meeting) => {
    const mine = meeting.participants.find((p) => {
      const id = typeof p.user === "string" ? p.user : p.user._id;
      return id === user?._id;
    });
    return mine?.response;
  };

  const dayMeetings = meetingsByDay.get(selectedDay) ?? [];

  const renderMeetingCard = (meeting: Meeting) => {
    const joinHref = safeHref(meeting.meetingLink);
    const busy = acting === meeting._id;
    return (
      <Card key={meeting._id}>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{meeting.title}</h3>
            <Badge className={`capitalize ${statusColor(meeting.status)}`}>{meeting.status}</Badge>
          </div>

          <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              {timeOf(meeting.startsAt)} – {timeOf(meeting.endsAt)}
            </span>
            <span className="flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" />
              {dateOf(meeting.startsAt)}
            </span>
            {meeting.location && (
              <span className="flex items-center gap-1">
                <MapPin className="h-3.5 w-3.5" />
                {meeting.location}
              </span>
            )}
            {joinHref && meeting.status === "scheduled" && (
              <a
                href={joinHref}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1 text-primary hover:underline"
              >
                <Link2 className="h-3.5 w-3.5" />
                Join
              </a>
            )}
          </div>

          <p className="text-sm text-muted-foreground">
            Organised by {organizerName(meeting)}
            {meeting.participants.length > 0 && ` · ${meeting.participants.length} invited`}
          </p>

          {meeting.description && <p className="text-sm">{meeting.description}</p>}
          {meeting.agenda && (
            <div className="whitespace-pre-wrap rounded-lg bg-muted/40 p-3 text-sm">
              {meeting.agenda}
            </div>
          )}

          {meeting.status === "cancelled" && meeting.cancellationReason && (
            <p className="text-sm text-error">Cancelled: {meeting.cancellationReason}</p>
          )}

          {meeting.status === "scheduled" && (
            <div className="flex flex-wrap gap-2">
              {canModify(meeting) && (
                <>
                  <Button size="sm" variant="outline" onClick={() => openEdit(meeting)} disabled={busy}>
                    <Pencil className="mr-2 h-3.5 w-3.5" />
                    Edit / Reschedule
                  </Button>
                  {hasStarted(meeting) && (
                    <Button size="sm" variant="outline" onClick={() => setCompleting(meeting)} disabled={busy}>
                      <CheckCheck className="mr-2 h-3.5 w-3.5" />
                      Mark Completed
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => { setCancelling(meeting); setCancelReason(""); }}
                    disabled={busy}
                  >
                    <Ban className="mr-2 h-3.5 w-3.5" />
                    Cancel Meeting
                  </Button>
                </>
              )}
              {!isOrganizer(meeting) && myResponse(meeting) !== undefined && (
                <>
                  <Button
                    size="sm"
                    variant={myResponse(meeting) === "accepted" ? "default" : "outline"}
                    onClick={() => handleRespond(meeting, "accepted")}
                    disabled={busy}
                  >
                    <CheckCircle className="mr-2 h-3.5 w-3.5" />
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant={myResponse(meeting) === "declined" ? "destructive" : "outline"}
                    onClick={() => handleRespond(meeting, "declined")}
                    disabled={busy}
                  >
                    <XCircle className="mr-2 h-3.5 w-3.5" />
                    Decline
                  </Button>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <>
      <PageShell>
        <div className="space-y-6">
          <PageHeader
            title="Meetings"
            description="Your daily and monthly meeting calendar, with reminders before each one starts."
            icon={CalendarDays}
            actions={
              <Button onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Schedule Meeting
              </Button>
            }
          />

          <div className="flex flex-wrap items-center gap-3">
            <Select value={view} onValueChange={(v) => setView(v as "month" | "day")}>
              <SelectTrigger className="w-[160px]" aria-label="Calendar view"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Monthly</SelectItem>
                <SelectItem value="day">Daily</SelectItem>
              </SelectContent>
            </Select>

            {view === "month" ? (
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon" onClick={() => shiftMonth(-1)} aria-label="Previous month">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <div className="min-w-[180px] text-center font-semibold">
                  {MONTH_NAMES[month - 1]} {year}
                </div>
                <Button variant="outline" size="icon" onClick={() => shiftMonth(1)} aria-label="Next month">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <Button variant="outline" size="icon" onClick={() => shiftDay(-1)} aria-label="Previous day">
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Input
                  type="date"
                  aria-label="Day"
                  className="w-[170px]"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                />
                <Button variant="outline" size="icon" onClick={() => shiftDay(1)} aria-label="Next day">
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </div>

          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : view === "day" ? (
            <div className="space-y-3">
              {dayMeetings.length === 0 ? (
                <Card>
                  <CardContent className="py-10 text-center text-muted-foreground">
                    No meetings on this day
                  </CardContent>
                </Card>
              ) : (
                dayMeetings.map(renderMeetingCard)
              )}
            </div>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="text-lg">
                    {MONTH_NAMES[month - 1]} {year}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="overflow-x-auto">
                    <div className="min-w-[720px]">
                      <div className="mb-1 grid grid-cols-7 gap-2">
                        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                          <div key={d} className="px-1 text-xs font-semibold text-muted-foreground">
                            {d}
                          </div>
                        ))}
                      </div>
                      <div className="grid grid-cols-7 gap-2">
                        {monthGrid.map((date, i) => {
                          if (!date) return <div key={`blank-${i}`} />;
                          const key = calendarKey(date);
                          const dayList = meetingsByDay.get(key) ?? [];
                          const isToday = key === todayKey;
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => { setSelectedDay(key); setView("day"); }}
                              className={`min-h-[96px] rounded-lg border border-border p-2 text-left transition-colors hover:bg-muted/50 ${
                                isToday ? "border-primary bg-primary/5" : ""
                              }`}
                            >
                              <span className="text-xs font-semibold">{date.getDate()}</span>
                              <div className="mt-1 space-y-1">
                                {dayList.slice(0, 3).map((m) => (
                                  <div
                                    key={m._id}
                                    className={`truncate rounded px-1.5 py-0.5 text-[10px] ${
                                      m.status === "cancelled"
                                        ? "bg-error-subtle text-error line-through"
                                        : "bg-info-subtle text-info"
                                    }`}
                                  >
                                    {timeOf(m.startsAt)} {m.title}
                                  </div>
                                ))}
                                {dayList.length > 3 && (
                                  <div className="text-[10px] text-muted-foreground">
                                    +{dayList.length - 3} more
                                  </div>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {visibleMeetings.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold">All meetings this month</h2>
                  {visibleMeetings.map(renderMeetingCard)}
                </div>
              )}
            </>
          )}
        </div>
      </PageShell>

      {/* Schedule / edit dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (saving) return;
          setDialogOpen(open);
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit Meeting" : "Schedule Meeting"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <Label htmlFor="meetingTitle">Title <span className="text-destructive">*</span></Label>
              <Input
                id="meetingTitle"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                maxLength={200}
                required
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label htmlFor="meetingDate">Date <span className="text-destructive">*</span></Label>
                <Input
                  id="meetingDate"
                  type="date"
                  value={form.date}
                  onChange={(e) => setForm({ ...form, date: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="meetingStart">Start <span className="text-destructive">*</span></Label>
                <Input
                  id="meetingStart"
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                  required
                />
              </div>
              <div>
                <Label htmlFor="meetingEnd">End <span className="text-destructive">*</span></Label>
                <Input
                  id="meetingEnd"
                  type="time"
                  value={form.endTime}
                  onChange={(e) => setForm({ ...form, endTime: e.target.value })}
                  required
                />
              </div>
            </div>

            {/* Your own planner blocks for that day, so a clash is visible up front. */}
            {availability && (availability.unavailableAllDay || availability.busy.length > 0) && (
              <div className="rounded-lg border border-warning/40 bg-warning-subtle p-3 text-sm">
                <p className="font-medium text-warning">
                  You have commitments on this day
                </p>
                <p className="mt-1 text-foreground">
                  {availability.unavailableAllDay
                    ? "An all-day commitment is scheduled."
                    : availability.busy
                        .map((b) => `${b.startTime ?? "?"}–${b.endTime ?? "?"}`)
                        .join(", ")}
                </p>
              </div>
            )}

            <div>
              <Label htmlFor="meetingDescription">Description</Label>
              <Textarea
                id="meetingDescription"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                maxLength={2000}
              />
            </div>

            <div>
              <Label htmlFor="meetingAgenda">Agenda</Label>
              <Textarea
                id="meetingAgenda"
                value={form.agenda}
                onChange={(e) => setForm({ ...form, agenda: e.target.value })}
                rows={3}
                maxLength={4000}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="meetingLocation">Location</Label>
                <Input
                  id="meetingLocation"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  maxLength={300}
                />
              </div>
              <div>
                <Label htmlFor="meetingLink">Meeting Link</Label>
                <Input
                  id="meetingLink"
                  type="url"
                  placeholder="https://"
                  value={form.meetingLink}
                  onChange={(e) => setForm({ ...form, meetingLink: e.target.value })}
                  maxLength={500}
                  aria-invalid={!isWebLink(form.meetingLink)}
                />
                {!isWebLink(form.meetingLink) && (
                  <p className="mt-1 text-xs text-error">Use a link starting with http:// or https://</p>
                )}
              </div>
            </div>

            <div>
              <Label htmlFor="reminder">Reminder</Label>
              <Select
                value={form.reminderMinutesBefore}
                onValueChange={(v) => setForm({ ...form, reminderMinutesBefore: v })}
              >
                <SelectTrigger id="reminder"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">No reminder</SelectItem>
                  <SelectItem value="5">5 minutes before</SelectItem>
                  <SelectItem value="15">15 minutes before</SelectItem>
                  <SelectItem value="30">30 minutes before</SelectItem>
                  <SelectItem value="60">1 hour before</SelectItem>
                  <SelectItem value="1440">1 day before</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label htmlFor="meetingParticipants">Participants</Label>
              <div className="mt-1">
                <ParticipantPicker
                  inputId="meetingParticipants"
                  selected={form.participants}
                  excludeId={editing ? organizerId(editing) : user?._id}
                  onChange={(next) => setForm((prev) => ({ ...prev, participants: next }))}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => { setDialogOpen(false); setEditing(null); }}
                disabled={saving}
              >
                Close
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editing ? "Save Changes" : "Schedule"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Double-booking warning: the server refused with the clashes listed. */}
      <AlertDialog open={!!overlap} onOpenChange={(open) => { if (!open) { setOverlap(null); pendingPayload.current = null; } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This time clashes with other meetings</AlertDialogTitle>
            <AlertDialogDescription>
              The people below are already booked. You can pick another time or schedule it anyway.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul className="max-h-56 space-y-2 overflow-y-auto text-sm">
            {overlap?.conflicts.map((c) => (
              <li key={c.meetingId} className="rounded-md border border-border p-2">
                <p className="font-medium">{c.title}</p>
                <p className="text-muted-foreground">
                  {dateOf(c.startsAt)}, {timeOf(c.startsAt)} – {timeOf(c.endsAt)}
                </p>
                <p className="text-muted-foreground">{c.people.join(", ")}</p>
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Pick Another Time</AlertDialogCancel>
            <AlertDialogAction onClick={confirmOverlap} disabled={saving}>
              {editing ? "Save Anyway" : "Schedule Anyway"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Complete confirmation */}
      <AlertDialog open={!!completing} onOpenChange={(open) => { if (!open) setCompleting(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark this meeting as completed?</AlertDialogTitle>
            <AlertDialogDescription>
              &ldquo;{completing?.title}&rdquo; will be recorded as held. It can no longer be edited or cancelled.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Not Yet</AlertDialogCancel>
            <AlertDialogAction onClick={handleComplete} disabled={acting === completing?._id}>
              Mark Completed
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Cancel dialog — a reason is mandatory, so it cannot be a bare confirm */}
      <Dialog open={!!cancelling} onOpenChange={(open) => { if (!open) setCancelling(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Meeting</DialogTitle>
          </DialogHeader>
          <div>
            <Label htmlFor="cancelReason">Reason <span className="text-destructive">*</span></Label>
            <Textarea
              id="cancelReason"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Participants are told why the meeting was cancelled"
              rows={3}
              maxLength={2000}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelling(null)} disabled={acting === cancelling?._id}>
              Keep Meeting
            </Button>
            <Button
              variant="destructive"
              onClick={handleCancel}
              disabled={!cancelReason.trim() || acting === cancelling?._id}
            >
              {acting === cancelling?._id && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Cancel Meeting
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
