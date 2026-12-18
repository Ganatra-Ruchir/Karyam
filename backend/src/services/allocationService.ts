/**
 * Resource allocation rules: capacity, date-aware utilisation and overload alerts.
 *
 * Utilisation is a function of time. Two 60% allocations in different months
 * are no conflict; the same two in the same week are 120%. Every figure here is
 * therefore computed per period — a run of days during which the same set of
 * allocations is live — never as one date-blind sum per member.
 */
import mongoose from 'mongoose';
import Allocation from '../models/Allocation';
import AllocationAlert from '../models/AllocationAlert';
import TeamMember from '../models/TeamMember';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayKey } from '../constants/workingHours';
import { notifyUser } from './notificationService';
import { logger } from '../utils/logger';

/** Statuses that hold capacity: running now, or agreed and about to. */
export const COMMITTED_STATUSES = ['active', 'pending'] as const;
export const MAX_UTILISATION = 100;
/** How far ahead the daily alert looks for an overload. */
export const OVERLOAD_LOOKAHEAD_DAYS = 30;
/** Longest window the utilisation view will compute in one request. */
export const MAX_WINDOW_DAYS = 366;

const DAY_MS = 86_400_000;

/** A calendar day as stored: UTC midnight. */
export const toStoredDay = (value: Date): Date =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));

/** Today in the organisation's zone, as a stored day plus its key. */
export const orgToday = async (): Promise<{ day: Date; key: string }> => {
  const key = zonedDayKey(new Date(), await resolveOrgTimeZone());
  return { day: new Date(`${key}T00:00:00Z`), key };
};

export const formatStoredDay = (value: Date): string =>
  new Date(value).toLocaleDateString('en-IN', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  });

/** The minimum an allocation needs for the period computation. */
export interface AllocationSlice {
  _id: unknown;
  percentage: number;
  startDate: Date;
  endDate: Date;
  project?: unknown;
  role?: string;
  status?: string;
}

export interface PeriodAllocation {
  allocationId: string;
  projectId: string | null;
  projectName: string | null;
  percentage: number;
  role: string | null;
  status: string | null;
}

export interface UtilisationPeriod {
  /** First day, inclusive. */
  from: Date;
  /** Last day, inclusive. */
  to: Date;
  total: number;
  allocations: PeriodAllocation[];
}

const idOf = (value: unknown): string | null => {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof mongoose.Types.ObjectId) return value.toString();
  const nested = (value as { _id?: unknown })._id;
  return nested ? String(nested) : String(value);
};

const projectNameOf = (value: unknown): string | null =>
  value && typeof value === 'object' && 'name' in (value as object)
    ? String((value as { name?: unknown }).name ?? '') || null
    : null;

/**
 * Split [windowStart, windowEnd] (inclusive days) into periods of constant
 * allocation, returning only periods in which something is allocated. Adjacent
 * days with the same set of allocations collapse into one period.
 */
export function utilisationPeriods(
  slices: readonly AllocationSlice[],
  windowStart?: Date,
  windowEnd?: Date,
): UtilisationPeriod[] {
  if (slices.length === 0) return [];
  const startOf = (s: AllocationSlice) => toStoredDay(new Date(s.startDate)).getTime();
  const endOf = (s: AllocationSlice) => toStoredDay(new Date(s.endDate)).getTime();

  const lo = windowStart ? toStoredDay(windowStart).getTime() : Math.min(...slices.map(startOf));
  const hi = windowEnd ? toStoredDay(windowEnd).getTime() : Math.max(...slices.map(endOf));
  if (hi < lo) return [];

  // Every day on which the live set can change: a start, or the day after an end.
  const points = new Set<number>([lo]);
  for (const s of slices) {
    const start = startOf(s);
    const afterEnd = endOf(s) + DAY_MS;
    if (start > lo && start <= hi) points.add(start);
    if (afterEnd > lo && afterEnd <= hi) points.add(afterEnd);
  }
  const sorted = [...points].sort((a, b) => a - b);

  const periods: UtilisationPeriod[] = [];
  let previousKey = '';
  for (let i = 0; i < sorted.length; i += 1) {
    const from = sorted[i];
    const to = i + 1 < sorted.length ? sorted[i + 1] - DAY_MS : hi;
    const live = slices.filter(s => startOf(s) <= from && endOf(s) >= from);
    if (live.length === 0) {
      previousKey = '';
      continue;
    }
    const key = live.map(s => idOf(s._id)).sort().join('|');
    const last = periods[periods.length - 1];
    if (last && key === previousKey && last.to.getTime() + DAY_MS === from) {
      last.to = new Date(to);
      continue;
    }
    previousKey = key;
    periods.push({
      from: new Date(from),
      to: new Date(to),
      total: live.reduce((sum, s) => sum + (Number(s.percentage) || 0), 0),
      allocations: live.map(s => ({
        allocationId: idOf(s._id) ?? '',
        projectId: idOf(s.project),
        projectName: projectNameOf(s.project),
        percentage: Number(s.percentage) || 0,
        role: s.role ?? null,
        status: s.status ?? null,
      })),
    });
  }
  return periods;
}

