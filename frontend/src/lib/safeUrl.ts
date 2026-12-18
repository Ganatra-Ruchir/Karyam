/**
 * Guards any user-supplied string that ends up in an `href`.
 *
 * Stored profile links and document URLs are attacker-controllable (a team
 * member edits their own social profiles), and React does not sanitise `href`.
 * A `javascript:` or `data:` URL there executes in the viewer's session, so
 * anything that is not plain http(s) is dropped rather than rendered.
 *
 * The backend validates these on write too — this is the second half of the
 * pair, and it also covers rows written before that validation existed.
 */
const SAFE_PROTOCOLS = new Set(['http:', 'https:']);

export function safeHref(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  try {
    // `window.location.origin` only matters for relative inputs; on the server
    // there is no window, so fall back to a placeholder base.
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const url = new URL(trimmed, base);
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}
