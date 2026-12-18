/**
 * Organisation working hours — the single source for check-in/check-out,
 * day-type and punctuality decisions.
 *
 * ## Time zone
 *
 * Every rule here is about a *wall-clock* time in the organisation's own zone:
 * "before 10:00" means 10:00 where the team works, not 10:00 where the server
 * happens to run. The recorded instants were always correct; the decisions made
 * from them were not, because they were read with `Date#getHours` and
 * `Date#setHours`, which answer in the server's zone. On a UTC-hosted server and
 * an India-based organisation that is a five-and-a-half hour error: it put a
 * 10:15 arrival at 04:45, and bucketed a small-hours arrival into the previous
 * day. Every function below therefore takes the zone explicitly, and
 * `resolveOrgTimeZone` reads it from AdminSettings.
 *
 * ## The rules
 *
 * Punctuality (what gets flagged) and day type (what the day is worth) are two
 * separate questions about the same arrival, and are answered separately:
 *
 *   Punctuality
 *     before 10:00      early     — a good sign, not flagged
 *     10:00–10:20       on time
 *     10:20–10:30       late      — inside the full-day window, but still late
 *     14:00–14:30       on time   — the sanctioned half-day start
 *     anything else     unscheduled — sent for review, with no automatic verdict
 *
 *   Day type, decided at check-out
 *     started in 10:00–10:30 and worked >= 8h over a >= 8h span   full day
 *     started in 14:00–14:30 and worked >= 4h over a >= 4h span   half day
 *     started in a window but fell short of it                    half day if >= 4h, else review
 *     started outside both windows                                review — no automatic verdict
 *
 * Each threshold is business policy rather than a constant of nature, so each is
 * env-overridable. A malformed value throws at import time rather than silently
 * reverting to a default: a typo'd WORK_DAY_START that quietly fell back would
 * misclassify every arrival for as long as it went unnoticed.
 */

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

const parseTimeOfDay = (value: string | undefined, fallback: string, varName: string): number => {
  const raw = (value ?? '').trim() || fallback;
  const match = HHMM.exec(raw);
  if (!match) {
    throw new Error(`${varName} must be HH:MM in 24-hour form (received "${raw}")`);
  }
  return Number(match[1]) * 60 + Number(match[2]);
};

