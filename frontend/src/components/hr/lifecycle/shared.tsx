"use client";

import * as React from 'react';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog, ReasonDialog } from '@/components/ui/confirm-dialog';
import { StatusBadge as UiStatusBadge, type StatusTone } from '@/components/ui/status-badge';
import { SubmitButton } from '@/components/ui/submit-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from '@/components/ui/use-toast';
import { useHasPermission } from '@/components/PermissionGuard';
import { useAuth } from '@/contexts/AuthContext';
import { describeRequestError } from '@/lib/api/requestError';
import { teamsAPI } from '@/lib/api/teamMembersAPI';
import { listDepartmentOptions, listLocationOptions } from '@/lib/api/orgAPI';
import { formatDate, todayInputValue } from '@/lib/format';
import type { MemberRef, PersonRef, Ref } from '@/lib/api/lifecycleAPI';

export { formatINR } from '@/lib/format';

export const MIN_REASON = 5;

// ── Dates ───────────────────────────────────────────────────────────────────

/** Lifecycle dates are calendar days stored at UTC midnight, so they are shown in UTC. */
export const formatDay = (value?: string | null): string => formatDate(value, 'medium', 'UTC');

/** A moment something happened (decided, approved, applied), in the organisation's zone. */
export const formatInstant = (value?: string | null): string => formatDate(value);

/** Today in the organisation's calendar, as a date-input value. */
export const todayInput = (): string => todayInputValue();

