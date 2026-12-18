"use client";

import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errorHandler";
import type { PaymentMode } from "@/lib/api/approvalsAPI";

const MODES: Array<{ value: PaymentMode; label: string }> = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "cheque", label: "Cheque" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
];

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  /** Ask for the payment mode as well as the reference. */
  withMode?: boolean;
  onSubmit: (payment: { mode: PaymentMode; reference: string }) => Promise<unknown>;
}

/** Records that money went out: how (optionally) and the bank/UTR/cheque reference. */
export function PaymentDialog({ open, onOpenChange, title, description, withMode = false, onSubmit }: PaymentDialogProps) {
  const [mode, setMode] = useState<PaymentMode>("bank_transfer");
  const [reference, setReference] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode("bank_transfer");
      setReference("");
      setError(null);
    }
  }, [open]);

  const trimmed = reference.trim();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!trimmed) return;
    setPending(true);
    setError(null);
    try {
      await onSubmit({ mode, reference: trimmed });
      onOpenChange(false);
    } catch (err) {
      setError(getErrorMessage(err, "The payment could not be recorded"));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          {withMode && (
            <div className="grid gap-1.5">
              <Label htmlFor="payment-mode">Payment mode</Label>
              <Select value={mode} onValueChange={(v) => setMode(v as PaymentMode)}>
                <SelectTrigger id="payment-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MODES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="payment-reference">
              Payment reference <span className="text-destructive" aria-hidden="true">*</span>
            </Label>
            <Input
              id="payment-reference"
              value={reference}
              maxLength={200}
              onChange={(e) => setReference(e.target.value)}
              placeholder="UTR, cheque number or batch reference"
              autoFocus
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" loading={pending} disabled={!trimmed}>Record payment</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default PaymentDialog;
