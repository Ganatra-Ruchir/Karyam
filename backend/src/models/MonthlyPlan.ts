//path: backend/src/models/MonthlyPlan.ts

import mongoose, { Document, Schema } from 'mongoose';

/**
 * A month's plan, owned by the admin who created it. Individual dated items hang
 * off it as PlannerTask documents.
 *
 * Month is stored as 1-12 rather than a Date so a plan belongs unambiguously to a
 * calendar month regardless of the server's timezone — a Date pinned to the 1st
 * shifts month either side of UTC.
 */

export interface IMonthlyPlan extends Document {
  title: string;
  description?: string;
  month: number;
  year: number;
  owner: mongoose.Types.ObjectId;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const monthlyPlanSchema = new Schema<IMonthlyPlan>({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, trim: true, maxlength: 2000 },
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true, min: 2000, max: 2200 },
  owner: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

monthlyPlanSchema.index({ owner: 1, year: 1, month: 1 });

export default mongoose.model<IMonthlyPlan>('MonthlyPlan', monthlyPlanSchema);
