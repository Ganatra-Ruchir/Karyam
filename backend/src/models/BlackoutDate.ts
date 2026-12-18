import mongoose, { Document, Schema } from 'mongoose';

export interface IBlackoutDate extends Document {
  name: string;
  startDate: Date;
  endDate: Date;
  departments?: string[];
  reason: string;
  allowExceptions: boolean;
  exceptionApprovalLevel: 'manager' | 'hr' | 'ceo';
  isActive: boolean;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const blackoutDateSchema = new Schema<IBlackoutDate>({
  name: { type: String, required: true },
  startDate: { type: Date, required: true, index: true },
  endDate: { type: Date, required: true, index: true },
  departments: [{ type: String }],
  reason: { type: String, required: true },
  allowExceptions: { type: Boolean, default: false },
  exceptionApprovalLevel: { type: String, enum: ['manager', 'hr', 'ceo'], default: 'hr' },
  isActive: { type: Boolean, default: true, index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

blackoutDateSchema.index({ startDate: 1, endDate: 1, isActive: 1 });

export default mongoose.model<IBlackoutDate>('BlackoutDate', blackoutDateSchema);
