"use client";

import * as React from 'react';
import { DoorOpen } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/ui/error-state';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from '@/components/ui/use-toast';
import { useRealtimeRefetch } from '@/hooks/useRealtimeRefetch';
import lifecycleAPI, { SEPARATION_TYPES, type Separation } from '@/lib/api/lifecycleAPI';
import {
  ReasonButton, ReasonWithDateDialog, StatusBadge, addDaysInput, dayInput, formatDay, formatInstant, todayInput,
} from './shared';

/** Notice period assumed when proposing a last working day (conventional Indian default). */
const DEFAULT_NOTICE_DAYS = 30;

const OPEN_STATUSES: Separation['status'][] = ['submitted', 'approved'];

const typeLabel = (type: string) => SEPARATION_TYPES.find((t) => t.value === type)?.label ?? type.replace(/_/g, ' ');

/**
 * A team member's own resignation: submit one, follow its status, and withdraw
 * it while it is still awaiting a decision. Once approved, only HR can withdraw
 * it, so that a notice cannot be taken back unilaterally.
 */
export default function MyResignation() {
  const [rows, setRows] = React.useState<Separation[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<unknown>(null);
  const [resigning, setResigning] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setError(null);
      setRows(await lifecycleAPI.separations.mine());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  useRealtimeRefetch('lifecycle:changed', load, { filter: (event) => !event?.kind || event.kind === 'separation' });

  const open = rows.find((s) => OPEN_STATUSES.includes(s.status)) ?? null;
  const latestClosed = rows.find((s) => !OPEN_STATUSES.includes(s.status)) ?? null;
  const beforeLastDay = (s: Separation) => !s.accessEndedAt && dayInput(s.lastWorkingDate) >= todayInput();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <DoorOpen className="h-4 w-4 text-muted-foreground" />
          Resignation
        </CardTitle>
        <CardDescription>
          Your notice period is {DEFAULT_NOTICE_DAYS} days unless HR agrees another last working day.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <Skeleton className="h-16 w-full" />
        ) : error ? (
          <ErrorState compact error={error} fallback="Could not load your resignation." onRetry={load} />
        ) : open ? (
          <div className="space-y-3 rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium text-foreground">{typeLabel(open.type)}</p>
              <StatusBadge status={open.status} />
            </div>
            <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Submitted</dt>
                <dd className="text-foreground">{formatInstant(open.submittedDate)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Last working day</dt>
                <dd className="text-foreground">{formatDay(open.lastWorkingDate)}</dd>
              </div>
            </dl>
            <p className="text-sm text-muted-foreground">
              {open.status === 'submitted'
                ? 'Waiting for HR to review it. You can withdraw it until then.'
                : 'Approved. HR will take you through clearance, the exit interview and your final settlement. To withdraw it now, speak to HR.'}
            </p>
            {open.status === 'submitted' && beforeLastDay(open) && (
              <ReasonButton
                label="Withdraw resignation"
                title="Withdraw your resignation?"
                description="You stay employed and the request is closed."
                reasonLabel="Why are you withdrawing it?"
                confirmLabel="Withdraw resignation"
                success="Resignation withdrawn"
                onDone={load}
                action={(reason) => lifecycleAPI.separations.withdraw(open._id, reason)}
              />
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {latestClosed
                ? `Your last request (${typeLabel(latestClosed.type).toLowerCase()}) was ${latestClosed.status}.`
                : 'You have not submitted a resignation.'}
            </p>
            <Button type="button" variant="outline" size="sm" onClick={() => setResigning(true)}>
              Submit resignation
            </Button>
          </div>
        )}

        <ReasonWithDateDialog
          open={resigning}
          onOpenChange={setResigning}
          title="Submit your resignation"
          description="HR reviews it and confirms your last working day."
          reasonLabel="Reason for resigning"
          confirmLabel="Submit resignation"
          destructive
          dateField={{
            label: 'Proposed last working day',
            required: true,
            min: todayInput(),
            defaultValue: addDaysInput(DEFAULT_NOTICE_DAYS),
            hint: `${DEFAULT_NOTICE_DAYS} days from today by default.`,
          }}
          onSubmit={async (reason, date) => {
            await lifecycleAPI.separations.resign({ reason, lastWorkingDate: date });
            toast({ title: 'Resignation submitted' });
            await load();
          }}
        />
      </CardContent>
    </Card>
  );
}
