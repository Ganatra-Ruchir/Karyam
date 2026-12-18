/**
 * Date ranges for report and analytics filters.
 *
 * A filter that says "1 Dec to 7 Dec" means both days in full, in the
 * organisation's time zone. Parsing the strings with `new Date()` made the end
 * date mean midnight UTC at its start (so the last day was dropped) and let an
 * unparseable value through as Invalid Date, which Mongo then compared against.
 */
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayEndInstant, zonedDayStart, zonedDayStartInstant } from '../constants/workingHours';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class DateRangeError extends Error {}

const present = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/** The calendar day a query value names, as the UTC-midnight Date the zoned helpers take. */
const toCalendarDay = (value: string, timeZone: string): Date | null => {
  const trimmed = value.trim();
  if (DATE_ONLY.test(trimmed)) {
    const day = new Date(`${trimmed}T00:00:00.000Z`);
    return Number.isNaN(day.getTime()) ? null : day;
  }
  // A full timestamp names the organisation-zone day it falls on.
  const instant = new Date(trimmed);
  return Number.isNaN(instant.getTime()) ? null : zonedDayStart(instant, timeZone);
};

export interface DayRange {
  /** First instant of the start day in the organisation's zone. */
  start?: Date;
  /** Last instant of the end day in the organisation's zone. */
  end?: Date;
  /** UTC-midnight key of the start day, for collections keyed by day (attendance, leave). */
  startDay?: Date;
  /** UTC-midnight key of the end day. */
  endDay?: Date;
}

/**
 * Parse `from`/`to` query values (YYYY-MM-DD, or an ISO timestamp) into an
 * inclusive range. Either end may be absent. Throws DateRangeError on a value
 * that is not a date or on a start after the end.
 */
export async function parseDayRange(from: unknown, to: unknown): Promise<DayRange> {
  if (!present(from) && !present(to)) return {};
  const timeZone = await resolveOrgTimeZone();
  const range: DayRange = {};
  if (present(from)) {
    const day = toCalendarDay(from as string, timeZone);
    if (!day) throw new DateRangeError('Start date is not a valid date');
    range.startDay = day;
    range.start = zonedDayStartInstant(day, timeZone);
  }
  if (present(to)) {
    const day = toCalendarDay(to as string, timeZone);
    if (!day) throw new DateRangeError('End date is not a valid date');
    range.endDay = day;
    range.end = zonedDayEndInstant(day, timeZone);
  }
  if (range.startDay && range.endDay && range.startDay > range.endDay) {
    throw new DateRangeError('Start date is after end date');
  }
  return range;
}

/** `{ $gte, $lte }` over real instants (createdAt, timestamp…), or undefined for no bound. */
export function instantFilter(range: DayRange): { $gte?: Date; $lte?: Date } | undefined {
  const filter: { $gte?: Date; $lte?: Date } = {};
  if (range.start) filter.$gte = range.start;
  if (range.end) filter.$lte = range.end;
  return Object.keys(filter).length ? filter : undefined;
}

/** `{ $gte, $lte }` over day keys stored as UTC midnight (attendance.date, leave dates). */
export function dayKeyFilter(range: DayRange): { $gte?: Date; $lte?: Date } | undefined {
  const filter: { $gte?: Date; $lte?: Date } = {};
  if (range.startDay) filter.$gte = range.startDay;
  if (range.endDay) filter.$lte = range.endDay;
  return Object.keys(filter).length ? filter : undefined;
}
