/**
 * Leave balances: seeding, accrual, charging, refunds, carry-forward, comp-off
 * credits and transfers — one implementation of each.
 *
 * The available formula, everywhere:
 *
 *   available = total + carriedForward + received − used − encashed − donated − expired
 *
 * `total` is the year's entitlement: the pro-rated annual quota for annual
 * categories, and the sum of the LeaveAccrual ledger for monthly ones (so a
 * monthly category is never seeded with the full year and then credited again
 * each month, and re-running an accrual changes nothing).
 *
 * Running out never refuses an absence. Days beyond what is available are
 * recorded against the organisation's overflow category (paid or unpaid, from
 * the policy), and the request carries how it was split.
 */
import mongoose, { ClientSession } from 'mongoose';
import LeaveBalance, { ILeaveBalance } from '../models/LeaveBalance';
import LeavePolicy from '../models/LeavePolicy';
import LeaveAccrual from '../models/LeaveAccrual';
import LeaveQuota from '../models/LeaveQuota';
import TeamMember from '../models/TeamMember';
import CompOff from '../models/CompOff';
import { drawsFromPool, splitAgainstPool } from '../constants/leavePool';
import { orgClock } from './orgClock';
import { logger } from '../utils/logger';

export const COMP_OFF_LEAVE_TYPE = 'comp-off';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const roundHalf = (n: number): number => Math.round(n * 2) / 2;

export interface BalanceEntryLike {
  leaveType: string;
  total?: number;
  used?: number;
  carriedForward?: number;
  encashed?: number;
  donated?: number;
  received?: number;
  expired?: number;
  available?: number;
}

export const availableOf = (e: BalanceEntryLike | undefined | null): number =>
  e
    ? round2((e.total ?? 0) + (e.carriedForward ?? 0) + (e.received ?? 0)
      - (e.used ?? 0) - (e.encashed ?? 0) - (e.donated ?? 0) - (e.expired ?? 0))
    : 0;

const zeroEntry = (leaveType: string) => ({
  leaveType, total: 0, used: 0, carriedForward: 0, encashed: 0, available: 0,
  donated: 0, received: 0, negativeBalance: 0, negativeBalanceApproved: false, expired: 0,
});

/** The policy covering this member: their department's, else the default one. */
export async function policyForMember(teamMemberId: unknown): Promise<any | null> {
  const member = await TeamMember.findById(teamMemberId).select('department').lean<{ department?: string }>();
  return (member?.department ? await LeavePolicy.findOne({ department: member.department }).lean() : null)
    ?? await LeavePolicy.findOne({ isDefault: true }).lean();
}

export function policyCategory(policy: any, leaveType: string): any | undefined {
  return policy?.leaveTypes?.find((lt: any) => lt.type === leaveType);
}

/** What days beyond the allowance count as. */
export const overflowTypeFor = (policy: any): 'paid' | 'unpaid' =>
  policy?.annualLeavePool?.overflowLeaveType === 'paid' ? 'paid' : 'unpaid';

/* ------------------------------------------------------------------ *
 * Entitlement
 * ------------------------------------------------------------------ */

interface Entitlement {
  /** The full-year allowance after tenure, before pro-rating. */
  fullYear: number;
  /** The pro-rated allowance for annual categories. */
  annualQuota: number;
  /** The credit for each month of a monthly category. */
  monthlyCredit: number;
  /** First month (1–12) the member is entitled to; 13 when they join after the year. */
  firstMonth: number;
  isProrated: boolean;
}

/**
 * The first month a member earns for: a joiner on or before the 15th earns that
 * month, a later joiner from the next one — the common Indian payroll convention.
 */
function firstEntitledMonth(hireDate: Date | undefined, year: number): number {
  if (!hireDate) return 1;
  const hire = new Date(hireDate);
  const hy = hire.getUTCFullYear();
  if (hy < year) return 1;
  if (hy > year) return 13;
  return hire.getUTCMonth() + 1 + (hire.getUTCDate() > 15 ? 1 : 0);
}

function tenureAdjustment(hireDate: Date | undefined, year: number): number {
  if (!hireDate) return 0;
  const years = (Date.UTC(year, 0, 1) - new Date(hireDate).getTime()) / (365.25 * 86_400_000);
  if (years >= 5) return 2;
  if (years >= 3) return 1;
  return 0;
}

