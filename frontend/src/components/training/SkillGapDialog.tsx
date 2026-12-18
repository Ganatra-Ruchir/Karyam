"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import TeamMemberPicker from "@/components/hr/TeamMemberPicker";
import { describeRequestError } from "@/lib/api/requestError";
import { trainingAPI, type RequiredSkillRow, type SkillRow } from "@/lib/api/trainingAPI";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

const LEVELS = [1, 2, 3, 4, 5];
const newRequired = (): RequiredSkillRow => ({ skill: "", level: 3, priority: "medium" });
const newCurrent = (): SkillRow => ({ skill: "", level: 1 });

/**
 * Compare the skills a role needs with the skills a team member has. Levels
 * run 1 (basic) to 5 (expert); the gap is computed on the server. Department
 * and position default to the member's record when left blank.
 */
export default function SkillGapDialog({ open, onOpenChange, onSaved }: Props) {
  const [teamMember, setTeamMember] = useState("");
  const [department, setDepartment] = useState("");
  const [position, setPosition] = useState("");
  const [required, setRequired] = useState<RequiredSkillRow[]>([newRequired()]);
  const [current, setCurrent] = useState<SkillRow[]>([newCurrent()]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTeamMember("");
    setDepartment("");
    setPosition("");
    setRequired([newRequired()]);
    setCurrent([newCurrent()]);
  }, [open]);

  const save = async () => {
    const requiredSkills = required.filter((r) => r.skill.trim()).map((r) => ({ ...r, skill: r.skill.trim() }));
    const currentSkills = current.filter((c) => c.skill.trim()).map((c) => ({ ...c, skill: c.skill.trim() }));
    if (!teamMember) {
      toast({ title: "Incomplete", description: "Choose a team member.", variant: "destructive" });
      return;
    }
    if (requiredSkills.length === 0) {
      toast({ title: "Incomplete", description: "Add at least one required skill.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await trainingAPI.createSkillGap({
        teamMember,
        department: department.trim() || undefined,
        position: position.trim() || undefined,
        requiredSkills,
        currentSkills,
      });
      toast({ title: "Skill gap analysis saved" });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: "Could not save the analysis", description: describeRequestError(error, "Nothing was saved"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const levelSelect = (value: number, onChange: (v: number) => void, label: string) => (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-20" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>
        {LEVELS.map((l) => <SelectItem key={l} value={String(l)}>{l}</SelectItem>)}
      </SelectContent>
    </Select>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create skill gap analysis</DialogTitle>
          <DialogDescription>Levels run from 1 (basic) to 5 (expert).</DialogDescription>
        </DialogHeader>
        <fieldset disabled={saving} className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="gap-member">Team member</Label>
            <TeamMemberPicker id="gap-member" value={teamMember} onChange={(id) => setTeamMember(id ?? "")} disabled={saving} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gap-department">Department</Label>
              <Input id="gap-department" placeholder="From the team member record" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gap-position">Position</Label>
              <Input id="gap-position" placeholder="From the team member record" value={position} onChange={(e) => setPosition(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Skills the role needs</Label>
            {required.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  placeholder="Skill"
                  aria-label={`Required skill ${i + 1}`}
                  value={row.skill}
                  onChange={(e) => setRequired((rows) => rows.map((r, j) => (j === i ? { ...r, skill: e.target.value } : r)))}
                />
                {levelSelect(row.level, (v) => setRequired((rows) => rows.map((r, j) => (j === i ? { ...r, level: v } : r))), `Required level ${i + 1}`)}
                <Select
                  value={row.priority}
                  onValueChange={(v) => setRequired((rows) => rows.map((r, j) => (j === i ? { ...r, priority: v as RequiredSkillRow["priority"] } : r)))}
                >
                  <SelectTrigger className="w-28" aria-label={`Priority ${i + 1}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="low">Low</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove required skill ${i + 1}`}
                  disabled={required.length === 1}
                  onClick={() => setRequired((rows) => rows.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setRequired((rows) => [...rows, newRequired()])}>
              <Plus className="mr-1 h-4 w-4" /> Add required skill
            </Button>
          </div>

          <div className="space-y-2">
            <Label>Skills the team member has</Label>
            {current.map((row, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  placeholder="Skill"
                  aria-label={`Current skill ${i + 1}`}
                  value={row.skill}
                  onChange={(e) => setCurrent((rows) => rows.map((r, j) => (j === i ? { ...r, skill: e.target.value } : r)))}
                />
                {levelSelect(row.level, (v) => setCurrent((rows) => rows.map((r, j) => (j === i ? { ...r, level: v } : r))), `Current level ${i + 1}`)}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove current skill ${i + 1}`}
                  disabled={current.length === 1}
                  onClick={() => setCurrent((rows) => rows.filter((_, j) => j !== i))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setCurrent((rows) => [...rows, newCurrent()])}>
              <Plus className="mr-1 h-4 w-4" /> Add current skill
            </Button>
          </div>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Save analysis
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
