import mongoose, { Document, Schema } from 'mongoose';

/**
 * A team member leaving: resignation, termination, end of contract, retirement
 * or a probation that was not confirmed.
 *
 *   submitted → approved → completed
 *   submitted → rejected                    (reason required)
 *   submitted | approved → withdrawn        (before the last working day)
 *
 * Access ends on the last working day whether or not clearance is finished
 * (`accessEndedAt`); the separation is `completed` once every clearance is
 * done and the last working day has passed.
 */
export const SEPARATION_TYPES = [
  'resignation', 'termination', 'probation_termination', 'contract_end', 'retirement', 'absconding',
] as const;
export type SeparationType = (typeof SEPARATION_TYPES)[number];

export const SEPARATION_STATUSES = ['submitted', 'approved', 'rejected', 'withdrawn', 'completed'] as const;
export type SeparationStatus = (typeof SEPARATION_STATUSES)[number];
export const OPEN_SEPARATION_STATUSES: SeparationStatus[] = ['submitted', 'approved'];

export const CLEARANCE_KEYS = ['it', 'hr', 'finance', 'admin'] as const;
export type ClearanceKey = (typeof CLEARANCE_KEYS)[number];

export interface ISeparation extends Document {
  teamMember: mongoose.Types.ObjectId;
  type: SeparationType;
  submittedDate: Date;
  lastWorkingDate: Date;
  noticePeriod: number;
  reason: string;
  status: SeparationStatus;
  requestedBy?: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  withdrawnBy?: mongoose.Types.ObjectId;
  withdrawalReason?: string;
  exitInterviewScheduled?: Date;
  exitInterviewCompleted?: boolean;
  clearanceStatus: Record<ClearanceKey, boolean>;
  clearanceLog?: Array<{ key: ClearanceKey; cleared: boolean; by: mongoose.Types.ObjectId; at: Date; note?: string }>;
  accessEndedAt?: Date;
  completedAt?: Date;
  /** Set when the people who process final settlement were told it is due. */
  settlementNotifiedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const separationSchema = new Schema<ISeparation>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  type: { type: String, enum: SEPARATION_TYPES, default: 'resignation' },
  submittedDate: { type: Date, default: Date.now },
  lastWorkingDate: { type: Date, required: true },
  noticePeriod: { type: Number, required: true, min: 0, max: 365 },
  reason: { type: String, required: true, trim: true, maxlength: 4000 },
  status: { type: String, enum: SEPARATION_STATUSES, default: 'submitted', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 2000 },
  withdrawnBy: { type: Schema.Types.ObjectId, ref: 'User' },
  withdrawalReason: { type: String, trim: true, maxlength: 2000 },
  exitInterviewScheduled: Date,
  exitInterviewCompleted: { type: Boolean, default: false },
  clearanceStatus: {
    it: { type: Boolean, default: false },
    hr: { type: Boolean, default: false },
    finance: { type: Boolean, default: false },
    admin: { type: Boolean, default: false },
  },
  clearanceLog: [{
    _id: false,
    key: { type: String, enum: CLEARANCE_KEYS },
    cleared: Boolean,
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    at: Date,
    note: { type: String, trim: true, maxlength: 500 },
  }],
  accessEndedAt: Date,
  completedAt: Date,
  settlementNotifiedAt: Date,
}, { timestamps: true });

separationSchema.index({ status: 1, lastWorkingDate: 1 });
separationSchema.index(
  { teamMember: 1 },
  { unique: true, partialFilterExpression: { status: { $in: OPEN_SEPARATION_STATUSES } }, name: 'one_open_separation' },
);

export default mongoose.model<ISeparation>('Separation', separationSchema);
