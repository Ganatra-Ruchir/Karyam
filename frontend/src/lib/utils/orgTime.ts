/**
 * Dates and times on the organisation's clock.
 *
 * Attendance and holiday days are stored as the UTC midnight of an
 * organisation-local day, and times are judged in the organisation's zone.
 * `toISOString()` and `setHours()` read the browser's zone instead, which put
 * "today" a day behind before 05:30 IST and showed arrivals against the wrong
 * wall clock.
 */

const DAY_MS = 86_400_000;

const partsIn = (date: Date, timeZone?: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(p => p.type === type)?.value ?? '00';
  return { year: get('year'), month: get('month'), day: get('day'), hour: Number(get('hour')) % 24, minute: Number(get('minute')) };
};

/** The calendar day (YYYY-MM-DD) an instant falls on in `timeZone` (the browser's when omitted). */
export function dayKeyInZone(date: Date | string, timeZone?: string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const { year, month, day } = partsIn(d, timeZone);
  return `${year}-${month}-${day}`;
}

export const todayKey = (timeZone?: string): string => dayKeyInZone(new Date(), timeZone);

/** The day a stored date-only value (UTC midnight) stands for. */
export const storedDayKey = (value: string | Date): string =>
  (typeof value === 'string' ? value : value.toISOString()).slice(0, 10);

export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY_MS).toISOString().slice(0, 10);
}

export const monthStartKey = (key: string): string => `${key.slice(0, 8)}01`;

export function monthEndKey(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Weekday (0 = Sunday) of a YYYY-MM-DD key. */
export function weekdayOfKey(key: string): number {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** Minutes since local midnight of an instant, in `timeZone`. */
export function minutesInZone(date: Date | string, timeZone?: string): number {
  const { hour, minute } = partsIn(typeof date === 'string' ? new Date(date) : date, timeZone);
  return hour * 60 + minute;
}

/** HH:mm of an instant in `timeZone`. */
export function hhmmInZone(date: Date | string, timeZone?: string): string {
  const minutes = minutesInZone(date, timeZone);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** A readable time of day, e.g. "10:05 am", in `timeZone`. */
export function formatTimeInZone(date: Date | string, timeZone?: string): string {
  return new Date(date).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone });
}

/** A readable day, e.g. "02 Dec 2026", for a YYYY-MM-DD key or stored date. */
export function formatDayKey(value: string | Date): string {
  const key = storedDayKey(value);
  return new Date(`${key}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Minutes since midnight for 'HH:mm', or null when malformed. */
export function hhmmToMinutes(value: string | undefined | null): number | null {
  const match = (value ?? '').trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/**
 * The real instant a wall-clock time ('HH:mm') on a day ('YYYY-MM-DD') stands
 * for in `timeZone`, or null when the time is malformed. Resolved twice so a
 * DST change on that day lands on the right side.
 */
export function instantAt(dayKey: string, hhmm: string, timeZone?: string): Date | null {
  const minutes = hhmmToMinutes(hhmm);
  if (minutes === null || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return null;
  const [y, m, d] = dayKey.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const offsetAt = (ms: number) => {
    const p = partsIn(new Date(ms), timeZone);
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000;
  };
  let instant = wall - offsetAt(wall);
  instant = wall - offsetAt(instant);
  return new Date(instant);
}

/** "45 min late" / "10 min early" / "On time" for `minutes` against `reference`. */
export function describeOffset(minutes: number, reference: number, later: string, earlier: string): string {
  const diff = minutes - reference;
  if (diff === 0) return 'On time';
  const abs = Math.abs(diff);
  const text = abs >= 60 ? `${Math.floor(abs / 60)}h ${abs % 60}m` : `${abs} min`;
  return `${text} ${diff > 0 ? later : earlier}`;
}
