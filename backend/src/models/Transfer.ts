import mongoose, { Document, Schema } from 'mongoose';

/**
 * A move between departments and/or locations.
 *
 *   pending → approved → completed   (applied once, on the effective date)
 *   pending → rejected               (reason required)
 *   pending → cancelled
 *
 * `completed` is reached exactly once through an atomic transition, so the
 * department, location and any salary change are applied exactly once.
 */
export const TRANSFER_STATUSES = ['pending', 'approved', 'rejected', 'completed', 'cancelled'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];

export interface ITransfer extends Document {
  teamMember: mongoose.Types.ObjectId;
  fromDepartment?: string;
  toDepartment?: string;
  toDepartmentId?: mongoose.Types.ObjectId;
  fromLocation?: string;
  toLocation?: string;
  fromLocationId?: mongoose.Types.ObjectId;
  toLocationId?: mongoose.Types.ObjectId;
  effectiveDate: Date;
  reason: string;
  status: TransferStatus;
  requestedBy: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  rejectionReason?: string;
  /** Change to monthly salary applied on completion (may be negative). */
  salaryChange?: number;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const transferSchema = new Schema<ITransfer>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  fromDepartment: { type: String, trim: true },
  toDepartment: { type: String, trim: true },
  toDepartmentId: { type: Schema.Types.ObjectId, ref: 'Department' },
  fromLocation: { type: String, trim: true },
  toLocation: { type: String, trim: true },
  fromLocationId: { type: Schema.Types.ObjectId, ref: 'Location' },
  toLocationId: { type: Schema.Types.ObjectId, ref: 'Location' },
  effectiveDate: { type: Date, required: true },
  reason: { type: String, required: true, trim: true, maxlength: 2000 },
  status: { type: String, enum: TRANSFER_STATUSES, default: 'pending', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 2000 },
  salaryChange: Number,
  completedAt: Date,
}, { timestamps: true });

transferSchema.index({ status: 1, effectiveDate: 1 });
transferSchema.index(
  { teamMember: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ['pending', 'approved'] } }, name: 'one_open_transfer' },
);

export default mongoose.model<ITransfer>('Transfer', transferSchema);
