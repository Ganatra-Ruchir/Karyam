import mongoose, { Document, Schema } from 'mongoose';

/**
 * A team member's probation.
 *
 *   ongoing ─┬─ extend (later end date, reason) ─→ extended ─┐
 *            ├─────────────────── confirm ───────────────────┼─→ confirmed
 *            └─────────────────── terminate ─────────────────┴─→ terminated
 *
 * Terminating a probation ends the employment through a separation of type
 * `probation_termination`, so access, clearance and settlement follow the same
 * path as any other exit.
 */
export const PROBATION_STATUSES = ['ongoing', 'extended', 'confirmed', 'terminated'] as const;
export type ProbationStatus = (typeof PROBATION_STATUSES)[number];
export const OPEN_PROBATION_STATUSES: ProbationStatus[] = ['ongoing', 'extended'];

export interface IProbation extends Document {
  teamMember: mongoose.Types.ObjectId;
  startDate: Date;
  endDate: Date;
  /** Length in months as first set. */
  duration: number;
  status: ProbationStatus;
  reviewDate?: Date;
  /** The login that confirmed, extended or terminated it. */
  reviewedBy?: mongoose.Types.ObjectId;
  reviewComments?: string;
  extensionReason?: string;
  extensions?: Array<{ previousEndDate: Date; newEndDate: Date; reason: string; extendedBy: mongoose.Types.ObjectId; extendedAt: Date }>;
  performanceRating?: number;
  separation?: mongoose.Types.ObjectId;
  createdBy?: mongoose.Types.ObjectId;
  /** Set when the end-of-probation reminder went out for the current end date. */
  reminderSentFor?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const probationSchema = new Schema<IProbation>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  duration: { type: Number, required: true, min: 0, max: 24 },
  status: { type: String, enum: PROBATION_STATUSES, default: 'ongoing', index: true },
  reviewDate: Date,
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reviewComments: { type: String, trim: true, maxlength: 4000 },
  extensionReason: { type: String, trim: true, maxlength: 2000 },
  extensions: [{
    _id: false,
    previousEndDate: Date,
    newEndDate: Date,
    reason: String,
    extendedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    extendedAt: Date,
  }],
  performanceRating: { type: Number, min: 1, max: 5 },
  separation: { type: Schema.Types.ObjectId, ref: 'Separation' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  reminderSentFor: Date,
}, { timestamps: true });

probationSchema.index({ status: 1, endDate: 1 });
// One open probation per member.
probationSchema.index(
  { teamMember: 1 },
  { unique: true, partialFilterExpression: { status: { $in: OPEN_PROBATION_STATUSES } }, name: 'one_open_probation' },
);

export default mongoose.model<IProbation>('Probation', probationSchema);
