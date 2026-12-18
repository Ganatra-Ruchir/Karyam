"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ReasonDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  /** When true the confirm button stays disabled until a reason is typed. */
  required?: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}

/** Asks for a reason before a decision; the reason is required unless `required` is false. */
export function ReasonDialog({ open, title, description, confirmLabel = "Confirm", required = true, busy, onConfirm, onCancel }: ReasonDialogProps) {
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) setReason(""); }, [open]);
  const blocked = busy || (required && !reason.trim());

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onCancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="decision-reason">Reason{required ? "" : " (optional)"}</Label>
          <Textarea id="decision-reason" value={reason} onChange={e => setReason(e.target.value)} rows={3} maxLength={1000} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button onClick={() => onConfirm(reason.trim())} disabled={blocked}>{busy ? "Saving…" : confirmLabel}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
