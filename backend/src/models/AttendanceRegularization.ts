import mongoose, { Document, Schema } from 'mongoose';

/**
 * A request to correct a past day's attendance: a forgotten check-in or
 * check-out, a wrong time, or a day spent on duty away from any fence. It
 * changes nothing until someone other than the member approves it.
 */
export type RegularizationType = 'missed_check_in' | 'missed_check_out' | 'wrong_time' | 'on_duty';
export const REGULARIZATION_TYPES: RegularizationType[] = ['missed_check_in', 'missed_check_out', 'wrong_time', 'on_duty'];

export interface IAttendanceRegularization extends Document {
  teamMember: mongoose.Types.ObjectId;
  /** UTC midnight of the organisation-local day being corrected. */
  date: Date;
  type: RegularizationType;
  requestedCheckIn?: Date;
  requestedCheckOut?: Date;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requestedBy?: mongoose.Types.ObjectId;
  decidedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  decisionNote?: string;
  attendance?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const regularizationSchema = new Schema<IAttendanceRegularization>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  date: { type: Date, required: true },
  type: { type: String, enum: REGULARIZATION_TYPES, required: true },
  requestedCheckIn: { type: Date },
  requestedCheckOut: { type: Date },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: { type: Date },
  decisionNote: { type: String, trim: true, maxlength: 1000 },
  attendance: { type: Schema.Types.ObjectId, ref: 'Attendance' },
}, { timestamps: true });

regularizationSchema.index({ teamMember: 1, date: 1, status: 1 });

export default mongoose.model<IAttendanceRegularization>('AttendanceRegularization', regularizationSchema);
