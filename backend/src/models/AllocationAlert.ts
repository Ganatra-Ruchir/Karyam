import mongoose, { Document, Schema } from 'mongoose';

/**
 * One overload alert sent for one team member on one organisation day.
 *
 * The unique (teamMember, day) index is the dedupe: whichever process inserts
 * the row first sends the alert, so restarts, retries and several API instances
 * running the scheduler cannot alert the same person twice in a day. Rows expire
 * after 90 days; they are a send log, not a record anyone reads.
 */
export interface IAllocationAlert extends Document {
  teamMember: mongoose.Types.ObjectId;
  /** 'YYYY-MM-DD' in the organisation's time zone. */
  day: string;
  peak: number;
  peakFrom?: Date;
  createdAt: Date;
}

const allocationAlertSchema = new Schema<IAllocationAlert>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  peak: { type: Number, required: true },
  peakFrom: { type: Date },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 90 },
});

allocationAlertSchema.index({ teamMember: 1, day: 1 }, { unique: true });

export default mongoose.model<IAllocationAlert>('AllocationAlert', allocationAlertSchema);
