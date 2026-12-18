/**
 * Full and final settlement arithmetic (India):
 *
 *   outstanding salary  monthly gross × days worked in the last month ÷ days in
 *                       that month — zero when a payroll run already pays it
 *   leave encashment    encashable leave left (policy types only, capped at the
 *                       policy maximum, less pending encashment requests)
 *                       × monthly basic ÷ day divisor
 *   gratuity            15/26 × last monthly basic × years of service (a part
 *                       year over six months counts as a year), from the
 *                       qualifying years, capped at the statutory ceiling
 *   notice recovery     unserved notice days × monthly basic ÷ day divisor
 *   + bonus/other − deductions entered by HR (non-negative)
 */
import Separation from '../../models/Separation';
import TeamMember from '../../models/TeamMember';
import Salary from '../../models/Salary';
import Payslip from '../../models/payroll/Payslip';
import { resolveOrgTimeZone } from '../../models/AdminSettings';
import { getPayrollSettings } from '../payroll/settingsService';
import { encashablePolicyTypes, leaveTypeBalance, pendingEncashedDays } from './leaveEncashment';
import { daysInMonth, monthName } from './money';

export interface SettlementInputs {
  bonusPaise: number;
  otherPaymentsPaise: number;
  deductionsPaise: number;
  waiveNoticeRecovery: boolean;
}

export interface SettlementComputation {
  teamMember: string;
  separation: string;
  lastWorkingDate: Date;
  amounts: {
    outstandingSalaryPaise: number;
    leaveEncashmentPaise: number;
    gratuityPaise: number;
    bonusPaise: number;
    otherPaymentsPaise: number;
    noticeRecoveryPaise: number;
    deductionsPaise: number;
    totalPaise: number;
  };
  breakdown: Record<string, unknown>;
  warnings: string[];
}

export class SettlementError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const zonedYmd = (d: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: get('year'), m: get('month'), d: get('day') };
};

const dayNumber = (ymd: { y: number; m: number; d: number }) => Date.UTC(ymd.y, ymd.m - 1, ymd.d) / 86_400_000;

/** Completed years and months between two calendar dates. */
function serviceLength(from: { y: number; m: number; d: number }, to: { y: number; m: number; d: number }) {
  let months = (to.y - from.y) * 12 + (to.m - from.m);
  if (to.d < from.d) months -= 1;
  months = Math.max(0, months);
  return { years: Math.floor(months / 12), months: months % 12 };
}

