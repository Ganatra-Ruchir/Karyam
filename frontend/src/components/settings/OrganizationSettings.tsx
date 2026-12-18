"use client";

/**
 * The organisation's own defaults: company identity, localization, and the
 * check-in window.
 *
 * These were tabs of Organization Setup and moved here when that page was
 * trimmed to structure and people. They are not personal preferences like the
 * rest of Settings, so the tab hosting them is gated on the settings
 * permissions and says plainly that it applies to everybody.
 *
 * Moving rather than deleting matters. `general.timezone` is what
 * `resolveOrgTimeZone` reads, and the check-in window is what classifies an
 * arrival — the overdue rule, every zoned date calculation and attendance
 * approval all depend on them. Without an editor they would be reachable only
 * by writing to the database directly.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/use-toast";
import { ErrorState } from "@/components/ui/error-state";
import { getErrorMessage } from "@/lib/errorHandler";
import { useHasPermission, useHasAnyPermission } from "@/components/PermissionGuard";
import { usePermissions } from "@/contexts/PermissionContext";
import adminAPI, {
  AdminAttendanceSettings,
  AdminGeneralSettings
} from "@/lib/api/adminAPI";

const TIMEZONE_OPTIONS = ["UTC", "Asia/Kolkata", "Asia/Dubai", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Singapore", "Australia/Sydney"];
const DATE_FORMAT_OPTIONS = ["YYYY-MM-DD", "DD/MM/YYYY", "MM/DD/YYYY", "DD-MMM-YYYY"];
const CURRENCY_OPTIONS = ["INR", "USD", "EUR", "GBP", "AED", "SGD"];
const LANGUAGE_OPTIONS = ["en", "hi", "gu", "mr"];

const DAY_TYPE_LABELS: Record<string, string> = {
  full_day: "Full day",
  half_day: "Half day",
  absent: "Absent"
};
const DAY_TYPE_CHOICES = ["full_day", "half_day", "absent"];

/**
 * A settings document written before the attendance block existed comes back
 * without it. Mirror the schema defaults rather than rendering a form over
 * `undefined` — the tab would otherwise spin forever on an older tenant.
 */
const ATTENDANCE_FALLBACK: AdminAttendanceSettings = {
  // The full-day start window. These defaults mirror the server's; they read
  // 08:00-09:30 while the rules applied 10:00-10:30, so the screen described a
  // policy nobody was being held to.
  checkInOpensAt: "10:00",
  checkInClosesAt: "10:30",
  minWorkHours: 8,
  maxWorkHours: 12,
  // Arriving early is a good sign, not something to hold a day over.
  earlyCheckInRequiresReview: false,
  lateCheckInRequiresReview: true,
  reviewDayTypeOptions: ["full_day", "half_day", "absent"]
};

/**
 * A saved value that is not in our curated option list must still be selectable,
 * or opening the form and saving would silently rewrite it to something else.
 */
const withCurrent = (options: string[], current?: string) =>
  current && !options.includes(current) ? [current, ...options] : options;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const errorMessage = (e: unknown, fallback: string) => getErrorMessage(e, fallback);