export const peakOf = (periods: readonly UtilisationPeriod[]): UtilisationPeriod | null =>
  periods.reduce<UtilisationPeriod | null>((worst, p) => (!worst || p.total > worst.total ? p : worst), null);

/** Committed allocations of one member overlapping [start, end]. */
const committedOverlapping = (
  teamMemberId: unknown,
  start: Date,
  end: Date,
  excludeId?: unknown,
) =>
  Allocation.find({
    teamMember: teamMemberId,
    status: { $in: COMMITTED_STATUSES },
    startDate: { $lte: end },
    endDate: { $gte: start },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .populate('project', 'name')
    .lean();

export interface CapacityRefusal {
  peak: number;
  from: Date;
  to: Date;
  /** The other allocations live during the worst period. */
  conflicts: PeriodAllocation[];
}

const CANDIDATE_ID = 'candidate';

/**
 * Would committing `percentage` of `teamMemberId` over [start, end] push them
 * past 100% on any day? Returns null when it fits, or the worst period.
 * `excludeId` leaves out the allocation being edited.
 */
export async function checkCapacity(params: {
  teamMemberId: unknown;
  startDate: Date;
  endDate: Date;
  percentage: number;
  excludeId?: unknown;
}): Promise<CapacityRefusal | null> {
  const start = toStoredDay(params.startDate);
  const end = toStoredDay(params.endDate);
  const others = await committedOverlapping(params.teamMemberId, start, end, params.excludeId);
  const periods = utilisationPeriods(
    [...others, { _id: CANDIDATE_ID, percentage: params.percentage, startDate: start, endDate: end }],
    start,
    end,
  );
  const worst = peakOf(periods);
  if (!worst || worst.total <= MAX_UTILISATION) return null;
  return {
    peak: worst.total,
    from: worst.from,
    to: worst.to,
    conflicts: worst.allocations.filter(a => a.allocationId !== CANDIDATE_ID),
  };
}

/**
 * Re-check an allocation that has just been written. Two concurrent writes can
 * each pass `checkCapacity` before either lands; checking again afterwards,
 * with the row in place, catches that. Returns the overload if there is one.
 */
export async function overloadAfterWrite(allocation: {
  _id: unknown;
  teamMember: unknown;
  startDate: Date;
  endDate: Date;
  status: string;
}): Promise<CapacityRefusal | null> {
  if (!(COMMITTED_STATUSES as readonly string[]).includes(allocation.status)) return null;
  const start = toStoredDay(allocation.startDate);
  const end = toStoredDay(allocation.endDate);
  const live = await committedOverlapping(allocation.teamMember, start, end);
  const worst = peakOf(utilisationPeriods(live, start, end));
  if (!worst || worst.total <= MAX_UTILISATION) return null;
  return {
    peak: worst.total,
    from: worst.from,
    to: worst.to,
    conflicts: worst.allocations.filter(a => a.allocationId !== idOf(allocation._id)),
  };
}

export const describeRefusal = (refusal: CapacityRefusal): string =>
  `This would put the team member at ${refusal.peak}% from ${formatStoredDay(refusal.from)} to `
  + `${formatStoredDay(refusal.to)}. Allocations that overlap in time may total at most ${MAX_UTILISATION}%.`;

export interface MemberUtilisation {
  teamMember: { _id: string; name: string; department: string | null };
  peak: number;
  overloaded: boolean;
  periods: UtilisationPeriod[];
}

/**
 * Per-member utilisation over a window, for every member with a committed
 * allocation in it (optionally narrowed to one member or to the people on one
 * project — whose utilisation still counts all their projects).
 */
export async function memberUtilisation(params: {
  from: Date;
  to: Date;
  teamMemberId?: string;
  projectId?: string;
}): Promise<MemberUtilisation[]> {
  const from = toStoredDay(params.from);
  const to = toStoredDay(params.to);
  const range = { startDate: { $lte: to }, endDate: { $gte: from } };

  let memberFilter: unknown;
  if (params.teamMemberId) {
    memberFilter = params.teamMemberId;
  } else if (params.projectId) {
    const onProject = await Allocation.distinct('teamMember', {
      project: params.projectId,
      status: { $in: COMMITTED_STATUSES },
      ...range,
    });
    memberFilter = { $in: onProject };
  }

  const allocations = await Allocation.find({
    status: { $in: COMMITTED_STATUSES },
    ...range,
    ...(memberFilter ? { teamMember: memberFilter } : {}),
  })
    .populate('project', 'name')
    .populate('teamMember', 'firstName lastName department')
    .lean();

  const byMember = new Map<string, { member: any; slices: AllocationSlice[] }>();
  for (const a of allocations as any[]) {
    const memberId = idOf(a.teamMember);
    if (!memberId) continue;
    const entry = byMember.get(memberId) ?? { member: a.teamMember, slices: [] };
    entry.slices.push(a);
    byMember.set(memberId, entry);
  }

  const result: MemberUtilisation[] = [];
  for (const [memberId, { member, slices }] of byMember) {
    const periods = utilisationPeriods(slices, from, to);
    const worst = peakOf(periods);
    const name = member && typeof member === 'object'
      ? `${member.firstName ?? ''} ${member.lastName ?? ''}`.trim()
      : '';
    result.push({
      teamMember: {
        _id: memberId,
        name: name || 'Team member',
        department: member && typeof member === 'object' ? member.department ?? null : null,
      },
      peak: worst?.total ?? 0,
      overloaded: (worst?.total ?? 0) > MAX_UTILISATION,
      periods,
    });
  }
  return result.sort((a, b) => b.peak - a.peak || a.teamMember.name.localeCompare(b.teamMember.name));
}

/**
 * The daily overload alert.
 *
 * Looks a month ahead from today (organisation time) for anyone whose
 * committed allocations exceed 100% on some day, and tells them — and their
 * manager — once per organisation day, in-app and by email, each subject to
 * the recipient's 'allocations' preference. Returns how many members were
 * alerted.
 */
export async function runOverloadAlerts(): Promise<number> {
  const { day: today, key: todayKey } = await orgToday();
  const horizon = new Date(today.getTime() + (OVERLOAD_LOOKAHEAD_DAYS - 1) * DAY_MS);
  const overloaded = (await memberUtilisation({ from: today, to: horizon })).filter(m => m.overloaded);

  let alerted = 0;
  for (const entry of overloaded) {
    const worst = peakOf(entry.periods.filter(p => p.total > MAX_UTILISATION));
    if (!worst) continue;

    try {
      await AllocationAlert.create({
        teamMember: entry.teamMember._id,
        day: todayKey,
        peak: worst.total,
        peakFrom: worst.from,
      });
    } catch (error: any) {
      if (error?.code === 11000) continue; // already alerted today
      throw error;
    }

    const member = await TeamMember.findById(entry.teamMember._id)
      .select('firstName lastName userId manager status')
      .lean<{ firstName?: string; lastName?: string; userId?: unknown; manager?: unknown; status?: string }>();
    if (!member || member.status !== 'active') continue;

    const span = worst.from.getTime() === worst.to.getTime()
      ? `on ${formatStoredDay(worst.from)}`
      : `from ${formatStoredDay(worst.from)} to ${formatStoredDay(worst.to)}`;
    const projects = worst.allocations.map(a => a.projectName ?? 'a project').join(', ');

    if (member.userId) {
      // notifyUser applies the member's 'allocations' preference to each
      // channel separately.
      await notifyUser({
        userId: String(member.userId),
        type: 'ALLOCATION_OVERLOAD',
        title: 'You are allocated over 100%',
        message: `Your project allocations total ${worst.total}% ${span} (${projects}). Talk to your manager about rebalancing.`,
        category: 'allocations',
        email: { subject: 'Resource overload alert', linkPath: '/dashboard/allocations' },
      });
    }

    if (member.manager) {
      const manager = await TeamMember.findById(member.manager).select('userId').lean<{ userId?: unknown }>();
      if (manager?.userId && String(manager.userId) !== String(member.userId ?? '')) {
        await notifyUser({
          userId: String(manager.userId),
          type: 'ALLOCATION_OVERLOAD',
          title: 'A team member is over-allocated',
          message: `${entry.teamMember.name} is allocated ${worst.total}% ${span} (${projects}).`,
          category: 'allocations',
          email: { subject: 'Team member over-allocated', linkPath: '/dashboard/allocations' },
        });
      }
    }
    alerted += 1;
  }

  if (alerted > 0) logger.info(`[Allocations] Overload alerts sent for ${alerted} team member(s)`);
  return alerted;
}
