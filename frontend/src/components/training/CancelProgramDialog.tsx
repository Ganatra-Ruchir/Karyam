"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { trainingAPI, type TrainingProgram } from "@/lib/api/trainingAPI";

const MIN_REASON = 5;

interface Props {
  program: Pick<TrainingProgram, "_id" | "title"> | null;
  onOpenChange: (open: boolean) => void;
  onCancelled: () => void;
}

/**
 * Cancel a programme. Everyone still on it is moved off with the reason and
 * told; finished enrolments are left as they are, so the programme stays in
 * people's training record.
 */
export default function CancelProgramDialog({ program, onOpenChange, onCancelled }: Props) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (program) setReason("");
  }, [program]);

  const submit = async () => {
    if (!program || reason.trim().length < MIN_REASON) return;
    setSaving(true);
    try {
      await trainingAPI.cancelProgram(program._id, reason.trim());
      toast({ title: "Programme cancelled", description: "Everyone still enrolled has been told." });
      onOpenChange(false);
      onCancelled();
    } catch (error) {
      toast({ title: "Could not cancel", description: describeRequestError(error, "The programme was not cancelled"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!program} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Cancel programme</DialogTitle>
          <DialogDescription>
            {program?.title}. People still enrolled are taken off it with this reason and notified.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">Reason</Label>
          <Textarea
            id="cancel-reason"
            rows={3}
            maxLength={1000}
            value={reason}
            disabled={saving}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why the programme will not run"
          />
          {reason.trim().length > 0 && reason.trim().length < MIN_REASON && (
            <p className="text-xs text-muted-foreground">At least {MIN_REASON} characters.</p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Keep it</Button>
          <Button variant="destructive" onClick={submit} disabled={saving || reason.trim().length < MIN_REASON}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Cancel programme
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
