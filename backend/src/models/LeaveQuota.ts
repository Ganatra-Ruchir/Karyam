import mongoose, { Document, Schema } from 'mongoose';

export interface ILeaveQuota extends Document {
  teamMember: mongoose.Types.ObjectId;
  year: number;
  leaveType: string;
  joiningDate: Date;
  isProrated: boolean;
  proratedMonths: number;
  baseQuota: number;
  proratedQuota: number;
  tenureAdjustment: number;
  finalQuota: number;
  calculatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const leaveQuotaSchema = new Schema<ILeaveQuota>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  year: { type: Number, required: true, index: true },
  leaveType: { type: String, required: true },
  joiningDate: { type: Date, required: true },
  isProrated: { type: Boolean, default: false },
  proratedMonths: { type: Number, default: 12 },
  baseQuota: { type: Number, required: true },
  proratedQuota: { type: Number, required: true },
  tenureAdjustment: { type: Number, default: 0 },
  finalQuota: { type: Number, required: true },
  calculatedAt: { type: Date, default: Date.now }
}, { timestamps: true });

leaveQuotaSchema.index({ teamMember: 1, year: 1, leaveType: 1 }, { unique: true });

export default mongoose.model<ILeaveQuota>('LeaveQuota', leaveQuotaSchema);
