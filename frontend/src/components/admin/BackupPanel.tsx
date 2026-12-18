"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircleIcon, CheckCircleIcon, DatabaseBackupIcon, DownloadIcon, Loader2Icon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/components/ui/use-toast";
import { usePermissions } from "@/contexts/PermissionContext";
import adminAPI, { type AdminBackupSettings, type BackupOverview, type BackupFrequency } from "@/lib/api/adminAPI";
import { describeRequestError } from "@/lib/api/requestError";
import { ErrorState } from "@/components/ui/error-state";
import { formatDateTime, formatNumberIN } from "@/lib/format";
import { downloadBlob } from "@/lib/csvExport";

const POLL_INTERVAL_MS = 3000;

const FREQUENCY_LABELS: Record<BackupFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
};

const RETENTION_LABELS: Record<string, string> = {
  "7d": "7 days",
  "14d": "14 days",
  "30d": "30 days",
  "90d": "90 days",
  "365d": "1 year",
};

const showDateTime = (value: string | null | undefined): string => formatDateTime(value);

const showCount = (value: number): string => formatNumberIN(value);

const showBytes = (bytes: number): string => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${formatNumberIN(value, { maximumFractionDigits: exponent === 0 ? 0 : 1 })} ${units[exponent]}`;
};

const errorStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

/**
 * Database backups: the schedule, a manual run, and the stored backups to
 * download. Restoring is intentionally not offered here — it is a server-side
 * script (backend/scripts/restoreBackup.js) run by whoever operates the server.
 */
export function BackupPanel() {
  const { hasPermission, loading: permissionsLoading } = usePermissions();
  const canManage = hasPermission("backup_data");

  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<AdminBackupSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  /** Set from "Back up now" until the server reports the run finished. */
  const [awaitingSince, setAwaitingSince] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async (resetDraft: boolean) => {
    try {
      const data = await adminAPI.getBackups();
      setOverview(data);
      setLoadError(null);
      if (resetDraft) setDraft(data.settings);
      return data;
    } catch (error) {
      setLoadError(describeRequestError(error, "Backups could not be loaded"));
      return null;
    }
  }, []);

  useEffect(() => {
    if (canManage) void load(true);
  }, [canManage, load]);

  const running = !!overview?.status.running;

  // Poll while a run is in progress, then report how it ended.
  useEffect(() => {
    if (!running && !awaitingSince) return;
    pollTimer.current = setTimeout(async () => {
      const data = await load(false);
      if (!data || data.status.running || !awaitingSince) return;
      const since = new Date(awaitingSince).getTime();
      const attemptedAt = data.status.lastAttemptAt ? new Date(data.status.lastAttemptAt).getTime() : 0;
      if (attemptedAt >= since - 1000 && data.status.lastStatus === "failed") {
        toast({
          title: "Backup failed",
          description: data.status.lastError || "The backup did not complete. Nothing was saved.",
          variant: "destructive",
        });
      } else if (data.status.lastStatus === "success") {
        toast({ title: "Backup complete", description: "A new backup is ready to download." });
      }
      setAwaitingSince(null);
    }, POLL_INTERVAL_MS);
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
    // `overview` / `loadError` re-arm the timer after every poll, failed ones included.
  }, [running, awaitingSince, overview, loadError, load]);

  const startBackup = async () => {
    setStarting(true);
    try {
      const { startedAt } = await adminAPI.startBackup();
      setAwaitingSince(startedAt);
      setOverview((prev) => (prev ? { ...prev, status: { ...prev.status, running: true, runningSince: startedAt } } : prev));
      toast({ title: "Backup started", description: "This page will tell you when it finishes." });
    } catch (error) {
      if (errorStatus(error) === 409) {
        toast({ title: "A backup is already running", description: "Wait for it to finish before starting another." });
        void load(false);
      } else {
        toast({
          title: "Backup did not start",
          description: describeRequestError(error, "Nothing has been backed up."),
          variant: "destructive",
        });
      }
    } finally {
      setStarting(false);
    }
  };

  const saveSettings = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const saved = await adminAPI.updateBackupSettings(draft);
      setDraft(saved);
      setOverview((prev) => (prev ? { ...prev, settings: saved } : prev));
      toast({ title: "Backup schedule saved" });
    } catch (error) {
      toast({
        title: "Backup schedule was not saved",
        description: describeRequestError(error, "Nothing has been changed."),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const download = async (id: string, filename: string) => {
    setDownloadingId(id);
    try {
      downloadBlob(await adminAPI.downloadBackup(id), filename);
    } catch (error) {
      toast({
        title: "Download failed",
        description: describeRequestError(error, "The backup could not be downloaded. Try again in a moment."),
        variant: "destructive",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  if (permissionsLoading) {
    return <Skeleton className="h-64 w-full rounded-xl" />;
  }

  if (!canManage) {
    return (
      <Card>
        <CardContent className="p-6 text-sm text-muted-foreground">
          You do not have permission to manage backups.
        </CardContent>
      </Card>
    );
  }

  if (loadError && !overview) {
    return (
      <ErrorState title="Backups could not be loaded" message={loadError} onRetry={() => load(true)} />
    );
  }

  if (!overview || !draft) {
    return <Skeleton className="h-64 w-full rounded-xl" />;
  }

  const dirty =
    draft.autoBackup !== overview.settings.autoBackup ||
    draft.backupFrequency !== overview.settings.backupFrequency ||
    draft.retentionPeriod !== overview.settings.retentionPeriod;
  // A value saved before the allowlist existed (e.g. "30") stays visible until changed.
  const retentionOptions: string[] = (overview.options.retentionPeriods as string[]).includes(draft.retentionPeriod)
    ? overview.options.retentionPeriods
    : [...overview.options.retentionPeriods, draft.retentionPeriod];
  const { status } = overview;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 border-b border-border sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2 text-xl text-foreground">
              <DatabaseBackupIcon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
              Backups
            </CardTitle>
            <CardDescription className="mt-1">
              A backup is a full copy of every record, stored in the application database. It protects
              against accidental changes and deletions, not against losing the database itself — download
              a copy regularly and keep it somewhere else. Restoring is done on the server and is not
              available from this page.
            </CardDescription>
          </div>
          <Button onClick={startBackup} disabled={starting || running} className="shrink-0">
            {starting || running ? (
              <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCwIcon className="mr-2 h-4 w-4" aria-hidden="true" />
            )}
            {running ? "Backing up…" : "Back up now"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-6 p-6">
          <div className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4">
            {status.lastStatus === "failed" ? (
              <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
            ) : status.lastSuccessAt ? (
              <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden="true" />
            ) : (
              <AlertCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            )}
            <div className="space-y-1 text-sm">
              <p className="font-medium text-foreground">
                {status.lastSuccessAt
                  ? `Latest backup: ${showDateTime(status.lastSuccessAt)}`
                  : "No backup has been taken yet"}
              </p>
              {status.lastStatus === "failed" && (
                <p className="text-destructive">
                  The last attempt ({showDateTime(status.lastAttemptAt)}) failed
                  {status.lastError ? `: ${status.lastError}` : "."}
                </p>
              )}
              {running && (
                <p className="text-muted-foreground">
                  A backup started {showDateTime(status.runningSince)} is still running.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-4 md:col-span-3">
              <div className="space-y-1">
                <Label htmlFor="backup-auto" className="text-sm font-semibold text-foreground">
                  Scheduled backups
                </Label>
                <p className="text-xs text-muted-foreground">
                  Take a backup automatically at the frequency below. Older backups are deleted after the
                  retention period; the newest one is always kept.
                </p>
              </div>
              <Switch
                id="backup-auto"
                checked={draft.autoBackup}
                onCheckedChange={(checked) => setDraft({ ...draft, autoBackup: checked })}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="backup-frequency" className="text-sm font-semibold text-foreground">
                Frequency
              </Label>
              <Select
                value={draft.backupFrequency}
                onValueChange={(value) => setDraft({ ...draft, backupFrequency: value as BackupFrequency })}
              >
                <SelectTrigger id="backup-frequency">
                  <SelectValue placeholder="Choose how often" />
                </SelectTrigger>
                <SelectContent>
                  {overview.options.frequencies.map((frequency) => (
                    <SelectItem key={frequency} value={frequency}>
                      {FREQUENCY_LABELS[frequency] ?? frequency}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="backup-retention" className="text-sm font-semibold text-foreground">
                Keep backups for
              </Label>
              <Select
                value={draft.retentionPeriod}
                onValueChange={(value) => setDraft({ ...draft, retentionPeriod: value })}
              >
                <SelectTrigger id="backup-retention">
                  <SelectValue placeholder="Choose how long" />
                </SelectTrigger>
                <SelectContent>
                  {retentionOptions.map((period) => (
                    <SelectItem key={period} value={period}>
                      {RETENTION_LABELS[period] ?? period}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-end">
              <Button onClick={saveSettings} disabled={saving || !dirty} className="w-full md:w-auto">
                {saving && <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                Save schedule
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="border-b border-border">
          <CardTitle className="text-lg text-foreground">Stored backups</CardTitle>
          <CardDescription>
            Each file is a gzipped export of every collection. It contains personal data and password
            hashes — keep downloaded copies somewhere access-controlled.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {overview.backups.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No backups are stored yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Taken</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Started by</TableHead>
                    <TableHead className="text-right">Records</TableHead>
                    <TableHead className="text-right">Size</TableHead>
                    <TableHead className="text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {overview.backups.map((backup) => (
                    <TableRow key={backup.id}>
                      <TableCell className="whitespace-nowrap">{showDateTime(backup.createdAt)}</TableCell>
                      <TableCell>
                        <Badge variant={backup.trigger === "manual" ? "secondary" : "outline"}>
                          {backup.trigger === "manual" ? "Manual" : backup.trigger === "scheduled" ? "Scheduled" : "Unknown"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{backup.triggeredByName || "—"}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {backup.documentCount === null ? "—" : showCount(backup.documentCount)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{showBytes(backup.sizeBytes)}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void download(backup.id, backup.filename)}
                          disabled={downloadingId !== null}
                          aria-label={`Download backup taken ${showDateTime(backup.createdAt)}`}
                        >
                          {downloadingId === backup.id ? (
                            <Loader2Icon className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <DownloadIcon className="mr-2 h-4 w-4" aria-hidden="true" />
                          )}
                          Download
                        </Button>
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
  );
}

export default BackupPanel;
