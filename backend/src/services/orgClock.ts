import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedParts } from '../constants/workingHours';

export interface OrgClock {
  timeZone: string;
  now: Date;
  year: number;
  /** 1–12 */
  month: number;
  day: number;
  /** Today in the organisation's zone, as the UTC-midnight key date-only values are stored under. */
  today: Date;
  todayKey: string;
}

/** "Now" read on the organisation's calendar, never the server's. */
export async function orgClock(now: Date = new Date()): Promise<OrgClock> {
  const timeZone = await resolveOrgTimeZone();
  const { year, month, day } = zonedParts(now, timeZone);
  const today = new Date(Date.UTC(year, month - 1, day));
  return { timeZone, now, year, month, day, today, todayKey: today.toISOString().slice(0, 10) };
}
