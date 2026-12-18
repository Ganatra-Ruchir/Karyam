/**
 * Money, number and date formatting for the whole frontend.
 *
 * Everything renders in en-IN (₹, lakh/crore grouping, "02 Dec 2026") and, for
 * dates and times, in the organisation's time zone rather than the viewer's
 * browser zone — a manager travelling abroad still sees office days. The zone
 * defaults to Asia/Kolkata; call `setOrgTimeZone()` once the organisation's
 * setting is known.
 *
 * Calendar-date strings ("2026-12-02", what <input type="date"> and most date
 * fields hold) are treated as dates, never as UTC midnight instants, so they
 * cannot slip a day in any zone.
 *
 * @example
 * formatINR(4500000)                    // "₹45,00,000"
 * formatINR(1234.5)                     // "₹1,234.50"
 * formatINR(250000, { compact: true })  // "₹2.5L"
 * formatINR(12345, { fromPaise: true }) // "₹123.45"
 * formatNumberIN(1234567)               // "12,34,567"
 * formatDate(leave.startDate)           // "02 Dec 2026"
 * formatDateTime(log.createdAt)         // "02 Dec 2026, 3:45 pm"
 * formatTime(record.checkIn)            // "9:58 am"
 * formatRelative(n.createdAt)           // "5 minutes ago"
 * todayInputValue()                     // "2026-12-02" in the org zone: <input type="date"> default/min/max
 * toDateInputValue(task.dueDate)        // "2026-12-09"
 * zonedInputToDate("2026-12-02", "09:30") // the instant 09:30 IST, to send as ISO
 */

export const DEFAULT_TIME_ZONE = 'Asia/Kolkata';
export const LOCALE = 'en-IN';
const EMPTY = '—';

let orgTimeZone = DEFAULT_TIME_ZONE;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

const isValidTimeZone = (timeZone: string): boolean => {
  try {
    new Intl.DateTimeFormat(LOCALE, { timeZone });
    return true;
  } catch {
    return false;
  }
};

/** Set the organisation's IANA time zone (e.g. from settings). Invalid zones fall back to the default. */
export function setOrgTimeZone(timeZone: string | null | undefined): void {
  const next = timeZone && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
  if (next === orgTimeZone) return;
  orgTimeZone = next;
  formatterCache.clear();
}

export const getOrgTimeZone = (): string => orgTimeZone;

export type DateInput = Date | string | number | null | undefined;

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar date ("YYYY-MM-DD") as a UTC-midnight Date, formatted in UTC so it never shifts. */
const dateOnly = (input: DateInput): Date | null => {
  if (typeof input !== 'string') return null;
  const m = input.trim().match(DATE_ONLY);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
};

const toDate = (input: DateInput): Date | null => {
  if (input === null || input === undefined || input === '') return null;
  const d = input instanceof Date ? input : new Date(input);
  return Number.isNaN(d.getTime()) ? null : d;
};

const dateFormatter = (options: Intl.DateTimeFormatOptions, timeZone: string): Intl.DateTimeFormat => {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  let f = formatterCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(LOCALE, { ...options, timeZone });
    formatterCache.set(key, f);
  }
  return f;
};

/** Formats a calendar-date string in UTC and an instant in the org zone. */
const formatIn = (input: DateInput, options: Intl.DateTimeFormatOptions, timeZone?: string): string => {
  const calendar = dateOnly(input);
  if (calendar) return dateFormatter(options, 'UTC').format(calendar);
  const d = toDate(input);
  return d ? dateFormatter(options, timeZone ?? orgTimeZone).format(d) : EMPTY;
};

/* -------------------------------------------------------------------------- */
/* Money and numbers                                                          */
/* -------------------------------------------------------------------------- */

export interface FormatINROptions {
  /** Fraction digits. Default: 0 for whole amounts, otherwise 2. */
  decimals?: number;
  /** "₹2.5L", "₹1.2Cr". */
  compact?: boolean;
  /** The amount is in integer paise (new money fields store paise). */
  fromPaise?: boolean;
  /** Text for null/undefined/NaN. Default "—". */
  empty?: string;
}

/** Indian rupees: `formatINR(4500000)` → "₹45,00,000". */
export function formatINR(amount: number | string | null | undefined, options: FormatINROptions = {}): string {
  const { decimals, compact = false, fromPaise = false, empty = EMPTY } = options;
  if (amount === null || amount === undefined || amount === '') return empty;
  let value = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(value)) return empty;
  if (fromPaise) value = value / 100;

  if (compact) {
    return new Intl.NumberFormat(LOCALE, {
      style: 'currency',
      currency: 'INR',
      notation: 'compact',
      maximumFractionDigits: decimals ?? 1,
    }).format(value);
  }

  const digits = decimals ?? (Number.isInteger(value) ? 0 : 2);
  return new Intl.NumberFormat(LOCALE, {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export interface FormatNumberOptions {
  /** Exact fraction digits. */
  decimals?: number;
  /** Upper bound on fraction digits when `decimals` is not set. Default 2. */
  maximumFractionDigits?: number;
  compact?: boolean;
  empty?: string;
}

/** Indian digit grouping: `formatNumberIN(1234567)` → "12,34,567". */
export function formatNumberIN(value: number | string | null | undefined, options: FormatNumberOptions = {}): string {
  const { decimals, maximumFractionDigits = 2, compact = false, empty = EMPTY } = options;
  if (value === null || value === undefined || value === '') return empty;
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n)) return empty;
  return new Intl.NumberFormat(LOCALE, {
    notation: compact ? 'compact' : 'standard',
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: decimals ?? maximumFractionDigits,
  }).format(n);
}

