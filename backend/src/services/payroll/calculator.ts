/**
 * Payslip arithmetic. Pure: no database, no clock — everything it needs is in
 * the input, so a run can be recomputed and audited from its snapshot.
 *
 * Money is integer paise throughout. Statutory contributions are whole rupees:
 * PF and PT round to the nearest rupee, ESI rounds up (ESIC rule), TDS rounds to
 * the nearest rupee.
 *
 * Presentation: earnings are shown at the full monthly rate, unpaid days appear
 * as a "Loss of pay" deduction, and the statutory bases use the earned gross
 * (full rate − loss of pay + overtime + earning adjustments).
 */
import type { PtState, TaxRegimeConfig } from '../../models/payroll/PayrollSettings';
import type { IPayslipLine } from '../../models/payroll/Payslip';
import { ceilToRupee, roundToRupee } from '../finance/money';

export interface SalaryStructure {
  basicPaise: number;
  hraPaise: number;
  transportPaise: number;
  medicalPaise: number;
  otherAllowancePaise: number;
  /** Fixed monthly deductions carried on the salary structure. */
  insurancePaise: number;
  otherDeductionPaise: number;
}

export interface StatutoryFlags {
  pfApplicable: boolean;
  esiApplicable: boolean;
  ptApplicable: boolean;
  ptState?: string;
  taxRegime: 'old' | 'new';
  gender?: string;
}

export interface AttendanceInput {
  calendarDays: number;
  payableDays: number;
  overtimeHours: number;
}

export interface CalcSettings {
  pf: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number; capAtCeiling: boolean };
  esi: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number };
  overtime: { multiplier: number; basis: 'basic' | 'gross'; daysPerMonth: number; hoursPerDay: number };
  pt: { defaultState?: string; states: PtState[] };
  tds: { defaultRegime: 'old' | 'new'; regimes: TaxRegimeConfig[] };
}

/** Taxable income and TDS already booked earlier in the same financial year. */
export interface YearToDate {
  taxableGrossPaise: number;
  tdsPaise: number;
}

/** Codes an approver may override with a reason. Earnings rates come from the salary structure. */
export const OVERRIDABLE_CODES: Record<string, { kind: 'earning' | 'deduction' | 'employer'; label: string }> = {
  OVERTIME: { kind: 'earning', label: 'Overtime' },
  LOP: { kind: 'deduction', label: 'Loss of pay' },
  PF_EE: { kind: 'deduction', label: 'Provident fund (employee)' },
  ESI_EE: { kind: 'deduction', label: 'ESI (employee)' },
  PT: { kind: 'deduction', label: 'Professional tax' },
  TDS: { kind: 'deduction', label: 'Income tax (TDS)' },
  INSURANCE: { kind: 'deduction', label: 'Insurance' },
  OTHER_DEDUCTION: { kind: 'deduction', label: 'Other deductions' },
  PF_ER: { kind: 'employer', label: 'Provident fund (employer)' },
  ESI_ER: { kind: 'employer', label: 'ESI (employer)' },
};

export interface CalcInput {
  year: number;
  month: number;
  structure: SalaryStructure;
  statutory: StatutoryFlags;
  attendance: AttendanceInput;
  settings: CalcSettings;
  ytd: YearToDate;
  overrides: Array<{ code: string; amountPaise: number }>;
  adjustments: Array<{ kind: 'earning' | 'deduction'; label: string; amountPaise: number }>;
}

export interface CalcResult {
  earnings: IPayslipLine[];
  deductions: IPayslipLine[];
  employerContributions: IPayslipLine[];
  grossPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  employerCostPaise: number;
  /** Earned gross that counts toward the year's taxable income. */
  taxableGrossPaise: number;
  tdsPaise: number;
  warnings: string[];
}

const sum = (lines: IPayslipLine[]): number => lines.reduce((total, line) => total + line.amountPaise, 0);

/** Months left in the Indian financial year (April–March), including `month`. */
export const remainingFinancialYearMonths = (month: number): number => (month >= 4 ? 16 - month : 4 - month);

/** The financial year's start year for a calendar month (FY 2025-26 → 2025). */
export const financialYearStart = (year: number, month: number): number => (month >= 4 ? year : year - 1);

/** Annual income tax on `taxablePaise` under one regime, including 87A rebate and cess. */
export function annualTax(taxablePaise: number, regime: TaxRegimeConfig): number {
  if (taxablePaise <= 0) return 0;
  let tax = 0;
  let lower = 0;
  for (const slab of regime.slabs) {
    const upper = slab.uptoPaise ?? Number.POSITIVE_INFINITY;
    if (taxablePaise > lower) tax += ((Math.min(taxablePaise, upper) - lower) * slab.rate) / 100;
    lower = upper;
    if (taxablePaise <= upper) break;
  }
  if (taxablePaise <= regime.rebateLimitPaise) tax = Math.max(0, tax - regime.rebateMaxPaise);
  tax += (tax * regime.cessRate) / 100;
  return Math.round(tax);
}

