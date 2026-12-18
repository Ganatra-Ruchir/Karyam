"use client";

import React, { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/components/ui/use-toast";
import { TeamMemberPicker } from "@/components/hr/TeamMemberPicker";
import { teamsAPI } from "@/lib/api/teamMembersAPI";
import { describeRequestError } from "@/lib/api/requestError";
import {
  AppointmentLetter,
  AppointmentLetterInput,
  EMPLOYMENT_TYPE_LABELS,
  EmploymentType,
  formatPaise,
  paiseToRupeesInput,
  rupeesToPaise,
} from "@/lib/api/appointmentLetterAPI";

interface BreakupRow {
  label: string;
  annual: string;
}

interface FormState {
  teamMember: string;
  candidateName: string;
  fatherName: string;
  candidateAddress: string;
  designation: string;
  department: string;
  employmentType: EmploymentType;
  joiningDate: string;
  workLocation: string;
  reportingManager: string;
  workingHours: string;
  ctcAnnual: string;
  breakup: BreakupRow[];
  probationMonths: string;
  noticePeriodDays: string;
  pan: string;
  aadhaarLast4: string;
  uan: string;
  terms: string;
  signatoryName: string;
  signatoryDesignation: string;
}

const toDateInput = (value?: string | null): string => (value ? new Date(value).toISOString().slice(0, 10) : "");

const idOf = (value: unknown): string => {
  if (!value) return "";
  if (typeof value === "string") return value;
  return String((value as { _id?: string })._id ?? "");
};

const fromLetter = (letter?: AppointmentLetter): FormState => ({
  teamMember: idOf(letter?.teamMember),
  candidateName: letter?.candidateName ?? "",
  fatherName: letter?.fatherName ?? "",
  candidateAddress: letter?.candidateAddress ?? "",
  designation: letter?.designation ?? "",
  department: letter?.department ?? "",
  employmentType: letter?.employmentType ?? "full_time",
  joiningDate: toDateInput(letter?.joiningDate),
  workLocation: letter?.workLocation ?? "",
  reportingManager: idOf(letter?.reportingManager),
  workingHours: letter?.workingHours ?? "",
  ctcAnnual: paiseToRupeesInput(letter?.ctcAnnualPaise),
  breakup: (letter?.ctcBreakup ?? []).map((row) => ({ label: row.label, annual: paiseToRupeesInput(row.annualPaise) })),
  probationMonths: letter ? (letter.probationMonths?.toString() ?? "") : "6",
  noticePeriodDays: letter ? (letter.noticePeriodDays?.toString() ?? "") : "30",
  pan: letter?.identifiers?.pan ?? "",
  aadhaarLast4: letter?.identifiers?.aadhaarLast4 ?? "",
  uan: letter?.identifiers?.uan ?? "",
  terms: letter?.terms ?? "",
  signatoryName: letter?.signatoryName ?? "",
  signatoryDesignation: letter?.signatoryDesignation ?? "",
});

type PostalAddress = { street?: string; city?: string; state?: string; zipCode?: string; country?: string };

const formatAddress = (address?: PostalAddress | null): string =>
  address
    ? [address.street, address.city, address.state, address.zipCode, address.country]
      .filter((part): part is string => typeof part === "string" && !!part.trim())
      .join(", ")
    : "";

/** Turns the form into the API body, or returns the first problem found. */
function toInput(form: FormState): { input?: AppointmentLetterInput; error?: string } {
  if (!form.teamMember) return { error: "Choose the team member this letter is for." };
  if (!form.designation.trim()) return { error: "Designation is required." };
  if (!form.department.trim()) return { error: "Department is required." };
  if (!form.joiningDate) return { error: "Joining date is required." };

  const ctc = rupeesToPaise(form.ctcAnnual);
  if (Number.isNaN(ctc)) return { error: "Annual CTC must be an amount in rupees, e.g. 600000 or 600000.50." };

  const breakup = [];
  for (const [index, row] of form.breakup.entries()) {
    if (!row.label.trim() && !row.annual.trim()) continue;
    if (!row.label.trim()) return { error: `Breakup line ${index + 1} needs a label.` };
    const amount = rupeesToPaise(row.annual);
    if (amount === null || Number.isNaN(amount)) return { error: `Enter an amount for "${row.label}".` };
    breakup.push({ label: row.label.trim(), annualPaise: amount });
  }
  if (breakup.length > 0 && ctc !== null) {
    const total = breakup.reduce((sum, row) => sum + row.annualPaise, 0);
    if (total !== ctc) return { error: `The breakup adds up to ${formatPaise(total)}, not the annual CTC of ${formatPaise(ctc)}.` };
  }

  const pan = form.pan.trim().toUpperCase();
  if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return { error: "PAN must look like ABCDE1234F." };
  const aadhaar = form.aadhaarLast4.replace(/\s+/g, "");
  if (aadhaar && !/^\d{4}$/.test(aadhaar)) return { error: "Enter only the last four digits of Aadhaar." };
  const uan = form.uan.replace(/\s+/g, "");
  if (uan && !/^\d{12}$/.test(uan)) return { error: "UAN must be 12 digits." };

  const whole = (value: string, label: string, max: number): number | null | string => {
    if (!value.trim()) return null;
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= max ? n : `${label} must be a whole number between 0 and ${max}.`;
  };
  const probation = whole(form.probationMonths, "Probation (months)", 24);
  if (typeof probation === "string") return { error: probation };
  const notice = whole(form.noticePeriodDays, "Notice period (days)", 365);
  if (typeof notice === "string") return { error: notice };

  return {
    input: {
      teamMember: form.teamMember,
      candidateName: form.candidateName.trim(),
      fatherName: form.fatherName.trim(),
      candidateAddress: form.candidateAddress.trim(),
      designation: form.designation.trim(),
      department: form.department.trim(),
      employmentType: form.employmentType,
      joiningDate: form.joiningDate,
      workLocation: form.workLocation.trim(),
      reportingManager: form.reportingManager || null,
      workingHours: form.workingHours.trim(),
      ctcAnnualPaise: breakup.length > 0 && ctc === null ? undefined : ctc,
      ctcBreakup: breakup,
      probationMonths: probation,
      noticePeriodDays: notice,
      identifiers: { pan, aadhaarLast4: aadhaar, uan },
      terms: form.terms.trim(),
      signatoryName: form.signatoryName.trim(),
      signatoryDesignation: form.signatoryDesignation.trim(),
    },
  };
}

interface LetterFormProps {
  initial?: AppointmentLetter;
  submitLabel: string;
  onSubmit: (input: AppointmentLetterInput) => Promise<void>;
  onCancel: () => void;
}

export default function LetterForm({ initial, submitLabel, onSubmit, onCancel }: LetterFormProps) {
  const [form, setForm] = useState<FormState>(() => fromLetter(initial));
  const [saving, setSaving] = useState(false);
  const [prefilling, setPrefilling] = useState(false);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const chooseMember = async (id: string | null) => {
    set("teamMember", id ?? "");
    if (!id) return;
    setPrefilling(true);
    try {
      const member = await teamsAPI.getById(id);
      setForm((prev) => ({
        ...prev,
        teamMember: id,
        candidateName: `${member.firstName ?? ""} ${member.lastName ?? ""}`.trim(),
        designation: member.position ?? prev.designation,
        department: member.department ?? prev.department,
        joiningDate: toDateInput(member.hireDate) || prev.joiningDate,
        reportingManager: idOf(member.manager) || prev.reportingManager,
        candidateAddress: formatAddress(member.address) || prev.candidateAddress,
      }));
    } catch (error) {
      toast({
        title: "Could not load the team member",
        description: describeRequestError(error, "Fill in the details by hand."),
        variant: "destructive",
      });
    } finally {
      setPrefilling(false);
    }
  };

  const breakupTotal = form.breakup.reduce((sum, row) => {
    const paise = rupeesToPaise(row.annual);
    return paise && !Number.isNaN(paise) ? sum + paise : sum;
  }, 0);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const { input, error } = toInput(form);
    if (!input) {
      toast({ title: "Check the letter", description: error, variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await onSubmit(input);
    } catch (err) {
      toast({ title: "Could not save the letter", description: describeRequestError(err, "Please try again."), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Team member</CardTitle>
          <CardDescription>Details are filled in from the team member record; change any of them for this letter.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="teamMember">Team member *</Label>
            <TeamMemberPicker
              id="teamMember"
              value={form.teamMember || null}
              onChange={(id) => chooseMember(id)}
              placeholder="Choose a team member"
              disabled={saving}
            />
            {prefilling && <p className="text-xs text-muted-foreground">Loading their details…</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="candidateName">Name on the letter</Label>
            <Input id="candidateName" value={form.candidateName} onChange={(e) => set("candidateName", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="fatherName">Father&apos;s / guardian&apos;s name</Label>
            <Input id="fatherName" value={form.fatherName} onChange={(e) => set("fatherName", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="candidateAddress">Address</Label>
            <Textarea id="candidateAddress" rows={2} value={form.candidateAddress} onChange={(e) => set("candidateAddress", e.target.value)} maxLength={500} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Position</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="designation">Designation *</Label>
            <Input id="designation" value={form.designation} onChange={(e) => set("designation", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="department">Department *</Label>
            <Input id="department" value={form.department} onChange={(e) => set("department", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="employmentType">Employment type</Label>
            <Select value={form.employmentType} onValueChange={(value) => set("employmentType", value as EmploymentType)}>
              <SelectTrigger id="employmentType">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(EMPLOYMENT_TYPE_LABELS) as EmploymentType[]).map((type) => (
                  <SelectItem key={type} value={type}>{EMPLOYMENT_TYPE_LABELS[type]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="joiningDate">Joining date *</Label>
            <Input id="joiningDate" type="date" value={form.joiningDate} onChange={(e) => set("joiningDate", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="workLocation">Place of work</Label>
            <Input id="workLocation" value={form.workLocation} onChange={(e) => set("workLocation", e.target.value)} maxLength={200} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="reportingManager">Reporting manager</Label>
            <TeamMemberPicker
              id="reportingManager"
              value={form.reportingManager || null}
              onChange={(id) => set("reportingManager", id ?? "")}
              excludeIds={form.teamMember ? [form.teamMember] : undefined}
              placeholder="Choose a reporting manager"
              clearable
              disabled={saving}
            />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="workingHours">Working hours</Label>
            <Input
              id="workingHours"
              value={form.workingHours}
              onChange={(e) => set("workingHours", e.target.value)}
              placeholder="e.g. Monday to Friday, 10:00 to 18:30"
              maxLength={120}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Compensation</CardTitle>
          <CardDescription>Amounts are annual, in rupees. A breakup, if given, must add up to the CTC.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="ctcAnnual">Annual CTC (₹)</Label>
              <Input id="ctcAnnual" inputMode="decimal" value={form.ctcAnnual} onChange={(e) => set("ctcAnnual", e.target.value)} placeholder="e.g. 600000" />
              {rupeesToPaise(form.ctcAnnual) ? (
                <p className="text-xs text-muted-foreground">{formatPaise(rupeesToPaise(form.ctcAnnual))} a year</p>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Breakup</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => set("breakup", [...form.breakup, { label: "", annual: "" }])}
                disabled={form.breakup.length >= 30}
              >
                <Plus className="mr-1 h-4 w-4" /> Add component
              </Button>
            </div>
            {form.breakup.length === 0 && (
              <p className="text-sm text-muted-foreground">No breakup — the letter states the annual CTC only.</p>
            )}
            {form.breakup.map((row, index) => (
              <div key={index} className="grid grid-cols-[1fr_10rem_auto] items-center gap-2">
                <Input
                  aria-label={`Component ${index + 1} name`}
                  value={row.label}
                  placeholder="e.g. Basic"
                  maxLength={80}
                  onChange={(e) => set("breakup", form.breakup.map((r, i) => (i === index ? { ...r, label: e.target.value } : r)))}
                />
                <Input
                  aria-label={`Component ${index + 1} annual amount`}
                  inputMode="decimal"
                  value={row.annual}
                  placeholder="Annual ₹"
                  onChange={(e) => set("breakup", form.breakup.map((r, i) => (i === index ? { ...r, annual: e.target.value } : r)))}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove component ${index + 1}`}
                  onClick={() => set("breakup", form.breakup.filter((_, i) => i !== index))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {form.breakup.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">Breakup total: {formatPaise(breakupTotal)}</span>
                <Button type="button" variant="link" size="sm" onClick={() => set("ctcAnnual", String(breakupTotal / 100))}>
                  Use as annual CTC
                </Button>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Terms</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="probationMonths">Probation (months)</Label>
            <Input id="probationMonths" type="number" min={0} max={24} value={form.probationMonths} onChange={(e) => set("probationMonths", e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="noticePeriodDays">Notice period (days)</Label>
            <Input id="noticePeriodDays" type="number" min={0} max={365} value={form.noticePeriodDays} onChange={(e) => set("noticePeriodDays", e.target.value)} />
          </div>
          <div className="space-y-2 md:col-span-2">
            <Label htmlFor="terms">Additional terms</Label>
            <Textarea id="terms" rows={5} value={form.terms} onChange={(e) => set("terms", e.target.value)} maxLength={10000} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Identifiers</CardTitle>
          <CardDescription>Optional. Only the last four digits of Aadhaar are recorded.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="pan">PAN</Label>
            <Input id="pan" value={form.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} maxLength={10} placeholder="ABCDE1234F" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="aadhaarLast4">Aadhaar (last 4 digits)</Label>
            <Input id="aadhaarLast4" inputMode="numeric" value={form.aadhaarLast4} onChange={(e) => set("aadhaarLast4", e.target.value.replace(/\D/g, "").slice(0, 4))} maxLength={4} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="uan">UAN</Label>
            <Input id="uan" inputMode="numeric" value={form.uan} onChange={(e) => set("uan", e.target.value.replace(/\D/g, "").slice(0, 12))} maxLength={12} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Signatory</CardTitle>
          <CardDescription>Required before the letter can be issued.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="signatoryName">Name</Label>
            <Input id="signatoryName" value={form.signatoryName} onChange={(e) => set("signatoryName", e.target.value)} maxLength={120} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="signatoryDesignation">Designation</Label>
            <Input id="signatoryDesignation" value={form.signatoryDesignation} onChange={(e) => set("signatoryDesignation", e.target.value)} maxLength={120} />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || prefilling}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
