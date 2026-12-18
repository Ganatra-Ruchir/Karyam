import mongoose, { Document, Schema } from 'mongoose';

export interface IOvertime extends Document {
  teamMember: mongoose.Types.ObjectId;
  date: Date;
  hours: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const overtimeSchema = new Schema<IOvertime>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  date: { type: Date, required: true, index: true },
  hours: { type: Number, required: true, min: 0 },
  reason: { type: String, required: true, trim: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: { type: String, trim: true }
}, { timestamps: true });

overtimeSchema.index({ teamMember: 1, date: 1 });

export default mongoose.model<IOvertime>('Overtime', overtimeSchema);
