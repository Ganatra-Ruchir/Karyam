/**
 * Payroll runs: who is paid for a month, on what structure, for how many days,
 * and the arithmetic (services/payroll/calculator) applied to all of it.
 *
 * Attendance comes only from getMonthlyAttendanceSummary (owned by Time &
 * Attendance). If it cannot answer, the member is paid on their joining/leaving
 * dates alone and the payslip is flagged, so an approver sees it.
 */
import mongoose from 'mongoose';
import PayrollRun, { IPayrollRun } from '../../models/payroll/PayrollRun';
import Payslip, { IPayslip, IPayslipAttendance } from '../../models/payroll/Payslip';
import Salary from '../../models/Salary';
import TeamMember from '../../models/TeamMember';
import Separation from '../../models/Separation';
import StatutoryCompliance from '../../models/StatutoryCompliance';
import { resolveOrgTimeZone } from '../../models/AdminSettings';
import { zonedDayStartInstant, zonedDayEndInstant } from '../../constants/workingHours';
import { getMonthlyAttendanceSummary } from '../attendanceSummaryService';
import { computePayslip, computeAdjustmentPayslip, financialYearStart, SalaryStructure, StatutoryFlags, CalcResult } from './calculator';
import { getPayrollSettings, PayrollSettingsView } from './settingsService';
import { daysInMonth } from '../finance/money';
import { maskDecrypted } from '../finance/fieldCrypto';
import { logger } from '../../utils/logger';

const toPaise = (rupees: unknown): number => Math.round((Number(rupees) || 0) * 100);

export async function monthBounds(year: number, month: number): Promise<{ start: Date; end: Date; timeZone: string }> {
  const timeZone = await resolveOrgTimeZone();
  return {
    start: zonedDayStartInstant(new Date(Date.UTC(year, month - 1, 1)), timeZone),
    end: zonedDayEndInstant(new Date(Date.UTC(year, month - 1, daysInMonth(year, month))), timeZone),
    timeZone,
  };
}

/** The salary structure in force for some part of the month: the latest one effective by month end. */
async function effectiveSalary(teamMemberId: unknown, start: Date, end: Date) {
  return Salary.findOne({
    teamMember: teamMemberId,
    effectiveFrom: { $lte: end },
    $or: [{ effectiveTo: { $exists: false } }, { effectiveTo: null }, { effectiveTo: { $gte: start } }],
  }).sort({ effectiveFrom: -1, createdAt: -1 }).lean();
}

export const structureFromSalary = (salary: any): SalaryStructure => ({
  basicPaise: toPaise(salary?.basicSalary),
  hraPaise: toPaise(salary?.allowances?.hra),
  transportPaise: toPaise(salary?.allowances?.transport),
  medicalPaise: toPaise(salary?.allowances?.medical),
  otherAllowancePaise: toPaise(salary?.allowances?.other),
  // Tax and PF on the structure are estimates; payroll computes the statutory
  // figures itself. Insurance and other deductions are fixed and carried over.
  insurancePaise: toPaise(salary?.deductions?.insurance),
  otherDeductionPaise: toPaise(salary?.deductions?.other),
});

function statutoryFlags(compliance: any, settings: PayrollSettingsView, member: any): StatutoryFlags {
  return {
    pfApplicable: compliance ? compliance.pfApplicable !== false : true,
    esiApplicable: compliance ? compliance.esiApplicable !== false : true,
    ptApplicable: compliance ? !!compliance.ptApplicable : !!settings.pt.defaultState,
    ptState: compliance?.ptState || settings.pt.defaultState,
    taxRegime: compliance?.taxRegime === 'old' || compliance?.taxRegime === 'new' ? compliance.taxRegime : settings.tds.defaultRegime,
    gender: member?.gender,
  };
}

const zonedYmd = (d: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
};

/** Days in the month the member was employed, from joining and last working dates. */
function employedDays(year: number, month: number, hireDate: Date | undefined, lastWorkingDate: Date | undefined, timeZone: string): number {
  const total = daysInMonth(year, month);
  let first = 1;
  let last = total;
  if (hireDate) {
    const h = zonedYmd(new Date(hireDate), timeZone);
    if (h.y > year || (h.y === year && h.m > month)) return 0;
    if (h.y === year && h.m === month) first = h.d;
  }
  if (lastWorkingDate) {
    const l = zonedYmd(new Date(lastWorkingDate), timeZone);
    if (l.y < year || (l.y === year && l.m < month)) return 0;
    if (l.y === year && l.m === month) last = l.d;
  }
  return Math.max(0, last - first + 1);
}

