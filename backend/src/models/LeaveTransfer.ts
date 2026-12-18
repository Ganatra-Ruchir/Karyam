import mongoose, { Document, Schema } from 'mongoose';

export interface ILeaveTransfer extends Document {
  donor: mongoose.Types.ObjectId;
  recipient: mongoose.Types.ObjectId;
  leaveType: string;
  days: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  approvedBy?: mongoose.Types.ObjectId;
  approvedDate?: Date;
  rejectionReason?: string;
  expiryDate?: Date;
  isEmergency: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const leaveTransferSchema = new Schema<ILeaveTransfer>({
  donor: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  recipient: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  leaveType: { type: String, required: true },
  days: { type: Number, required: true, min: 0.5 },
  reason: { type: String, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedDate: { type: Date },
  rejectionReason: { type: String },
  expiryDate: { type: Date },
  isEmergency: { type: Boolean, default: false }
}, { timestamps: true });

leaveTransferSchema.index({ donor: 1, status: 1 });
leaveTransferSchema.index({ recipient: 1, status: 1 });

export default mongoose.model<ILeaveTransfer>('LeaveTransfer', leaveTransferSchema);
