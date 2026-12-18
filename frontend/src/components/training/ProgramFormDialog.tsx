"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import {
  trainingAPI, todayInputValue, type ProgramInput, type TrainingProgram,
} from "@/lib/api/trainingAPI";

interface FormState {
  title: string;
  description: string;
  category: string;
  duration: string;
  level: TrainingProgram["level"];
  instructor: string;
  maxParticipants: string;
  skills: string;
  startDate: string;
  endDate: string;
  location: string;
  mode: TrainingProgram["mode"];
  cost: string;
  passMark: string;
  minAttendancePercent: string;
}

const EMPTY: FormState = {
  title: "", description: "", category: "", duration: "", level: "beginner", instructor: "",
  maxParticipants: "30", skills: "", startDate: "", endDate: "", location: "", mode: "online",
  cost: "", passMark: "", minAttendancePercent: "",
};

const fromProgram = (p: TrainingProgram): FormState => ({
  title: p.title ?? "",
  description: p.description ?? "",
  category: p.category ?? "",
  duration: p.duration != null ? String(p.duration) : "",
  level: p.level ?? "beginner",
  instructor: p.instructor ?? "",
  maxParticipants: p.maxParticipants != null ? String(p.maxParticipants) : "",
  skills: Array.isArray(p.skills) ? p.skills.join(", ") : "",
  startDate: p.startDate ? String(p.startDate).slice(0, 10) : "",
  endDate: p.endDate ? String(p.endDate).slice(0, 10) : "",
  location: p.location ?? "",
  mode: p.mode ?? "online",
  cost: p.cost != null ? String(p.cost) : "",
  passMark: typeof p.passMark === "number" ? String(p.passMark) : "",
  minAttendancePercent: typeof p.minAttendancePercent === "number" ? String(p.minAttendancePercent) : "",
});