async function attendanceFor(
  member: any,
  year: number,
  month: number,
  lastWorkingDate: Date | undefined,
  timeZone: string,
): Promise<{ attendance: IPayslipAttendance; warning?: string }> {
  try {
    const s = await getMonthlyAttendanceSummary(member._id, year, month);
    return {
      attendance: {
        calendarDays: s.calendarDays,
        workingDays: s.workingDays,
        presentDays: s.presentDays,
        paidLeaveDays: s.paidLeaveDays,
        lopDays: s.lopDays,
        payableDays: s.payableDays,
        overtimeHours: s.overtimeHours,
        isFinal: s.isFinal,
        pendingDates: s.pendingDates ?? [],
        source: 'attendance',
      },
      warning: s.isFinal ? undefined : `Attendance not final (${(s.pendingDates ?? []).length} day(s) pending)`,
    };
  } catch (error: any) {
    logger.warn('Attendance summary unavailable for payroll', { teamMember: String(member._id), error: error?.message });
    const calendarDays = daysInMonth(year, month);
    const payable = employedDays(year, month, member.hireDate, lastWorkingDate, timeZone);
    return {
      attendance: {
        calendarDays, workingDays: payable, presentDays: payable, paidLeaveDays: 0, lopDays: calendarDays - payable,
        payableDays: payable, overtimeHours: 0, isFinal: false, pendingDates: [], source: 'fallback',
      },
      warning: 'Attendance summary unavailable; paid on joining/leaving dates only',
    };
  }
}

/** Taxable income and TDS from this financial year's frozen runs before `month`. */
async function yearToDate(teamMemberId: unknown, year: number, month: number, excludeRun?: unknown) {
  const fy = financialYearStart(year, month);
  const before = [
    ...Array.from({ length: 9 }, (_, i) => ({ year: fy, month: i + 4 })),
    ...Array.from({ length: 3 }, (_, i) => ({ year: fy + 1, month: i + 1 })),
  ].filter((p) => p.year < year || (p.year === year && p.month < month));
  if (!before.length) return { taxableGrossPaise: 0, tdsPaise: 0 };
  const frozenRuns = await PayrollRun.find({ status: { $in: ['approved', 'paid', 'locked'] }, $or: before }).select('_id').lean();
  const ids = frozenRuns.map((r) => r._id).filter((id) => String(id) !== String(excludeRun ?? ''));
  if (!ids.length) return { taxableGrossPaise: 0, tdsPaise: 0 };
  const [agg] = await Payslip.aggregate([
    { $match: { run: { $in: ids }, teamMember: new mongoose.Types.ObjectId(String(teamMemberId)) } },
    { $group: { _id: null, taxable: { $sum: '$taxableGrossPaise' }, tds: { $sum: '$tdsPaise' } } },
  ]);
  return { taxableGrossPaise: agg?.taxable ?? 0, tdsPaise: agg?.tds ?? 0 };
}

const applyResult = (slip: any, result: CalcResult, extraWarnings: string[]) => {
  slip.earnings = result.earnings;
  slip.deductions = result.deductions;
  slip.employerContributions = result.employerContributions;
  slip.grossPaise = result.grossPaise;
  slip.totalDeductionsPaise = result.totalDeductionsPaise;
  slip.netPaise = result.netPaise;
  slip.employerCostPaise = result.employerCostPaise;
  slip.taxableGrossPaise = result.taxableGrossPaise;
  slip.tdsPaise = result.tdsPaise;
  slip.warnings = [...extraWarnings, ...result.warnings];
};

const adjustmentLines = (slip: any) =>
  (slip.adjustments ?? []).map((a: any) => ({ kind: a.kind, label: a.label, amountPaise: a.amountPaise }));

