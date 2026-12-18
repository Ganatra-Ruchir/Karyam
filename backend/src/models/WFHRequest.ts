import mongoose, { Document, Schema } from 'mongoose';

export interface IWFHRequest extends Document {
  teamMember: mongoose.Types.ObjectId;
  /** Calendar days (UTC midnight of the organisation day). */
  startDate: Date;
  endDate: Date;
  /** Working days the request covers — weekly offs and holidays are not WFH days. */
  totalDays: number;
  workingDates: string[];
  reason: string;
  workPlan?: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  approvalWorkflow: {
    level: number;
    /** The named approver (TeamMember); unset for an organisation-wide step. */
    approver?: mongoose.Types.ObjectId;
    status: 'pending' | 'approved' | 'rejected';
    comments?: string;
    actionDate?: Date;
    decidedBy?: mongoose.Types.ObjectId;
  }[];
  currentApprovalLevel: number;
  rejectionReason?: string;
  cancelledAt?: Date;
  isRecurring: boolean;
  recurringPattern?: 'weekly' | 'biweekly' | 'monthly';
  recurringDays?: number[];
  attendanceMarked: boolean;
  productivity?: {
    tasksCompleted: number;
    hoursLogged: number;
    rating?: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

const wfhRequestSchema = new Schema<IWFHRequest>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  startDate: { type: Date, required: true, index: true },
  endDate: { type: Date, required: true },
  totalDays: { type: Number, required: true, min: 0 },
  workingDates: { type: [String], default: [] },
  reason: { type: String, required: true, trim: true, maxlength: 1000 },
  workPlan: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending', index: true },
  approvalWorkflow: [{
    level: { type: Number, required: true },
    approver: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    comments: { type: String },
    actionDate: { type: Date },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  }],
  currentApprovalLevel: { type: Number, default: 0 },
  rejectionReason: { type: String },
  cancelledAt: { type: Date },
  isRecurring: { type: Boolean, default: false },
  recurringPattern: { type: String, enum: ['weekly', 'biweekly', 'monthly'] },
  recurringDays: [{ type: Number, min: 0, max: 6 }],
  attendanceMarked: { type: Boolean, default: false },
  productivity: {
    tasksCompleted: { type: Number, default: 0 },
    hoursLogged: { type: Number, default: 0 },
    rating: { type: Number, min: 1, max: 5 }
  }
}, { timestamps: true });

wfhRequestSchema.index({ teamMember: 1, status: 1 });
wfhRequestSchema.index({ startDate: 1, endDate: 1 });

export default mongoose.model<IWFHRequest>('WFHRequest', wfhRequestSchema);
