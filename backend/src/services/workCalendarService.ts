/**
 * The one working-day counter.
 *
 * Applying for leave, previewing it, approving it, the sandwich detector and the
 * monthly attendance summary all ask the same question — which days in a range
 * is this member expected to work? — and used to answer it four different ways
 * (one counted Saturdays as leave, another ignored inactive holidays, a third
 * subtracted holidays that fell on a Sunday). They all come here now.
 *
 * Dates are calendar days keyed at UTC midnight, the way leave, holidays and
 * attendance rows already store them.
 *
 * Rules:
 *   - Weekly offs: the days the member's assigned shift does not work, else the
 *     organisation default (WEEKLY_OFF_DAYS, Sunday and Saturday).
 *   - Holidays: active ones that apply to the member (department, location,
 *     state, country). Optional / restricted / floating holidays count only when
 *     the member opted in.
 *   - Sandwich: when the applicable rule says so, weekly offs and holidays that
 *     sit between leave days are charged too — including across the edge of the
 *     request when the member already has leave on the other side, so a Friday
 *     request and a separate Monday request cannot dodge the weekend between.
 */
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import Holiday from '../models/Holiday';
import HolidaySelection from '../models/HolidaySelection';
import Shift from '../models/Shift';
import Leave from '../models/Leave';
import SandwichRule from '../models/SandwichRule';
import LeavePolicy from '../models/LeavePolicy';

const DAY_MS = 86_400_000;

/** Longest stretch of non-working days looked through when bridging to adjacent leave. */
const BRIDGE_LOOKAROUND_DAYS = 10;

export const OPTIONAL_HOLIDAY_TYPES = ['optional', 'restricted', 'floating'] as const;

const parseWeeklyOffs = (raw: string | undefined): number[] => {
  const parsed = (raw ?? '0,6')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isInteger(n) && n >= 0 && n <= 6);
  return parsed.length ? [...new Set(parsed)] : [0, 6];
};

export const DEFAULT_WEEKLY_OFFS = parseWeeklyOffs(process.env.WEEKLY_OFF_DAYS);

export const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

/** The UTC-midnight key of a date-only value. */
export const toDayStart = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

export const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * DAY_MS);

export type DayKind = 'working' | 'weekly_off' | 'holiday';

export interface CalendarDay {
  key: string;
  date: Date;
  weekday: number;
  kind: DayKind;
  holidayName?: string;
}

export interface MemberCalendarProfile {
  memberId: string;
  department?: string;
  city?: string;
  state?: string;
  country?: string;
  weeklyOffs: Set<number>;
  optedHolidayIds: Set<string>;
  shiftId?: string;
  hireDate?: Date;
}

const ci = (s: unknown): string => (typeof s === 'string' ? s.trim().toLowerCase() : '');

export async function loadMemberProfile(teamMemberId: unknown): Promise<MemberCalendarProfile | null> {
  if (!teamMemberId || !mongoose.Types.ObjectId.isValid(String(teamMemberId))) return null;
  const member = await TeamMember.findById(teamMemberId)
    .select('department address shift hireDate')
    .lean<{ _id: unknown; department?: string; address?: { city?: string; state?: string; country?: string }; shift?: unknown; hireDate?: Date }>();
  if (!member) return null;

  let weeklyOffs = DEFAULT_WEEKLY_OFFS;
  if (member.shift) {
    const shift = await Shift.findById(member.shift).select('workDays isActive').lean<{ workDays?: number[]; isActive?: boolean }>();
    if (shift && shift.isActive !== false && Array.isArray(shift.workDays) && shift.workDays.length > 0) {
      weeklyOffs = [0, 1, 2, 3, 4, 5, 6].filter(d => !shift.workDays!.includes(d));
    }
  }

  const selections = await HolidaySelection.find({
    teamMember: member._id,
    status: { $in: ['selected', 'approved', 'used'] },
  }).select('holiday').lean<Array<{ holiday: unknown }>>();

  return {
    memberId: String(member._id),
    department: member.department,
    city: member.address?.city,
    state: member.address?.state,
    country: member.address?.country,
    weeklyOffs: new Set(weeklyOffs),
    optedHolidayIds: new Set(selections.map(s => String(s.holiday))),
    shiftId: member.shift ? String(member.shift) : undefined,
    hireDate: member.hireDate,
  };
}

export interface HolidayLike {
  _id: unknown;
  name: string;
  date: Date;
  type?: string;
  isFloating?: boolean;
  isActive?: boolean;
  departments?: string[];
  locations?: string[];
  offices?: string[];
  state?: string;
  country?: string;
}

