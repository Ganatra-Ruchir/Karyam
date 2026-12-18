"use client";

import { useCallback, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/use-toast";
import { CheckCircleIcon, Loader2 } from "lucide-react";
import api from "@/lib/api/client";
import { ErrorState } from "@/components/ui/error-state";
import { BackupPanel } from "./BackupPanel";

/**
 * "notifications" is still accepted so existing callers keep compiling, but it
 * renders nothing: those toggles were never applied by the server and have been
 * retired.
 */
export type SystemSettingsSection = "general" | "security" | "notifications" | "backup";

const ALL_SECTIONS: SystemSettingsSection[] = ["general", "security", "backup"];

interface SystemSettingsProps {
  isLoading: boolean;
  /**
   * Which setting groups to render. Organization Setup renders its own company
   * identity form, so it asks for everything except `general` rather than
   * showing two forms over the same fields.
   */
  sections?: SystemSettingsSection[];
}

interface GeneralSettings {
  companyName: string;
  supportEmail: string;
  timezone: string;
}

interface Bounds {
  min: number;
  max: number;
}

/** Security settings as the server returns them: values plus what it enforces. */
interface SecuritySettingsView {
  requireMfa: boolean;
  passwordComplexity: string;
  sessionTimeout: string;
  maxLoginAttempts: string;
  allowPasswordReset: boolean;
  limits?: {
    sessionTimeoutMinutes: Bounds;
    maxLoginAttempts: Bounds;
    accountLockMinutes: number;
  };
  passwordComplexityOptions?: Array<{ value: string; description: string }>;
  emailDeliveryConfigured?: boolean;
}

const DEFAULT_LIMITS = {
  sessionTimeoutMinutes: { min: 5, max: 10080 },
  maxLoginAttempts: { min: 3, max: 20 },
  accountLockMinutes: 15,
};

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "Asia/Dubai",
  "Asia/Singapore",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
];

const errorMessage = (error: unknown, fallback: string): string =>
  (error as { response?: { data?: { message?: string; error?: string } } })?.response?.data?.message ||
  (error as { response?: { data?: { error?: string } } })?.response?.data?.error ||
  fallback;

const withinBounds = (value: string, bounds: Bounds): boolean => {
  const n = Number(value);
  return Number.isInteger(n) && n >= bounds.min && n <= bounds.max;
};

