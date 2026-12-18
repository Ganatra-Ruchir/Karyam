/**
 * Calendar-day helpers for leave screens.
 *
 * Leave, holiday and attendance dates are calendar days stored at UTC
 * midnight. Formatting them in the viewer's zone moves them a day in any zone
 * west of UTC, and `toISOString()` on a local date names yesterday before
 * 05:30 IST — so days are built from local parts and read back in UTC.
 */

/** 'YYYY-MM-DD' for a local Date — what `<input type="date">` holds. */
export const toDateInput = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Today on the viewer's calendar, as 'YYYY-MM-DD'. */
export const todayInput = (): string => toDateInput(new Date());

/** The 'YYYY-MM-DD' of a stored calendar day. */
export const dayKey = (value: string | Date): string => new Date(value).toISOString().slice(0, 10);

/** A stored calendar day for people: "05 Dec 2026". */
export const formatDay = (value: string | Date | undefined | null): string =>
  value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';

/** A stored calendar day with its weekday: "Fri, 05 Dec". */
export const formatDayShort = (value: string | Date): string =>
  new Date(value).toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', timeZone: 'UTC' });

/** One CSV cell, quoted, with spreadsheet formula triggers neutralised. */
export const csvCell = (value: unknown): string => {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};
