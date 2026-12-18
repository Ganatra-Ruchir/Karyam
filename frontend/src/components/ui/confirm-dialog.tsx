"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/errorHandler";

/* -------------------------------------------------------------------------- */
/* ConfirmDialog                                                              */
/* -------------------------------------------------------------------------- */

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Default "Confirm". Name the action: "Delete partner", "Approve leave". */
  confirmLabel?: string;
  cancelLabel?: string;
  /** Red confirm button and a warning icon. Use for deletes, rejections, revocations. */
  destructive?: boolean;
  /**
   * The action. May return a promise: the dialog stays open with both buttons
   * disabled until it settles, closes on success, and shows the error inline on
   * failure so the person can retry or cancel.
   */
  onConfirm: () => unknown | Promise<unknown>;
  /** Extra content between the description and the buttons. */
  children?: React.ReactNode;
}

/**
 * A controlled confirmation dialog for destructive or irreversible actions.
 *
 * @example
 * const [open, setOpen] = useState(false);
 * <ConfirmDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   destructive
 *   title="Delete this document?"
 *   description="The file is removed for everyone. This cannot be undone."
 *   confirmLabel="Delete document"
 *   onConfirm={() => documentsAPI.remove(id)}
 * />
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const handleConfirm = async () => {
    setPending(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (err) {
      setError(getErrorMessage(err, "That did not go through"));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            {destructive && <AlertTriangle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />}
            {title}
          </AlertDialogTitle>
          {description ? (
            <AlertDialogDescription>{description}</AlertDialogDescription>
          ) : (
            <AlertDialogDescription className="sr-only">Confirm or cancel this action.</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {children}
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={handleConfirm}
            loading={pending}
            autoFocus={!destructive}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* -------------------------------------------------------------------------- */
/* ReasonDialog                                                               */
/* -------------------------------------------------------------------------- */

export interface ReasonDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Field label. Default "Reason". */
  label?: string;
  placeholder?: string;
  /** Minimum length after trimming. Default 1 (required). Use 0 to make it optional. */
  minLength?: number;
  maxLength?: number;
  initialValue?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Receives the trimmed reason. Same pending/error behaviour as ConfirmDialog. */
  onSubmit: (reason: string) => unknown | Promise<unknown>;
}

