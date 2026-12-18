/**
 * Work-from-home requests against the member's WFH policy.
 *
 * Days are WORKING days on the member's own calendar — a weekend inside a
 * Friday–Monday request is not a WFH day — and the weekly and monthly limits
 * count pending requests too, so two requests filed back to back cannot
 * together exceed them.
 */
import WFHRequest from '../models/WFHRequest';
import WFHPolicy from '../models/WFHPolicy';
import TeamMember from '../models/TeamMember';
import Leave from '../models/Leave';
import { buildCalendar, loadMemberProfile, addDays } from './workCalendarService';
import { orgClock } from './orgClock';

export class WFHRequestError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

const DAY_MS = 86_400_000;
const MAX_SPAN_DAYS = 31;

export async function policyForMember(memberId: unknown): Promise<any | null> {
  const member = await TeamMember.findById(memberId).select('department').lean<{ department?: string }>();
  return (member?.department ? await WFHPolicy.findOne({ department: member.department, isActive: true }).lean() : null)
    ?? await WFHPolicy.findOne({ isDefault: true, isActive: true }).lean();
}

/** Monday-start week key of a date-only value. */
const weekKey = (d: Date): string => addDays(d, -((d.getUTCDay() + 6) % 7)).toISOString().slice(0, 10);
const monthKey = (d: Date): string => d.toISOString().slice(0, 7);

export interface WFHAssessment {
  memberId: string;
  start: Date;
  end: Date;
  workingDates: string[];
  policy: any;
  usage: { weeks: Record<string, number>; months: Record<string, number> };
}

/** Everything a request needs checked, without writing. Throws WFHRequestError with a user-facing reason. */
export async function assessWFH(memberId: string, start: Date, end: Date, options: { excludeId?: unknown } = {}): Promise<WFHAssessment> {
  if (end < start) throw new WFHRequestError('End date cannot be before start date');
  if ((end.getTime() - start.getTime()) / DAY_MS + 1 > MAX_SPAN_DAYS) throw new WFHRequestError(`A request can cover at most ${MAX_SPAN_DAYS} days`);
  const clock = await orgClock();
  const policy = await policyForMember(memberId);
  if (!policy) throw new WFHRequestError('No work-from-home policy covers you yet — ask HR to set one up');

  const notice = Number(policy.advanceNoticeDays) || 0;
  if (start < addDays(clock.today, notice)) {
    throw new WFHRequestError(notice > 0 ? `Work from home needs ${notice} day(s) notice` : 'Work from home cannot be requested for a past day');
  }

  const member = await TeamMember.findById(memberId).select('hireDate position').lean<{ hireDate?: Date; position?: string }>();
  const criteria = policy.eligibilityCriteria ?? {};
  if (criteria.minTenureMonths && member?.hireDate) {
    const months = (clock.today.getTime() - new Date(member.hireDate).getTime()) / (30.44 * DAY_MS);
    if (months < criteria.minTenureMonths) throw new WFHRequestError(`Work from home opens after ${criteria.minTenureMonths} months of service`);
  }
  if (Array.isArray(criteria.allowedDesignations) && criteria.allowedDesignations.length && member?.position
    && !criteria.allowedDesignations.includes(member.position)) {
    throw new WFHRequestError('Your role is not eligible for work from home under the current policy');
  }

  const profile = await loadMemberProfile(memberId);
  if (!profile) throw new WFHRequestError('Team member not found', 404);
  const days = (await buildCalendar(profile, start, end)).filter(d => d.kind === 'working');
  if (days.length === 0) throw new WFHRequestError('The selected dates have no working days');
  const mandatory: number[] = policy.mandatoryOfficeDays ?? [];
  const blocked = days.find(d => mandatory.includes(d.weekday));
  if (blocked) throw new WFHRequestError(`${blocked.key} is a mandatory office day`);

  const exclude = options.excludeId ? { _id: { $ne: options.excludeId } } : {};
  const overlapLeave = await Leave.exists({ teamMember: memberId, status: { $in: ['pending', 'approved'] }, startDate: { $lte: end }, endDate: { $gte: start } });
  if (overlapLeave) throw new WFHRequestError('You have leave on some of these dates');
  const overlapWfh = await WFHRequest.exists({ teamMember: memberId, status: { $in: ['pending', 'approved'] }, startDate: { $lte: end }, endDate: { $gte: start }, ...exclude });
  if (overlapWfh) throw new WFHRequestError('You already have a work-from-home request on some of these dates');

  // Usage in every week and month the request touches, pending included.
  const windowStart = addDays(start, -7 - start.getUTCDate());
  const windowEnd = addDays(end, 38);
  const others = await WFHRequest.find({
    teamMember: memberId, status: { $in: ['pending', 'approved'] }, startDate: { $lte: windowEnd }, endDate: { $gte: windowStart }, ...exclude,
  }).select('workingDates').lean<Array<{ workingDates?: string[] }>>();
  const weeks: Record<string, number> = {};
  const months: Record<string, number> = {};
  const count = (key: string) => {
    const d = new Date(`${key}T00:00:00Z`);
    weeks[weekKey(d)] = (weeks[weekKey(d)] ?? 0) + 1;
    months[monthKey(d)] = (months[monthKey(d)] ?? 0) + 1;
  };
  for (const other of others) for (const key of other.workingDates ?? []) count(key);
  for (const d of days) count(d.key);
  const maxWeek = Number(policy.maxWFHDaysPerWeek) || 0;
  const maxMonth = Number(policy.maxWFHDaysPerMonth) || 0;
  for (const [week, n] of Object.entries(weeks)) {
    if (maxWeek && n > maxWeek && days.some(d => weekKey(d.date) === week)) throw new WFHRequestError(`This would make ${n} WFH days in the week of ${week}; the limit is ${maxWeek}`);
  }
  for (const [month, n] of Object.entries(months)) {
    if (maxMonth && n > maxMonth && days.some(d => monthKey(d.date) === month)) throw new WFHRequestError(`This would make ${n} WFH days in ${month}; the limit is ${maxMonth}`);
  }

  return { memberId, start, end, workingDates: days.map(d => d.key), policy, usage: { weeks, months } };
}

export function isWfhDay(memberId: unknown, day: Date) {
  return WFHRequest.exists({ teamMember: memberId, status: 'approved', workingDates: day.toISOString().slice(0, 10) });
}

