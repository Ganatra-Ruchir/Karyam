import mongoose, { Document, Schema } from 'mongoose';

export interface ILeaveAccrual extends Document {
  teamMember: mongoose.Types.ObjectId;
  year: number;
  month: number;
  leaveType: string;
  accruedDays: number;
  cumulativeAccrued: number;
  processedDate: Date;
  status: 'pending' | 'processed' | 'failed';
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const leaveAccrualSchema = new Schema<ILeaveAccrual>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  year: { type: Number, required: true, index: true },
  month: { type: Number, required: true, min: 1, max: 12 },
  leaveType: { type: String, required: true },
  accruedDays: { type: Number, required: true, default: 0 },
  cumulativeAccrued: { type: Number, required: true, default: 0 },
  processedDate: { type: Date, default: Date.now },
  status: { type: String, enum: ['pending', 'processed', 'failed'], default: 'processed', index: true },
  errorMessage: { type: String }
}, { timestamps: true });

leaveAccrualSchema.index({ teamMember: 1, year: 1, month: 1, leaveType: 1 }, { unique: true });

export default mongoose.model<ILeaveAccrual>('LeaveAccrual', leaveAccrualSchema);