export default function OrganizationSettings() {
  const { loading: permissionsLoading } = usePermissions();
  const canEditSettings = useHasPermission("update_settings");
  const canViewSettings = useHasAnyPermission(["view_settings", "view_admin_settings"]);

  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [general, setGeneral] = useState<AdminGeneralSettings | null>(null);
  const [generalSaved, setGeneralSaved] = useState<AdminGeneralSettings | null>(null);
  const [savingGeneral, setSavingGeneral] = useState(false);

  const [attendance, setAttendance] = useState<AdminAttendanceSettings | null>(null);
  const [attendanceSaved, setAttendanceSaved] = useState<AdminAttendanceSettings | null>(null);
  const [savingAttendance, setSavingAttendance] = useState(false);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    setSettingsError(null);
    try {
      const data = await adminAPI.getSettings();
      setGeneral(data.general);
      setGeneralSaved(data.general);
      const attendanceSettings = data.attendance ?? ATTENDANCE_FALLBACK;
      setAttendance(attendanceSettings);
      setAttendanceSaved(attendanceSettings);
    } catch (e: unknown) {
      setSettingsError(errorMessage(e, "Could not fetch organization settings"));
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Someone who cannot read settings would only ever get a 403 here, and the
    // tab would sit on a spinner that never resolves.
    if (permissionsLoading) return;
    if (!canViewSettings) {
      setSettingsLoading(false);
      return;
    }
    loadSettings();
  }, [permissionsLoading, canViewSettings, loadSettings]);

  const generalDirty = useMemo(
    () => JSON.stringify(general) !== JSON.stringify(generalSaved),
    [general, generalSaved]
  );
  const attendanceDirty = useMemo(
    () => JSON.stringify(attendance) !== JSON.stringify(attendanceSaved),
    [attendance, attendanceSaved]
  );

  const saveGeneral = async () => {
    if (!general) return;
    if (!general.companyName.trim()) {
      toast({ title: "Company name is required", variant: "destructive" });
      return;
    }
    if (!general.supportEmail.trim()) {
      toast({ title: "Support email is required", variant: "destructive" });
      return;
    }
    setSavingGeneral(true);
    try {
      const saved = await adminAPI.updateGeneralSettings(general);
      setGeneral(saved);
      setGeneralSaved(saved);
      toast({ title: "Saved", description: "Company identity and localization updated." });
    } catch (e: unknown) {
      toast({
        title: "Save failed",
        description: errorMessage(e, "Could not update general settings"),
        variant: "destructive"
      });
    } finally {
      setSavingGeneral(false);
    }
  };

  const saveAttendance = async () => {
    if (!attendance) return;
    if (!TIME_PATTERN.test(attendance.checkInOpensAt) || !TIME_PATTERN.test(attendance.checkInClosesAt)) {
      toast({ title: "Times must be in 24-hour HH:mm format", variant: "destructive" });
      return;
    }
    if (toMinutes(attendance.checkInOpensAt) >= toMinutes(attendance.checkInClosesAt)) {
      toast({ title: "Check-in window must open before it closes", variant: "destructive" });
      return;
    }
    if (attendance.minWorkHours > attendance.maxWorkHours) {
      toast({ title: "Minimum work hours cannot exceed maximum work hours", variant: "destructive" });
      return;
    }
    if (attendance.reviewDayTypeOptions.length === 0) {
      toast({ title: "Pick at least one review outcome", variant: "destructive" });
      return;
    }
    setSavingAttendance(true);
    try {
      const saved = await adminAPI.updateAttendanceSettings(attendance);
      setAttendance(saved);
      setAttendanceSaved(saved);
      toast({ title: "Saved", description: "Attendance window updated." });
    } catch (e: unknown) {
      toast({
        title: "Save failed",
        description: errorMessage(e, "Could not update attendance settings"),
        variant: "destructive"
      });
    } finally {
      setSavingAttendance(false);
    }
  };

  const toggleDayType = (option: string, enabled: boolean) => {
    setAttendance(prev =>
      prev
        ? {
            ...prev,
            reviewDayTypeOptions: enabled
              ? [...new Set([...prev.reviewDayTypeOptions, option])]
              : prev.reviewDayTypeOptions.filter(o => o !== option)
          }
        : prev
    );
  };

  const dirtyBadge = (dirty: boolean) =>
    dirty ? <Badge variant="secondary">Unsaved changes</Badge> : null;

  const unavailable = (what: string) => (
    <ErrorState
      title={"Could not load " + what}
      message={settingsError ?? "The server returned no settings."}
      onRetry={loadSettings}
    />
  );

  if (!canViewSettings) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Access restricted</CardTitle>
          <CardDescription>You don&apos;t have permission to view organization settings.</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (settingsLoading) {
    return (
      <div className="flex justify-center py-10">
        <Spinner label="Loading organisation settings" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {!general ? unavailable("organization settings") : (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle>Company identity &amp; localization</CardTitle>
                <CardDescription>
                  Defaults applied across the product where nothing more specific is set.
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                {dirtyBadge(generalDirty)}
                {canEditSettings ? (
                  <Button onClick={saveGeneral} disabled={!generalDirty || savingGeneral}>
                    {savingGeneral ? "Saving..." : "Save"}
                  </Button>
                ) : null}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="companyName">Company name</Label>
                <Input
                  id="companyName"
                  value={general.companyName}
                  disabled={!canEditSettings}
                  onChange={e => setGeneral({ ...general, companyName: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="supportEmail">Support email</Label>
                <Input
                  id="supportEmail"
                  type="email"
                  value={general.supportEmail}
                  disabled={!canEditSettings}
                  onChange={e => setGeneral({ ...general, supportEmail: e.target.value })}
                />
              </div>
            </div>

            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-2">
                <Label htmlFor="org-timezone">Timezone</Label>
                <Select
                  value={general.timezone}
                  disabled={!canEditSettings}
                  onValueChange={v => setGeneral({ ...general, timezone: v })}
                >
                  <SelectTrigger id="org-timezone">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent(TIMEZONE_OPTIONS, general.timezone).map(tz => (
                      <SelectItem key={tz} value={tz}>
                        {tz}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  The organisation&apos;s working day. Attendance days, task deadlines and
                  every date calculation are read in this zone.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="org-date-format">Date format</Label>
                <Select
                  value={general.dateFormat}
                  disabled={!canEditSettings}
                  onValueChange={v => setGeneral({ ...general, dateFormat: v })}
                >
                  <SelectTrigger id="org-date-format">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent(DATE_FORMAT_OPTIONS, general.dateFormat).map(f => (
                      <SelectItem key={f} value={f}>
                        {f}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="org-currency">Currency</Label>
                <Select
                  value={general.currency}
                  disabled={!canEditSettings}
                  onValueChange={v => setGeneral({ ...general, currency: v })}
                >
                  <SelectTrigger id="org-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent(CURRENCY_OPTIONS, general.currency).map(c => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="org-language">Language</Label>
                <Select
                  value={general.language}
                  disabled={!canEditSettings}
                  onValueChange={v => setGeneral({ ...general, language: v })}
                >
                  <SelectTrigger id="org-language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {withCurrent(LANGUAGE_OPTIONS, general.language).map(l => (
                      <SelectItem key={l} value={l}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {canEditSettings ? null : (
              <p className="text-sm text-muted-foreground">
                These values are read-only for your role.
              </p>
            )}
          </CardContent>
        </Card>
      )}

      {!attendance ? unavailable("attendance settings") : (
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle>Check-in window</CardTitle>
                <CardDescription>
                  Org-wide defaults. A geofence with direct attendance enabled overrides them.
                </CardDescription>
              </div>
              <div className="flex items-center gap-3">
                {dirtyBadge(attendanceDirty)}
                {canEditSettings ? (
                  <Button onClick={saveAttendance} disabled={!attendanceDirty || savingAttendance}>
                    {savingAttendance ? "Saving..." : "Save"}
                  </Button>
                ) : null}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="rounded-md border border-border bg-muted/40 p-4 text-sm text-muted-foreground space-y-1">
              <p>
                <span className="font-medium text-foreground">Before {attendance.checkInOpensAt}</span> — early. A
                good sign; approved on the spot, though a reason is still asked for.
              </p>
              <p>
                <span className="font-medium text-foreground">
                  {attendance.checkInOpensAt} to {attendance.checkInClosesAt}
                </span>{" "}
                — the full-day start window. On time up to 10:20; after that the day is recorded but flagged as
                late.
              </p>
              <p>
                <span className="font-medium text-foreground">14:00 to 14:30</span> — the half-day start window.
                On time, and worth half a day once four hours are worked.
              </p>
              <p>
                <span className="font-medium text-foreground">Anything else</span> — late or outside both windows.
                Sent for review to attendance approvers and the person&apos;s own manager, with no automatic
                day-type verdict.
              </p>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="checkInOpensAt">Window opens</Label>
                <Input
                  id="checkInOpensAt"
                  type="time"
                  value={attendance.checkInOpensAt}
                  disabled={!canEditSettings}
                  onChange={e => setAttendance({ ...attendance, checkInOpensAt: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="checkInClosesAt">Window closes (late after)</Label>
                <Input
                  id="checkInClosesAt"
                  type="time"
                  value={attendance.checkInClosesAt}
                  disabled={!canEditSettings}
                  onChange={e => setAttendance({ ...attendance, checkInClosesAt: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="minWorkHours">Minimum work hours</Label>
                <Input
                  id="minWorkHours"
                  type="number"
                  min={1}
                  max={24}
                  step={0.5}
                  value={attendance.minWorkHours}
                  disabled={!canEditSettings}
                  onChange={e =>
                    setAttendance({ ...attendance, minWorkHours: Number(e.target.value) })
                  }
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="maxWorkHours">Maximum work hours</Label>
                <Input
                  id="maxWorkHours"
                  type="number"
                  min={1}
                  max={24}
                  step={0.5}
                  value={attendance.maxWorkHours}
                  disabled={!canEditSettings}
                  onChange={e =>
                    setAttendance({ ...attendance, maxWorkHours: Number(e.target.value) })
                  }
                />
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="earlyReview">Send early check-ins for review</Label>
                  <p className="text-sm text-muted-foreground">
                    A check-in before the window opens is treated as unusual.
                  </p>
                </div>
                <Switch
                  id="earlyReview"
                  checked={attendance.earlyCheckInRequiresReview}
                  disabled={!canEditSettings}
                  onCheckedChange={v =>
                    setAttendance({ ...attendance, earlyCheckInRequiresReview: v })
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <Label htmlFor="lateReview">Send late check-ins for review</Label>
                  <p className="text-sm text-muted-foreground">
                    A check-in after the window closes is held for a decision.
                  </p>
                </div>
                <Switch
                  id="lateReview"
                  checked={attendance.lateCheckInRequiresReview}
                  disabled={!canEditSettings}
                  onCheckedChange={v =>
                    setAttendance({ ...attendance, lateCheckInRequiresReview: v })
                  }
                />
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <p id="review-outcomes-label" className="text-sm font-medium leading-none">Review outcomes</p>
                <p className="text-sm text-muted-foreground">
                  What a reviewer can resolve a held check-in as.
                </p>
              </div>
              <div className="flex flex-wrap gap-4" role="group" aria-labelledby="review-outcomes-label">
                {DAY_TYPE_CHOICES.map(option => (
                  <div key={option} className="flex items-center gap-2">
                    <Switch
                      id={`daytype-${option}`}
                      checked={attendance.reviewDayTypeOptions.includes(option)}
                      disabled={!canEditSettings}
                      onCheckedChange={v => toggleDayType(option, v)}
                    />
                    <Label htmlFor={`daytype-${option}`}>{DAY_TYPE_LABELS[option]}</Label>
                  </div>
                ))}
              </div>
            </div>

            {canEditSettings ? null : (
              <p className="text-sm text-muted-foreground">
                These values are read-only for your role.
              </p>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