/**
 * A percentage. Pass the percentage itself (`formatPercent(42.5)` → "42.5%");
 * use `{ fraction: true }` for a 0–1 ratio.
 */
export function formatPercent(
  value: number | null | undefined,
  options: { decimals?: number; fraction?: boolean; empty?: string } = {}
): string {
  const { decimals = 1, fraction = false, empty = EMPTY } = options;
  if (value === null || value === undefined || !Number.isFinite(value)) return empty;
  return `${formatNumberIN(fraction ? value * 100 : value, { maximumFractionDigits: decimals })}%`;
}

/* -------------------------------------------------------------------------- */
/* Dates and times                                                            */
/* -------------------------------------------------------------------------- */

const DATE_STYLES = {
  /** "02 Dec 2026" */
  medium: { day: '2-digit', month: 'short', year: 'numeric' },
  /** "02/12/2026" */
  short: { day: '2-digit', month: '2-digit', year: 'numeric' },
  /** "2 December 2026" */
  long: { day: 'numeric', month: 'long', year: 'numeric' },
  /** "Wed, 02 Dec 2026" */
  weekday: { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' },
  /** "02 Dec" */
  dayMonth: { day: '2-digit', month: 'short' },
  /** "Dec 2026" */
  monthYear: { month: 'short', year: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateStyle = keyof typeof DATE_STYLES;

const TIME_OPTIONS: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit', hour12: true };

/** `formatDate(value)` → "02 Dec 2026". Returns "—" for empty or invalid input. */
export function formatDate(input: DateInput, style: DateStyle = 'medium', timeZone?: string): string {
  return formatIn(input, DATE_STYLES[style], timeZone);
}

/** `formatTime(value)` → "9:58 am", in the org zone. */
export function formatTime(input: DateInput, timeZone?: string): string {
  if (dateOnly(input)) return EMPTY;
  return formatIn(input, TIME_OPTIONS, timeZone);
}

/** `formatDateTime(value)` → "02 Dec 2026, 9:58 am", in the org zone. */
export function formatDateTime(input: DateInput, style: DateStyle = 'medium', timeZone?: string): string {
  if (dateOnly(input)) return formatDate(input, style);
  const d = toDate(input);
  if (!d) return EMPTY;
  return `${formatIn(d, DATE_STYLES[style], timeZone)}, ${formatIn(d, TIME_OPTIONS, timeZone)}`;
}

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['day', 7],
];

/** "just now", "5 minutes ago", "in 2 hours", "yesterday"; the date after a week. */
export function formatRelative(input: DateInput, now: Date = new Date()): string {
  const d = toDate(input);
  if (!d) return EMPTY;
  let delta = (d.getTime() - now.getTime()) / 1000;
  if (Math.abs(delta) < 45) return 'just now';
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto', style: 'long' });
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(delta) < size) return rtf.format(Math.round(delta), unit);
    delta /= size;
  }
  return formatDate(d);
}

/* -------------------------------------------------------------------------- */
/* <input type="date"> / <input type="time"> values                           */
/* -------------------------------------------------------------------------- */

const pad = (n: number) => String(n).padStart(2, '0');

/** Wall-clock parts of an instant in a zone. */
const zonedParts = (d: Date, timeZone: string) => {
  const parts = dateFormatter(
    { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' },
    timeZone
  ).formatToParts(d);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === type)?.value ?? 0);
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
};

/**
 * "YYYY-MM-DD" for an instant in the org zone — the value for an
 * `<input type="date">`. Never use `toISOString().split('T')[0]`: that is the
 * UTC date, which is yesterday in India until 05:30.
 */
export function toDateInputValue(input: DateInput, timeZone?: string): string {
  if (dateOnly(input)) return (input as string).trim();
  const d = toDate(input);
  if (!d) return '';
  const p = zonedParts(d, timeZone ?? orgTimeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Today's date in the org zone as "YYYY-MM-DD". */
export function todayInputValue(timeZone?: string): string {
  return toDateInputValue(new Date(), timeZone);
}

/** "HH:mm" (24h) for an instant in the org zone — the value for an `<input type="time">`. */
export function toTimeInputValue(input: DateInput, timeZone?: string): string {
  if (dateOnly(input)) return '';
  const d = toDate(input);
  if (!d) return '';
  const p = zonedParts(d, timeZone ?? orgTimeZone);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * The instant a date and time typed in the org zone refer to. Send
 * `.toISOString()` of the result to the API instead of a zone-less string.
 *
 * @example zonedInputToDate("2026-12-02", "09:30")?.toISOString() // "2026-12-02T04:00:00.000Z" for Asia/Kolkata
 */
export function zonedInputToDate(date: string, time = '00:00', timeZone?: string): Date | null {
  const m = date.trim().match(DATE_ONLY);
  const t = time.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m || !t) return null;
  const zone = timeZone ?? orgTimeZone;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]), Number(t[3] ?? 0));
  const offsetAt = (instant: number) => {
    const p = zonedParts(new Date(instant), zone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - instant;
  };
  // A second pass settles the offset across a DST change.
  let instant = wall - offsetAt(wall);
  instant = wall - offsetAt(instant);
  return new Date(instant);
}

/** Whole calendar days from `start` to `end`, inclusive ("2026-12-01".."2026-12-03" → 3). */
export function daysInclusive(start: DateInput, end: DateInput): number {
  const a = dateOnly(toDateInputValue(start));
  const b = dateOnly(toDateInputValue(end));
  if (!a || !b) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}
