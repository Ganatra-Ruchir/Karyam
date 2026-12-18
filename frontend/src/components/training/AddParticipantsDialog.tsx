"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import {
  trainingAPI, PARTICIPANT_TYPES, type ParticipantType, type TrainingProgram,
} from "@/lib/api/trainingAPI";
import { describeRequestError } from "@/lib/api/requestError";
import type { DirectoryMember } from "@/lib/api/teamMembersAPI";
import MemberMultiSelect from "./MemberMultiSelect";

/**
 * Put one or more people on a programme.
 *
 * The server applies the capacity, duplicate and date rules to each person
 * individually and reports which did not take, so a single clash does not hide
 * the rest.
 */

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Programmes that can still take people (not cancelled, not ended). */
  programs: Pick<TrainingProgram, "_id" | "title">[];
  /** Preselected when opened from a specific programme. */
  programId?: string;
  onAdded: () => void;
}

const nameOf = (m?: DirectoryMember) =>
  m ? `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || "Unnamed" : "Unknown";

export default function AddParticipantsDialog({ open, onOpenChange, programs, programId, onAdded }: Props) {
  const [program, setProgram] = useState(programId ?? "");
  const [participantType, setParticipantType] = useState<ParticipantType>("employee");
  const [selected, setSelected] = useState<DirectoryMember[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProgram(programId ?? "");
    setSelected([]);
    setParticipantType("employee");
  }, [open, programId]);

  const submit = async () => {
    if (!program || selected.length === 0) {
      toast({
        title: "Incomplete",
        description: "Choose a programme and at least one team member.",
        variant: "destructive",
      });
      return;
    }
    setSaving(true);
    try {
      const result = await trainingAPI.addParticipants(program, selected.map((m) => m._id), participantType);
      const byId = new Map(selected.map((m) => [m._id, m]));
      if (result.added.length === 0) {
        toast({
          title: "Nobody was added",
          description: result.skipped.map((s) => `${nameOf(byId.get(s.teamMember))}: ${s.message}`).join("; "),
          variant: "destructive",
        });
        return;
      }
      toast({
        title: result.skipped.length
          ? `${result.added.length} added, ${result.skipped.length} skipped`
          : "Participants added",
        description: result.skipped.length
          ? result.skipped.map((s) => `${nameOf(byId.get(s.teamMember))}: ${s.message}`).join("; ")
          : `${result.added.length} added to the programme.`,
      });
      onOpenChange(false);
      onAdded();
    } catch (error) {
      toast({
        title: "Could not add participants",
        description: describeRequestError(error, "Nobody was added"),
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add participants</DialogTitle>
          <DialogDescription>Put one or more team members on a training programme.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="participants-program">Programme</Label>
            <Select value={program} onValueChange={setProgram} disabled={saving}>
              <SelectTrigger id="participants-program">
                <SelectValue placeholder="Select a programme" />
              </SelectTrigger>
              <SelectContent>
                {programs.length === 0 ? (
                  <div className="px-2 py-1.5 text-sm text-muted-foreground">No programme is open for enrolment</div>
                ) : (
                  programs.map((p) => (
                    <SelectItem key={p._id} value={p._id}>{p.title}</SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="participants-type">Attending as</Label>
            <Select value={participantType} onValueChange={(v) => setParticipantType(v as ParticipantType)} disabled={saving}>
              <SelectTrigger id="participants-type"><SelectValue /></SelectTrigger>
              <SelectContent>
                {PARTICIPANT_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="participants-search">Team members</Label>
            <MemberMultiSelect id="participants-search" value={selected} onChange={setSelected} disabled={saving} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submit} disabled={saving || !program || selected.length === 0}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Add to programme
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
