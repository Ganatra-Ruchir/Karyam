/**
 * Shipped payroll defaults (India). Seeded into PayrollSettings the first time
 * settings are read; edited from the Payroll settings screen afterwards.
 *
 * PT and TDS tables are marked `verified: false`: they are conventional
 * defaults that must be confirmed (with the state notification / a CA) for the
 * year being paid before relying on them.
 */
import type { PtState, TaxRegimeConfig } from '../../models/payroll/PayrollSettings';

const rs = (rupees: number): number => Math.round(rupees * 100);

export const DEFAULT_PT_STATES: PtState[] = [
  {
    state: 'Maharashtra',
    verified: false,
    note: 'Maharashtra State Tax on Professions: men nil to Rs 7,500, Rs 175 to Rs 10,000, Rs 200 above (Rs 300 in February); women nil to Rs 25,000, Rs 200 above (Rs 300 in February). Verify for the current year.',
    slabs: [
      { minPaise: 0, maxPaise: rs(7500), monthlyPaise: 0, gender: 'male' },
      { minPaise: rs(7500) + 1, maxPaise: rs(10000), monthlyPaise: rs(175), gender: 'male' },
      { minPaise: rs(10000) + 1, maxPaise: null, monthlyPaise: rs(200), februaryPaise: rs(300), gender: 'male' },
      { minPaise: 0, maxPaise: rs(25000), monthlyPaise: 0, gender: 'female' },
      { minPaise: rs(25000) + 1, maxPaise: null, monthlyPaise: rs(200), februaryPaise: rs(300), gender: 'female' },
    ],
  },
  {
    state: 'Karnataka',
    verified: false,
    note: 'Karnataka Tax on Professions: nil below Rs 25,000, Rs 200 from Rs 25,000 (Rs 300 in February under the 2025 amendment). Verify for the current year.',
    slabs: [
      { minPaise: 0, maxPaise: rs(25000) - 1, monthlyPaise: 0 },
      { minPaise: rs(25000), maxPaise: null, monthlyPaise: rs(200), februaryPaise: rs(300) },
    ],
  },
];

/** FY 2025-26 slabs (Finance Act 2025). Verify with a CA for the year being paid. */
export const DEFAULT_TAX_REGIMES: TaxRegimeConfig[] = [
  {
    regime: 'new',
    standardDeductionPaise: rs(75000),
    rebateLimitPaise: rs(1200000),
    rebateMaxPaise: rs(60000),
    cessRate: 4,
    slabs: [
      { uptoPaise: rs(400000), rate: 0 },
      { uptoPaise: rs(800000), rate: 5 },
      { uptoPaise: rs(1200000), rate: 10 },
      { uptoPaise: rs(1600000), rate: 15 },
      { uptoPaise: rs(2000000), rate: 20 },
      { uptoPaise: rs(2400000), rate: 25 },
      { uptoPaise: null, rate: 30 },
    ],
  },
  {
    regime: 'old',
    standardDeductionPaise: rs(50000),
    rebateLimitPaise: rs(500000),
    rebateMaxPaise: rs(12500),
    cessRate: 4,
    slabs: [
      { uptoPaise: rs(250000), rate: 0 },
      { uptoPaise: rs(500000), rate: 5 },
      { uptoPaise: rs(1000000), rate: 20 },
      { uptoPaise: null, rate: 30 },
    ],
  },
];

export const DEFAULT_PAYROLL_SETTINGS = {
  key: 'default',
  pf: { enabled: true, employeeRate: 12, employerRate: 12, wageCeilingPaise: rs(15000), capAtCeiling: true },
  esi: { enabled: true, employeeRate: 0.75, employerRate: 3.25, wageCeilingPaise: rs(21000) },
  overtime: { multiplier: 2, basis: 'basic' as const, daysPerMonth: 26, hoursPerDay: 8 },
  pt: { defaultState: undefined as string | undefined, states: DEFAULT_PT_STATES },
  tds: { defaultRegime: 'new' as const, verified: false, regimes: DEFAULT_TAX_REGIMES },
  settlement: { dayDivisor: 30, gratuityMinYears: 5, gratuityCeilingPaise: rs(2000000) },
};

export type PayrollSettingsValues = typeof DEFAULT_PAYROLL_SETTINGS;