function entitlementFor(category: any, hireDate: Date | undefined, year: number): Entitlement {
  if (category?.unlimited) return { fullYear: 0, annualQuota: 0, monthlyCredit: 0, firstMonth: 1, isProrated: false };
  const base = Number(category?.totalDays) || 0;
  const fullYear = base > 0 ? base + tenureAdjustment(hireDate, year) : 0;
  const firstMonth = firstEntitledMonth(hireDate, year);
  const months = Math.max(0, 13 - firstMonth);
  return {
    fullYear,
    annualQuota: roundHalf((fullYear * months) / 12),
    monthlyCredit: round2(fullYear / 12),
    firstMonth,
    isProrated: months < 12,
  };
}

/** Record the member's quota for each category (LeaveQuota is the audit of how it was worked out). */
export async function calculateQuotas(teamMemberId: unknown, year: number) {
  const member = await TeamMember.findById(teamMemberId).select('hireDate department').lean<{ hireDate?: Date }>();
  if (!member) return null;
  const policy = await policyForMember(teamMemberId);
  if (!policy) return null;
  const quotas = [];
  for (const category of policy.leaveTypes ?? []) {
    if (category.unlimited) continue;
    const ent = entitlementFor(category, member.hireDate, year);
    const quota = await LeaveQuota.findOneAndUpdate(
      { teamMember: teamMemberId, year, leaveType: category.type },
      {
        $set: {
          joiningDate: member.hireDate ?? new Date(Date.UTC(year, 0, 1)),
          isProrated: ent.isProrated,
          proratedMonths: Math.max(0, 13 - ent.firstMonth),
          baseQuota: Number(category.totalDays) || 0,
          proratedQuota: ent.annualQuota,
          tenureAdjustment: ent.fullYear - (Number(category.totalDays) || 0),
          finalQuota: category.accrualType === 'monthly' ? round2(ent.monthlyCredit * Math.max(0, 13 - ent.firstMonth)) : ent.annualQuota,
          calculatedAt: new Date(),
        },
      },
      { upsert: true, new: true },
    );
    quotas.push(quota);
  }
  return quotas;
}

/* ------------------------------------------------------------------ *
 * Seeding and accrual
 * ------------------------------------------------------------------ */

/** The month accrual has run through for `year` as of today: 12 for a past year, 0 for a future one. */
async function accruedThroughMonth(year: number): Promise<number> {
  const clock = await orgClock();
  if (year < clock.year) return 12;
  if (year > clock.year) return 0;
  return clock.month;
}

/**
 * The member's balance row for the year, created (and topped up with any
 * category the policy has gained) when needed. Never creates an empty row: a
 * row exists only with the policy's categories seeded on it.
 */
export async function ensureLeaveBalance(
  teamMemberId: unknown,
  year: number,
  session?: ClientSession,
): Promise<ILeaveBalance | null> {
  const memberId = String(teamMemberId);
  let balance = await LeaveBalance.findOne({ teamMember: memberId, year }).session(session ?? null);
  const policy = await policyForMember(memberId);
  const member = await TeamMember.findById(memberId).select('hireDate').lean<{ hireDate?: Date }>();
  if (!member) return balance;

  const clock = await orgClock();
  // Carry forward only out of a year that has finished; next year's row seeded
  // in December starts at zero and the year-end run fills it in.
  const prevFinished = year - 1 < clock.year;
  const prev = prevFinished
    ? await LeaveBalance.findOne({ teamMember: memberId, year: year - 1 }).session(session ?? null).lean()
    : null;

  const categories: any[] = policy?.leaveTypes ?? [];
  const seedFor = (category: any) => {
    const ent = entitlementFor(category, member.hireDate, year);
    const prevEntry = prev?.balances?.find((b: any) => b.leaveType === category.type);
    const limit = Number(category.carryForwardLimit) || 0;
    return {
      ...zeroEntry(category.type),
      total: category.accrualType === 'monthly' ? 0 : ent.annualQuota,
      carriedForward: prevEntry && limit > 0 && !category.unlimited ? Math.min(Math.max(availableOf(prevEntry), 0), limit) : 0,
    };
  };
  const compOffSeed = () => {
    const prevEntry = prev?.balances?.find((b: any) => b.leaveType === COMP_OFF_LEAVE_TYPE);
    return { ...zeroEntry(COMP_OFF_LEAVE_TYPE), carriedForward: prevEntry ? Math.max(availableOf(prevEntry), 0) : 0 };
  };

  if (!balance) {
    const seeded = [...categories.map(seedFor), compOffSeed()];
    // $setOnInsert: two first reads racing each other read the winner's row instead of failing on the unique index.
    balance = await LeaveBalance.findOneAndUpdate(
      { teamMember: memberId, year },
      { $setOnInsert: { teamMember: memberId, year, balances: seeded, compOffBalance: 0 } },
      { new: true, upsert: true, setDefaultsOnInsert: true, session },
    );
    if (categories.some(c => c.accrualType === 'monthly')) {
      await accrueThrough(memberId, year, await accruedThroughMonth(year), session);
    }
  } else {
    const present = new Set(balance.balances.map(b => b.leaveType));
    const missing = [
      ...categories.filter(c => !present.has(c.type)).map(seedFor),
      ...(present.has(COMP_OFF_LEAVE_TYPE) ? [] : [compOffSeed()]),
    ];
    if (missing.length) {
      for (const entry of missing) {
        await LeaveBalance.updateOne(
          { _id: balance._id, 'balances.leaveType': { $ne: entry.leaveType } },
          { $push: { balances: entry } },
          { session },
        );
      }
      if (missing.some(e => categories.find(c => c.type === e.leaveType)?.accrualType === 'monthly')) {
        await accrueThrough(memberId, year, await accruedThroughMonth(year), session);
      }
    }
  }
  await recalculateAvailable(memberId, year, session);
  return LeaveBalance.findOne({ teamMember: memberId, year }).session(session ?? null);
}