/** Does this holiday give this member the day off? */
export function holidayAppliesTo(holiday: HolidayLike, profile: MemberCalendarProfile): boolean {
  if (holiday.isActive === false) return false;
  const optional = holiday.isFloating || (OPTIONAL_HOLIDAY_TYPES as readonly string[]).includes(holiday.type ?? '');
  if (optional && !profile.optedHolidayIds.has(String(holiday._id))) return false;

  const departments = (holiday.departments ?? []).map(ci).filter(Boolean);
  if (departments.length && !departments.includes(ci(profile.department))) return false;

  const places = [...(holiday.locations ?? []), ...(holiday.offices ?? [])].map(ci).filter(Boolean);
  if (places.length) {
    const memberPlaces = [profile.city, profile.state].map(ci).filter(Boolean);
    if (!places.some(p => memberPlaces.includes(p))) return false;
  }
  if (holiday.state && profile.state && ci(holiday.state) !== ci(profile.state)) return false;
  if (holiday.country && profile.country && ci(holiday.country) !== ci(profile.country)) return false;
  return true;
}

/** Every calendar day in [from, to] for this member. */
export async function buildCalendar(
  profile: MemberCalendarProfile,
  from: Date,
  to: Date,
): Promise<CalendarDay[]> {
  const start = toDayStart(from);
  const end = toDayStart(to);
  if (end < start) return [];
  const holidays = await Holiday.find({ date: { $gte: start, $lte: end }, isActive: { $ne: false } })
    .lean<HolidayLike[]>();
  const holidayByKey = new Map<string, string>();
  for (const h of holidays) {
    if (holidayAppliesTo(h, profile)) holidayByKey.set(dayKey(toDayStart(new Date(h.date))), h.name);
  }
  const days: CalendarDay[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const key = dayKey(d);
    const weekday = d.getUTCDay();
    const holidayName = holidayByKey.get(key);
    // A holiday on a weekly off is still just a weekly off: it gives nothing back.
    const kind: DayKind = profile.weeklyOffs.has(weekday) ? 'weekly_off' : holidayName ? 'holiday' : 'working';
    days.push({ key, date: d, weekday, kind, holidayName: kind === 'holiday' ? holidayName : undefined });
  }
  return days;
}

/* ------------------------------------------------------------------ *
 * Sandwich rule
 * ------------------------------------------------------------------ */

export interface SandwichMode {
  /** none: only working days count. between: non-working days between leave days. all: every non-working day in the range. */
  kind: 'none' | 'between' | 'all';
  weeklyOffs: boolean;
  holidays: boolean;
  ruleName?: string;
}

const NO_SANDWICH: SandwichMode = { kind: 'none', weeklyOffs: false, holidays: false };

/**
 * The rule for this member and leave type. An admin-defined SandwichRule (by
 * department, then the default rule) wins; otherwise the flags on the leave
 * policy's category apply.
 */
export async function resolveSandwichMode(department: string | undefined, leaveType: string): Promise<SandwichMode> {
  const rule = (department
    ? await SandwichRule.findOne({ department, leaveTypes: leaveType, isActive: true }).sort({ priority: -1 }).lean()
    : null)
    ?? await SandwichRule.findOne({ isDefault: true, leaveTypes: leaveType, isActive: true }).sort({ priority: -1 }).lean();
  if (rule) {
    switch (rule.ruleType) {
      case 'weekend_only': return { kind: 'between', weeklyOffs: true, holidays: false, ruleName: rule.name };
      case 'holiday_only': return { kind: 'between', weeklyOffs: false, holidays: true, ruleName: rule.name };
      case 'both':
      case 'extended': return { kind: 'between', weeklyOffs: true, holidays: true, ruleName: rule.name };
      default: return { ...NO_SANDWICH, ruleName: rule.name };
    }
  }

  const policy = (department ? await LeavePolicy.findOne({ department }).lean() : null)
    ?? await LeavePolicy.findOne({ isDefault: true }).lean();
  const category = policy?.leaveTypes?.find((lt: any) => lt.type === leaveType);
  if (category?.sandwichRuleApplies) return { kind: 'all', weeklyOffs: true, holidays: true, ruleName: 'Policy sandwich rule' };
  if (category?.extendedSandwichRuleApplies) return { kind: 'between', weeklyOffs: true, holidays: true, ruleName: 'Policy sandwich rule (between leave days)' };
  return NO_SANDWICH;
}

/* ------------------------------------------------------------------ *
 * Counting a leave request
 * ------------------------------------------------------------------ */