export function SystemSettings({ isLoading, sections = ALL_SECTIONS }: SystemSettingsProps) {
  const visible = sections.filter((section) => section !== "notifications");
  const shows = (section: SystemSettingsSection) => visible.some((s) => s === section);

  const [general, setGeneral] = useState<GeneralSettings | null>(null);
  const [security, setSecurity] = useState<SecuritySettingsView | null>(null);
  const [savingGeneral, setSavingGeneral] = useState(false);
  const [savingSecurity, setSavingSecurity] = useState(false);

  /**
   * True when the settings could not be read. Saving is blocked and the
   * failure is stated, so placeholder values are never shown as — or written
   * over — the organisation's real configuration.
   */
  const [loadFailed, setLoadFailed] = useState<unknown>(null);

  const fetchSettings = useCallback(async () => {
    try {
      const { data } = await api.get("/admin/settings");
      setGeneral({
        companyName: data.general?.companyName ?? "",
        supportEmail: data.general?.supportEmail ?? "",
        timezone: data.general?.timezone ?? "UTC",
      });
      setSecurity(data.security);
      setLoadFailed(null);
    } catch (error) {
      setLoadFailed(error);
    }
  }, []);

  useEffect(() => {
    if (!isLoading) {
      fetchSettings();
    }
  }, [isLoading, fetchSettings]);

  const limits = security?.limits ?? DEFAULT_LIMITS;

  const handleSaveGeneral = async () => {
    if (!general) return;
    if (!general.companyName.trim()) {
      toast({ title: "Company name is required", variant: "destructive" });
      return;
    }
    setSavingGeneral(true);
    try {
      const { data } = await api.put("/admin/settings/general", general);
      setGeneral(data);
      toast({ title: "Settings saved", description: "General settings have been updated." });
    } catch (error) {
      toast({
        title: "General settings were not saved",
        description: errorMessage(error, "The server rejected the change. Nothing has been altered."),
        variant: "destructive",
      });
    } finally {
      setSavingGeneral(false);
    }
  };

  const handleSaveSecurity = async () => {
    if (!security) return;
    if (!withinBounds(security.sessionTimeout, limits.sessionTimeoutMinutes)) {
      toast({
        title: "Check the session timeout",
        description: `Use a whole number of minutes between ${limits.sessionTimeoutMinutes.min} and ${limits.sessionTimeoutMinutes.max}.`,
        variant: "destructive",
      });
      return;
    }
    if (!withinBounds(security.maxLoginAttempts, limits.maxLoginAttempts)) {
      toast({
        title: "Check the login attempt limit",
        description: `Use a whole number between ${limits.maxLoginAttempts.min} and ${limits.maxLoginAttempts.max}.`,
        variant: "destructive",
      });
      return;
    }
    setSavingSecurity(true);
    try {
      const { data } = await api.put("/admin/settings/security", {
        requireMfa: security.requireMfa,
        passwordComplexity: security.passwordComplexity,
        sessionTimeout: security.sessionTimeout,
        maxLoginAttempts: security.maxLoginAttempts,
        allowPasswordReset: security.allowPasswordReset,
      });
      setSecurity(data);
      toast({ title: "Settings saved", description: "Security settings are in force from now on." });
    } catch (error) {
      toast({
        title: "Security settings were not saved",
        description: errorMessage(error, "The server rejected the change. Nothing has been altered."),
        variant: "destructive",
      });
    } finally {
      setSavingSecurity(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-6 p-6">
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    );
  }

  if (loadFailed !== null) {
    // The form stays hidden: it would show its own defaults rather than the
    // organisation's settings, and saving them would overwrite the real ones.
    return (
      <ErrorState
        title="These settings could not be loaded"
        message={`${errorMessage(loadFailed, "The server could not be reached.")} The form is hidden so its defaults cannot overwrite your real settings.`}
        onRetry={fetchSettings}
      />
    );
  }

  const emailReady = security?.emailDeliveryConfigured !== false;

  return (
    <Tabs defaultValue={visible[0]} className="w-full">
      <TabsList className="mb-6">
        {shows("general") && <TabsTrigger value="general">General</TabsTrigger>}
        {shows("security") && <TabsTrigger value="security">Security</TabsTrigger>}
        {shows("backup") && <TabsTrigger value="backup">Backups</TabsTrigger>}
      </TabsList>

      {shows("general") && (
        <TabsContent value="general" className="space-y-6">
          <Card className="bg-card border-border">
            <CardHeader>
              <CardTitle>General Settings</CardTitle>
              <CardDescription>
                Your organisation&apos;s name and support address appear in account emails (password
                reset, sign-in codes). The time zone sets when each working day begins and ends.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {!general ? (
                <Skeleton className="h-40 w-full" />
              ) : (
                <>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="companyName">Company name</Label>
                      <Input
                        id="companyName"
                        value={general.companyName}
                        maxLength={100}
                        onChange={(e) => setGeneral({ ...general, companyName: e.target.value })}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="supportEmail">Support email</Label>
                      <Input
                        id="supportEmail"
                        type="email"
                        value={general.supportEmail}
                        onChange={(e) => setGeneral({ ...general, supportEmail: e.target.value })}
                        placeholder="Shown to people who need help signing in"
                      />
                    </div>
                  </div>

                  <div className="space-y-2 md:max-w-sm">
                    <Label htmlFor="timezone">Time zone</Label>
                    <Select
                      value={general.timezone}
                      onValueChange={(value) => setGeneral({ ...general, timezone: value })}
                    >
                      <SelectTrigger id="timezone">
                        <SelectValue placeholder="Select time zone" />
                      </SelectTrigger>
                      <SelectContent>
                        {(TIMEZONE_OPTIONS.includes(general.timezone)
                          ? TIMEZONE_OPTIONS
                          : [general.timezone, ...TIMEZONE_OPTIONS]
                        ).map((zone) => (
                          <SelectItem key={zone} value={zone}>
                            {zone}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      &ldquo;UTC&rdquo; is treated as not set, and India Standard Time is used.
                    </p>
                  </div>

                  <div className="flex justify-end">
                    <Button onClick={handleSaveGeneral} disabled={savingGeneral}>
                      {savingGeneral ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircleIcon className="mr-2 h-4 w-4" aria-hidden="true" />}
                      Save changes
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      )}

      {shows("security") && (
        <TabsContent value="security" className="space-y-6">
          <Card className="bg-card border-border">
            <CardHeader>
              <CardTitle>Security Settings</CardTitle>
              <CardDescription>
                Every setting here is enforced by the server as soon as it is saved.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {!security ? (
                <Skeleton className="h-64 w-full" />
              ) : (
                <>
                  <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
                    <div className="space-y-1">
                      <Label htmlFor="requireMfa">Require two-step verification</Label>
                      <p className="text-xs text-muted-foreground">
                        After the password, everyone (root included) enters a code from an authenticator
                        app. Anyone not yet set up is walked through it at their next sign-in and given
                        recovery codes. An administrator can reset a lost device from Users.
                      </p>
                    </div>
                    <Switch
                      id="requireMfa"
                      checked={security.requireMfa}
                      onCheckedChange={(checked) => setSecurity({ ...security, requireMfa: checked })}
                    />
                  </div>

                  <div className="space-y-2 md:max-w-md">
                    <Label htmlFor="passwordComplexity">Password rule</Label>
                    <Select
                      value={security.passwordComplexity}
                      onValueChange={(value) => setSecurity({ ...security, passwordComplexity: value })}
                    >
                      <SelectTrigger id="passwordComplexity">
                        <SelectValue placeholder="Select a rule" />
                      </SelectTrigger>
                      <SelectContent>
                        {(security.passwordComplexityOptions ?? [
                          { value: "low", description: "at least 8 characters" },
                          { value: "medium", description: "at least 8 characters with both letters and numbers" },
                          { value: "high", description: "at least 12 characters with upper- and lower-case letters, a number and a symbol" },
                        ]).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.value.charAt(0).toUpperCase() + option.value.slice(1)}: {option.description}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">
                      Applies whenever a password is set. Existing passwords keep working.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="sessionTimeout">Sign out after inactivity (minutes)</Label>
                      <Input
                        id="sessionTimeout"
                        type="number"
                        min={limits.sessionTimeoutMinutes.min}
                        max={limits.sessionTimeoutMinutes.max}
                        value={security.sessionTimeout}
                        onChange={(e) => setSecurity({ ...security, sessionTimeout: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        Between {limits.sessionTimeoutMinutes.min} and {limits.sessionTimeoutMinutes.max} minutes.
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="maxLoginAttempts">Wrong passwords before lockout</Label>
                      <Input
                        id="maxLoginAttempts"
                        type="number"
                        min={limits.maxLoginAttempts.min}
                        max={limits.maxLoginAttempts.max}
                        value={security.maxLoginAttempts}
                        onChange={(e) => setSecurity({ ...security, maxLoginAttempts: e.target.value })}
                      />
                      <p className="text-xs text-muted-foreground">
                        The account is then locked for {limits.accountLockMinutes} minutes. Between{" "}
                        {limits.maxLoginAttempts.min} and {limits.maxLoginAttempts.max}.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
                    <div className="space-y-1">
                      <Label htmlFor="allowPasswordReset">Allow password reset by email</Label>
                      <p className="text-xs text-muted-foreground">
                        Shows &ldquo;Forgot password?&rdquo; on the sign-in page. Reset links work once
                        and expire after 30 minutes.
                      </p>
                      {!emailReady && (
                        <p className="text-xs text-error">
                          Email delivery is not configured on the server, so reset links stay hidden
                          until it is.
                        </p>
                      )}
                    </div>
                    <Switch
                      id="allowPasswordReset"
                      checked={security.allowPasswordReset}
                      onCheckedChange={(checked) => setSecurity({ ...security, allowPasswordReset: checked })}
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button onClick={handleSaveSecurity} disabled={savingSecurity}>
                      {savingSecurity ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <CheckCircleIcon className="mr-2 h-4 w-4" aria-hidden="true" />}
                      Save security settings
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      )}

      {/* Backup tab: schedule, manual run and downloads, gated on backup_data inside the panel */}
      {shows("backup") && (
        <TabsContent value="backup" className="space-y-6">
          <BackupPanel />
        </TabsContent>
      )}
    </Tabs>
  );
}
