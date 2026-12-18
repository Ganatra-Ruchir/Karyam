"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import {
  trainingAPI, passCriteriaText, type Enrollment, type EnrollmentMember, type EnrollmentProgram,
} from "@/lib/api/trainingAPI";

interface Props {
  enrollment: Enrollment | null;
  onOpenChange: (open: boolean) => void;
  onRecorded: () => void;
}

const asPercent = (raw: string): number | undefined | "invalid" => {
  if (!raw.trim()) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : "invalid";
};

/**
 * Record how an enrolment ended: score and attendance against the programme's
 * pass criteria. A passing result completes it (and, if ticked, issues the
 * certificate); anything else records it as failed. The server applies the same
 * criteria and refuses the person being assessed.
 */
export default function RecordOutcomeDialog({ enrollment, onOpenChange, onRecorded }: Props) {
  const [score, setScore] = useState("");
  const [attendance, setAttendance] = useState("");
  const [feedback, setFeedback] = useState("");
  const [issueCertificate, setIssueCertificate] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!enrollment) return;
    setScore(typeof enrollment.score === "number" ? String(enrollment.score) : "");
    setAttendance(typeof enrollment.attendancePercent === "number" ? String(enrollment.attendancePercent) : "");
    setFeedback(enrollment.feedback ?? "");
    setIssueCertificate(true);
  }, [enrollment]);

  const program = (enrollment?.program && typeof enrollment.program === "object" ? enrollment.program : null) as EnrollmentProgram | null;
  const member = (enrollment?.teamMember && typeof enrollment.teamMember === "object" ? enrollment.teamMember : null) as EnrollmentMember | null;
  const assessed = typeof program?.passMark === "number";
  const tracksAttendance = typeof program?.minAttendancePercent === "number" && program.minAttendancePercent > 0;

  const parsedScore = asPercent(score);
  const parsedAttendance = asPercent(attendance);

  /** What the result will be under the programme's bar, before the server confirms it. */
  const verdict = useMemo(() => {
    if (parsedScore === "invalid" || parsedAttendance === "invalid") return null;
    if (assessed && parsedScore === undefined) return null;
    if (tracksAttendance && parsedAttendance === undefined) return null;
    const scoreOk = !assessed || (parsedScore as number) >= (program?.passMark as number);
    const attendanceOk = !tracksAttendance || (parsedAttendance as number) >= (program?.minAttendancePercent as number);
    return scoreOk && attendanceOk ? "pass" : "fail";
  }, [parsedScore, parsedAttendance, assessed, tracksAttendance, program]);

  const submit = async () => {
    if (!enrollment) return;
    if (parsedScore === "invalid" || parsedAttendance === "invalid") {
      toast({ title: "Check the figures", description: "Score and attendance are percentages from 0 to 100.", variant: "destructive" });
      return;
    }
    if (assessed && parsedScore === undefined) {
      toast({ title: "Score needed", description: `This programme is assessed (pass mark ${program?.passMark}%).`, variant: "destructive" });
      return;
    }
    if (tracksAttendance && parsedAttendance === undefined) {
      toast({ title: "Attendance needed", description: `This programme requires ${program?.minAttendancePercent}% attendance.`, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const result = await trainingAPI.recordOutcome(enrollment._id, {
        score: parsedScore,
        attendancePercent: parsedAttendance,
        feedback: feedback.trim() || undefined,
        issueCertificate,
      });
      toast({
        title: result.status === "completed" ? "Training completed" : "Recorded as not passed",
        description: result.status === "completed"
          ? result.certificateIssued ? "The certificate has been issued." : "No certificate was issued yet."
          : "The result does not meet the programme pass criteria.",
      });
      onOpenChange(false);
      onRecorded();
    } catch (error) {
      toast({ title: "Could not record the outcome", description: describeRequestError(error, "Nothing was saved"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!enrollment} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record outcome</DialogTitle>
          <DialogDescription>
            {member ? `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim() : "Team member"}
            {program?.title ? ` — ${program.title}` : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground">
            {passCriteriaText(program)}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="outcome-score">Score (%){assessed ? " *" : ""}</Label>
              <Input
                id="outcome-score"
                type="number"
                min={0}
                max={100}
                inputMode="decimal"
                value={score}
                disabled={saving}
                onChange={(e) => setScore(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="outcome-attendance">Attendance (%){tracksAttendance ? " *" : ""}</Label>
              <Input
                id="outcome-attendance"
                type="number"
                min={0}
                max={100}
                inputMode="decimal"
                value={attendance}
                disabled={saving}
                onChange={(e) => setAttendance(e.target.value)}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="outcome-feedback">Trainer feedback</Label>
            <Textarea
              id="outcome-feedback"
              rows={3}
              maxLength={2000}
              value={feedback}
              disabled={saving}
              onChange={(e) => setFeedback(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={issueCertificate}
              disabled={saving}
              onCheckedChange={(v) => setIssueCertificate(v === true)}
            />
            Issue the certificate if the result passes
          </label>
          {verdict && (
            <p className={verdict === "pass" ? "text-sm text-success" : "text-sm text-destructive"}>
              {verdict === "pass" ? "This result passes." : "This result does not pass; it will be recorded as failed."}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Record outcome
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
