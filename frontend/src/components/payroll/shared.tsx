"use client";

import React from 'react';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { StatusBadge } from '@/components/ui/status-badge';
import type { PayrollRunStatus, Payslip, UserRef } from '@/lib/api/payrollAPI';

export const MIN_REASON = 10;

const RUN_STATUS_LABEL: Record<PayrollRunStatus, string> = {
  draft: 'Draft',
  computed: 'Awaiting approval',
  approved: 'Approved',
  paid: 'Paid',
  locked: 'Locked',
  cancelled: 'Cancelled',
};

export function RunStatusBadge({ status }: { status: PayrollRunStatus }) {
  return (
    <StatusBadge
      status={status}
      tone={status === 'computed' ? 'warning' : status === 'locked' ? 'neutral' : status === 'approved' ? 'primary' : undefined}
      label={RUN_STATUS_LABEL[status] ?? status}
    />
  );
}

const RELEASE_LABEL: Record<Payslip['releaseStatus'], string> = {
  unreleased: 'Not released',
  pending: 'Release pending',
  approved: 'Released',
  rejected: 'Release rejected',
  sent: 'Sent',
};

export function ReleaseBadge({ status }: { status: Payslip['releaseStatus'] }) {
  return (
    <StatusBadge
      size="sm"
      status={status}
      tone={status === 'unreleased' ? 'neutral' : undefined}
      label={RELEASE_LABEL[status] ?? status}
    />
  );
}

/** Mandatory reason input with a live character count, for forms that carry other fields too. */
export function ReasonField({
  id,
  value,
  onChange,
  label = 'Reason',
  min = MIN_REASON,
  disabled,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  label?: string;
  min?: number;
  disabled?: boolean;
  placeholder?: string;
}) {
  const length = value.trim().length;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label} <span className="text-destructive">*</span></Label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        maxLength={1000}
        disabled={disabled}
        placeholder={placeholder}
        aria-describedby={`${id}-count`}
      />
      <p id={`${id}-count`} className={`text-xs ${length >= min ? 'text-muted-foreground' : 'text-destructive'}`}>
        {length}/{min} characters minimum
      </p>
    </div>
  );
}

export const reasonOk = (value: string, min = MIN_REASON) => value.trim().length >= min;

export const userName = (ref: UserRef | string | undefined | null): string =>
  ref && typeof ref === 'object' ? ref.name || ref.email || '' : '';

export function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold text-foreground">{value}</p>
      {hint && <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>}
    </div>
  );
}

/** Rupee text input that holds rupees as a string; converted to paise on submit. */
export const parseRupees = (value: string): number | null => {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
