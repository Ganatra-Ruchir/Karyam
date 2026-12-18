"use client";

import React, { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getErrorMessage } from "@/lib/errorHandler";
import approvalsAPI, { type ApprovalRecord } from "@/lib/api/approvalsAPI";
import { MIN_REASON, memberName } from "./shared";

export type ProbationDecision = "confirm" | "extend" | "terminate";

interface ProbationReviewDialogProps {
  probation: ApprovalRecord | null;
  decision: ProbationDecision;
  onOpenChange: (open: boolean) => void;
  onDone: (decision: ProbationDecision) => void;
}

const TITLES: Record<ProbationDecision, string> = {
  confirm: "Confirm probation",
  extend: "Extend probation",
  terminate: "End employment at probation",
};

const RATINGS = [
  { value: "5", label: "5 — Outstanding" },
  { value: "4", label: "4 — Exceeds expectations" },
  { value: "3", label: "3 — Meets expectations" },
  { value: "2", label: "2 — Needs improvement" },
  { value: "1", label: "1 — Unsatisfactory" },
];

/** One dialog for the three probation outcomes, each with the fields that outcome needs. */
export function ProbationReviewDialog({ probation, decision, onOpenChange, onDone }: ProbationReviewDialogProps) {
  const [rating, setRating] = useState("");
  const [text, setText] = useState("");
  const [newEndDate, setNewEndDate] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = !!probation;

  useEffect(() => {
    if (open) {
      setRating("");
      setText("");
      setNewEndDate("");
      setError(null);
    }
  }, [open, decision]);

  const trimmed = text.trim();
  const needsReason = decision !== "confirm";
  const minDate = probation?.endDate ? String(probation.endDate).slice(0, 10) : undefined;
  const invalid =
    (decision === "confirm" && !rating)
    || (needsReason && trimmed.length < MIN_REASON)
    || (decision === "extend" && !newEndDate);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!probation || invalid) return;
    setPending(true);
    setError(null);
    try {
      if (decision === "confirm") {
        await approvalsAPI.probations.confirm(probation._id, {
          performanceRating: Number(rating),
          ...(trimmed ? { reviewComments: trimmed } : {}),
        });
      } else if (decision === "extend") {
        await approvalsAPI.probations.extend(probation._id, { extensionReason: trimmed, newEndDate });
      } else {
        await approvalsAPI.probations.terminate(probation._id, trimmed);
      }
      onOpenChange(false);
      onDone(decision);
    } catch (err) {
      setError(getErrorMessage(err, "That did not go through"));
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{TITLES[decision]}</DialogTitle>
            <DialogDescription>{memberName(probation?.teamMember)}</DialogDescription>
          </DialogHeader>

          {decision === "confirm" && (
            <div className="grid gap-1.5">
              <Label htmlFor="probation-rating">Performance rating <span className="text-destructive" aria-hidden="true">*</span></Label>
              <Select value={rating} onValueChange={setRating}>
                <SelectTrigger id="probation-rating"><SelectValue placeholder="Choose a rating" /></SelectTrigger>
                <SelectContent>
                  {RATINGS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          )}

          {decision === "extend" && (
            <div className="grid gap-1.5">
              <Label htmlFor="probation-end">New end date <span className="text-destructive" aria-hidden="true">*</span></Label>
              <Input id="probation-end" type="date" min={minDate} value={newEndDate} onChange={(e) => setNewEndDate(e.target.value)} />
            </div>
          )}

          <div className="grid gap-1.5">
            <Label htmlFor="probation-text">
              {decision === "confirm" ? "Review comments" : "Reason"}
              {needsReason && <span className="text-destructive" aria-hidden="true"> *</span>}
            </Label>
            <Textarea
              id="probation-text"
              rows={4}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={decision === "confirm" ? "Optional" : "Why this decision is being made"}
            />
            {needsReason && (
              <p className={`text-xs ${trimmed.length && trimmed.length < MIN_REASON ? "text-destructive" : "text-muted-foreground"}`}>
                At least {MIN_REASON} characters. {trimmed.length}/1000
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
            <Button type="submit" variant={decision === "terminate" ? "destructive" : "default"} loading={pending} disabled={invalid}>
              {TITLES[decision]}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default ProbationReviewDialog;