/**
 * Asks for a written reason before an action — rejections, cancellations,
 * early close-outs. Replaces `window.prompt`.
 *
 * @example
 * <ReasonDialog
 *   open={rejecting}
 *   onOpenChange={setRejecting}
 *   destructive
 *   title="Reject reimbursement"
 *   label="Why is it being rejected?"
 *   minLength={10}
 *   confirmLabel="Reject"
 *   onSubmit={(reason) => selfServiceAPI.rejectReimbursement(id, reason)}
 * />
 */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  label = "Reason",
  placeholder,
  minLength = 1,
  maxLength = 500,
  initialValue = "",
  confirmLabel = "Submit",
  cancelLabel = "Cancel",
  destructive = false,
  onSubmit,
}: ReasonDialogProps) {
  const fieldId = React.useId();
  const hintId = `${fieldId}-hint`;
  const [value, setValue] = React.useState(initialValue);
  const [touched, setTouched] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (open) {
      setValue(initialValue);
      setTouched(false);
      setError(null);
    }
  }, [open, initialValue]);

  const trimmed = value.trim();
  const tooShort = trimmed.length < minLength;
  const fieldError = touched && tooShort
    ? minLength <= 1 ? "A reason is required." : `Write at least ${minLength} characters.`
    : null;

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    setTouched(true);
    if (tooShort) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit(trimmed);
      onOpenChange(false);
    } catch (err) {
      setError(getErrorMessage(err, "That did not go through"));
    } finally {
      setPending(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <AlertDialogContent>
        <form onSubmit={handleSubmit} className="grid gap-4" noValidate>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            {description ? (
              <AlertDialogDescription>{description}</AlertDialogDescription>
            ) : (
              <AlertDialogDescription className="sr-only">Give a reason to continue.</AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor={fieldId}>
              {label}
              {minLength > 0 && <span className="text-destructive" aria-hidden="true"> *</span>}
            </Label>
            <Textarea
              id={fieldId}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onBlur={() => setTouched(true)}
              placeholder={placeholder}
              maxLength={maxLength}
              rows={4}
              required={minLength > 0}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={hintId}
              autoFocus
            />
            <p id={hintId} className={fieldError ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
              {fieldError ?? (minLength > 1 ? `At least ${minLength} characters. ${trimmed.length}/${maxLength}` : `${trimmed.length}/${maxLength}`)}
            </p>
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
              {cancelLabel}
            </Button>
            <Button type="submit" variant={destructive ? "destructive" : "default"} loading={pending}>
              {confirmLabel}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/* -------------------------------------------------------------------------- */
/* Imperative hooks: useConfirm() / useReasonPrompt()                         */
/* -------------------------------------------------------------------------- */

export type ConfirmOptions = Omit<ConfirmDialogProps, "open" | "onOpenChange" | "onConfirm" | "children"> & {
  /** Optional action run while the dialog shows a pending state. */
  onConfirm?: () => unknown | Promise<unknown>;
};

export type ReasonOptions = Omit<ReasonDialogProps, "open" | "onOpenChange" | "onSubmit"> & {
  /** Optional action run with the reason while the dialog shows a pending state. */
  onSubmit?: (reason: string) => unknown | Promise<unknown>;
};

type Request =
  | { kind: "confirm"; options: ConfirmOptions; resolve: (ok: boolean) => void }
  | { kind: "reason"; options: ReasonOptions; resolve: (reason: string | null) => void };

interface ConfirmContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  requestReason: (options: ReasonOptions) => Promise<string | null>;
}

const ConfirmContext = React.createContext<ConfirmContextValue | null>(null);

/** Mounted once in AppProviders; renders the dialog that `useConfirm()` opens. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = React.useState<Request | null>(null);
  const [open, setOpen] = React.useState(false);
  const settled = React.useRef(false);
  const succeeded = React.useRef<{ value: boolean | string } | null>(null);

  const confirm = React.useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      settled.current = false;
      succeeded.current = null;
      setRequest({ kind: "confirm", options, resolve });
      setOpen(true);
    });
  }, []);

  const requestReason = React.useCallback((options: ReasonOptions) => {
    return new Promise<string | null>((resolve) => {
      settled.current = false;
      succeeded.current = null;
      setRequest({ kind: "reason", options, resolve });
      setOpen(true);
    });
  }, []);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next || !request || settled.current) return;
    settled.current = true;
    const result = succeeded.current?.value;
    if (request.kind === "confirm") request.resolve(result === true);
    else request.resolve(typeof result === "string" ? result : null);
  };

  const value = React.useMemo(() => ({ confirm, requestReason }), [confirm, requestReason]);

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {request?.kind === "confirm" && (
        <ConfirmDialog
          {...request.options}
          open={open}
          onOpenChange={handleOpenChange}
          onConfirm={async () => {
            await request.options.onConfirm?.();
            succeeded.current = { value: true };
          }}
        />
      )}
      {request?.kind === "reason" && (
        <ReasonDialog
          {...request.options}
          open={open}
          onOpenChange={handleOpenChange}
          onSubmit={async (reason) => {
            await request.options.onSubmit?.(reason);
            succeeded.current = { value: reason };
          }}
        />
      )}
    </ConfirmContext.Provider>
  );
}

function useConfirmContext(hook: string): ConfirmContextValue {
  const ctx = React.useContext(ConfirmContext);
  if (!ctx) throw new Error(`${hook} must be used inside <ConfirmProvider> (mounted by AppProviders).`);
  return ctx;
}

/**
 * Promise-based confirmation, the replacement for `window.confirm`.
 *
 * @example
 * const confirm = useConfirm();
 * const onDelete = async () => {
 *   const ok = await confirm({
 *     title: "Delete 3 partners?",
 *     description: "Their contacts stay, but the partner records are removed.",
 *     confirmLabel: "Delete",
 *     destructive: true,
 *     onConfirm: () => partnersAPI.bulkDelete(ids), // optional: keeps the dialog pending until done
 *   });
 *   if (ok) refetch();
 * };
 */
export function useConfirm(): ConfirmContextValue["confirm"] {
  return useConfirmContext("useConfirm").confirm;
}

/**
 * Promise-based reason capture, the replacement for `window.prompt`.
 * Resolves with the trimmed reason, or `null` if cancelled.
 *
 * @example
 * const askReason = useReasonPrompt();
 * const reason = await askReason({ title: "Reject leave", minLength: 10, confirmLabel: "Reject", destructive: true });
 * if (reason) await leaveAPI.reject(id, reason);
 */
export function useReasonPrompt(): ConfirmContextValue["requestReason"] {
  return useConfirmContext("useReasonPrompt").requestReason;
}