/**
 * Credit monthly categories for every month up to `throughMonth`, through the
 * ledger. Each (member, year, month, category) has exactly one ledger row —
 * the unique index guarantees it — and the balance's `total` is SET to the
 * ledger's sum, so running this twice, or after a crash half-way, converges on
 * the same number instead of crediting again.
 */
export async function accrueThrough(
  teamMemberId: unknown,
  year: number,
  throughMonth: number,
  session?: ClientSession,
): Promise<number> {
  const memberId = String(teamMemberId);
  const policy = await policyForMember(memberId);
  const member = await TeamMember.findById(memberId).select('hireDate').lean<{ hireDate?: Date }>();
  if (!policy || !member) return 0;
  let credited = 0;
  for (const category of (policy.leaveTypes ?? []).filter((c: any) => c.accrualType === 'monthly' && !c.unlimited)) {
    const ent = entitlementFor(category, member.hireDate, year);
    for (let month = ent.firstMonth; month <= Math.min(throughMonth, 12); month += 1) {
      try {
        const result = await LeaveAccrual.updateOne(
          { teamMember: memberId, year, month, leaveType: category.type },
          {
            $setOnInsert: {
              accruedDays: ent.monthlyCredit,
              cumulativeAccrued: round2(ent.monthlyCredit * (month - ent.firstMonth + 1)),
              processedDate: new Date(),
              status: 'processed',
            },
          },
          { upsert: true, session },
        );
        if (result.upsertedCount) credited += 1;
      } catch (error: any) {
        // A concurrent run inserted the same row first: that is the outcome we want.
        if (error?.code !== 11000) throw error;
      }
    }
    const [sum] = await LeaveAccrual.aggregate([
      { $match: { teamMember: new mongoose.Types.ObjectId(memberId), year, leaveType: category.type, status: 'processed' } },
      { $group: { _id: null, total: { $sum: '$accruedDays' } } },
    ]).session(session ?? null);
    await LeaveBalance.updateOne(
      { teamMember: memberId, year },
      { $set: { 'balances.$[e].total': round2(sum?.total ?? 0) } },
      { arrayFilters: [{ 'e.leaveType': category.type }], session },
    );
  }
  await recalculateAvailable(memberId, year, session);
  return credited;
}

/** The monthly accrual for every active member. Safe to run more than once. */
export async function processMonthlyAccrual(year: number, month: number) {
  const members = await TeamMember.find({ status: 'active' }).select('_id').lean();
  const results = { members: 0, credited: 0, failed: 0, errors: [] as Array<{ teamMember: string; error: string }> };
  for (const m of members) {
    try {
      await ensureLeaveBalance(m._id, year);
      results.credited += await accrueThrough(m._id, year, month);
      results.members += 1;
    } catch (error: any) {
      results.failed += 1;
      results.errors.push({ teamMember: String(m._id), error: error?.message ?? 'unknown error' });
    }
  }
  return results;
}

