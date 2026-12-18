/**
 * Official-email enforcement for account creation.
 *
 * Which domains count as official is configuration, not code: `ALLOWED_EMAIL_DOMAINS`
 * is a comma-separated list (with or without a leading `@`). There is no built-in
 * default — a domain baked into the code is wrong for every other deployment.
 *
 * - Set: accounts created by an administrator and self-service signups must use
 *   one of these domains.
 * - Unset: administrators may create accounts on any domain, and self-service
 *   signup is closed (an open public queue is a spam target).
 *
 * Matching is exact, never a suffix test: `endsWith('.elixir.org')` would admit
 * `evil-elixir.org`, and substring domain checks are how the CORS allowlist was
 * bypassed here before.
 */

const normalizeDomain = (value: string): string => value.trim().toLowerCase().replace(/^@/, '');

/** The configured allowlist; empty when ALLOWED_EMAIL_DOMAINS is unset. */
export const allowedEmailDomains = (): string[] =>
  process.env.ALLOWED_EMAIL_DOMAINS
    ?.split(',')
    .map(normalizeDomain)
    .filter(Boolean) ?? [];

/** Self-service signup is open only to configured domains. */
export const signupEmailDomainsConfigured = (): boolean => allowedEmailDomains().length > 0;

/**
 * True when `email` is a well-formed address on an allowed domain (any domain
 * when no allowlist is configured).
 */
export const isAllowedEmailDomain = (email: unknown): boolean => {
  if (typeof email !== 'string') return false;
  const parts = email.trim().toLowerCase().split('@');
  // Exactly one '@', and neither side empty. Also rejects the bare-IP form
  // (`user@[10.0.0.1]`) that the User model's regex otherwise accepts.
  if (parts.length !== 2 || !parts[0] || !parts[1] || parts[1].startsWith('[')) return false;
  const allowed = allowedEmailDomains();
  return allowed.length === 0 || allowed.includes(parts[1]);
};

/** Message naming the permitted domains, for a 400 response. */
export const allowedEmailDomainsMessage = (): string => {
  const allowed = allowedEmailDomains();
  return allowed.length
    ? `Email must be an official address on: ${allowed.map(d => `@${d}`).join(', ')}`
    : 'Enter a valid email address';
};
