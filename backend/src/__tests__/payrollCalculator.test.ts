import { annualTax, computePayslip, professionalTax, remainingFinancialYearMonths, CalcInput } from '../services/payroll/calculator';
import { DEFAULT_PAYROLL_SETTINGS, DEFAULT_PT_STATES, DEFAULT_TAX_REGIMES } from '../services/payroll/defaults';

const rs = (rupees: number) => rupees * 100;
const line = (lines: Array<{ code: string; amountPaise: number }>, code: string) => lines.find((l) => l.code === code)?.amountPaise ?? 0;

const base = (overrides: Partial<CalcInput> = {}): CalcInput => ({
  year: 2026,
  month: 4,
  structure: {
    basicPaise: rs(30000), hraPaise: rs(12000), transportPaise: 0, medicalPaise: 0, otherAllowancePaise: 0,
    insurancePaise: 0, otherDeductionPaise: 0,
  },
  statutory: { pfApplicable: true, esiApplicable: true, ptApplicable: true, ptState: 'Maharashtra', taxRegime: 'new', gender: 'male' },
  attendance: { calendarDays: 30, payableDays: 30, overtimeHours: 0 },
  settings: DEFAULT_PAYROLL_SETTINGS,
  ytd: { taxableGrossPaise: 0, tdsPaise: 0 },
  overrides: [],
  adjustments: [],
  ...overrides,
});

describe('payroll calculator', () => {
  it('pays a full month with PF capped at the wage ceiling and no ESI above the ESI ceiling', () => {
    const r = computePayslip(base());
    expect(r.grossPaise).toBe(rs(42000));
    expect(line(r.deductions, 'LOP')).toBe(0);
    expect(line(r.deductions, 'PF_EE')).toBe(rs(1800));
    expect(line(r.employerContributions, 'PF_ER')).toBe(rs(1800));
    expect(line(r.deductions, 'ESI_EE')).toBe(0);
    expect(line(r.deductions, 'PT')).toBe(rs(200));
    // ₹5.04L projected, under the new regime's 87A limit: no tax.
    expect(r.tdsPaise).toBe(0);
    expect(r.netPaise).toBe(rs(42000 - 1800 - 200));
  });

  it('deducts loss of pay pro rata and bases PF on earned basic', () => {
    const r = computePayslip(base({ attendance: { calendarDays: 30, payableDays: 27, overtimeHours: 0 } }));
    expect(line(r.deductions, 'LOP')).toBe(rs(4200));
    expect(r.taxableGrossPaise).toBe(rs(37800));
    expect(line(r.deductions, 'PF_EE')).toBe(rs(1800));
  });

  it('applies ESI under the ceiling, rounding contributions up to the rupee', () => {
    const r = computePayslip(base({
      structure: { ...base().structure, basicPaise: rs(15000), hraPaise: rs(3000) },
      statutory: { ...base().statutory, ptApplicable: false },
    }));
    expect(line(r.deductions, 'ESI_EE')).toBe(rs(135));
    expect(line(r.employerContributions, 'ESI_ER')).toBe(rs(585));
  });

  it('pays overtime at the configured multiple of the hourly basic rate', () => {
    const r = computePayslip(base({ attendance: { calendarDays: 30, payableDays: 30, overtimeHours: 4 } }));
    // 30000 / 26 / 8 = 144.23 an hour, ×2 ×4 h
    expect(line(r.earnings, 'OVERTIME')).toBe(Math.round(4 * (rs(30000) / 26 / 8) * 2));
  });

  it('projects TDS over the financial year and lets an override replace it', () => {
    const high = base({ structure: { ...base().structure, basicPaise: rs(120000), hraPaise: rs(80000) }, statutory: { ...base().statutory, ptApplicable: false } });
    // ₹24L − ₹75k = ₹23.25L taxable → ₹2,81,250 + 4% cess = ₹2,92,500 a year, ₹24,375 a month.
    expect(computePayslip(high).tdsPaise).toBe(rs(24375));
    const overridden = computePayslip({ ...high, overrides: [{ code: 'TDS', amountPaise: rs(20000) }] });
    expect(overridden.tdsPaise).toBe(rs(20000));
  });

  it('nets tax already deducted this year out of the remaining months', () => {
    const r = computePayslip(base({
      month: 10,
      structure: { ...base().structure, basicPaise: rs(120000), hraPaise: rs(80000) },
      statutory: { ...base().statutory, ptApplicable: false },
      ytd: { taxableGrossPaise: rs(200000) * 6, tdsPaise: rs(24375) * 6 },
    }));
    expect(remainingFinancialYearMonths(10)).toBe(6);
    expect(r.tdsPaise).toBe(rs(24375));
  });

  it('adds manual adjustment lines to gross and deductions', () => {
    const r = computePayslip(base({ adjustments: [{ kind: 'earning', label: 'Arrears', amountPaise: rs(5000) }, { kind: 'deduction', label: 'Advance recovery', amountPaise: rs(2000) }] }));
    expect(r.grossPaise).toBe(rs(47000));
    expect(line(r.deductions, 'ADJ_D1')).toBe(rs(2000));
  });
});

describe('statutory tables', () => {
  it('charges Maharashtra PT by gender and adds the February top-up', () => {
    expect(professionalTax(DEFAULT_PT_STATES, 'Maharashtra', rs(9000), 6, 'male')).toBe(rs(175));
    expect(professionalTax(DEFAULT_PT_STATES, 'Maharashtra', rs(20000), 2, 'male')).toBe(rs(300));
    expect(professionalTax(DEFAULT_PT_STATES, 'Maharashtra', rs(20000), 6, 'female')).toBe(0);
    expect(professionalTax(DEFAULT_PT_STATES, 'karnataka', rs(24999), 6)).toBe(0);
    expect(professionalTax(DEFAULT_PT_STATES, 'Karnataka', rs(25000), 6)).toBe(rs(200));
    expect(professionalTax(DEFAULT_PT_STATES, 'Goa', rs(25000), 6)).toBeNull();
  });

  it('computes old-regime tax with the 87A rebate', () => {
    const old = DEFAULT_TAX_REGIMES.find((r) => r.regime === 'old')!;
    expect(annualTax(rs(500000), old)).toBe(0);
    // 2.5L–5L at 5% = 12,500; 5L–6L at 20% = 20,000; +4% cess
    expect(annualTax(rs(600000), old)).toBe(Math.round(rs(32500) * 1.04));
  });
});