/* ------------------------------------------------------------------ *
 * Entry arithmetic
 * ------------------------------------------------------------------ */

type EntryField = 'total' | 'used' | 'carriedForward' | 'encashed' | 'donated' | 'received' | 'expired';

/** Add `amount` to one field of one category, creating the category's entry if the row lacks it. */
export async function incEntry(
  teamMemberId: unknown,
  year: number,
  leaveType: string,
  field: EntryField,
  amount: number,
  session?: ClientSession,
): Promise<void> {
  if (!amount) return;
  const memberId = String(teamMemberId);
  await LeaveBalance.updateOne(
    { teamMember: memberId, year, 'balances.leaveType': { $ne: leaveType } },
    { $push: { balances: zeroEntry(leaveType) } },
    { session },
  );
  await LeaveBalance.updateOne(
    { teamMember: memberId, year },
    { $inc: { [`balances.$[e].${field}`]: round2(amount) } },
    { arrayFilters: [{ 'e.leaveType': leaveType }], session },
  );
}

/** Rewrite every entry's `available` (and the legacy compOffBalance) from its components. */
export async function recalculateAvailable(teamMemberId: unknown, year: number, session?: ClientSession): Promise<void> {
  const balance = await LeaveBalance.findOne({ teamMember: String(teamMemberId), year }).session(session ?? null);
  if (!balance) return;
  let changed = false;
  for (const entry of balance.balances) {
    const next = availableOf(entry);
    if (entry.available !== next) { entry.available = next; changed = true; }
  }
  const compOff = availableOf(balance.balances.find(b => b.leaveType === COMP_OFF_LEAVE_TYPE));
  if (balance.compOffBalance !== compOff) { balance.compOffBalance = compOff; changed = true; }
  if (changed) await balance.save({ session });
}

/* ------------------------------------------------------------------ *
 * Comp-off credits
 * ------------------------------------------------------------------ */

/** Comp-off days the member can still draw on: approved, unexpired, not fully used. */
export async function compOffAvailable(teamMemberId: unknown, asOf: Date, session?: ClientSession) {
  const credits = await CompOff.find({
    teamMember: teamMemberId,
    status: 'approved',
    expiryDate: { $gte: asOf },
  }).sort({ expiryDate: 1 }).session(session ?? null);
  const remaining = credits.map(c => ({ doc: c, left: round2((c.daysEarned ?? 0) - (c.daysUsed ?? 0)) })).filter(c => c.left > 0);
  return { total: round2(remaining.reduce((s, c) => s + c.left, 0)), credits: remaining };
}

/** Book an approved comp-off as a credit on the comp-off balance. */
export async function creditCompOff(compOffId: unknown, session?: ClientSession): Promise<void> {
  const compOff = await CompOff.findById(compOffId).session(session ?? null);
  if (!compOff) return;
  const { year } = await orgClock();
  await ensureLeaveBalance(compOff.teamMember, year, session);
  await incEntry(compOff.teamMember, year, COMP_OFF_LEAVE_TYPE, 'total', compOff.daysEarned, session);
  compOff.creditYear = year;
  await compOff.save({ session });
  await recalculateAvailable(compOff.teamMember, year, session);
}

/** Lapse every approved comp-off past its expiry, debiting what was left of it. */
export async function expireCompOffs(): Promise<{ expired: number; members: string[] }> {
  const clock = await orgClock();
  const due = await CompOff.find({ status: 'approved', expiryDate: { $lt: clock.today } });
  const members = new Set<string>();
  let expired = 0;
  for (const compOff of due) {
    const left = round2((compOff.daysEarned ?? 0) - (compOff.daysUsed ?? 0));
    const claimed = await CompOff.findOneAndUpdate(
      { _id: compOff._id, status: 'approved' },
      { $set: { status: 'expired' } },
      { new: true },
    );
    if (!claimed) continue;
    expired += 1;
    if (left > 0) {
      try {
        await ensureLeaveBalance(compOff.teamMember, clock.year);
        await incEntry(compOff.teamMember, clock.year, COMP_OFF_LEAVE_TYPE, 'expired', left);
        await recalculateAvailable(compOff.teamMember, clock.year);
        members.add(String(compOff.teamMember));
      } catch (error) {
        logger.error(`Comp-off ${compOff._id} expired but its balance debit failed: ${(error as Error).message}`);
      }
    }
  }
  return { expired, members: [...members] };
}

