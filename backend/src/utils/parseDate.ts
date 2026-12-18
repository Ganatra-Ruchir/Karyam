/**
 * Safe date parser. `new Date('garbage')` silently returns Invalid Date and
 * silently breaks Mongo queries (matches everything or nothing). Use this helper
 * at the boundary instead.
 */
export function parseDate(input: unknown): Date | null {
  if (input instanceof Date) return isNaN(input.getTime()) ? null : input;
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const d = new Date(input as any);
  return isNaN(d.getTime()) ? null : d;
}

/** Like parseDate but throws so callers can use it inside try/catch boundaries. */
export function requireDate(input: unknown, name = 'date'): Date {
  const d = parseDate(input);
  if (!d) throw new Error(`Invalid ${name}`);
  return d;
}