const parseCount = (value: string | undefined, fallback: number, varName: string): number => {
  const raw = (value ?? '').trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${varName} must be a non-negative number (received "${raw}")`);
  }
  return parsed;
};

/** The window a full day may start in. */
export const FULL_DAY_OPENS_MINUTES = parseTimeOfDay(process.env.FULL_DAY_START_FROM, '10:00', 'FULL_DAY_START_FROM');
export const FULL_DAY_CLOSES_MINUTES = parseTimeOfDay(process.env.FULL_DAY_START_UNTIL, '10:30', 'FULL_DAY_START_UNTIL');

/** The window a half day may start in. */
export const HALF_DAY_OPENS_MINUTES = parseTimeOfDay(process.env.HALF_DAY_START_FROM, '14:00', 'HALF_DAY_START_FROM');
export const HALF_DAY_CLOSES_MINUTES = parseTimeOfDay(process.env.HALF_DAY_START_UNTIL, '14:30', 'HALF_DAY_START_UNTIL');

/** After this, an arrival is late and goes for review. Before FULL_DAY_OPENS it is early. */
export const LATE_AFTER_MINUTES = parseTimeOfDay(process.env.LATE_ARRIVAL_AFTER, '10:20', 'LATE_ARRIVAL_AFTER');

/** The moment the working day ends, used for early-exit and late-departure. */
export const WORK_END_MINUTES = parseTimeOfDay(process.env.WORK_END_TIME, '18:30', 'WORK_END_TIME');

/** Hours a day must reach to be worth what its start window promised. */
export const FULL_DAY_HOURS = parseCount(process.env.FULL_DAY_HOURS, 8, 'FULL_DAY_HOURS');
export const HALF_DAY_HOURS = parseCount(process.env.HALF_DAY_HOURS, 4, 'HALF_DAY_HOURS');

/** Expected daily hours band, used for work-hours compliance alerts. */
export const MIN_WORK_HOURS = parseCount(process.env.MIN_WORK_HOURS, 8, 'MIN_WORK_HOURS');
export const MAX_WORK_HOURS = parseCount(process.env.MAX_WORK_HOURS, 12, 'MAX_WORK_HOURS');

if (FULL_DAY_CLOSES_MINUTES <= FULL_DAY_OPENS_MINUTES) {
  throw new Error('FULL_DAY_START_UNTIL must be later than FULL_DAY_START_FROM');
}
if (HALF_DAY_CLOSES_MINUTES <= HALF_DAY_OPENS_MINUTES) {
  throw new Error('HALF_DAY_START_UNTIL must be later than HALF_DAY_START_FROM');
}
if (HALF_DAY_OPENS_MINUTES <= FULL_DAY_CLOSES_MINUTES) {
  throw new Error('The half-day start window must open after the full-day one closes');
}
if (LATE_AFTER_MINUTES < FULL_DAY_OPENS_MINUTES || LATE_AFTER_MINUTES > FULL_DAY_CLOSES_MINUTES) {
  throw new Error('LATE_ARRIVAL_AFTER must fall inside the full-day start window');
}
if (HALF_DAY_HOURS > FULL_DAY_HOURS) {
  throw new Error('HALF_DAY_HOURS cannot exceed FULL_DAY_HOURS');
}

/* ------------------------------------------------------------------ *
 * Zone-aware date arithmetic
 * ------------------------------------------------------------------ */

/**
 * Fallback zone when AdminSettings has not been configured. The schema's own
 * default is 'UTC', which is nobody's working day; this is the zone the
 * organisation actually operates in.
 */
export const DEFAULT_ORG_TIME_ZONE = process.env.ORG_TIME_ZONE?.trim() || 'Asia/Kolkata';

const partFormatters = new Map<string, Intl.DateTimeFormat>();

const formatterFor = (timeZone: string): Intl.DateTimeFormat => {
  let formatter = partFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    partFormatters.set(timeZone, formatter);
  }
  return formatter;
};

export interface ZonedParts {
  year: number;
  /** 1-12, as people write months rather than as Date numbers them. */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/**
 * The wall-clock reading of `instant` in `timeZone`.
 *
 * Intl is the whole implementation on purpose: it is the only thing in the
 * standard library that knows a zone's offset *on a given date*, which is what
 * keeps this correct across a DST boundary without a date library.
 */
export const zonedParts = (instant: Date, timeZone: string): ZonedParts => {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find(p => p.type === type)?.value;
    return Number(found);
  };
  // 24-hour formatting renders midnight as either '00' or '24' depending on the
  // engine's ICU build; both mean the same instant.
  const hour = read('hour') % 24;
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour,
    minute: read('minute'),
  };
};

/** Minutes since local midnight, in `timeZone`. */
export const minutesOfDay = (instant: Date, timeZone: string): number => {
  const { hour, minute } = zonedParts(instant, timeZone);
  return hour * 60 + minute;
};

/**
 * The calendar day `instant` falls on in `timeZone`, as a UTC-midnight Date.
 *
 * Attendance rows are keyed on this, so it has to be one canonical value per
 * local day. UTC midnight is the value the collection already holds — the change
 * is only *which* day it is, now that the day is worked out in the organisation's
 * zone rather than the server's. For daytime arrivals under a UTC-hosted server
 * those are the same day, so existing rows stay valid; what it fixes is the
 * small-hours arrival that used to be filed under the day before.
 */
export const zonedDayStart = (instant: Date, timeZone: string): Date => {
  const { year, month, day } = zonedParts(instant, timeZone);
  return new Date(Date.UTC(year, month - 1, day));
};

/** How far ahead of UTC `timeZone` is at `instant`, in minutes. */
const zonedOffsetMinutes = (instant: Date, timeZone: string): number => {
  const { year, month, day, hour, minute } = zonedParts(instant, timeZone);
  const asIfUtc = Date.UTC(year, month - 1, day, hour, minute);
  const flooredToMinute = Math.floor(instant.getTime() / 60_000) * 60_000;
  return (asIfUtc - flooredToMinute) / 60_000;
};

/**
 * The real instant at which a calendar day BEGINS in `timeZone`.
 *
 * Not the same thing as `zonedDayStart`, which returns a canonical UTC-midnight
 * key for a day and is what attendance rows are stored under. This returns the
 * moment the day actually starts, which is what any "has this deadline passed"
 * comparison needs — for India that is 18:30 UTC the previous day.
 *
 * `day` is read as a UTC calendar day, matching how date-only values are stored.
 * The offset is resolved twice because it is itself a function of the instant:
 * the first pass gets close enough that the second lands on the right side of a
 * DST transition.
 */
export const zonedDayStartInstant = (day: Date, timeZone: string): Date => {
  const target = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate());
  let instant = new Date(target);
  for (let pass = 0; pass < 2; pass += 1) {
    instant = new Date(target - zonedOffsetMinutes(instant, timeZone) * 60_000);
  }
  return instant;
};

/** The last instant of a calendar day in `timeZone`. */
export const zonedDayEndInstant = (day: Date, timeZone: string): Date => {
  const nextDay = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1));
  return new Date(zonedDayStartInstant(nextDay, timeZone).getTime() - 1);
};

/** 'YYYY-MM-DD' for `instant` in `timeZone`. */
export const zonedDayKey = (instant: Date, timeZone: string): string => {
  const { year, month, day } = zonedParts(instant, timeZone);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

/** True when both instants land on the same calendar day in `timeZone`. */
export const isSameZonedDay = (a: Date, b: Date, timeZone: string): boolean =>
  zonedDayKey(a, timeZone) === zonedDayKey(b, timeZone);

/* ------------------------------------------------------------------ *
 * Punctuality and day type
 * ------------------------------------------------------------------ */

export type ArrivalPunctuality = 'early' | 'on_time' | 'late' | 'unscheduled';

/** Which start window, if either, an arrival falls in. */
export type StartWindow = 'full_day' | 'half_day' | 'none';

export type DayType = 'full_day' | 'half_day' | 'needs_review';

/**
 * One working day's shape, in minutes from the local midnight of the day it
 * starts on. The organisation default comes from the constants above (and the
 * admin attendance settings); an assigned shift supplies its own. A night shift
 * ends past midnight, so `dayEnds` may exceed 1440 and arrivals in the small
 * hours belong to the previous day's shift.
 */
export interface WorkSchedule {
  fullDayOpens: number;
  fullDayCloses: number;
  lateAfter: number;
  halfDayOpens: number;
  halfDayCloses: number;
  dayEnds: number;
  fullDayHours: number;
  halfDayHours: number;
  overnight: boolean;
}

export const DEFAULT_SCHEDULE: WorkSchedule = {
  fullDayOpens: FULL_DAY_OPENS_MINUTES,
  fullDayCloses: FULL_DAY_CLOSES_MINUTES,
  lateAfter: LATE_AFTER_MINUTES,
  halfDayOpens: HALF_DAY_OPENS_MINUTES,
  halfDayCloses: HALF_DAY_CLOSES_MINUTES,
  dayEnds: WORK_END_MINUTES,
  fullDayHours: FULL_DAY_HOURS,
  halfDayHours: HALF_DAY_HOURS,
  overnight: false,
};

/** 'HH:mm' to minutes, or null when malformed. */
export const parseHHmm = (value: unknown): number | null => {
  const match = typeof value === 'string' ? value.trim().match(HHMM) : null;
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/**
 * The organisation default with the admin-configured full-day window laid
 * over it. The grace before "late" keeps its width; a window that would collide
 * with the half-day start is ignored rather than reshaping the day.
 */
export const orgSchedule = (overrides: { checkInOpensAt?: string; checkInClosesAt?: string } = {}): WorkSchedule => {
  const opens = parseHHmm(overrides.checkInOpensAt);
  const closes = parseHHmm(overrides.checkInClosesAt);
  if (opens === null || closes === null || closes <= opens || closes >= HALF_DAY_OPENS_MINUTES) return { ...DEFAULT_SCHEDULE };
  const grace = LATE_AFTER_MINUTES - FULL_DAY_OPENS_MINUTES;
  return { ...DEFAULT_SCHEDULE, fullDayOpens: opens, fullDayCloses: closes, lateAfter: Math.min(opens + grace, closes) };
};

/**
 * A shift's working day. The start window and the half-day point follow the
 * organisation's pattern scaled to the shift; the hours a day must reach are
 * capped at the shift's own length less its break, so an eight-hour shift with
 * an hour's break can still be a full day.
 */
export const shiftSchedule = (shift: {
  startTime: string;
  endTime: string;
  gracePeriodMinutes?: number;
  breakDuration?: number;
}): WorkSchedule | null => {
  const start = parseHHmm(shift.startTime);
  const endRaw = parseHHmm(shift.endTime);
  if (start === null || endRaw === null || endRaw === start) return null;
  const overnight = endRaw < start;
  const end = overnight ? endRaw + 1440 : endRaw;
  const span = end - start;
  const grace = Math.max(0, Math.min(shift.gracePeriodMinutes ?? 15, 120));
  const windowWidth = Math.max(30, grace);
  const workedHours = Math.max(1, (span - Math.max(0, shift.breakDuration ?? 0)) / 60);
  const halfDayOpens = Math.max(start + Math.floor(span / 2), start + windowWidth + 1);
  return {
    fullDayOpens: start,
    fullDayCloses: start + windowWidth,
    lateAfter: start + Math.min(grace, windowWidth),
    halfDayOpens,
    halfDayCloses: halfDayOpens + 30,
    dayEnds: end,
    fullDayHours: Math.min(FULL_DAY_HOURS, workedHours),
    halfDayHours: Math.min(HALF_DAY_HOURS, workedHours / 2),
    overnight,
  };
};

/**
 * Minutes into the working day an instant falls at, and the calendar day that
 * working day started on. For a night shift a small-hours instant (before the
 * shift's end, plus a few hours of slack) belongs to the shift that began the
 * previous evening.
 */
export const scheduleClock = (instant: Date, timeZone: string, schedule: WorkSchedule): { day: Date; minutes: number } => {
  const minutes = minutesOfDay(instant, timeZone);
  const day = zonedDayStart(instant, timeZone);
  if (schedule.overnight && minutes < schedule.fullDayOpens && minutes < schedule.dayEnds - 1440 + 6 * 60) {
    return { day: new Date(day.getTime() - 86_400_000), minutes: minutes + 1440 };
  }
  return { day, minutes };
};

/**
 * Which window an arrival opens. Arriving before the full-day window closes,
 * early included, starts a full day: arriving early and staying the hours is
 * the full day the window exists for, not a day for somebody to review.
 */
export const scheduleStartWindow = (schedule: WorkSchedule, minutes: number): StartWindow => {
  if (minutes <= schedule.fullDayCloses) return 'full_day';
  if (minutes >= schedule.halfDayOpens && minutes <= schedule.halfDayCloses) return 'half_day';
  return 'none';
};

/** Early carries no flag; late and unscheduled arrivals are for somebody to look at. */
export const schedulePunctuality = (schedule: WorkSchedule, minutes: number): ArrivalPunctuality => {
  if (minutes < schedule.fullDayOpens) return 'early';
  if (minutes <= schedule.lateAfter) return 'on_time';
  if (minutes <= schedule.fullDayCloses) return 'late';
  if (minutes >= schedule.halfDayOpens && minutes <= schedule.halfDayCloses) return 'on_time';
  return 'unscheduled';
};

/**
 * What a completed day is worth. Both the hours worked (span minus breaks) and
 * the span itself must reach the threshold, so a long lunch cannot turn a
 * six-hour day into a full one; short of a full day it is a half day if it
 * still reaches the half-day hours, otherwise a person decides.
 */
export const scheduleDayType = (
  schedule: WorkSchedule,
  params: { startWindow: StartWindow; hoursWorked: number; spanHours: number },
): DayType => {
  const { startWindow, hoursWorked, spanHours } = params;
  const reaches = (threshold: number) => hoursWorked >= threshold && spanHours >= threshold;
  if (startWindow === 'full_day' && reaches(schedule.fullDayHours)) return 'full_day';
  if (startWindow === 'none') return 'needs_review';
  return reaches(schedule.halfDayHours) ? 'half_day' : 'needs_review';
};

/** The instant the working day that started on `day` is due to begin. */
export const scheduleStartInstant = (day: Date, timeZone: string, schedule: WorkSchedule): Date =>
  new Date(zonedDayStartInstant(day, timeZone).getTime() + schedule.fullDayOpens * 60_000);

/** The instant the working day that started on `day` ends. */
export const scheduleEndInstant = (day: Date, timeZone: string, schedule: WorkSchedule): Date =>
  new Date(zonedDayStartInstant(day, timeZone).getTime() + schedule.dayEnds * 60_000);

/** The instant `hhmm` falls at on the calendar day `day`, in `timeZone`. */
export const zonedInstantAt = (day: Date, hhmm: string, timeZone: string): Date | null => {
  const minutes = parseHHmm(hhmm);
  if (minutes === null) return null;
  return new Date(zonedDayStartInstant(day, timeZone).getTime() + minutes * 60_000);
};

export const startWindowFor = (minutes: number): StartWindow => scheduleStartWindow(DEFAULT_SCHEDULE, minutes);

/** Punctuality against the organisation default. */
export const punctualityFor = (minutes: number): ArrivalPunctuality => schedulePunctuality(DEFAULT_SCHEDULE, minutes);

export const dayTypeFor = (params: {
  startWindow: StartWindow;
  hoursWorked: number;
  spanHours: number;
}): DayType => scheduleDayType(DEFAULT_SCHEDULE, params);

/* ------------------------------------------------------------------ *
 * End of day
 * ------------------------------------------------------------------ */

/** True when `checkOut` is earlier than the end of its own working day. */
export const isEarlyExit = (checkOut: Date, timeZone: string): boolean =>
  minutesOfDay(checkOut, timeZone) < WORK_END_MINUTES;

/**
 * Leaving after the working day ends.
 *
 * Unlike lateness this usually means someone is working hours nobody has agreed
 * to, which is a payroll and a duty-of-care question rather than a discipline
 * one — so it needs an explanation and a decision. No grace either side: the
 * grace that forgives a few minutes' lateness would, applied here, quietly
 * swallow the first quarter hour of unapproved overtime.
 */
export const isLateDeparture = (checkOut: Date, timeZone: string): boolean =>
  minutesOfDay(checkOut, timeZone) > WORK_END_MINUTES;

/** Arriving before the working day starts. */
export const isEarlyArrival = (checkIn: Date, timeZone: string): boolean =>
  minutesOfDay(checkIn, timeZone) < FULL_DAY_OPENS_MINUTES;

/** 'HH:MM' for a minutes-since-midnight value, for messages shown to people. */
export const formatMinutes = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/* ------------------------------------------------------------------ *
 * Counting days over a period
 * ------------------------------------------------------------------ */

/**
 * Days present, with a half day counted as half a day.
 *
 * Exported for test. Every record that was not `absent` used to count as a
 * whole day, which scored somebody who worked five half-days the same as
 * somebody who worked five full ones — flattering the attendance figure by
 * exactly the amount that made it worth reading.
 */
export const countDaysPresent = (
  records: Array<{ status?: string }>,
): number => records.reduce((sum, r) => {
  if (r.status === 'absent') return sum;
  return sum + (r.status === 'half-day' ? 0.5 : 1);
}, 0);

/**
 * Working days in [start, end) up to and including `lastDay`, excluding
 * weekends, holidays and (for a personal scope) approved absence.
 *
 * Read in UTC throughout, matching how the days are stored: holidays are pinned
 * to UTC midnight deliberately, and attendance keys its date the same way.
 * Walked with the server's local calendar instead, this drifts by the server's
 * offset and clips a day off each end of the month off-UTC.
 */
export const countExpectedDays = (params: {
  start: Date;
  lastDay: Date;
  holidayKeys: Set<string>;
  leaveKeys: Set<string>;
  excludeLeave: boolean;
}): number => {
  const { start, lastDay, holidayKeys, leaveKeys, excludeLeave } = params;
  let expected = 0;
  for (const d = new Date(start); d <= lastDay; d.setUTCDate(d.getUTCDate() + 1)) {
    const weekday = d.getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const key = d.toISOString().slice(0, 10);
    if (holidayKeys.has(key)) continue;
    if (excludeLeave && leaveKeys.has(key)) continue;
    expected += 1;
  }
  return expected;
};
