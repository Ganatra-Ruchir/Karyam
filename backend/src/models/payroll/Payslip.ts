import mongoose, { Document, Schema } from 'mongoose';

/**
 * One member's pay for one payroll run. All money is integer paise.
 *
 * `earnings`, `deductions` and `employerContributions` are what the calculator
 * produced. `overrides` replace a computed line's amount by code and
 * `adjustments` add lines; both carry a mandatory reason and survive a
 * recompute. Totals are always derived from all four.
 *
 * Visibility to the member is gated on `releaseStatus`: only an `approved` or
 * `sent` release makes it readable in self-service.
 */
export type PayslipLineKind = 'earning' | 'deduction' | 'employer';
export type PayslipReleaseStatus = 'unreleased' | 'pending' | 'approved' | 'rejected' | 'sent';

export interface IPayslipLine {
  code: string;
  label: string;
  amountPaise: number;
  /** Full monthly rate, for earnings that were pro-rated. */
  ratePaise?: number;
}

export interface IPayslipOverride {
  code: string;
  kind: PayslipLineKind;
  label?: string;
  amountPaise: number;
  previousPaise?: number;
  reason: string;
  by: mongoose.Types.ObjectId;
  at: Date;
}

export interface IPayslipAdjustment {
  kind: 'earning' | 'deduction';
  label: string;
  amountPaise: number;
  reason: string;
  by: mongoose.Types.ObjectId;
  at: Date;
}

export interface IPayslipAttendance {
  calendarDays: number;
  workingDays: number;
  presentDays: number;
  paidLeaveDays: number;
  lopDays: number;
  payableDays: number;
  overtimeHours: number;
  isFinal: boolean;
  pendingDates: string[];
  /** `attendance` = from the attendance summary; `fallback` = summary unavailable, full month assumed. */
  source: 'attendance' | 'fallback' | 'manual';
}

export interface IPayslip extends Document {
  run: mongoose.Types.ObjectId;
  runType: 'regular' | 'adjustment';
  teamMember: mongoose.Types.ObjectId;
  year: number;
  month: number;
  member: {
    name: string;
    teamMemberId?: string;
    department?: string;
    position?: string;
    email?: string;
    hireDate?: Date;
    panMasked?: string;
    uanMasked?: string;
    bankAccountMasked?: string;
  };
  salary?: mongoose.Types.ObjectId;
  attendance: IPayslipAttendance;
  payableDaysOverride?: { value: number; reason: string; by: mongoose.Types.ObjectId; at: Date };
  earnings: IPayslipLine[];
  deductions: IPayslipLine[];
  employerContributions: IPayslipLine[];
  overrides: IPayslipOverride[];
  adjustments: IPayslipAdjustment[];
  grossPaise: number;
  totalDeductionsPaise: number;
  netPaise: number;
  employerCostPaise: number;
  taxRegime?: 'old' | 'new';
  ptState?: string;
  /** Taxable income for the year-to-date TDS projection of later months. */
  taxableGrossPaise: number;
  tdsPaise: number;
  warnings: string[];
  releaseStatus: PayslipReleaseStatus;
  release?: mongoose.Types.ObjectId;
  emailedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const lineSchema = new Schema<IPayslipLine>({
  code: { type: String, required: true },
  label: { type: String, required: true },
  amountPaise: { type: Number, required: true, validate: Number.isInteger },
  ratePaise: { type: Number },
}, { _id: false });

const overrideSchema = new Schema<IPayslipOverride>({
  code: { type: String, required: true },
  kind: { type: String, enum: ['earning', 'deduction', 'employer'], required: true },
  label: String,
  amountPaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
  previousPaise: Number,
  reason: { type: String, required: true, trim: true, minlength: 10, maxlength: 1000 },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
}, { _id: true });

const adjustmentSchema = new Schema<IPayslipAdjustment>({
  kind: { type: String, enum: ['earning', 'deduction'], required: true },
  label: { type: String, required: true, trim: true, maxlength: 120 },
  amountPaise: { type: Number, required: true, min: 1, validate: Number.isInteger },
  reason: { type: String, required: true, trim: true, minlength: 10, maxlength: 1000 },
  by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  at: { type: Date, required: true },
}, { _id: true });

const payslipSchema = new Schema<IPayslip>({
  run: { type: Schema.Types.ObjectId, ref: 'PayrollRun', required: true, index: true },
  runType: { type: String, enum: ['regular', 'adjustment'], default: 'regular' },
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  year: { type: Number, required: true },
  month: { type: Number, required: true, min: 1, max: 12 },
  member: {
    name: { type: String, required: true },
    teamMemberId: String,
    department: String,
    position: String,
    email: String,
    hireDate: Date,
    panMasked: String,
    uanMasked: String,
    bankAccountMasked: String,
  },
  salary: { type: Schema.Types.ObjectId, ref: 'Salary' },
  attendance: {
    calendarDays: { type: Number, default: 0 },
    workingDays: { type: Number, default: 0 },
    presentDays: { type: Number, default: 0 },
    paidLeaveDays: { type: Number, default: 0 },
    lopDays: { type: Number, default: 0 },
    payableDays: { type: Number, default: 0 },
    overtimeHours: { type: Number, default: 0 },
    isFinal: { type: Boolean, default: false },
    pendingDates: { type: [String], default: [] },
    source: { type: String, enum: ['attendance', 'fallback', 'manual'], default: 'attendance' },
  },
  payableDaysOverride: {
    value: Number,
    reason: String,
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    at: Date,
  },
  earnings: { type: [lineSchema], default: [] },
  deductions: { type: [lineSchema], default: [] },
  employerContributions: { type: [lineSchema], default: [] },
  overrides: { type: [overrideSchema], default: [] },
  adjustments: { type: [adjustmentSchema], default: [] },
  grossPaise: { type: Number, default: 0 },
  totalDeductionsPaise: { type: Number, default: 0 },
  netPaise: { type: Number, default: 0 },
  employerCostPaise: { type: Number, default: 0 },
  taxRegime: { type: String, enum: ['old', 'new'] },
  ptState: String,
  taxableGrossPaise: { type: Number, default: 0 },
  tdsPaise: { type: Number, default: 0 },
  warnings: { type: [String], default: [] },
  releaseStatus: {
    type: String,
    enum: ['unreleased', 'pending', 'approved', 'rejected', 'sent'],
    default: 'unreleased',
    index: true,
  },
  release: { type: Schema.Types.ObjectId, ref: 'FinancialDocumentRelease' },
  emailedAt: Date,
}, { timestamps: true });

payslipSchema.index({ run: 1, teamMember: 1 }, { unique: true });
payslipSchema.index({ teamMember: 1, year: -1, month: -1 });

export default mongoose.model<IPayslip>('Payslip', payslipSchema);
