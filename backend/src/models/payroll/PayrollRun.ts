import mongoose, { Document, Schema } from 'mongoose';

/**
 * One month's payroll.
 *
 *   draft → computed → approved → paid → locked
 *
 * `computed` is the only state in which payslips change (recompute, overrides,
 * adjustment lines). From `approved` on the run is frozen; a correction is made
 * in an adjustment run for the same month, which goes through the same states.
 * A draft or computed run can be cancelled; a computed run can be sent back to
 * draft by an approver.
 */
export type PayrollRunStatus = 'draft' | 'computed' | 'approved' | 'paid' | 'locked' | 'cancelled';
export type PayrollRunType = 'regular' | 'adjustment';

export const PAYROLL_FROZEN_STATUSES: PayrollRunStatus[] = ['approved', 'paid', 'locked'];

export interface IPayrollRunHistory {
  from?: PayrollRunStatus;
  to: PayrollRunStatus;
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

export interface IPayrollRun extends Document {
  year: number;
  /** 1–12 */
  month: number;
  type: PayrollRunType;
  /** For an adjustment run: the run it corrects. */
  parentRun?: mongoose.Types.ObjectId;
  /** Why an adjustment run exists. */
  reason?: string;
  status: PayrollRunStatus;
  /**
   * `<year>-<month>` while a regular run is live, unset once cancelled — a unique
   * sparse index on it allows exactly one live regular run per month.
   */
  regularKey?: string;
  memberCount: number;
  totals: {
    grossPaise: number;
    deductionsPaise: number;
    netPaise: number;
    employerContributionsPaise: number;
  };
  warnings: string[];
  /** The statutory rates the computation used, kept with the run for audit. */
  settingsSnapshot?: Record<string, unknown>;
  computing?: boolean;
  computingStartedAt?: Date;
  /**
   * Bumped by every change to the run's payslips. Approval names the revision the
   * approver reviewed, so an edit landing in between makes the approval a 409.
   */
  revision: number;
  /** Users who changed a payslip by hand; none of them may approve the run. */
  editors: mongoose.Types.ObjectId[];
  createdBy: mongoose.Types.ObjectId;
  computedBy?: mongoose.Types.ObjectId;
  computedAt?: Date;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  paidBy?: mongoose.Types.ObjectId;
  paidAt?: Date;
  paymentReference?: string;
  lockedBy?: mongoose.Types.ObjectId;
  lockedAt?: Date;
  history: IPayrollRunHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const STATUSES: PayrollRunStatus[] = ['draft', 'computed', 'approved', 'paid', 'locked', 'cancelled'];

const historySchema = new Schema<IPayrollRunHistory>({
  from: { type: String, enum: STATUSES },
  to: { type: String, enum: STATUSES, required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 2000 },
}, { _id: false });

const payrollRunSchema = new Schema<IPayrollRun>({
  year: { type: Number, required: true, min: 2000, max: 2100 },
  month: { type: Number, required: true, min: 1, max: 12 },
  type: { type: String, enum: ['regular', 'adjustment'], default: 'regular' },
  parentRun: { type: Schema.Types.ObjectId, ref: 'PayrollRun' },
  reason: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: STATUSES, default: 'draft', index: true },
  regularKey: { type: String },
  memberCount: { type: Number, default: 0 },
  totals: {
    grossPaise: { type: Number, default: 0 },
    deductionsPaise: { type: Number, default: 0 },
    netPaise: { type: Number, default: 0 },
    employerContributionsPaise: { type: Number, default: 0 },
  },
  warnings: { type: [String], default: [] },
  settingsSnapshot: { type: Schema.Types.Mixed },
  computing: { type: Boolean, default: false },
  computingStartedAt: Date,
  revision: { type: Number, default: 0 },
  editors: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  computedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  computedAt: Date,
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
  paidAt: Date,
  paymentReference: { type: String, trim: true, maxlength: 200 },
  lockedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  lockedAt: Date,
  history: { type: [historySchema], default: [] },
}, { timestamps: true });

payrollRunSchema.index({ regularKey: 1 }, { unique: true, sparse: true });
payrollRunSchema.index({ year: -1, month: -1, createdAt: -1 });

export default mongoose.model<IPayrollRun>('PayrollRun', payrollRunSchema);