export async function computeSettlement(separationId: string, inputs: SettlementInputs): Promise<SettlementComputation> {
  const separation = await Separation.findById(separationId).lean();
  if (!separation) throw new SettlementError(404, 'Separation not found');
  if (!['approved', 'completed'].includes(separation.status)) {
    throw new SettlementError(409, 'A settlement can only be made for an approved separation');
  }
  const member = await TeamMember.findById(separation.teamMember).select('hireDate firstName lastName').lean();
  if (!member) throw new SettlementError(404, 'Team member not found');

  const timeZone = await resolveOrgTimeZone();
  const lwd = new Date(separation.lastWorkingDate);
  const last = zonedYmd(lwd, timeZone);
  const hire = zonedYmd(new Date(member.hireDate), timeZone);

  const salary = await Salary.findOne({ teamMember: member._id, effectiveFrom: { $lte: lwd } })
    .sort({ effectiveFrom: -1, createdAt: -1 }).lean();
  if (!salary) throw new SettlementError(409, 'No salary structure on record for this team member');

  const settings = await getPayrollSettings();
  const { dayDivisor, gratuityMinYears, gratuityCeilingPaise } = settings.settlement;
  const basicPaise = Math.round((Number(salary.basicSalary) || 0) * 100);
  const a = salary.allowances ?? ({} as any);
  const grossPaise = basicPaise + Math.round(((Number(a.hra) || 0) + (Number(a.transport) || 0) + (Number(a.medical) || 0) + (Number(a.other) || 0)) * 100);
  const warnings: string[] = [];

  // Outstanding salary for the last month, unless payroll pays it.
  const monthDays = daysInMonth(last.y, last.m);
  const firstDay = hire.y === last.y && hire.m === last.m ? hire.d : 1;
  const daysWorked = Math.max(0, last.d - firstDay + 1);
  const paidByPayroll = await Payslip.exists({ teamMember: member._id, year: last.y, month: last.m, runType: 'regular' });
  const outstandingSalaryPaise = paidByPayroll ? 0 : Math.round((grossPaise * daysWorked) / monthDays);
  if (paidByPayroll) warnings.push(`Salary for ${monthName(last.m)} ${last.y} is paid through payroll, not in this settlement`);

  // Leave encashment from encashable leave only.
  const leaveLines: Array<{ leaveType: string; days: number; amountPaise: number }> = [];
  for (const type of await encashablePolicyTypes(member._id)) {
    const balance = await leaveTypeBalance(member._id, last.y, type.type);
    if (balance === null) continue;
    const pending = await pendingEncashedDays(member._id, last.y, type.type);
    let days = Math.max(0, balance - pending);
    if (type.maxEncashmentDays > 0) days = Math.min(days, type.maxEncashmentDays);
    days = Math.floor(days * 2) / 2;
    if (pending > 0) warnings.push(`${pending} day(s) of ${type.type} are in pending encashment requests and were left out`);
    if (days > 0) leaveLines.push({ leaveType: type.type, days, amountPaise: Math.round((basicPaise * days) / dayDivisor) });
  }
  const leaveEncashmentPaise = leaveLines.reduce((t, l) => t + l.amountPaise, 0);

  // Gratuity.
  const service = serviceLength(hire, last);
  const gratuityYears = service.years + (service.months >= 6 ? 1 : 0);
  const eligible = gratuityYears >= gratuityMinYears;
  const gratuityPaise = eligible ? Math.min(gratuityCeilingPaise, Math.round((basicPaise * 15 * gratuityYears) / 26)) : 0;
  if (!eligible) warnings.push(`Not eligible for gratuity: ${service.years} year(s) ${service.months} month(s) of service`);

  // Notice period shortfall.
  const submitted = zonedYmd(new Date(separation.submittedDate ?? separation.createdAt), timeZone);
  const served = Math.max(0, dayNumber(last) - dayNumber(submitted) + 1);
  const shortfallDays = Math.max(0, (Number(separation.noticePeriod) || 0) - served);
  const noticeRecoveryPaise = inputs.waiveNoticeRecovery ? 0 : Math.round((basicPaise * shortfallDays) / dayDivisor);
  if (shortfallDays > 0 && inputs.waiveNoticeRecovery) warnings.push(`Notice recovery for ${shortfallDays} day(s) was waived`);

  const totalPaise = outstandingSalaryPaise + leaveEncashmentPaise + gratuityPaise + inputs.bonusPaise + inputs.otherPaymentsPaise
    - noticeRecoveryPaise - inputs.deductionsPaise;
  if (totalPaise < 0) warnings.push('The settlement is a recovery from the team member');

  return {
    teamMember: String(member._id),
    separation: String(separation._id),
    lastWorkingDate: lwd,
    amounts: {
      outstandingSalaryPaise, leaveEncashmentPaise, gratuityPaise,
      bonusPaise: inputs.bonusPaise, otherPaymentsPaise: inputs.otherPaymentsPaise,
      noticeRecoveryPaise, deductionsPaise: inputs.deductionsPaise, totalPaise,
    },
    breakdown: {
      monthlyBasicPaise: basicPaise,
      monthlyGrossPaise: grossPaise,
      daysWorkedInLastMonth: daysWorked,
      daysInLastMonth: monthDays,
      salaryPaidByPayroll: !!paidByPayroll,
      leave: leaveLines,
      serviceYears: service.years,
      serviceMonths: service.months,
      gratuityYears: eligible ? gratuityYears : 0,
      noticeRequiredDays: Number(separation.noticePeriod) || 0,
      noticeServedDays: served,
      noticeShortfallDays: shortfallDays,
      noticeRecoveryWaived: inputs.waiveNoticeRecovery,
      dayDivisor,
    },
    warnings,
  };
}
