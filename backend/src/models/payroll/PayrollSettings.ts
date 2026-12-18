import mongoose, { Document, Schema } from 'mongoose';

/**
 * Statutory and payroll configuration (one document, key `default`).
 *
 * Every rate the calculator applies lives here so a rule change is a settings
 * edit, not a deploy. Amounts are integer paise, rates are percentages.
 * The shipped defaults are in services/payroll/defaults.ts; PT slabs and TDS
 * slabs are marked unverified until someone confirms them for the current year.
 */

export interface PtSlab {
  /** Monthly gross from (inclusive), paise. */
  minPaise: number;
  /** Monthly gross up to (inclusive), paise; null = no upper bound. */
  maxPaise: number | null;
  monthlyPaise: number;
  /** Amount charged in February instead, where the state levies a top-up. */
  februaryPaise?: number;
  /** Slab applies only to this gender (e.g. Maharashtra's women slab). */
  gender?: 'male' | 'female';
}

export interface PtState {
  state: string;
  slabs: PtSlab[];
  verified: boolean;
  note?: string;
}

export interface TaxSlab {
  /** Upper bound of the slab, paise; null = no upper bound. */
  uptoPaise: number | null;
  /** Percent. */
  rate: number;
}

export interface TaxRegimeConfig {
  regime: 'old' | 'new';
  standardDeductionPaise: number;
  /** Section 87A: taxable income up to this gets the rebate. */
  rebateLimitPaise: number;
  /** Section 87A: maximum rebate. */
  rebateMaxPaise: number;
  /** Health & education cess, percent. */
  cessRate: number;
  slabs: TaxSlab[];
}

export interface IPayrollSettings extends Document {
  key: string;
  pf: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number; capAtCeiling: boolean };
  esi: { enabled: boolean; employeeRate: number; employerRate: number; wageCeilingPaise: number };
  overtime: { multiplier: number; basis: 'basic' | 'gross'; daysPerMonth: number; hoursPerDay: number };
  pt: { defaultState?: string; states: PtState[] };
  tds: { defaultRegime: 'old' | 'new'; verified: boolean; regimes: TaxRegimeConfig[] };
  settlement: {
    /** Daily rate divisor for leave encashment and notice recovery. */
    dayDivisor: number;
    gratuityMinYears: number;
    gratuityCeilingPaise: number;
  };
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const payrollSettingsSchema = new Schema<IPayrollSettings>({
  key: { type: String, required: true, unique: true, default: 'default' },
  pf: { type: Schema.Types.Mixed, required: true },
  esi: { type: Schema.Types.Mixed, required: true },
  overtime: { type: Schema.Types.Mixed, required: true },
  pt: { type: Schema.Types.Mixed, required: true },
  tds: { type: Schema.Types.Mixed, required: true },
  settlement: { type: Schema.Types.Mixed, required: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true, minimize: false });

export default mongoose.model<IPayrollSettings>('PayrollSettings', payrollSettingsSchema);