/* ------------------------------------------------------------------ *
 * Charging and refunding a leave
 * ------------------------------------------------------------------ */

export interface ChargeResult {
  chargedDays: number;
  overflowDays: number;
  overflowLeaveType?: 'paid' | 'unpaid';
  compOffAllocations: Array<{ compOff: mongoose.Types.ObjectId; days: number }>;
}

/** What `charge` would do, without writing anything — for the apply preview. */
export async function previewCharge(params: {
  teamMemberId: unknown;
  year: number;
  leaveType: string;
  days: number;
  /** Days already requested and still pending in the same category — reserved against the allowance. */
  pendingDays?: number;
  asOf: Date;
}): Promise<{ available: number; coveredDays: number; overflowDays: number; overflowLeaveType: 'paid' | 'unpaid'; unlimited: boolean }> {
  const policy = await policyForMember(params.teamMemberId);
  const overflowLeaveType = overflowTypeFor(policy);
  const category = policyCategory(policy, params.leaveType);
  if (category?.unlimited) {
    return { available: Infinity, coveredDays: params.days, overflowDays: 0, overflowLeaveType, unlimited: true };
  }
  let available: number;
  if (params.leaveType === COMP_OFF_LEAVE_TYPE) {
    available = (await compOffAvailable(params.teamMemberId, params.asOf)).total;
  } else {
    const balance = await LeaveBalance.findOne({ teamMember: String(params.teamMemberId), year: params.year }).lean();
    const pool = policy?.annualLeavePool;
    if (balance && drawsFromPool(pool, params.leaveType)) {
      available = splitAgainstPool(pool, balance.balances as any, Number.MAX_SAFE_INTEGER).pooledDays;
    } else {
      const entry = balance?.balances?.find((b: any) => b.leaveType === params.leaveType);
      available = entry ? availableOf(entry) : (category ? entitlementFor(category, undefined, params.year).annualQuota : 0);
    }
  }
  const usable = Math.max(0, round2(available - (params.pendingDays ?? 0)));
  const coveredDays = Math.min(params.days, usable);
  return { available: round2(available), coveredDays, overflowDays: round2(params.days - coveredDays), overflowLeaveType, unlimited: false };
}

/** Draw `days` of `leaveType` for an approved leave. Never refuses: the excess becomes overflow. */
export async function chargeLeave(params: {
  teamMemberId: unknown;
  year: number;
  leaveType: string;
  days: number;
  leaveStart: Date;
  leaveId: unknown;
  session?: ClientSession;
}): Promise<ChargeResult> {
  const { teamMemberId, year, leaveType, days, session } = params;
  const balance = await ensureLeaveBalance(teamMemberId, year, session);
  const policy = await policyForMember(teamMemberId);
  const category = policyCategory(policy, leaveType);
  const overflowType = overflowTypeFor(policy);
  const result: ChargeResult = { chargedDays: days, overflowDays: 0, compOffAllocations: [] };

  let covered = days;
  if (leaveType === COMP_OFF_LEAVE_TYPE) {
    const { credits } = await compOffAvailable(teamMemberId, toUtcDay(params.leaveStart), session);
    let need = days;
    for (const credit of credits) {
      if (need <= 0) break;
      const take = Math.min(credit.left, need);
      const nextUsed = round2((credit.doc.daysUsed ?? 0) + take);
      const updated = await CompOff.findOneAndUpdate(
        { _id: credit.doc._id, status: 'approved', daysUsed: credit.doc.daysUsed ?? 0 },
        { $set: { daysUsed: nextUsed, usedInLeave: params.leaveId, ...(nextUsed >= credit.doc.daysEarned ? { status: 'used' } : {}) } },
        { new: true, session },
      );
      if (!updated) continue;
      result.compOffAllocations.push({ compOff: credit.doc._id as mongoose.Types.ObjectId, days: take });
      need = round2(need - take);
    }
    covered = round2(days - need);
  } else if (category?.unlimited) {
    covered = days;
  } else if (balance && drawsFromPool(policy?.annualLeavePool, leaveType)) {
    covered = splitAgainstPool(policy.annualLeavePool, balance.balances as any, days).pooledDays;
  } else {
    const entry = balance?.balances.find(b => b.leaveType === leaveType);
    covered = Math.min(days, Math.max(availableOf(entry), 0));
  }

  covered = round2(covered);
  if (covered > 0) await incEntry(teamMemberId, year, leaveType, 'used', covered, session);
  const overflow = round2(days - covered);
  if (overflow > 0) {
    await incEntry(teamMemberId, year, overflowType, 'used', overflow, session);
    result.overflowDays = overflow;
    result.overflowLeaveType = overflowType;
  }
  await recalculateAvailable(teamMemberId, year, session);
  return result;
}

