import mongoose, { Document, Schema } from 'mongoose';

/**
 * A promotion: proposed, decided by someone else, then applied.
 *
 *   pending → approved → applied      (applied on the effective date)
 *   pending → rejected                (reason required)
 *   pending → cancelled               (by the proposer or HR)
 *
 * The "from" values are copied from the member record when it is proposed;
 * nothing about the member changes until it is applied.
 */
export const PROMOTION_STATUSES = ['pending', 'approved', 'applied', 'rejected', 'cancelled'] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

export interface IPromotion extends Document {
  teamMember: mongoose.Types.ObjectId;
  fromPosition: string;
  toPosition: string;
  fromDepartment?: string;
  toDepartment?: string;
  toDepartmentId?: mongoose.Types.ObjectId;
  previousSalary?: number;
  newSalary?: number;
  effectiveDate: Date;
  reason?: string;
  performanceRating?: number;
  status: PromotionStatus;
  requestedBy?: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  rejectionReason?: string;
  appliedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const promotionSchema = new Schema<IPromotion>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  fromPosition: { type: String, required: true, trim: true },
  toPosition: { type: String, required: true, trim: true, maxlength: 120 },
  fromDepartment: { type: String, trim: true },
  toDepartment: { type: String, trim: true },
  toDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
  previousSalary: { type: Number, min: 0 },
  newSalary: { type: Number, min: 0 },
  effectiveDate: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 2000 },
  performanceRating: { type: Number, min: 1, max: 5 },
  // Rows written before the approval flow existed were applied on creation.
  status: { type: String, enum: PROMOTION_STATUSES, default: 'pending', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 2000 },
  appliedAt: Date,
}, { timestamps: true });

promotionSchema.index({ status: 1, effectiveDate: 1 });
promotionSchema.index(
  { teamMember: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'approved'] } }, name: 'one_open_promotion' },
);

export default mongoose.model<IPromotion>('Promotion', promotionSchema);
