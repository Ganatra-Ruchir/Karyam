"use client";

import React, { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Loader2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { describeRequestError } from "@/lib/api/requestError";
import { todayInputValue } from "@/lib/format";
import {
  AGREEMENT_STATUSES,
  AgreementTeamMemberOption,
  RENEWAL_STATUSES,
  ServiceAgreementData,
  serviceAgreementAPI,
} from "@/lib/api/serviceAgreementAPI";

const SELECT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground shadow-sm focus:outline-none focus:ring-1 focus:ring-ring";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const ordinal = (day: number): string => {
  const rem100 = day % 100;
  if (rem100 >= 11 && rem100 <= 13) return `${day}th`;
  return `${day}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[day % 10] ?? "th"}`;
};

/** Day/month/year words for the template, from a YYYY-MM-DD signing date. */
const signingParts = (isoDate: string) => {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return null;
  const month = MONTH_NAMES[m - 1];
  if (!month) return null;
  return { agreementDay: ordinal(d), agreementMonth: month, agreementYear: String(y) };
};

const ageFrom = (dob?: string): string => {
  if (!dob) return "";
  const birth = new Date(dob);
  if (Number.isNaN(birth.getTime())) return "";
  const now = new Date();
  let age = now.getFullYear() - birth.getFullYear();
  const beforeBirthday = now.getMonth() < birth.getMonth()
    || (now.getMonth() === birth.getMonth() && now.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  return age > 0 ? String(age) : "";
};

export const emptyAgreement = (): ServiceAgreementData => {
  const agreementDate = todayInputValue();
  return {
    ...(signingParts(agreementDate) ?? { agreementDay: "", agreementMonth: "", agreementYear: "" }),
    teamMember: "",
    teamMemberName: "",
    parentName: "",
    teamMemberAge: "",
    teamMemberAddress: "",
    designation: "",
    salary: 0,
    agreementDate,
    startDate: "",
    endDate: "",
    status: "draft",
    renewalStatus: "not_due",
  };
};

type TextField = {
  key: keyof ServiceAgreementData;
  label: string;
  type?: "text" | "number" | "date";
  required?: boolean;
  hint?: string;
};

const DETAIL_FIELDS: TextField[] = [
  { key: "teamMemberName", label: "Team member full name", required: true },
  { key: "parentName", label: "Parent's name", required: true },
  { key: "teamMemberAge", label: "Age", required: true },
  { key: "designation", label: "Designation", required: true },
  { key: "teamMemberAddress", label: "Address", required: true },
  { key: "salary", label: "Monthly salary (INR)", type: "number", required: true },
];

const DATE_FIELDS: TextField[] = [
  { key: "agreementDate", label: "Date of signing", type: "date", required: true },
  { key: "agreementDay", label: "Day as written (e.g. 25th)", required: true },
  { key: "agreementMonth", label: "Month as written (e.g. April)", required: true },
  { key: "agreementYear", label: "Year as written (e.g. 2026)", required: true },
  { key: "startDate", label: "Term starts", type: "date" },
  { key: "endDate", label: "Term ends", type: "date", hint: "Used for expiry and renewal reminders" },
];

export default function AgreementForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: ServiceAgreementData;
  submitLabel: string;
  onSubmit: (data: ServiceAgreementData) => Promise<void>;
  onCancel: () => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState<ServiceAgreementData>(initial);
  const [members, setMembers] = useState<AgreementTeamMemberOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setForm(initial), [initial]);

  useEffect(() => {
    serviceAgreementAPI.teamMemberOptions()
      .then(setMembers)
      .catch((err) => toast({
        title: describeRequestError(err, "Team members could not be loaded"),
        variant: "destructive",
      }));
  }, [toast]);

  const set = (key: keyof ServiceAgreementData, value: string | number) =>
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "agreementDate" && typeof value === "string") Object.assign(next, signingParts(value) ?? {});
      return next;
    });

  /** Linking a team member fills what the record already knows; every field stays editable. */
  const chooseMember = (id: string) => {
    const member = members.find((m) => m._id === id);
    setForm((prev) => ({
      ...prev,
      teamMember: id,
      ...(member ? {
        teamMemberName: member.name || prev.teamMemberName,
        designation: member.position || prev.designation,
        teamMemberAddress: member.address || prev.teamMemberAddress,
        teamMemberAge: ageFrom(member.dateOfBirth) || prev.teamMemberAge,
      } : {}),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setError(null);
    if (!(Number(form.salary) >= 0)) {
      setError("Salary must be a number of at least 0.");
      return;
    }
    if (form.startDate && form.endDate && form.endDate < form.startDate) {
      setError("The term cannot end before it starts.");
      return;
    }
    setSaving(true);
    try {
      await onSubmit({ ...form, salary: Number(form.salary) });
    } catch (err) {
      setError(describeRequestError(err, "The agreement could not be saved"));
    } finally {
      setSaving(false);
    }
  };

  const renderField = ({ key, label, type, required, hint }: TextField) => (
    <div key={key} className="space-y-1.5">
      <Label htmlFor={`agreement-${key}`} className="text-xs font-medium">
        {label}{required && <span className="text-destructive ml-0.5">*</span>}
      </Label>
      <Input
        id={`agreement-${key}`}
        type={type ?? "text"}
        min={type === "number" ? 0 : undefined}
        step={type === "number" ? "0.01" : undefined}
        value={(form[key] as string | number | undefined) ?? ""}
        onChange={(e) => set(key, type === "number" ? e.target.value === "" ? "" : Number(e.target.value) : e.target.value)}
        required={required}
        className="h-9 text-sm"
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="space-y-1.5">
        <Label htmlFor="agreement-teamMember" className="text-xs font-medium">Team member record</Label>
        <select
          id="agreement-teamMember"
          value={form.teamMember ?? ""}
          onChange={(e) => chooseMember(e.target.value)}
          className={SELECT_CLASS}
        >
          <option value="">Not linked</option>
          {members.map((m) => (
            <option key={m._id} value={m._id}>
              {m.name}{m.teamMemberId ? ` (${m.teamMemberId})` : ""}
            </option>
          ))}
        </select>
        <p className="text-xs text-muted-foreground">
          A linked team member can see and download their own agreement. Choosing one fills in their details.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{DETAIL_FIELDS.map(renderField)}</div>

      <Separator />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">{DATE_FIELDS.map(renderField)}</div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label htmlFor="agreement-status" className="text-xs font-medium">Status</Label>
          <select id="agreement-status" value={form.status ?? "draft"} onChange={(e) => set("status", e.target.value)} className={SELECT_CLASS}>
            {AGREEMENT_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="agreement-renewal" className="text-xs font-medium">Renewal</Label>
          <select id="agreement-renewal" value={form.renewalStatus ?? "not_due"} onChange={(e) => set("renewalStatus", e.target.value)} className={SELECT_CLASS}>
            {RENEWAL_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </div>
      </div>

      {error && <p className="text-sm text-error" role="alert">{error}</p>}

      <Separator />

      <div className="flex justify-end gap-3">
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
