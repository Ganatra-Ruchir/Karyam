/**
 * Helpers for putting user text somewhere it could be interpreted.
 */

/** Escape every RegExp metacharacter so the input matches literally. */
export function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A case-insensitive "contains" regex for a search box, or null for empty input.
 * Escaped (no ReDoS / regex injection, "C++" doesn't 500) and length-capped.
 */
export function searchRegex(input: unknown, maxLength = 100): RegExp | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().slice(0, maxLength);
  if (!trimmed) return null;
  return new RegExp(escapeRegex(trimmed), 'i');
}

/**
 * One CSV cell, RFC 4180 quoted, with spreadsheet formula injection neutralised:
 * a cell starting with = + - @ (or tab / CR) is prefixed with an apostrophe so
 * Excel/Sheets show it as text instead of evaluating it.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Rows → CSV text. `columns` maps header label → accessor. */
export function toCsv<T>(rows: readonly T[], columns: ReadonlyArray<[string, (row: T) => unknown]>): string {
  const header = columns.map(([label]) => csvCell(label)).join(',');
  const body = rows.map((row) => columns.map(([, get]) => csvCell(get(row))).join(','));
  return [header, ...body].join('\r\n');
}
