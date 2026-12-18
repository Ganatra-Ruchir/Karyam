/**
 * The organisation's security policy, as configured under Admin → Settings →
 * Security, normalised into the values the auth code enforces.
 *
 * Read on every login and every authenticated request, so it is cached briefly;
 * `clearSecuritySettingsCache()` runs whenever the settings are saved.
 */
import AdminSettings from '../models/AdminSettings';
import { logger } from '../utils/logger';

export const PASSWORD_COMPLEXITY_LEVELS = ['low', 'medium', 'high'] as const;
export type PasswordComplexity = (typeof PASSWORD_COMPLEXITY_LEVELS)[number];

export interface SecurityPolicy {
  requireMfa: boolean;
  passwordComplexity: PasswordComplexity;
  /** Idle minutes after which a session ends. */
  sessionTimeoutMinutes: number;
  /** Consecutive failed sign-ins before the account is locked. */
  maxLoginAttempts: number;
  allowPasswordReset: boolean;
}

export const SESSION_TIMEOUT_BOUNDS = { min: 5, max: 7 * 24 * 60 } as const;
export const MAX_LOGIN_ATTEMPTS_BOUNDS = { min: 3, max: 20 } as const;
/** How long an account stays locked once it hits maxLoginAttempts. */
export const ACCOUNT_LOCK_MINUTES = 15;

export const DEFAULT_SECURITY_POLICY: SecurityPolicy = {
  requireMfa: false,
  passwordComplexity: 'medium',
  sessionTimeoutMinutes: 24 * 60,
  maxLoginAttempts: 5,
  allowPasswordReset: true,
};

/**
 * Accepts the legacy stored forms ("24h", "30m") as well as plain minutes
 * ("30" / 30), which is what the settings screen sends.
 */
export function parseSessionTimeoutMinutes(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value !== 'string') return null;
  const match = value.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minutes|h|hr|hrs|hours|d|days)?$/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = match[2] ?? 'm';
  const minutes = unit.startsWith('h') ? amount * 60 : unit.startsWith('d') ? amount * 24 * 60 : amount;
  return Math.round(minutes);
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

export function normaliseSecurityPolicy(raw: Record<string, unknown> | null | undefined): SecurityPolicy {
  const source = raw ?? {};
  const complexity = String(source.passwordComplexity ?? '').toLowerCase();
  const timeout = parseSessionTimeoutMinutes(source.sessionTimeout);
  const attempts = Number.parseInt(String(source.maxLoginAttempts ?? ''), 10);
  return {
    requireMfa: source.requireMfa === true,
    passwordComplexity: (PASSWORD_COMPLEXITY_LEVELS as readonly string[]).includes(complexity)
      ? (complexity as PasswordComplexity)
      : DEFAULT_SECURITY_POLICY.passwordComplexity,
    sessionTimeoutMinutes: timeout
      ? clamp(timeout, SESSION_TIMEOUT_BOUNDS.min, SESSION_TIMEOUT_BOUNDS.max)
      : DEFAULT_SECURITY_POLICY.sessionTimeoutMinutes,
    maxLoginAttempts: Number.isFinite(attempts)
      ? clamp(attempts, MAX_LOGIN_ATTEMPTS_BOUNDS.min, MAX_LOGIN_ATTEMPTS_BOUNDS.max)
      : DEFAULT_SECURITY_POLICY.maxLoginAttempts,
    allowPasswordReset: source.allowPasswordReset !== false,
  };
}

const CACHE_MS = 30_000;
let cached: { value: SecurityPolicy; readAt: number } | null = null;

export async function getSecurityPolicy(): Promise<SecurityPolicy> {
  if (cached && Date.now() - cached.readAt < CACHE_MS) return cached.value;
  let value = DEFAULT_SECURITY_POLICY;
  try {
    const settings = await AdminSettings.findOne().select('security').lean();
    value = normaliseSecurityPolicy(settings?.security as unknown as Record<string, unknown>);
  } catch (error) {
    logger.warn(`Could not read security settings, using defaults: ${(error as Error)?.message}`);
  }
  cached = { value, readAt: Date.now() };
  return value;
}

export const clearSecuritySettingsCache = (): void => {
  cached = null;
};

export async function resolveSessionIdleTimeoutMs(): Promise<number> {
  const policy = await getSecurityPolicy();
  return policy.sessionTimeoutMinutes * 60 * 1000;
}

/* ------------------------------------------------------------------ *
 * Password complexity
 * ------------------------------------------------------------------ */

export function describePasswordPolicy(level: PasswordComplexity): string {
  switch (level) {
    case 'high':
      return 'at least 12 characters with upper- and lower-case letters, a number and a symbol';
    case 'medium':
      return 'at least 8 characters with both letters and numbers';
    default:
      return 'at least 8 characters';
  }
}

/** Returns an error message, or null when the password satisfies the policy. */
export function checkPasswordAgainstPolicy(password: unknown, level: PasswordComplexity): string | null {
  if (typeof password !== 'string') return 'Password is required';
  if (password.length > 128) return 'Password must be at most 128 characters';
  const minLength = level === 'high' ? 12 : 8;
  let ok = password.length >= minLength;
  if (ok && level !== 'low') ok = /[A-Za-z]/.test(password) && /\d/.test(password);
  if (ok && level === 'high') ok = /[a-z]/.test(password) && /[A-Z]/.test(password) && /[^A-Za-z0-9]/.test(password);
  return ok ? null : `Password must be ${describePasswordPolicy(level)}`;
}

