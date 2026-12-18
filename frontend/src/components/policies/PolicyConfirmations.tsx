"use client";

import React from 'react';

/**
 * The three confirmations a reader must tick individually before a policy can be
 * acknowledged. The keys match the backend field names exactly — the server
 * requires all three by name and 400s naming the ones that are missing.
 *
 * Shared because three surfaces collect them (the full acknowledge page and the
 * two onboarding/compliance modals) and the wording is what is being attested
 * to; it must not drift between them.
 */
export const POLICY_CONFIRMATIONS = [
  { key: 'hasRead', label: 'I have read this policy.' },
  { key: 'hasUnderstood', label: 'I understand this policy.' },
  { key: 'agreesToFollow', label: 'I agree to follow this policy.' },
] as const;

export type PolicyConfirmationKey = (typeof POLICY_CONFIRMATIONS)[number]['key'];

export type PolicyConfirmationState = Record<PolicyConfirmationKey, boolean>;

export const emptyPolicyConfirmations = (): PolicyConfirmationState => ({
  hasRead: false,
  hasUnderstood: false,
  agreesToFollow: false,
});

export const allPolicyConfirmationsGiven = (state: PolicyConfirmationState): boolean =>
  POLICY_CONFIRMATIONS.every(({ key }) => state[key]);

interface PolicyConfirmationsProps {
  value: PolicyConfirmationState;
  onChange: (next: PolicyConfirmationState) => void;
  /** Prefix for the checkbox ids, so several instances can coexist on a page. */
  idPrefix?: string;
  disabled?: boolean;
}

export default function PolicyConfirmations({
  value,
  onChange,
  idPrefix = 'policy-confirm',
  disabled = false,
}: PolicyConfirmationsProps) {
  return (
    <div className="space-y-2">
      {POLICY_CONFIRMATIONS.map(({ key, label }) => {
        const id = `${idPrefix}-${key}`;
        return (
          <div key={key} className="flex items-start gap-3 rounded-lg border border-border bg-card p-4">
            <input
              type="checkbox"
              id={id}
              checked={value[key]}
              disabled={disabled}
              onChange={(e) => onChange({ ...value, [key]: e.target.checked })}
              className="mt-0.5 h-5 w-5 cursor-pointer"
            />
            <label htmlFor={id} className="cursor-pointer text-sm">
              {label}
            </label>
          </div>
        );
      })}
      <p className="px-1 text-xs text-muted-foreground">
        Failure to comply with this policy may result in disciplinary action.
      </p>
    </div>
  );
}
