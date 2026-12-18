import mongoose, { Document, Schema } from 'mongoose';

export interface ILeaveEncashmentHistory {
  action: 'requested' | 'approved' | 'rejected' | 'processed' | 'cancelled';
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

export interface ILeaveEncashment extends Document {
  teamMember: mongoose.Types.ObjectId;
  leaveType: string;
  days: number;
  /** Rupees, 2 decimals; amountPaise is authoritative. */
  amount: number;
  amountPaise?: number;
  year: number;
  status: 'pending' | 'approved' | 'rejected' | 'processed' | 'cancelled';
  /** User who approved or rejected. */
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  processedBy?: mongoose.Types.ObjectId;
  processedDate?: Date;
  history: ILeaveEncashmentHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const historySchema = new Schema<ILeaveEncashmentHistory>({
  action: { type: String, enum: ['requested', 'approved', 'rejected', 'processed', 'cancelled'], required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 1000 },
}, { _id: false });

const leaveEncashmentSchema = new Schema<ILeaveEncashment>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  leaveType: { type: String, required: true },
  days: { type: Number, required: true, min: 0.5 },
  amount: { type: Number, required: true, min: 0 },
  amountPaise: { type: Number, min: 0 },
  year: { type: Number, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'processed', 'cancelled'], default: 'pending', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: { type: String, trim: true },
  processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  processedDate: Date,
  history: { type: [historySchema], default: [] },
}, { timestamps: true });

leaveEncashmentSchema.index({ teamMember: 1, year: 1, leaveType: 1, status: 1 });

export default mongoose.model<ILeaveEncashment>('LeaveEncashment', leaveEncashmentSchema);