export async function validatePasswordStrength(password: unknown): Promise<string | null> {
  const policy = await getSecurityPolicy();
  return checkPasswordAgainstPolicy(password, policy.passwordComplexity);
}

/** What a password form needs to tell the user before they submit. */
export async function publicPasswordPolicy(): Promise<{
  level: PasswordComplexity;
  minLength: number;
  description: string;
  allowPasswordReset: boolean;
}> {
  const policy = await getSecurityPolicy();
  return {
    level: policy.passwordComplexity,
    minLength: policy.passwordComplexity === 'high' ? 12 : 8,
    description: `Use ${describePasswordPolicy(policy.passwordComplexity)}.`,
    // A reset link that can never arrive is worse than no link at all.
    allowPasswordReset: policy.allowPasswordReset && isEmailDeliveryConfigured(),
  };
}

/* ------------------------------------------------------------------ *
 * Admin input
 * ------------------------------------------------------------------ */

/**
 * Reset links go out by email, so offering the reset without a mail account
 * would promise something that never arrives.
 */
export const isEmailDeliveryConfigured = (): boolean =>
  !!(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());

/** Settings as the admin screen edits them (numbers as strings, as stored). */
export function securitySettingsForAdmin(policy: SecurityPolicy) {
  return {
    requireMfa: policy.requireMfa,
    passwordComplexity: policy.passwordComplexity,
    sessionTimeout: String(policy.sessionTimeoutMinutes),
    maxLoginAttempts: String(policy.maxLoginAttempts),
    allowPasswordReset: policy.allowPasswordReset,
    limits: {
      sessionTimeoutMinutes: SESSION_TIMEOUT_BOUNDS,
      maxLoginAttempts: MAX_LOGIN_ATTEMPTS_BOUNDS,
      accountLockMinutes: ACCOUNT_LOCK_MINUTES,
    },
    passwordComplexityOptions: PASSWORD_COMPLEXITY_LEVELS.map((value) => ({
      value,
      description: describePasswordPolicy(value),
    })),
    emailDeliveryConfigured: isEmailDeliveryConfigured(),
  };
}

/**
 * Validate an admin's security-settings update into dotted `$set` paths.
 * Out-of-range values are refused rather than silently clamped, so what the
 * administrator sees saved is what is enforced.
 */
export function parseSecuritySettingsUpdate(
  body: Record<string, unknown>,
): { ok: true; set: Record<string, unknown> } | { ok: false; message: string } {
  const set: Record<string, unknown> = {};
  const { requireMfa, passwordComplexity, sessionTimeout, maxLoginAttempts, allowPasswordReset } = body;

  if (requireMfa !== undefined) {
    if (typeof requireMfa !== 'boolean') return { ok: false, message: 'requireMfa must be true or false' };
    // Authenticator-app codes need no mail server; anyone not yet enrolled is
    // taken through enrolment at their next sign-in.
    set['security.requireMfa'] = requireMfa;
  }
  if (passwordComplexity !== undefined) {
    if (!(PASSWORD_COMPLEXITY_LEVELS as readonly string[]).includes(String(passwordComplexity))) {
      return { ok: false, message: `passwordComplexity must be one of: ${PASSWORD_COMPLEXITY_LEVELS.join(', ')}` };
    }
    set['security.passwordComplexity'] = passwordComplexity;
  }
  if (sessionTimeout !== undefined) {
    const minutes = parseSessionTimeoutMinutes(sessionTimeout);
    if (minutes === null || minutes < SESSION_TIMEOUT_BOUNDS.min || minutes > SESSION_TIMEOUT_BOUNDS.max) {
      return { ok: false, message: `Session timeout must be between ${SESSION_TIMEOUT_BOUNDS.min} and ${SESSION_TIMEOUT_BOUNDS.max} minutes` };
    }
    set['security.sessionTimeout'] = String(minutes);
  }
  if (maxLoginAttempts !== undefined) {
    const attempts = Number(maxLoginAttempts);
    if (!Number.isInteger(attempts) || attempts < MAX_LOGIN_ATTEMPTS_BOUNDS.min || attempts > MAX_LOGIN_ATTEMPTS_BOUNDS.max) {
      return { ok: false, message: `Max login attempts must be a whole number between ${MAX_LOGIN_ATTEMPTS_BOUNDS.min} and ${MAX_LOGIN_ATTEMPTS_BOUNDS.max}` };
    }
    set['security.maxLoginAttempts'] = String(attempts);
  }
  if (allowPasswordReset !== undefined) {
    if (typeof allowPasswordReset !== 'boolean') return { ok: false, message: 'allowPasswordReset must be true or false' };
    set['security.allowPasswordReset'] = allowPasswordReset;
  }
  if (Object.keys(set).length === 0) return { ok: false, message: 'No security settings provided' };
  return { ok: true, set };
}

/* ------------------------------------------------------------------ *
 * Organisation identity (for outgoing account emails)
 * ------------------------------------------------------------------ */

export async function getOrgIdentity(): Promise<{ companyName: string; supportEmail: string }> {
  try {
    const settings = await AdminSettings.findOne().select('general.companyName general.supportEmail').lean();
    // The old schema seeded placeholders; never put them in front of a user.
    const companyName = settings?.general?.companyName?.trim();
    const supportEmail = settings?.general?.supportEmail?.trim();
    return {
      companyName: companyName && companyName !== 'Your Company' ? companyName : 'Karyam',
      supportEmail: supportEmail && supportEmail !== 'support@company.com' ? supportEmail : '',
    };
  } catch {
    return { companyName: 'Karyam', supportEmail: '' };
  }
}
