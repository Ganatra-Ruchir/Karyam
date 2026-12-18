import mongoose, { Document, Schema } from 'mongoose';

/**
 * A share of one team member's capacity committed to one project over a span
 * of calendar days.
 *
 * `startDate` and `endDate` are date-only values stored at UTC midnight (the
 * convention planner items and holidays use) and both days are inclusive. A
 * member's allocations that overlap in time may together commit at most 100%
 * of them; the service layer enforces that on every write.
 */
export const ALLOCATION_STATUSES = ['active', 'pending', 'completed', 'cancelled'] as const;
export type AllocationStatus = typeof ALLOCATION_STATUSES[number];

export interface IAllocation extends Document {
  teamMember: mongoose.Types.ObjectId;
  project: mongoose.Types.ObjectId;
  percentage: number;
  startDate: Date;
  endDate: Date;
  role?: string;
  status: AllocationStatus;
  /** Who approved the commitment — the creator, for allocations made directly. */
  approvedBy?: mongoose.Types.ObjectId;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  cancelledBy?: mongoose.Types.ObjectId;
  cancelledAt?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const allocationSchema = new Schema<IAllocation>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
  percentage: {
    type: Number,
    required: true,
    min: [1, 'Allocation must be at least 1%'],
    max: [100, 'Allocation cannot exceed 100%'],
    default: 100,
  },
  startDate: { type: Date, required: true },
  endDate: {
    type: Date,
    required: true,
    validate: {
      // On a document save `this` is the allocation. On an update query (run
      // with runValidators) it is the Query, which has no startDate to compare
      // against — the controller checks the merged range itself in that case.
      validator(this: any, value: Date) {
        const start = this?.startDate instanceof Date ? this.startDate : null;
        return !start || !value || value.getTime() >= start.getTime();
      },
      message: 'The end date cannot be before the start date',
    },
  },
  role: { type: String, trim: true, maxlength: 100 },
  status: { type: String, enum: ALLOCATION_STATUSES, default: 'active' },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: { type: Date },
  notes: { type: String, trim: true, maxlength: 1000 },
}, { timestamps: true });

allocationSchema.index({ teamMember: 1, project: 1 });
allocationSchema.index({ startDate: 1, endDate: 1 });
// The capacity check: one member's live allocations that overlap a range.
allocationSchema.index({ teamMember: 1, status: 1, startDate: 1, endDate: 1 });

export default mongoose.model<IAllocation>('Allocation', allocationSchema);
