/**
 * Calendar days as 'YYYY-MM-DD', read on the viewer's own clock.
 *
 * `toISOString()` reads the UTC day, which before 05:30 IST is still
 * yesterday — the wrong default for a date input.
 */
const pad = (n: number) => String(n).padStart(2, '0');

export const localDayKey = (date: Date = new Date()): string =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const addDaysKey = (key: string, days: number): string => {
  const [y, m, d] = key.split('-').map(Number);
  return localDayKey(new Date(y, m - 1, d + days));
};

/** A date-only value from the server (UTC midnight) as 'dd Mon yyyy'. */
export const formatDayOnly = (value?: string | Date | null): string => {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