/** Re-run the arithmetic for one payslip from what is stored on it (used after a manual edit). */
export async function recalculatePayslip(slip: IPayslip, run: IPayrollRun): Promise<IPayslip> {
  if (run.type === 'adjustment') {
    applyResult(slip, computeAdjustmentPayslip(adjustmentLines(slip)), []);
    return slip.save();
  }
  const settings = await getPayrollSettings();
  const [salary, compliance, member] = await Promise.all([
    slip.salary ? Salary.findById(slip.salary).lean() : null,
    StatutoryCompliance.findOne({ teamMemberId: slip.teamMember }).lean(),
    TeamMember.findById(slip.teamMember).select('gender').lean(),
  ]);
  const attendance = { ...(slip.attendance as any)?.toObject?.() ?? slip.attendance };
  if (typeof slip.payableDaysOverride?.value === 'number') attendance.payableDays = slip.payableDaysOverride.value;
  const result = computePayslip({
    year: run.year,
    month: run.month,
    structure: structureFromSalary(salary),
    statutory: statutoryFlags(compliance, settings, member),
    attendance,
    settings,
    ytd: await yearToDate(slip.teamMember, run.year, run.month, run._id),
    overrides: (slip.overrides ?? []).map((o) => ({ code: o.code, amountPaise: o.amountPaise })),
    adjustments: adjustmentLines(slip),
  });
  applyResult(slip, result, (slip.warnings ?? []).filter((w) => w.startsWith('Attendance')));
  return slip.save();
}

