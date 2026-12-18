"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/use-toast";
import TeamMemberPicker from "@/components/hr/TeamMemberPicker";
import { describeRequestError } from "@/lib/api/requestError";
import { trainingAPI } from "@/lib/api/trainingAPI";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
}

const EMPTY = { teamMember: "", name: "", issuingOrganization: "", issueDate: "", expiryDate: "", credentialId: "", verificationUrl: "", skills: "" };

/** Record an external certification a team member holds. */
export default function CertificationDialog({ open, onOpenChange, onSaved }: Props) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof typeof EMPTY, value: string) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    if (open) setForm(EMPTY);
  }, [open]);

  const save = async () => {
    if (!form.teamMember || !form.name.trim() || !form.issuingOrganization.trim() || !form.issueDate) {
      toast({ title: "Incomplete", description: "Team member, name, issuing organisation and issue date are required.", variant: "destructive" });
      return;
    }
    if (form.expiryDate && form.expiryDate < form.issueDate) {
      toast({ title: "Invalid dates", description: "Expiry cannot be before the issue date.", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await trainingAPI.createCertification({
        teamMember: form.teamMember,
        name: form.name.trim(),
        issuingOrganization: form.issuingOrganization.trim(),
        issueDate: form.issueDate,
        expiryDate: form.expiryDate || undefined,
        credentialId: form.credentialId.trim() || undefined,
        verificationUrl: form.verificationUrl.trim() || undefined,
        skills: form.skills.split(",").map((v) => v.trim()).filter(Boolean),
      });
      toast({ title: "Certification added" });
      onOpenChange(false);
      onSaved();
    } catch (error) {
      toast({ title: "Could not add the certification", description: describeRequestError(error, "Nothing was saved"), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add certification</DialogTitle>
          <DialogDescription>Holders are warned 30 days before it expires.</DialogDescription>
        </DialogHeader>
        <fieldset disabled={saving} className="grid gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="cert-member">Team member</Label>
            <TeamMemberPicker id="cert-member" value={form.teamMember} onChange={(id) => set("teamMember", id ?? "")} disabled={saving} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cert-name">Certification name</Label>
            <Input id="cert-name" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cert-org">Issuing organisation</Label>
            <Input id="cert-org" value={form.issuingOrganization} onChange={(e) => set("issuingOrganization", e.target.value)} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cert-issued">Issue date</Label>
              <Input id="cert-issued" type="date" value={form.issueDate} onChange={(e) => set("issueDate", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cert-expires">Expiry date</Label>
              <Input id="cert-expires" type="date" min={form.issueDate || undefined} value={form.expiryDate} onChange={(e) => set("expiryDate", e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cert-credential">Credential ID</Label>
              <Input id="cert-credential" value={form.credentialId} onChange={(e) => set("credentialId", e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cert-url">Verification link</Label>
              <Input id="cert-url" type="url" placeholder="https://" value={form.verificationUrl} onChange={(e) => set("verificationUrl", e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cert-skills">Skills (comma-separated)</Label>
            <Input id="cert-skills" value={form.skills} onChange={(e) => set("skills", e.target.value)} />
          </div>
        </fieldset>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Add certification
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
