import mongoose, { Document, Schema } from 'mongoose';

export interface ILeave extends Document {
  teamMember: mongoose.Types.ObjectId;
  leaveType: string;
  priority: 'normal' | 'urgent' | 'critical' | 'sos';
  isSOS: boolean;
  sosCategory?: 'death' | 'medical_emergency' | 'family_crisis' | 'natural_disaster' | 'other';
  sosDetails?: string;
  startDate: Date;
  endDate: Date;
  totalDays: number;
  /**
   * Days of this absence that fell beyond the shared annual allowance, and what
   * they count as — the organisation's paid/unpaid rule.
   *
   * Absent or zero on every absence that fitted inside the allowance, which is
   * all of them until a policy turns the shared allowance on. Recorded at
   * approval, when the balance is actually drawn down, so it reflects what was
   * left at the moment the decision was made rather than when the request was
   * filed.
   */
  overflowDays?: number;
  overflowLeaveType?: 'paid' | 'unpaid';
  /** Working days inside the range, and the weekly offs / holidays charged on top by the sandwich rule. */
  workingDays?: number;
  sandwichDays?: number;
  /** YYYY-MM-DD of every non-working day charged — lets a neighbouring request see the bridge is already paid for. */
  sandwichDates?: string[];
  /** Balance year the leave is charged to (the year it starts in). */
  balanceYear?: number;
  /** Set when the range falls in an active blackout period that allows exceptions. */
  blackout?: { blackoutId: mongoose.Types.ObjectId; name: string; approvalLevel: 'manager' | 'hr' | 'ceo' };
  cancellationReason?: string;
  cancelledBy?: mongoose.Types.ObjectId;
  cancelledAt?: Date;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  appliedDate: Date;
  halfDay?: boolean;
  emergencyContact?: string;
  handoverTo?: string;
  workStatus?: 'completed' | 'delegated' | 'pending' | 'urgent';
  approvalWorkflow: {
    level: number;
    /** The named approver (TeamMember) for a manager step; unset for an organisation-wide step. */
    approver?: mongoose.Types.ObjectId;
    roleName?: string;
    decidedBy?: mongoose.Types.ObjectId;
    status: 'pending' | 'approved' | 'rejected';
    comments?: string;
    actionDate?: Date;
  }[];
  currentApprovalLevel: number;
  finalApprovedBy?: mongoose.Types.ObjectId;
  finalApprovedDate?: Date;
  rejectionReason?: string;
  documentsRequired: boolean;
  postApprovalDocDeadline?: Date;
  documents?: {
    name: string;
    url: string;
    fileId?: mongoose.Types.ObjectId;
    contentType?: string;
    size?: number;
    uploadedBy?: mongoose.Types.ObjectId;
    uploadedAt: Date;
  }[];
  compOffUsed?: mongoose.Types.ObjectId[];
  /** Which comp-off credits a comp-off leave drew on, and how much from each — refunded exactly on cancel. */
  compOffAllocations?: { compOff: mongoose.Types.ObjectId; days: number }[];
  comments?: {
    user: mongoose.Types.ObjectId;
    text: string;
    mentions: mongoose.Types.ObjectId[];
    createdAt: Date;
  }[];
  handoverTasks?: {
    task: string;
    assignedTo: mongoose.Types.ObjectId;
    status: 'pending' | 'completed';
    createdAt: Date;
  }[];
  outOfOffice?: {
    enabled: boolean;
    message: string;
    autoReply: boolean;
  };
  createdAt: Date;
  updatedAt: Date;
}

const leaveSchema = new Schema<ILeave>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  leaveType: { type: String, required: true },
  priority: { 
    type: String, 
    enum: ['normal', 'urgent', 'critical', 'sos'], 
    default: 'normal',
    index: true
  },
  isSOS: { type: Boolean, default: false },
  sosCategory: { 
    type: String, 
    enum: ['death', 'medical_emergency', 'family_crisis', 'natural_disaster', 'other']
  },
  sosDetails: { type: String },
  startDate: { type: Date, required: true, index: true },
  endDate: { type: Date, required: true },
  totalDays: { type: Number, required: true },
  overflowDays: { type: Number, default: 0, min: 0 },
  overflowLeaveType: { type: String, enum: ['paid', 'unpaid'] },
  workingDays: { type: Number, min: 0 },
  sandwichDays: { type: Number, min: 0, default: 0 },
  sandwichDates: { type: [String], default: [] },
  balanceYear: { type: Number },
  blackout: {
    blackoutId: { type: Schema.Types.ObjectId, ref: 'BlackoutDate' },
    name: { type: String },
    approvalLevel: { type: String, enum: ['manager', 'hr', 'ceo'] },
  },
  cancellationReason: { type: String, trim: true, maxlength: 1000 },
  cancelledBy: { type: Schema.Types.ObjectId, ref: 'User' },
  cancelledAt: { type: Date },
  reason: { type: String, required: true },
  halfDay: { type: Boolean, default: false },
  emergencyContact: { type: String },
  handoverTo: { type: String },
  workStatus: { type: String, enum: ['completed', 'delegated', 'pending', 'urgent'] },
  status: { 
    type: String, 
    enum: ['pending', 'approved', 'rejected', 'cancelled'], 
    default: 'pending',
    index: true
  },
  appliedDate: { type: Date, default: Date.now },
  approvalWorkflow: [{
    level: { type: Number, required: true },
    approver: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
    roleName: { type: String },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    comments: String,
    actionDate: Date
  }],
  currentApprovalLevel: { type: Number, default: 0 },
  finalApprovedBy: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  finalApprovedDate: Date,
  rejectionReason: String,
  documentsRequired: { type: Boolean, default: false },
  postApprovalDocDeadline: { type: Date },
  documents: [{
    name: { type: String, required: true },
    url: { type: String, required: true },
    fileId: { type: Schema.Types.ObjectId },
    contentType: { type: String },
    size: { type: Number },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],
  compOffUsed: [{ type: Schema.Types.ObjectId, ref: 'CompOff' }],
  compOffAllocations: [{
    compOff: { type: Schema.Types.ObjectId, ref: 'CompOff', required: true },
    days: { type: Number, required: true, min: 0 },
  }],
  comments: [{
    user: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
    text: { type: String, required: true },
    mentions: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
    createdAt: { type: Date, default: Date.now }
  }],
  handoverTasks: [{
    task: { type: String, required: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
    status: { type: String, enum: ['pending', 'completed'], default: 'pending' },
    createdAt: { type: Date, default: Date.now }
  }],
  outOfOffice: {
    enabled: { type: Boolean, default: false },
    message: { type: String },
    autoReply: { type: Boolean, default: false }
  }
}, { timestamps: true });

// Indexes for performance
leaveSchema.index({ teamMember: 1, status: 1 });
leaveSchema.index({ status: 1, startDate: -1 });
leaveSchema.index({ leaveType: 1 });
leaveSchema.index({ startDate: 1, endDate: 1 });
leaveSchema.index({ 'approvalWorkflow.approver': 1, 'approvalWorkflow.status': 1 });
leaveSchema.index({ appliedDate: -1 });
leaveSchema.index({ priority: 1, status: 1 });
leaveSchema.index({ isSOS: 1, status: 1 });
leaveSchema.index({ teamMember: 1, startDate: 1, endDate: 1, status: 1 });

export default mongoose.model<ILeave>('Leave', leaveSchema);