interface Props {
  open: boolean;
  /** null creates; a programme edits it. */
  program: TrainingProgram | null;
  categories: Array<{ key: string; label: string }>;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

/** Percent fields: blank means "none" (sent as null so an edit can clear it). */
const readPercent = (raw: string): number | null | "invalid" => {
  if (!raw.trim()) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : "invalid";
};

export default function ProgramFormDialog({ open, program, categories, onOpenChange, onSaved }: Props) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    if (open) setForm(program ? fromProgram(program) : EMPTY);
  }, [open, program]);

  const fail = (description: string) => toast({ title: "Check the programme", description, variant: "destructive" });

  const save = async () => {
    if (!form.title.trim() || !form.startDate || !form.endDate) return fail("Title, start date and end date are required.");
    if (!form.category) return fail("Choose a category for the programme.");
    if (form.endDate < form.startDate) return fail("End date cannot be before the start date.");
    if (!program && form.startDate < todayInputValue()) return fail("Training cannot be scheduled in the past.");
    const duration = Number(form.duration);
    if (!form.duration.trim() || !Number.isFinite(duration) || duration <= 0) return fail("Enter the duration in hours.");
    const passMark = readPercent(form.passMark);
    const minAttendancePercent = readPercent(form.minAttendancePercent);
    if (passMark === "invalid" || minAttendancePercent === "invalid") return fail("Pass mark and attendance are percentages from 0 to 100.");
    const maxParticipants = Number(form.maxParticipants);
    const cost = Number(form.cost);

    const payload: ProgramInput = {
      title: form.title.trim(),
      description: form.description.trim(),
      category: form.category,
      duration,
      level: form.level,
      instructor: form.instructor.trim(),
      maxParticipants: form.maxParticipants.trim() && Number.isFinite(maxParticipants) && maxParticipants > 0 ? maxParticipants : undefined,
      skills: form.skills.split(",").map((v) => v.trim()).filter(Boolean),
      startDate: form.startDate,
      endDate: form.endDate,
      location: form.location.trim(),
      mode: form.mode,
      cost: form.cost.trim() && Number.isFinite(cost) && cost >= 0 ? cost : 0,
      passMark,
      minAttendancePercent,
    };

    setSaving(true);
    try {
      if (program) {
        await trainingAPI.updateProgram(program._id, payload);
        toast({ title: "Programme updated" });
      } else {
        // A new programme has nothing to clear; leave unset criteria out.
        await trainingAPI.createProgram({
          ...payload,
          passMark: passMark ?? undefined,
          minAttendancePercent: minAttendancePercent ?? undefined,
        });
        toast({ title: "Programme created" });
      }
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: "Could not save", description: describeRequestError(error, "The programme was not saved"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{program ? "Edit training programme" : "Create training programme"}</DialogTitle>
          <DialogDescription>Dates are calendar days. Leave the pass mark blank for a programme with no assessment.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={saving} className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="program-title">Title</Label>
            <Input id="program-title" value={form.title} onChange={(e) => set("title", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="program-description">Description</Label>
            <Textarea id="program-description" value={form.description} onChange={(e) => set("description", e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="program-category">Category</Label>
              <Select value={form.category} onValueChange={(v) => set("category", v)}>
                <SelectTrigger id="program-category"><SelectValue placeholder="Select a category" /></SelectTrigger>
                <SelectContent>
                  {categories.map((c) => (
                    <SelectItem key={c.key} value={c.key}>{c.label}</SelectItem>
                  ))}
                  {form.category && !categories.some((c) => c.key === form.category) && (
                    <SelectItem value={form.category}>{form.category}</SelectItem>
                  )}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="program-duration">Duration (hours)</Label>
              <Input id="program-duration" type="number" min="0" value={form.duration} onChange={(e) => set("duration", e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="program-level">Level</Label>
              <Select value={form.level} onValueChange={(v) => set("level", v as FormState["level"])}>
                <SelectTrigger id="program-level"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">Beginner</SelectItem>
                  <SelectItem value="intermediate">Intermediate</SelectItem>
                  <SelectItem value="advanced">Advanced</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="program-mode">Mode</Label>
              <Select value={form.mode} onValueChange={(v) => set("mode", v as FormState["mode"])}>
                <SelectTrigger id="program-mode"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="online">Online</SelectItem>
                  <SelectItem value="offline">Offline</SelectItem>
                  <SelectItem value="hybrid">Hybrid</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="program-instructor">Instructor</Label>
            <Input id="program-instructor" value={form.instructor} onChange={(e) => set("instructor", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="program-skills">Skills (comma-separated)</Label>
            <Input id="program-skills" value={form.skills} onChange={(e) => set("skills", e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="program-start">Start date</Label>
              <Input id="program-start" type="date" min={program ? undefined : todayInputValue()} value={form.startDate} onChange={(e) => set("startDate", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="program-end">End date</Label>
              <Input id="program-end" type="date" min={form.startDate || todayInputValue()} value={form.endDate} onChange={(e) => set("endDate", e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="program-location">Location</Label>
            <Input id="program-location" value={form.location} onChange={(e) => set("location", e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="program-cap">Max participants</Label>
              <Input id="program-cap" type="number" min="1" value={form.maxParticipants} onChange={(e) => set("maxParticipants", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="program-cost">Cost (₹)</Label>
              <Input id="program-cost" type="number" min="0" value={form.cost} onChange={(e) => set("cost", e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="program-passmark">Pass mark (%)</Label>
              <Input id="program-passmark" type="number" min="0" max="100" placeholder="No assessment" value={form.passMark} onChange={(e) => set("passMark", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="program-attendance">Minimum attendance (%)</Label>
              <Input id="program-attendance" type="number" min="0" max="100" placeholder="Not tracked" value={form.minAttendancePercent} onChange={(e) => set("minAttendancePercent", e.target.value)} />
            </div>
          </div>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {program ? "Save changes" : "Create programme"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
