//path: backend/src/models/PlannerTask.ts

import mongoose, { Document, Schema } from 'mongoose';

/**
 * A dated item on the admin's planner: either work assigned to an team member, or a
 * block on the admin's own schedule.
 *
 * Distinct from the Task model, which is the delivery-tracking entity (checklists,
 * timers, feedback, review). A PlannerTask is a calendar item — it answers "what
 * is scheduled on the 14th" and "is the admin free", not "how is this work
 * progressing".
 *
 * `date` is normalised to local midnight on write so date-keyed queries and
 * grouping are exact; times of day live in startTime/endTime.
 */

export interface IPlannerTask extends Document {
  plan?: mongoose.Types.ObjectId;
  title: string;
  description?: string;
  date: Date;
  /**
   * Last day of a run, inclusive. Absent means the item occupies `date` alone,
   * which is what every item written before multi-day support carries — so a
   * single-day item is still one field, not a range that repeats itself.
   */
  endDate?: Date;
  /** HH:MM 24-hour, optional. Present makes the item a timed block. */
  startTime?: string;
  endTime?: string;
  /** Absent means the item belongs to the owner's own schedule. */
  assignedTo?: mongoose.Types.ObjectId;
  owner: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  status: 'pending' | 'completed';
  /** Marks the owner as unavailable for meetings during this item. */
  blocksAvailability: boolean;
  completedAt?: Date;
  completedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

const plannerTaskSchema = new Schema<IPlannerTask>({
  plan: { type: Schema.Types.ObjectId, ref: 'MonthlyPlan', index: true },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000 },
  date: { type: Date, required: true, index: true },
  endDate: { type: Date, index: true },
  startTime: {
    type: String,
    validate: { validator: (v: string) => !v || TIME_OF_DAY.test(v), message: 'startTime must be HH:MM' }
  },
  endTime: {
    type: String,
    validate: { validator: (v: string) => !v || TIME_OF_DAY.test(v), message: 'endTime must be HH:MM' }
  },
  assignedTo: { type: Schema.Types.ObjectId, ref: 'User', index: true },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'completed'], default: 'pending', index: true },
  blocksAvailability: { type: Boolean, default: false },
  completedAt: Date,
  completedBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// The three access patterns: an owner's month, an assignee's queue, and the
// completed/pending split used by the progress figures.
plannerTaskSchema.index({ owner: 1, date: 1 });
plannerTaskSchema.index({ assignedTo: 1, date: 1 });
plannerTaskSchema.index({ owner: 1, status: 1, date: 1 });
// Overlap queries filter on endDate as well as date.
plannerTaskSchema.index({ owner: 1, endDate: 1 });

plannerTaskSchema.pre('validate', function (next) {
  // An end before its start would silently produce a negative-length block that
  // availability checks would then read as "free".
  if (this.startTime && this.endTime && this.endTime <= this.startTime) {
    return next(new Error('endTime must be after startTime'));
  }
  // Same reasoning a day at a time: a run ending before it starts would be
  // matched by no date query and so would vanish from the calendar entirely.
  if (this.endDate && this.endDate < this.date) {
    return next(new Error('endDate must not be before date'));
  }
  next();
});

export default mongoose.model<IPlannerTask>('PlannerTask', plannerTaskSchema);