/** The run's header totals, recomputed from its payslips. */
export async function runTotals(runId: unknown) {
  const id = new mongoose.Types.ObjectId(String(runId));
  const [[agg], [employer]] = await Promise.all([
    Payslip.aggregate([
      { $match: { run: id } },
      { $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$grossPaise' }, deductions: { $sum: '$totalDeductionsPaise' }, net: { $sum: '$netPaise' } } },
    ]),
    Payslip.aggregate([
      { $match: { run: id } },
      { $unwind: '$employerContributions' },
      { $group: { _id: null, total: { $sum: '$employerContributions.amountPaise' } } },
    ]),
  ]);
  return {
    memberCount: agg?.count ?? 0,
    totals: {
      grossPaise: agg?.gross ?? 0,
      deductionsPaise: agg?.deductions ?? 0,
      netPaise: agg?.net ?? 0,
      employerContributionsPaise: employer?.total ?? 0,
    },
  };
}

export const memberName = (m: any): string =>
  [m?.firstName, m?.lastName].filter(Boolean).join(' ') || m?.teamMemberId || 'Team member';

function snapshot(member: any, compliance: any) {
  return {
    name: memberName(member),
    teamMemberId: member.teamMemberId,
    department: member.department,
    position: member.position,
    email: member.email,
    hireDate: member.hireDate,
    panMasked: maskDecrypted(compliance?.panNumber),
    uanMasked: maskDecrypted(compliance?.uanNumber),
    bankAccountMasked: maskDecrypted(compliance?.bankAccountNumber),
  };
}

/**
 * (Re)compute every payslip of a regular run. Manual overrides, adjustment
 * lines, payable-day overrides and release state on existing payslips survive.
 */
export async function computeRegularRun(run: IPayrollRun): Promise<{ warnings: string[] }> {
  const settings = await getPayrollSettings();
  const { start, end, timeZone } = await monthBounds(run.year, run.month);

  const leavers = await Separation.find({
    status: { $in: ['approved', 'completed'] },
    lastWorkingDate: { $gte: start, $lte: end },
  }).select('teamMember lastWorkingDate').lean();
  const lastDay = new Map(leavers.map((s: any) => [String(s.teamMember), s.lastWorkingDate as Date]));

  const members = await TeamMember.find({
    hireDate: { $lte: end },
    $or: [{ status: 'active' }, { _id: { $in: leavers.map((s: any) => s.teamMember) } }],
  }).select('firstName lastName teamMemberId department position email hireDate gender status').lean();

  const runWarnings: string[] = [];
  const existing = new Map((await Payslip.find({ run: run._id })).map((p) => [String(p.teamMember), p]));
  const seen = new Set<string>();

  for (const member of members) {
    const id = String(member._id);
    const salary = await effectiveSalary(member._id, start, end);
    if (!salary) {
      runWarnings.push(`${memberName(member)} has no salary structure for this month and was left out`);
      continue;
    }
    const compliance = await StatutoryCompliance.findOne({ teamMemberId: member._id }).lean();
    const { attendance, warning } = await attendanceFor(member, run.year, run.month, lastDay.get(id), timeZone);
    const prior = existing.get(id);
    if (attendance.payableDays <= 0 && !prior?.adjustments?.length && typeof prior?.payableDaysOverride?.value !== 'number') continue;

    const flags = statutoryFlags(compliance, settings, member);
    const slip: any = prior ?? new Payslip({ run: run._id, runType: 'regular', teamMember: member._id, year: run.year, month: run.month });
    slip.member = snapshot(member, compliance);
    slip.salary = salary._id;
    slip.attendance = attendance;
    slip.taxRegime = flags.taxRegime;
    slip.ptState = flags.ptState;

    const effective = { ...attendance };
    if (typeof slip.payableDaysOverride?.value === 'number') effective.payableDays = slip.payableDaysOverride.value;
    const result = computePayslip({
      year: run.year,
      month: run.month,
      structure: structureFromSalary(salary),
      statutory: flags,
      attendance: effective,
      settings,
      ytd: await yearToDate(member._id, run.year, run.month, run._id),
      overrides: (slip.overrides ?? []).map((o: any) => ({ code: o.code, amountPaise: o.amountPaise })),
      adjustments: adjustmentLines(slip),
    });
    applyResult(slip, result, warning ? [warning] : []);
    await slip.save();
    seen.add(id);
  }

  // Members no longer eligible (left, structure removed) drop out of the run.
  const stale = [...existing.entries()].filter(([id]) => !seen.has(id)).map(([, p]) => p._id);
  if (stale.length) await Payslip.deleteMany({ _id: { $in: stale } });

  const nonFinal = await Payslip.countDocuments({ run: run._id, 'attendance.isFinal': false });
  if (nonFinal) runWarnings.push(`${nonFinal} payslip(s) are based on attendance that is not final`);
  const negative = await Payslip.countDocuments({ run: run._id, netPaise: { $lt: 0 } });
  if (negative) runWarnings.push(`${negative} payslip(s) have negative net pay`);
  if (!settings.tds.verified) runWarnings.push('Income tax slabs are the shipped defaults and have not been marked verified');
  const unverifiedPt = settings.pt.states.filter((s) => !s.verified).map((s) => s.state);
  if (unverifiedPt.length) runWarnings.push(`Professional tax tables not verified: ${unverifiedPt.join(', ')}`);
  return { warnings: runWarnings };
}

/** Recalculate an adjustment run's payslips (manual lines only). */
export async function computeAdjustmentRun(run: IPayrollRun): Promise<{ warnings: string[] }> {
  const slips = await Payslip.find({ run: run._id });
  for (const slip of slips) {
    applyResult(slip, computeAdjustmentPayslip(adjustmentLines(slip)), []);
    await slip.save();
  }
  return { warnings: slips.length ? [] : ['This adjustment run has no team members yet'] };
}

/** Add a member to an adjustment run (an empty payslip, filled with adjustment lines). */
export async function addMemberToAdjustmentRun(run: IPayrollRun, teamMemberId: string): Promise<IPayslip | null> {
  const member = await TeamMember.findById(teamMemberId)
    .select('firstName lastName teamMemberId department position email hireDate').lean();
  if (!member) return null;
  const existing = await Payslip.findOne({ run: run._id, teamMember: teamMemberId });
  if (existing) return existing;
  const compliance = await StatutoryCompliance.findOne({ teamMemberId }).lean();
  return Payslip.create({
    run: run._id, runType: 'adjustment', teamMember: member._id, year: run.year, month: run.month,
    member: snapshot(member, compliance),
    attendance: {
      calendarDays: daysInMonth(run.year, run.month), workingDays: 0, presentDays: 0, paidLeaveDays: 0, lopDays: 0,
      payableDays: 0, overtimeHours: 0, isFinal: true, pendingDates: [], source: 'manual',
    },
  });
}

/** Payslip settings snapshot kept on the run for audit. */
export const settingsSnapshot = async () => {
  const s = await getPayrollSettings();
  return { pf: s.pf, esi: s.esi, overtime: s.overtime, pt: s.pt, tds: s.tds };
};