/** Give back exactly what `chargeLeave` took for this leave. */
export async function refundLeave(
  leave: {
    _id: unknown;
    teamMember: unknown;
    leaveType: string;
    totalDays: number;
    overflowDays?: number;
    overflowLeaveType?: string;
    startDate: Date;
    balanceYear?: number;
    compOffAllocations?: Array<{ compOff: unknown; days: number }>;
  },
  session?: ClientSession,
): Promise<void> {
  const memberId = String((leave.teamMember as any)?._id ?? leave.teamMember);
  const year = leave.balanceYear ?? new Date(leave.startDate).getUTCFullYear();
  const overflow = Math.min(Number(leave.overflowDays) || 0, leave.totalDays);
  const primary = round2(leave.totalDays - overflow);
  if (primary > 0) await incEntry(memberId, year, leave.leaveType, 'used', -primary, session);
  if (overflow > 0 && leave.overflowLeaveType) await incEntry(memberId, year, leave.overflowLeaveType, 'used', -overflow, session);
  for (const alloc of leave.compOffAllocations ?? []) {
    const doc = await CompOff.findById(alloc.compOff).session(session ?? null);
    if (!doc) continue;
    doc.daysUsed = Math.max(0, round2((doc.daysUsed ?? 0) - alloc.days));
    if (doc.status === 'used') doc.status = 'approved';
    if (doc.daysUsed === 0) doc.usedInLeave = undefined;
    await doc.save({ session });
  }
  await recalculateAvailable(memberId, year, session);
}

const toUtcDay = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/* ------------------------------------------------------------------ *
 * Year-end carry-forward
 * ------------------------------------------------------------------ */

/**
 * Carry each member's unused allowance out of a FINISHED year into the next,
 * capped per category. Sets the value rather than adding it, so a re-run (say
 * after a late cancellation refunded a December leave) corrects it instead of
 * doubling it. Comp-off credits carry in full — they lapse on their own expiry.
 */
export async function carryForward(fromYear: number): Promise<{ processed: number }> {
  const clock = await orgClock();
  if (!Number.isInteger(fromYear) || fromYear >= clock.year) {
    throw new Error('Carry-forward runs only for a year that has finished');
  }
  const toYear = fromYear + 1;
  const rows = await LeaveBalance.find({ year: fromYear }).lean();
  let processed = 0;
  for (const row of rows) {
    const member = await TeamMember.findById(row.teamMember).select('status').lean<{ status?: string }>();
    if (!member || member.status !== 'active') continue;
    const policy = await policyForMember(row.teamMember);
    await ensureLeaveBalance(row.teamMember, toYear);
    for (const entry of row.balances ?? []) {
      const category = policyCategory(policy, entry.leaveType);
      let carried = 0;
      if (entry.leaveType === COMP_OFF_LEAVE_TYPE) carried = Math.max(availableOf(entry), 0);
      else if (category && !category.unlimited) {
        carried = Math.min(Math.max(availableOf(entry), 0), Number(category.carryForwardLimit) || 0);
      }
      await LeaveBalance.updateOne(
        { teamMember: row.teamMember, year: toYear, 'balances.leaveType': { $ne: entry.leaveType } },
        { $push: { balances: zeroEntry(entry.leaveType) } },
      );
      await LeaveBalance.updateOne(
        { teamMember: row.teamMember, year: toYear },
        { $set: { 'balances.$[e].carriedForward': round2(carried) } },
        { arrayFilters: [{ 'e.leaveType': entry.leaveType }] },
      );
    }
    await recalculateAvailable(row.teamMember, toYear);
    processed += 1;
  }
  return { processed };
}
