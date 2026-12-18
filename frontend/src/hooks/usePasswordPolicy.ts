"use client";

import { useEffect, useState } from "react";
import authAPI, { type PasswordPolicy } from "@/lib/api/authAPI";

/**
 * The organisation's password rule, as the server enforces it. Forms show the
 * description and pre-check with `passwordProblem`; the server remains the
 * judge, so a failed load only loses the hint, never the check.
 */
export function usePasswordPolicy(): PasswordPolicy | null {
  const [policy, setPolicy] = useState<PasswordPolicy | null>(null);

  useEffect(() => {
    let cancelled = false;
    authAPI
      .getPasswordPolicy()
      .then((data) => {
        if (!cancelled) setPolicy(data);
      })
      .catch(() => {
        // Hint unavailable; the server still validates on submit.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return policy;
}

/** Mirror of the server rule, for instant feedback. Null when it passes. */
export function passwordProblem(password: string, policy: PasswordPolicy | null): string | null {
  const level = policy?.level ?? "low";
  const minLength = policy?.minLength ?? 8;
  if (password.length < minLength) return `Use at least ${minLength} characters.`;
  if (level !== "low" && !(/[A-Za-z]/.test(password) && /\d/.test(password))) {
    return "Use both letters and numbers.";
  }
  if (level === "high" && !(/[a-z]/.test(password) && /[A-Z]/.test(password) && /[^A-Za-z0-9]/.test(password))) {
    return "Use upper- and lower-case letters, a number and a symbol.";
  }
  return null;
}
