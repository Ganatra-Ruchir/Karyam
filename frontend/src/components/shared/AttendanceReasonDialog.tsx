"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Loader2 } from "lucide-react";

/**
 * Working outside the agreed day needs an explanation from whoever did it.
 *
 * The server decides when one is owed — it holds the working-hours rules and
 * the organisation's time zone — and says so by refusing the check-in or
 * check-out with one of these codes. The client's job is only to ask the
 * question and send the answer back, never to re-derive the rule: a card that
 * decided for itself whether 18:25 was early would disagree with the server the
 * first time the working day was reconfigured.
 */
export type AttendanceReasonCode =
  | 'EARLY_CHECK_IN_REASON_REQUIRED'
  | 'LATE_CHECK_OUT_REASON_REQUIRED'
  | 'EARLY_CHECK_OUT_REASON_REQUIRED';

/** The request field each refusal is asking to be filled in. */
export const ATTENDANCE_REASON_FIELD: Record<AttendanceReasonCode, string> = {
  EARLY_CHECK_IN_REASON_REQUIRED: 'earlyCheckInReason',
  LATE_CHECK_OUT_REASON_REQUIRED: 'lateCheckOutReason',
  EARLY_CHECK_OUT_REASON_REQUIRED: 'earlyCheckOutReason',
};

const COPY: Record<AttendanceReasonCode, { title: string; prompt: string; placeholder: string }> = {
  EARLY_CHECK_IN_REASON_REQUIRED: {
    title: 'Starting before the working day',
    prompt: 'Why are you starting early?',
    placeholder: 'e.g. covering a client call in another time zone',
  },
  LATE_CHECK_OUT_REASON_REQUIRED: {
    title: 'Staying past the end of the day',
    prompt: 'Why are you working past the end of the day?',
    placeholder: 'e.g. finishing a release that had to ship today',
  },
  EARLY_CHECK_OUT_REASON_REQUIRED: {
    title: 'Leaving before the day ends',
    prompt: 'Why are you leaving early?',
    placeholder: 'e.g. medical appointment, agreed with my manager',
  },
};

/**
 * The reason code behind a failed check-in or check-out, or null when the call
 * failed for some other reason and the caller should show its error as usual.
 */
export const attendanceReasonCode = (error: unknown): AttendanceReasonCode | null => {
  const code = (error as { response?: { data?: { code?: string } } })?.response?.data?.code;
  return code && code in ATTENDANCE_REASON_FIELD ? (code as AttendanceReasonCode) : null;
};

/** The server's own sentence about the refusal, which says which rule was hit. */
export const attendanceReasonMessage = (error: unknown): string | undefined =>
  (error as { response?: { data?: { message?: string } } })?.response?.data?.message;

interface AttendanceReasonDialogProps {
  /** The refusal being answered. Non-null opens the dialog. */
  code: AttendanceReasonCode | null;
  /** The server's message, shown so the person knows which rule they crossed. */
  message?: string;
  /** True while the retried call is in flight. */
  submitting?: boolean;
  onCancel: () => void;
  onSubmit: (reason: string) => void;
}

export default function AttendanceReasonDialog({
  code, message, submitting = false, onCancel, onSubmit,
}: AttendanceReasonDialogProps) {
  const [reason, setReason] = useState('');

  // A new refusal is a new question, so it starts with an empty box rather than
  // whatever was typed for the last one.
  useEffect(() => { if (code) setReason(''); }, [code]);

  const copy = code ? COPY[code] : null;

  return (
    <Dialog open={!!code} onOpenChange={open => { if (!open && !submitting) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{copy?.title ?? 'A reason is required'}</DialogTitle>
          {message && <DialogDescription>{message}</DialogDescription>}
        </DialogHeader>

        <div className="space-y-2">
          <Label htmlFor="attendanceReason">{copy?.prompt ?? 'Reason'}</Label>
          <Textarea
            id="attendanceReason"
            value={reason}
            onChange={e => setReason(e.target.value)}
            placeholder={copy?.placeholder}
            maxLength={1000}
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            Recorded on today&apos;s attendance and sent for a decision.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={submitting}>
            Cancel
          </Button>
          <Button onClick={() => onSubmit(reason.trim())} disabled={!reason.trim() || submitting}>
            {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Submit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