/** Professional tax for one month, or null when the state has no table. */
export function professionalTax(
  states: PtState[],
  state: string | undefined,
  earnedGrossPaise: number,
  month: number,
  gender?: string,
): number | null {
  if (!state) return null;
  const table = states.find((s) => s.state.trim().toLowerCase() === state.trim().toLowerCase());
  if (!table) return null;
  const sex = gender === 'female' ? 'female' : 'male';
  const slab = table.slabs.find((s) =>
    (!s.gender || s.gender === sex)
    && earnedGrossPaise >= s.minPaise
    && (s.maxPaise === null || s.maxPaise === undefined || earnedGrossPaise <= s.maxPaise));
  if (!slab) return 0;
  return month === 2 && typeof slab.februaryPaise === 'number' ? slab.februaryPaise : slab.monthlyPaise;
}

export function computePayslip(input: CalcInput): CalcResult {
  const { structure: s, statutory, settings, month } = input;
  const warnings: string[] = [];
  const overrides = new Map(input.overrides.map((o) => [o.code, o.amountPaise]));
  const pick = (code: string, computed: number): number => (overrides.has(code) ? (overrides.get(code) as number) : computed);

  const calendarDays = Math.max(1, input.attendance.calendarDays);
  const payableDays = Math.min(calendarDays, Math.max(0, input.attendance.payableDays));
  const unpaidDays = calendarDays - payableDays;
  const prorate = (ratePaise: number): number => Math.round((ratePaise * payableDays) / calendarDays);

  // ── Earnings at the full monthly rate ─────────────────────────────────────
  const rates: Array<[string, string, number]> = [
    ['BASIC', 'Basic', s.basicPaise],
    ['HRA', 'House rent allowance', s.hraPaise],
    ['TRANSPORT', 'Transport allowance', s.transportPaise],
    ['MEDICAL', 'Medical allowance', s.medicalPaise],
    ['OTHER_ALLOWANCE', 'Other allowances', s.otherAllowancePaise],
  ];
  const earnings: IPayslipLine[] = rates
    .filter(([code, , rate]) => code === 'BASIC' || rate > 0)
    .map(([code, label, rate]) => ({ code, label, amountPaise: rate, ratePaise: rate }));
  const fullGrossPaise = sum(earnings);

  const otHours = Math.max(0, input.attendance.overtimeHours || 0);
  const otBasis = settings.overtime.basis === 'gross' ? fullGrossPaise : s.basicPaise;
  const hourly = otBasis / Math.max(1, settings.overtime.daysPerMonth) / Math.max(1, settings.overtime.hoursPerDay);
  const overtimePaise = pick('OVERTIME', Math.round(otHours * hourly * settings.overtime.multiplier));
  if (overtimePaise > 0) {
    earnings.push({ code: 'OVERTIME', label: `Overtime (${otHours} h at ${settings.overtime.multiplier}x)`, amountPaise: overtimePaise });
  }
  input.adjustments
    .filter((a) => a.kind === 'earning')
    .forEach((a, i) => earnings.push({ code: `ADJ_E${i + 1}`, label: a.label, amountPaise: a.amountPaise }));
  const grossPaise = sum(earnings);

  // ── Loss of pay ───────────────────────────────────────────────────────────
  const earnedRatePaise = rates.reduce((total, [, , rate]) => total + prorate(rate), 0);
  const lopPaise = pick('LOP', fullGrossPaise - earnedRatePaise);
  const deductions: IPayslipLine[] = [];
  if (lopPaise > 0) {
    deductions.push({ code: 'LOP', label: `Loss of pay (${unpaidDays} day${unpaidDays === 1 ? '' : 's'})`, amountPaise: lopPaise });
  }
  const earnedGrossPaise = Math.max(0, grossPaise - lopPaise);

  // ── Provident fund ────────────────────────────────────────────────────────
  const employerContributions: IPayslipLine[] = [];
  if (settings.pf.enabled && statutory.pfApplicable) {
    const basicEarned = prorate(s.basicPaise);
    const pfWage = settings.pf.capAtCeiling ? Math.min(basicEarned, settings.pf.wageCeilingPaise) : basicEarned;
    const ee = pick('PF_EE', roundToRupee((pfWage * settings.pf.employeeRate) / 100));
    const er = pick('PF_ER', roundToRupee((pfWage * settings.pf.employerRate) / 100));
    if (ee > 0) deductions.push({ code: 'PF_EE', label: `Provident fund (${settings.pf.employeeRate}%)`, amountPaise: ee });
    if (er > 0) employerContributions.push({ code: 'PF_ER', label: `Provident fund, employer (${settings.pf.employerRate}%)`, amountPaise: er });
  }

  // ── ESI: covered while the monthly gross rate is within the ceiling ───────
  if (settings.esi.enabled && statutory.esiApplicable && fullGrossPaise <= settings.esi.wageCeilingPaise) {
    const ee = pick('ESI_EE', ceilToRupee((earnedGrossPaise * settings.esi.employeeRate) / 100));
    const er = pick('ESI_ER', ceilToRupee((earnedGrossPaise * settings.esi.employerRate) / 100));
    if (ee > 0) deductions.push({ code: 'ESI_EE', label: `ESI (${settings.esi.employeeRate}%)`, amountPaise: ee });
    if (er > 0) employerContributions.push({ code: 'ESI_ER', label: `ESI, employer (${settings.esi.employerRate}%)`, amountPaise: er });
  }

  // ── Professional tax ──────────────────────────────────────────────────────
  if (statutory.ptApplicable) {
    const state = statutory.ptState || settings.pt.defaultState;
    const computed = professionalTax(settings.pt.states, state, earnedGrossPaise, month, statutory.gender);
    if (computed === null && !overrides.has('PT')) {
      warnings.push(state ? `No professional tax table for ${state}` : 'Professional tax applies but no state is set');
    }
    const pt = pick('PT', computed ?? 0);
    if (pt > 0) deductions.push({ code: 'PT', label: `Professional tax${state ? ` (${state})` : ''}`, amountPaise: pt });
  }

  // ── TDS: annual tax on the projected income, spread over the months left ──
  const regime = settings.tds.regimes.find((r) => r.regime === statutory.taxRegime)
    ?? settings.tds.regimes.find((r) => r.regime === settings.tds.defaultRegime);
  const remaining = remainingFinancialYearMonths(month);
  let tdsPaise = 0;
  if (regime) {
    const projectedAnnual = input.ytd.taxableGrossPaise + earnedGrossPaise * remaining;
    const tax = annualTax(projectedAnnual - regime.standardDeductionPaise, regime);
    tdsPaise = roundToRupee(Math.max(0, tax - input.ytd.tdsPaise) / remaining);
  } else {
    warnings.push(`No tax slabs configured for the ${statutory.taxRegime} regime`);
  }
  tdsPaise = pick('TDS', tdsPaise);
  if (tdsPaise > 0) deductions.push({ code: 'TDS', label: `Income tax (TDS, ${statutory.taxRegime} regime)`, amountPaise: tdsPaise });

  // ── Fixed deductions from the salary structure, then manual lines ─────────
  const insurance = pick('INSURANCE', s.insurancePaise);
  if (insurance > 0) deductions.push({ code: 'INSURANCE', label: 'Insurance', amountPaise: insurance });
  const otherDeduction = pick('OTHER_DEDUCTION', s.otherDeductionPaise);
  if (otherDeduction > 0) deductions.push({ code: 'OTHER_DEDUCTION', label: 'Other deductions', amountPaise: otherDeduction });
  input.adjustments
    .filter((a) => a.kind === 'deduction')
    .forEach((a, i) => deductions.push({ code: `ADJ_D${i + 1}`, label: a.label, amountPaise: a.amountPaise }));

  const totalDeductionsPaise = sum(deductions);
  const netPaise = grossPaise - totalDeductionsPaise;
  if (netPaise < 0) warnings.push('Net pay is negative');
  const employerCostPaise = earnedGrossPaise + sum(employerContributions);

  return {
    earnings,
    deductions,
    employerContributions,
    grossPaise,
    totalDeductionsPaise,
    netPaise,
    employerCostPaise,
    taxableGrossPaise: earnedGrossPaise,
    tdsPaise,
    warnings,
  };
}

/** Totals for an adjustment run's payslip: manual lines only, no statutory computation. */
export function computeAdjustmentPayslip(
  adjustments: CalcInput['adjustments'],
): CalcResult {
  const earnings = adjustments
    .filter((a) => a.kind === 'earning')
    .map((a, i) => ({ code: `ADJ_E${i + 1}`, label: a.label, amountPaise: a.amountPaise }));
  const deductions = adjustments
    .filter((a) => a.kind === 'deduction')
    .map((a, i) => ({ code: `ADJ_D${i + 1}`, label: a.label, amountPaise: a.amountPaise }));
  const grossPaise = sum(earnings);
  const totalDeductionsPaise = sum(deductions);
  const netPaise = grossPaise - totalDeductionsPaise;
  return {
    earnings,
    deductions,
    employerContributions: [],
    grossPaise,
    totalDeductionsPaise,
    netPaise,
    employerCostPaise: grossPaise,
    taxableGrossPaise: grossPaise,
    tdsPaise: 0,
    warnings: netPaise < 0 ? ['Net adjustment is a recovery'] : [],
  };
}
