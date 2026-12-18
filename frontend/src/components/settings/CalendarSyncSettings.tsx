'use client';

import { safeHref } from '@/lib/safeUrl';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { toast } from '@/components/ui/use-toast';
import { AlertTriangle, CalendarCheck, Loader2, RefreshCw, Unlink } from 'lucide-react';
import api from '@/lib/api/client';
import { Spinner } from '@/components/ui/spinner';
import { ErrorState } from '@/components/ui/error-state';
import { useConfirm } from '@/components/ui/confirm-dialog';
import { getErrorMessage } from '@/lib/errorHandler';
import { formatDateTime } from '@/lib/format';

/**
 * Connecting a person's own Google Calendar.
 *
 * Their own, and only theirs: the API has no route that reaches another user's
 * connection, and nothing here can ask for one. The Holiday Calendar is
 * deliberately not offered — meetings are the only thing that crosses, and the
 * server refuses a holiday calendar id outright.
 */

interface SyncStatus {
  available: boolean;
  connected: boolean;
  googleEmail: string | null;
  calendarId: string | null;
  syncEnabled: boolean;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
}

export default function CalendarSyncSettings() {
  const confirm = useConfirm();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/calendar-sync/status');
      setStatus(data?.data ?? null);
      setLoadError(null);
    } catch (error) {
      // A failure here means the panel cannot say what state the connection is
      // in — better to show nothing than to imply it is disconnected.
      setStatus(null);
      setLoadError(error);
    } finally {
      setLoading(false);
    }
  }, []);

  // Google's redirect lands here with the code in the URL fragment. The
  // connection is only stored once this signed-in session confirms it, so a
  // consent link someone else started cannot attach your calendar to them.
  useEffect(() => {
    const hash = typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '') : '';
    const params = new URLSearchParams(hash);
    const code = params.get('calendarCode');
    const state = params.get('calendarState');
    if (!code || !state) {
      load();
      return;
    }
    // Drop the code from the address bar before anything else can read or bookmark it.
    window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`);
    setBusy(true);
    api.post('/calendar-sync/complete', { code, state })
      .then(({ data }) => {
        toast({
          title: 'Google Calendar connected',
          description: data?.data?.googleEmail ? `Connected as ${data.data.googleEmail}.` : undefined,
        });
      })
      .catch((error: unknown) => {
        toast({ title: 'Could not connect Google Calendar', description: getErrorMessage(error, 'Please try again.'), variant: 'destructive' });
      })
      .finally(() => {
        setBusy(false);
        load();
      });
  }, [load]);

  const connect = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/calendar-sync/authorize');
      const url = data?.data?.url;
      const safe = safeHref(url);
      if (safe && safe.startsWith('https:')) window.location.href = safe;
    } catch (error: unknown) {
      toast({
        title: 'Could not start the connection',
        description: getErrorMessage(error, 'Please try again.'),
        variant: 'destructive',
      });
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    let message: string | undefined;
    const done = await confirm({
      title: 'Disconnect Google Calendar?',
      description: 'Meetings stop syncing with your Google Calendar. Events already copied stay where they are.',
      confirmLabel: 'Disconnect',
      destructive: true,
      onConfirm: async () => {
        const { data } = await api.delete('/calendar-sync/connection');
        message = data?.message;
      },
    });
    if (!done) return;
    toast({ title: 'Disconnected', description: message });
    await load();
  };

  const toggleSync = async (syncEnabled: boolean) => {
    setBusy(true);
    try {
      await api.patch('/calendar-sync/connection', { syncEnabled });
      await load();
    } catch (error) {
      toast({ title: 'Could not change the sync setting', description: getErrorMessage(error, 'Please try again.'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  const pullNow = async () => {
    setBusy(true);
    try {
      const { data } = await api.post('/calendar-sync/pull');
      const { imported = 0, updated = 0 } = data?.data ?? {};
      toast({
        title: 'Calendar synced',
        description: `${imported} event${imported === 1 ? '' : 's'} imported, ${updated} updated.`,
      });
      await load();
    } catch (error: unknown) {
      toast({ title: 'Sync failed', description: getErrorMessage(error, 'Please try again.'), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Spinner center label="Checking your calendar connection" />
    );
  }

  if (!status) {
    return (
      <ErrorState
        compact
        error={loadError ?? undefined}
        fallback="The calendar connection status could not be read"
        onRetry={load}
      />
    );
  }

  if (!status.available) {
    return (
      <Alert>
        <AlertTriangle className="h-4 w-4" />
        <AlertDescription>
          Google Calendar is not configured on this deployment. An administrator needs to set
          GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI and GOOGLE_TOKEN_ENCRYPTION_KEY.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Meetings you organise are copied to your Google Calendar, and events from your Google
        Calendar can be brought in as meetings. Your Holiday Calendar is never connected or synced.
      </p>

      {status.lastSyncError && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertDescription>{status.lastSyncError}</AlertDescription>
        </Alert>
      )}

      {status.connected ? (
        <>
          <div className="flex items-center gap-3 rounded-lg border p-4">
            <CalendarCheck className="h-5 w-5 text-success" />
            <div className="min-w-0">
              <p className="text-sm font-medium">Connected as {status.googleEmail}</p>
              <p className="text-xs text-muted-foreground">
                {status.lastSyncedAt
                  ? `Last synced ${formatDateTime(status.lastSyncedAt)}`
                  : 'Not synced yet'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border p-4">
            <div>
              <Label htmlFor="sync-enabled" className="text-sm font-medium">Keep meetings in sync</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                Turning this off pauses syncing without disconnecting the account.
              </p>
            </div>
            <Switch
              id="sync-enabled"
              checked={status.syncEnabled}
              onCheckedChange={toggleSync}
              disabled={busy}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={pullNow} disabled={busy || !status.syncEnabled} className="gap-2">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Import events now
            </Button>
            <Button variant="outline" onClick={disconnect} disabled={busy} className="gap-2">
              <Unlink className="h-4 w-4" />
              Disconnect
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            Disconnecting stops this app using your calendar. To withdraw access entirely, remove it
            from your Google account permissions.
          </p>
        </>
      ) : (
        <Button onClick={connect} disabled={busy} className="gap-2">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />}
          Connect Google Calendar
        </Button>
      )}
    </div>
  );
}
