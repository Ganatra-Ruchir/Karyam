import PayrollSettings from '../../models/payroll/PayrollSettings';
import { DEFAULT_PAYROLL_SETTINGS } from './defaults';
import type { CalcSettings } from './calculator';

export interface PayrollSettingsView extends CalcSettings {
  tds: CalcSettings['tds'] & { verified: boolean };
  settlement: { dayDivisor: number; gratuityMinYears: number; gratuityCeilingPaise: number };
  updatedAt?: Date;
}

const SECTIONS = ['pf', 'esi', 'overtime', 'pt', 'tds', 'settlement'] as const;

/** The settings document, seeded with the shipped defaults on first read. */
export async function getPayrollSettings(): Promise<PayrollSettingsView> {
  let doc = await PayrollSettings.findOne({ key: 'default' }).lean();
  if (!doc) {
    doc = await PayrollSettings.findOneAndUpdate(
      { key: 'default' },
      { $setOnInsert: DEFAULT_PAYROLL_SETTINGS },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
  }
  const view: any = { updatedAt: (doc as any)?.updatedAt };
  for (const section of SECTIONS) {
    view[section] = { ...(DEFAULT_PAYROLL_SETTINGS as any)[section], ...((doc as any)?.[section] ?? {}) };
  }
  return view as PayrollSettingsView;
}

const num = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const paise = (v: unknown): number | null => {
  const n = num(v, 0, 1e12);
  return n === null ? null : Math.round(n);
};

/**
 * Validate a settings update. Amounts arrive in paise. Returns the sections to
 * write, or an error message.
 */
export function validateSettingsUpdate(body: any): { set: Record<string, unknown> } | { error: string } {
  const set: Record<string, unknown> = {};
  if (body?.pf) {
    const { enabled, employeeRate, employerRate, wageCeilingPaise, capAtCeiling } = body.pf;
    const ee = num(employeeRate, 0, 100); const er = num(employerRate, 0, 100); const ceil = paise(wageCeilingPaise);
    if (ee === null || er === null || ceil === null) return { error: 'PF rates must be 0–100 and the ceiling a non-negative amount' };
    set.pf = { enabled: !!enabled, employeeRate: ee, employerRate: er, wageCeilingPaise: ceil, capAtCeiling: capAtCeiling !== false };
  }
  if (body?.esi) {
    const { enabled, employeeRate, employerRate, wageCeilingPaise } = body.esi;
    const ee = num(employeeRate, 0, 100); const er = num(employerRate, 0, 100); const ceil = paise(wageCeilingPaise);
    if (ee === null || er === null || ceil === null) return { error: 'ESI rates must be 0–100 and the ceiling a non-negative amount' };
    set.esi = { enabled: !!enabled, employeeRate: ee, employerRate: er, wageCeilingPaise: ceil };
  }
  if (body?.overtime) {
    const { multiplier, basis, daysPerMonth, hoursPerDay } = body.overtime;
    const m = num(multiplier, 0, 10); const d = num(daysPerMonth, 1, 31); const h = num(hoursPerDay, 1, 24);
    if (m === null || d === null || h === null || !['basic', 'gross'].includes(basis)) return { error: 'Invalid overtime settings' };
    set.overtime = { multiplier: m, basis, daysPerMonth: d, hoursPerDay: h };
  }
  if (body?.pt) {
    const states = Array.isArray(body.pt.states) ? body.pt.states : null;
    if (!states) return { error: 'pt.states must be a list' };
    const cleaned = [];
    for (const s of states) {
      if (typeof s?.state !== 'string' || !s.state.trim() || !Array.isArray(s.slabs)) return { error: 'Each PT state needs a name and slabs' };
      const slabs = [];
      for (const slab of s.slabs) {
        const min = paise(slab?.minPaise); const monthly = paise(slab?.monthlyPaise);
        const max = slab?.maxPaise === null || slab?.maxPaise === undefined || slab?.maxPaise === '' ? null : paise(slab.maxPaise);
        const feb = slab?.februaryPaise === undefined || slab?.februaryPaise === null || slab?.februaryPaise === '' ? undefined : paise(slab.februaryPaise);
        if (min === null || monthly === null || (slab?.maxPaise != null && slab?.maxPaise !== '' && max === null) || feb === null) {
          return { error: `Invalid PT slab for ${s.state}` };
        }
        slabs.push({
          minPaise: min, maxPaise: max, monthlyPaise: monthly,
          ...(feb !== undefined ? { februaryPaise: feb } : {}),
          ...(slab?.gender === 'male' || slab?.gender === 'female' ? { gender: slab.gender } : {}),
        });
      }
      cleaned.push({ state: s.state.trim(), slabs, verified: !!s.verified, note: typeof s.note === 'string' ? s.note.slice(0, 500) : undefined });
    }
    set.pt = { defaultState: typeof body.pt.defaultState === 'string' && body.pt.defaultState.trim() ? body.pt.defaultState.trim() : undefined, states: cleaned };
  }
  if (body?.tds) {
    const regimes = Array.isArray(body.tds.regimes) ? body.tds.regimes : null;
    if (!regimes || !['old', 'new'].includes(body.tds.defaultRegime)) return { error: 'Invalid TDS settings' };
    const cleaned = [];
    for (const r of regimes) {
      const sd = paise(r?.standardDeductionPaise); const rl = paise(r?.rebateLimitPaise); const rm = paise(r?.rebateMaxPaise); const cess = num(r?.cessRate, 0, 100);
      if (!['old', 'new'].includes(r?.regime) || sd === null || rl === null || rm === null || cess === null || !Array.isArray(r?.slabs)) {
        return { error: 'Invalid tax regime' };
      }
      const slabs = [];
      for (const slab of r.slabs) {
        const rate = num(slab?.rate, 0, 100);
        const upto = slab?.uptoPaise === null || slab?.uptoPaise === undefined || slab?.uptoPaise === '' ? null : paise(slab.uptoPaise);
        if (rate === null || (slab?.uptoPaise != null && slab?.uptoPaise !== '' && upto === null)) return { error: `Invalid ${r.regime} regime slab` };
        slabs.push({ uptoPaise: upto, rate });
      }
      cleaned.push({ regime: r.regime, standardDeductionPaise: sd, rebateLimitPaise: rl, rebateMaxPaise: rm, cessRate: cess, slabs });
    }
    set.tds = { defaultRegime: body.tds.defaultRegime, verified: !!body.tds.verified, regimes: cleaned };
  }
  if (body?.settlement) {
    const { dayDivisor, gratuityMinYears, gratuityCeilingPaise } = body.settlement;
    const d = num(dayDivisor, 1, 31); const y = num(gratuityMinYears, 0, 10); const c = paise(gratuityCeilingPaise);
    if (d === null || y === null || c === null) return { error: 'Invalid settlement settings' };
    set.settlement = { dayDivisor: d, gratuityMinYears: y, gratuityCeilingPaise: c };
  }
  if (!Object.keys(set).length) return { error: 'Nothing to update' };
  return { set };
}