export interface LeaveDayCount {
  /** Days the request is charged: working days + sandwiched days, or 0.5 for a half day. */
  totalDays: number;
  workingDays: number;
  sandwichDays: number;
  /** Every non-working day charged, inside the range or bridged across its edge. */
  sandwichDates: string[];
  calendarDays: number;
  days: CalendarDay[];
  ruleApplied?: string;
}

export class LeaveCountError extends Error {
  readonly statusCode = 400;
}

interface OtherLeave { _id: unknown; startDate: Date; endDate: Date; sandwichDates?: string[] }

export async function countLeaveDays(params: {
  teamMemberId: unknown;
  start: Date;
  end: Date;
  leaveType: string;
  halfDay?: boolean;
  /** The leave being (re)counted, so it is not treated as its own neighbour. */
  excludeLeaveId?: unknown;
  profile?: MemberCalendarProfile | null;
}): Promise<LeaveDayCount> {
  const profile = params.profile ?? await loadMemberProfile(params.teamMemberId);
  if (!profile) throw new LeaveCountError('Team member not found');

  const start = toDayStart(params.start);
  const end = toDayStart(params.end);
  if (end < start) throw new LeaveCountError('End date cannot be before start date');

  const windowStart = addDays(start, -BRIDGE_LOOKAROUND_DAYS);
  const windowEnd = addDays(end, BRIDGE_LOOKAROUND_DAYS);
  const calendar = await buildCalendar(profile, windowStart, windowEnd);
  const inRange = (d: CalendarDay) => d.date >= start && d.date <= end;
  const rangeDays = calendar.filter(inRange);
  const workingDays = rangeDays.filter(d => d.kind === 'working').length;

  if (params.halfDay) {
    if (start.getTime() !== end.getTime()) throw new LeaveCountError('Half-day leave can only be requested for a single day');
    if (rangeDays[0]?.kind !== 'working') throw new LeaveCountError('A half day can only be taken on a working day');
    return { totalDays: 0.5, workingDays: 1, sandwichDays: 0, sandwichDates: [], calendarDays: 1, days: rangeDays };
  }

  const mode = await resolveSandwichMode(profile.department, params.leaveType);
  const sandwichDates: string[] = [];

  if (mode.kind !== 'none') {
    const excludeId = params.excludeLeaveId ? String(params.excludeLeaveId) : null;
    const others = await Leave.find({
      teamMember: profile.memberId,
      status: { $in: ['pending', 'approved'] },
      startDate: { $lte: windowEnd },
      endDate: { $gte: windowStart },
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    }).select('startDate endDate sandwichDates').lean<OtherLeave[]>();

    const coveredByOther = (d: CalendarDay) =>
      others.some(o => toDayStart(new Date(o.startDate)) <= d.date && toDayStart(new Date(o.endDate)) >= d.date);
    const claimedByOther = new Set(others.flatMap(o => o.sandwichDates ?? []));
    const counts = (d: CalendarDay) => (d.kind === 'weekly_off' && mode.weeklyOffs) || (d.kind === 'holiday' && mode.holidays);

    // Walk maximal runs of non-working days and decide each run as a whole.
    for (let i = 0; i < calendar.length; i += 1) {
      if (calendar[i].kind === 'working') continue;
      let j = i;
      while (j + 1 < calendar.length && calendar[j + 1].kind !== 'working') j += 1;
      const run = calendar.slice(i, j + 1);
      const before = calendar[i - 1];
      const after = calendar[j + 1];
      const touchesRequest = run.some(inRange) || (before && inRange(before)) || (after && inRange(after));
      if (touchesRequest) {
        const isLeaveDay = (d: CalendarDay | undefined) => !!d && (inRange(d) || coveredByOther(d));
        const sandwiched = isLeaveDay(before) && isLeaveDay(after);
        for (const d of run) {
          if (!counts(d)) continue;
          const inside = inRange(d);
          const charge = inside
            ? (mode.kind === 'all' || sandwiched)
            : sandwiched && !coveredByOther(d) && !claimedByOther.has(d.key);
          if (charge) sandwichDates.push(d.key);
        }
      }
      i = j;
    }
  }

  const totalDays = workingDays + sandwichDates.length;
  return {
    totalDays,
    workingDays,
    sandwichDays: sandwichDates.length,
    sandwichDates,
    calendarDays: rangeDays.length,
    days: rangeDays,
    ruleApplied: mode.ruleName,
  };
}

/** Working days (per the member's calendar) in [from, to], for summaries and WFH limits. */
export async function workingDaysBetween(teamMemberId: unknown, from: Date, to: Date): Promise<CalendarDay[]> {
  const profile = await loadMemberProfile(teamMemberId);
  if (!profile) return [];
  return (await buildCalendar(profile, from, to)).filter(d => d.kind === 'working');
}
