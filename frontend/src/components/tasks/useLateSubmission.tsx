"use client";

import React, { useCallback, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/components/ui/use-toast';
import { describeRequestError } from '@/lib/api/requestError';

/** The server's answer when a submission past its due date carries no reason. */
export const isLateReasonRequired = (error: unknown): boolean => {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === 'LATE_SUBMISSION_REASON_REQUIRED';
};

type Submit = (lateSubmissionReason?: string) => Promise<unknown>;

/**
 * Submitting work for review, with the late-reason rule.
 *
 * The server decides lateness (due date plus any configured grace), so the
 * submission is tried as-is first; only when the server asks for a reason does
 * the dialog open. `submit` resolves true once the work is submitted, false if
 * the person backs out of giving a reason, and rethrows any other failure.
 */
export function useLateSubmission() {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef<{ run: Submit; resolve: (ok: boolean) => void } | null>(null);

  const settle = useCallback((ok: boolean) => {
    pending.current?.resolve(ok);
    pending.current = null;
    setOpen(false);
    setReason('');
  }, []);

  const submit = useCallback(async (run: Submit): Promise<boolean> => {
    try {
      await run();
      return true;
    } catch (error) {
      if (!isLateReasonRequired(error)) throw error;
      // A second submission while the dialog is up abandons the first.
      pending.current?.resolve(false);
      return new Promise<boolean>((resolve) => {
        pending.current = { run, resolve };
        setReason('');
        setOpen(true);
      });
    }
  }, []);

  const confirm = useCallback(async () => {
    const text = reason.trim();
    if (!text || !pending.current) return;
    setSaving(true);
    try {
      await pending.current.run(text);
      settle(true);
    } catch (error) {
      toast({
        title: 'Could not submit',
        description: describeRequestError(error, 'The submission was not saved'),
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  }, [reason, settle]);

  const dialog = (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !saving) settle(false); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>This submission is late</DialogTitle>
          <DialogDescription>
            The task is past its due date. Say why, so the reviewer has the context.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="late-submission-reason">
            Reason <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="late-submission-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={2000}
            rows={4}
            placeholder="What held the work up?"
            autoFocus
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => settle(false)} disabled={saving}>Cancel</Button>
          <Button onClick={confirm} disabled={saving || !reason.trim()}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Submit for Review
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { submit, dialog };
}
