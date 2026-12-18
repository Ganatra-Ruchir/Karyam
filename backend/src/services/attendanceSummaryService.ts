/**
 * Monthly attendance summary — the contract between Time & Attendance and
 * Payroll (gap audit TIME-29 / PAY-14).
 *
 * Payroll calls this; it never reads Attendance/Leave/Overtime directly. The
 * Time & Attendance module owns the implementation and the rules (weekly offs,
 * holidays by location, half days, paid vs unpaid leave, regularized days,
 * approved overtime).
 *
 * All dates are calendar days in the organisation's time zone.
 */
import type { Types } from 'mongoose';
import Attendance from '../models/Attendance';
import Leave from '../models/Leave';
import Overtime from '../models/Overtime';
import Separation from '../models/Separation';
import AttendanceRegularization from '../models/AttendanceRegularization';
import { buildCalendar, CalendarDay, loadMemberProfile, toDayStart } from './workCalendarService';
import { orgClock } from './orgClock';

export interface MonthlyAttendanceSummary {
  teamMemberId: string;
  year: number;
  /** 1–12 */
  month: number;
  /** Calendar days in the month. */
  calendarDays: number;
  /** Days the member was expected to work (excl. weekly offs and applicable holidays),
   *  pro-rated to their joining / last working day when those fall inside the month. */
  workingDays: number;
  /** Days actually present (half days count 0.5). */
  presentDays: number;
  /** Approved paid leave days (incl. comp-off used). */
  paidLeaveDays: number;
  /** Approved unpaid leave days + absent days with no leave = loss of pay. */
  lopDays: number;
  /** Days payable = calendarDays − lopDays (pro-rated for joiners/leavers). */
  payableDays: number;
  /** Approved overtime hours in the month. */
  overtimeHours: number;
  /** True when every day in the month is settled (no pending leave, review or regularization). */
  isFinal: boolean;
  /** Dates (YYYY-MM-DD) still pending a decision, when isFinal is false. */
  pendingDates: string[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const DAY_MS = 86_400_000;

/** How much of a day an attendance row is worth. A rejected or absent row is worth nothing. */
function presenceOf(row: any): number {
  if (!row || row.approvalStatus === 'rejected') return 0;
  if (row.reviewResolution === 'absent' || row.status === 'absent') return 0;
  if (row.reviewResolution === 'half_day' || row.status === 'half-day') return 0.5;
  return 1;
}

/**
 * The days an approved leave charged, in order, each with its weight, split
 * into paid and unpaid. Days beyond the allowance (overflow) are the LAST
 * charged days — the allowance is drawn first.
 */
async function chargedDaysOf(leave: any, profile: Awaited<ReturnType<typeof loadMemberProfile>>): Promise<Map<string, { paid: number; unpaid: number }>> {
  const out = new Map<string, { paid: number; unpaid: number }>();
  if (!profile) return out;
  const start = toDayStart(new Date(leave.startDate));
  const end = toDayStart(new Date(leave.endDate));
  const days = await buildCalendar(profile, start, end);
  const sandwiched = new Set<string>(leave.sandwichDates ?? []);
  const charged: CalendarDay[] = days.filter(d => d.kind === 'working' || sandwiched.has(d.key));
  const weights = charged.map(() => (leave.halfDay ? 0.5 : 1));
  const total = weights.reduce((s, w) => s + w, 0);
  // The stored total is authoritative; scale only if the calendar has since changed.
  const unpaidWholeLeave = leave.leaveType === 'unpaid';
  let unpaidLeft = unpaidWholeLeave ? total : (leave.overflowLeaveType === 'unpaid' ? Math.min(Number(leave.overflowDays) || 0, total) : 0);
  for (let i = charged.length - 1; i >= 0; i -= 1) {
    const unpaid = Math.min(weights[i], unpaidLeft);
    unpaidLeft = round2(unpaidLeft - unpaid);
    out.set(charged[i].key, { paid: round2(weights[i] - unpaid), unpaid });
  }
  return out;
}

/**
 * Implemented by the Time & Attendance module. Throws if the member does not exist.
 */
export async function getMonthlyAttendanceSummary(
  teamMemberId: string | Types.ObjectId,
  year: number,
  month: number,
): Promise<MonthlyAttendanceSummary> {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month ${year}-${month}`);
  }
  const memberId = String(teamMemberId);
  const profile = await loadMemberProfile(memberId);
  if (!profile) throw new Error(`Team member ${memberId} not found`);

  const clock = await orgClock();
  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const monthEnd = new Date(Date.UTC(year, month, 0));
  const calendarDays = monthEnd.getUTCDate();

  const separation = await Separation.findOne({ teamMember: memberId, status: { $in: ['approved', 'completed'] } })
    .sort({ lastWorkingDate: -1 })
    .select('lastWorkingDate')
    .lean<{ lastWorkingDate?: Date }>();
  const hire = profile.hireDate ? toDayStart(new Date(profile.hireDate)) : null;
  const last = separation?.lastWorkingDate ? toDayStart(new Date(separation.lastWorkingDate)) : null;
  const from = hire && hire > monthStart ? hire : monthStart;
  const to = last && last < monthEnd ? last : monthEnd;

  const base: MonthlyAttendanceSummary = {
    teamMemberId: memberId, year, month, calendarDays,
    workingDays: 0, presentDays: 0, paidLeaveDays: 0, lopDays: 0, payableDays: 0, overtimeHours: 0,
    isFinal: monthEnd < clock.today, pendingDates: [],
  };
  if (to < from) return base;
  const employedDays = Math.round((to.getTime() - from.getTime()) / DAY_MS) + 1;

  const [calendar, attendance, leaves, overtime, regularizations] = await Promise.all([
    buildCalendar(profile, monthStart, monthEnd),
    Attendance.find({ teamMember: memberId, date: { $gte: monthStart, $lte: monthEnd } }).lean<any[]>(),
    Leave.find({ teamMember: memberId, status: { $in: ['approved', 'pending'] }, startDate: { $lte: monthEnd }, endDate: { $gte: monthStart } }).lean<any[]>(),
    Overtime.find({ teamMember: memberId, status: 'approved', date: { $gte: monthStart, $lte: monthEnd } }).select('hours').lean<any[]>(),
    AttendanceRegularization.find({ teamMember: memberId, status: 'pending', date: { $gte: monthStart, $lte: monthEnd } }).select('date').lean<any[]>(),
  ]);

  const attendanceByDay = new Map(attendance.map(a => [toDayStart(new Date(a.date)).toISOString().slice(0, 10), a]));
  const leaveByDay = new Map<string, { paid: number; unpaid: number }>();
  const pending = new Set<string>();
  for (const leave of leaves) {
    if (leave.status === 'pending') {
      for (let d = toDayStart(new Date(leave.startDate)); d <= toDayStart(new Date(leave.endDate)); d = new Date(d.getTime() + DAY_MS)) {
        if (d >= monthStart && d <= monthEnd) pending.add(d.toISOString().slice(0, 10));
      }
      continue;
    }
    for (const [key, w] of await chargedDaysOf(leave, profile)) {
      const prev = leaveByDay.get(key) ?? { paid: 0, unpaid: 0 };
      leaveByDay.set(key, { paid: Math.min(1, prev.paid + w.paid), unpaid: Math.min(1, prev.unpaid + w.unpaid) });
    }
  }
  for (const a of attendance) if (a.approvalStatus === 'pending') pending.add(toDayStart(new Date(a.date)).toISOString().slice(0, 10));
  for (const r of regularizations) pending.add(toDayStart(new Date(r.date)).toISOString().slice(0, 10));

  let workingDays = 0;
  let presentDays = 0;
  let paidLeaveDays = 0;
  let lopDays = 0;
  for (const day of calendar) {
    if (day.date < from || day.date > to) continue;
    const leave = leaveByDay.get(day.key) ?? { paid: 0, unpaid: 0 };
    paidLeaveDays += leave.paid;
    if (day.kind !== 'working') {
      // A sandwiched weekly off or holiday charged as unpaid leave is unpaid.
      lopDays += leave.unpaid;
      continue;
    }
    workingDays += 1;
    const presence = presenceOf(attendanceByDay.get(day.key));
    presentDays += presence;
    lopDays += leave.unpaid;
    // A day not yet over, or one still awaiting a decision, is not counted as absence.
    if (day.date >= clock.today || pending.has(day.key)) continue;
    lopDays += Math.max(0, 1 - presence - leave.paid - leave.unpaid);
  }

  const pendingDates = [...pending].filter(key => key >= from.toISOString().slice(0, 10) && key <= to.toISOString().slice(0, 10)).sort();
  lopDays = round2(Math.min(lopDays, employedDays));
  return {
    ...base,
    workingDays,
    presentDays: round2(presentDays),
    paidLeaveDays: round2(paidLeaveDays),
    lopDays,
    payableDays: round2(employedDays - lopDays),
    overtimeHours: round2(overtime.reduce((s, o) => s + (o.hours ?? 0), 0)),
    isFinal: monthEnd < clock.today && pendingDates.length === 0,
    pendingDates,
  };
}
