import mongoose, { Document, Schema } from 'mongoose';

export interface IHolidaySwap extends Document {
  requester: mongoose.Types.ObjectId;
  requestedHoliday: mongoose.Types.ObjectId;
  offeredHoliday: mongoose.Types.ObjectId;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  approvedBy?: mongoose.Types.ObjectId;
  approvedDate?: Date;
  rejectionReason?: string;
  year: number;
  createdAt: Date;
  updatedAt: Date;
}

const holidaySwapSchema = new Schema<IHolidaySwap>({
  requester: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  requestedHoliday: { type: Schema.Types.ObjectId, ref: 'Holiday', required: true },
  offeredHoliday: { type: Schema.Types.ObjectId, ref: 'Holiday', required: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  approvedDate: { type: Date },
  rejectionReason: { type: String },
  year: { type: Number, required: true, index: true }
}, { timestamps: true });

holidaySwapSchema.index({ requester: 1, year: 1 });
holidaySwapSchema.index({ status: 1, year: 1 });

export default mongoose.model<IHolidaySwap>('HolidaySwap', holidaySwapSchema);