/** Today plus `days`, in the organisation's calendar, as a date-input value. */
export const addDaysInput = (days: number): string => {
  const d = new Date(`${todayInput()}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** A stored calendar day as a date-input value. */
export const dayInput = (value?: string | null): string => (value ? new Date(value).toISOString().slice(0, 10) : '');

/** True once a stored calendar day has been reached in the organisation's calendar. */
export const dayReached = (value?: string | null): boolean => !!value && dayInput(value) <= todayInput();

// ── Refs ────────────────────────────────────────────────────────────────────

export const refId = (ref: Ref<{ _id: string }>): string =>
  !ref ? '' : typeof ref === 'string' ? ref : ref._id;

export const memberName = (ref: Ref<MemberRef>): string => {
  if (!ref || typeof ref === 'string') return 'Team Member';
  return `${ref.firstName ?? ''} ${ref.lastName ?? ''}`.trim() || 'Team Member';
};

export const personName = (ref: Ref<PersonRef>): string => {
  if (!ref || typeof ref === 'string') return '';
  return ref.name || ref.email || '';
};

// ── Display ─────────────────────────────────────────────────────────────────

// Lifecycle words the shared status map does not know, or reads differently here.
const LIFECYCLE_TONES: Record<string, StatusTone> = {
  extended: 'warning',
  confirmed: 'success',
  applied: 'success',
  approved: 'info',
};

export function StatusBadge({ status }: { status: string }) {
  return <UiStatusBadge status={status} tone={LIFECYCLE_TONES[status]} />;
}

export function Muted({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

// ── Access ──────────────────────────────────────────────────────────────────

let ownIdPromise: Promise<string | null> | null = null;
let ownIdUser: string | null = null;

/**
 * Who is looking and what they may do. Decisions are never offered on the
 * viewer's own record; the server refuses them anyway.
 */
export function useLifecycleAccess() {
  const { user } = useAuth();
  const userId = user?._id ?? null;
  const isRoot = user?.role === 'root';
  const [ownTeamMemberId, setOwnTeamMemberId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!userId || isRoot) {
      setOwnTeamMemberId(null);
      return;
    }
    if (ownIdUser !== userId || !ownIdPromise) {
      ownIdUser = userId;
      ownIdPromise = teamsAPI
        .getMe()
        .then((me: { _id?: string } | null) => me?._id ?? null)
        .catch(() => null);
    }
    let alive = true;
    ownIdPromise.then((id) => {
      if (alive) setOwnTeamMemberId(id);
    });
    return () => {
      alive = false;
    };
  }, [userId, isRoot]);

  const perms = {
    viewProbation: useHasPermission('view_probation'),
    manageProbation: useHasPermission('manage_probation'),
    viewPromotions: useHasPermission('view_promotions'),
    createPromotion: useHasPermission('create_promotion'),
    approvePromotion: useHasPermission('approve_promotion'),
    viewTransfers: useHasPermission('view_transfers'),
    createTransfer: useHasPermission('create_transfer'),
    approveTransfer: useHasPermission('approve_transfer'),
    viewSeparations: useHasPermission('view_separations'),
    processSeparation: useHasPermission('process_separation'),
    viewExitInterviews: useHasPermission('view_exit_interviews'),
    conductExitInterview: useHasPermission('conduct_exit_interview'),
    updateSalary: useHasPermission('update_salary'),
  };

  /** Is this team member record the viewer's own? */
  const isOwn = React.useCallback(
    (teamMemberId: string) => !!ownTeamMemberId && ownTeamMemberId === teamMemberId,
    [ownTeamMemberId],
  );
  /** Did the viewer raise this request? */
  const isMine = React.useCallback(
    (person: Ref<PersonRef>) => !!userId && refId(person) === userId,
    [userId],
  );

  return { userId, isRoot, ownTeamMemberId, isOwn, isMine, perms };
}

export type LifecycleAccess = ReturnType<typeof useLifecycleAccess>;

// ── Department / location options ───────────────────────────────────────────

export interface Option {
  _id: string;
  name: string;
}

/** Loaded when a form opens; empty (with a note) when the viewer may not list them. */
export function useOrgOptions(enabled: boolean) {
  const [departments, setDepartments] = React.useState<Option[]>([]);
  const [locations, setLocations] = React.useState<Option[]>([]);
  const [unavailable, setUnavailable] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!enabled) return;
    let alive = true;
    Promise.allSettled([listDepartmentOptions(), listLocationOptions()]).then(([d, l]) => {
      if (!alive) return;
      setDepartments(d.status === 'fulfilled' ? d.value : []);
      setLocations(l.status === 'fulfilled' ? l.value : []);
      setUnavailable(
        d.status === 'rejected' || l.status === 'rejected'
          ? 'Some departments or locations could not be loaded for your account.'
          : null,
      );
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  return { departments, locations, unavailable };
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** Runs one request at a time, toasts the outcome, and reports busy state. */
export function useAction(onDone?: () => void) {
  const [busy, setBusy] = React.useState(false);
  const run = React.useCallback(
    async (fn: () => Promise<unknown>, success: string, failure: string): Promise<boolean> => {
      setBusy(true);
      try {
        await fn();
        toast({ title: success });
        onDone?.();
        return true;
      } catch (error) {
        toast({ title: failure, description: describeRequestError(error, failure), variant: 'destructive' });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onDone],
  );
  return { busy, run };
}

interface ActionButtonBase {
  label: string;
  title: string;
  description?: string;
  confirmLabel?: string;
  /** Toast shown when the action succeeds. */
  success: string;
  onDone?: () => void;
  disabled?: boolean;
  destructive?: boolean;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
}

/**
 * A button that asks for confirmation before a final or destructive step. A
 * failure is shown inside the dialog, which stays open so it can be retried.
 */
export function ConfirmButton({
  label, title, description, confirmLabel, success, onDone, action, disabled, destructive,
  size = 'sm', variant = 'outline',
}: ActionButtonBase & { action: () => Promise<unknown> }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button type="button" size={size} variant={variant} disabled={disabled} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        confirmLabel={confirmLabel ?? label}
        destructive={destructive}
        onConfirm={async () => {
          await action();
          toast({ title: success });
          onDone?.();
        }}
      />
    </>
  );
}

/**
 * Captures a mandatory reason (and optionally a date) before an action. A
 * failure is shown inside the dialog, which stays open so it can be retried.
 */
export function ReasonButton({
  label, title, description, confirmLabel, success, onDone, action, disabled, destructive,
  reasonLabel = 'Reason', dateField, size = 'sm', variant = 'outline',
}: ActionButtonBase & {
  reasonLabel?: string;
  dateField?: { label: string; required?: boolean; min?: string; defaultValue?: string; hint?: string };
  action: (reason: string, date: string) => Promise<unknown>;
}) {
  const [open, setOpen] = React.useState(false);
  const trigger = (
    <Button type="button" size={size} variant={variant} disabled={disabled} onClick={() => setOpen(true)}>
      {label}
    </Button>
  );
  const finish = () => {
    toast({ title: success });
    onDone?.();
  };

  if (!dateField) {
    return (
      <>
        {trigger}
        <ReasonDialog
          open={open}
          onOpenChange={setOpen}
          title={title}
          description={description}
          label={reasonLabel}
          minLength={MIN_REASON}
          maxLength={2000}
          confirmLabel={confirmLabel ?? label}
          destructive={destructive}
          onSubmit={async (reason) => {
            await action(reason, '');
            finish();
          }}
        />
      </>
    );
  }

  return (
    <>
      {trigger}
      <ReasonWithDateDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        reasonLabel={reasonLabel}
        confirmLabel={confirmLabel ?? label}
        destructive={destructive}
        dateField={dateField}
        onSubmit={async (reason, date) => {
          await action(reason, date);
          finish();
        }}
      />
    </>
  );
}

/** ReasonDialog with a date alongside — same pending and inline-error behaviour. */
export function ReasonWithDateDialog({
  open, onOpenChange, title, description, reasonLabel, confirmLabel, destructive, dateField, onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  reasonLabel: string;
  confirmLabel: string;
  destructive?: boolean;
  dateField: { label: string; required?: boolean; min?: string; defaultValue?: string; hint?: string };
  onSubmit: (reason: string, date: string) => Promise<unknown>;
}) {
  const id = React.useId();
  const [reason, setReason] = React.useState('');
  const [date, setDate] = React.useState(dateField.defaultValue ?? '');
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setReason('');
      setDate(dateField.defaultValue ?? '');
      setError(null);
    }
  }, [open, dateField.defaultValue]);

  const dateOk = (!dateField.required || !!date) && (!date || !dateField.min || date >= dateField.min);
  const valid = reason.trim().length >= MIN_REASON && dateOk;

  const submit = async () => {
    if (!valid || pending) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(reason.trim(), date);
      onOpenChange(false);
    } catch (err) {
      setError(describeRequestError(err, 'That did not go through'));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-date`}>{dateField.label}</Label>
            <Input
              id={`${id}-date`}
              type="date"
              value={date}
              min={dateField.min}
              required={dateField.required}
              onChange={(e) => setDate(e.target.value)}
            />
            {dateField.hint && <p className="text-xs text-muted-foreground">{dateField.hint}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-reason`}>{reasonLabel}</Label>
            <Textarea
              id={`${id}-reason`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              maxLength={2000}
            />
            <p className="text-xs text-muted-foreground">At least {MIN_REASON} characters.</p>
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <SubmitButton
              variant={destructive ? 'destructive' : 'default'}
              disabled={!valid}
              pending={pending}
              pendingText="Saving…"
            >
              {confirmLabel}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
