import mongoose, { Document, Schema } from 'mongoose';

export interface IHolidaySelection extends Document {
  teamMember: mongoose.Types.ObjectId;
  holiday: mongoose.Types.ObjectId;
  year: number;
  selectedDate: Date;
  status: 'selected' | 'approved' | 'rejected' | 'used';
  approvedBy?: mongoose.Types.ObjectId;
  approvedDate?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const holidaySelectionSchema = new Schema<IHolidaySelection>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  holiday: { type: Schema.Types.ObjectId, ref: 'Holiday', required: true, index: true },
  year: { type: Number, required: true, index: true },
  selectedDate: { type: Date, default: Date.now },
  status: { type: String, enum: ['selected', 'approved', 'rejected', 'used'], default: 'selected', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  approvedDate: { type: Date },
  rejectionReason: { type: String }
}, { timestamps: true });

holidaySelectionSchema.index({ teamMember: 1, year: 1 });
holidaySelectionSchema.index({ teamMember: 1, holiday: 1 }, { unique: true });

export default mongoose.model<IHolidaySelection>('HolidaySelection', holidaySelectionSchema);
