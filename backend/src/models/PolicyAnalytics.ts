import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyAnalytics extends Document {
  policyId: mongoose.Types.ObjectId;
  totalTargetedTeamMembers: number;
  totalAcknowledged: number;
  totalPending: number;
  totalOverdue: number;
  acknowledgmentRate: number;
  averageTimeToAcknowledge: number; // in hours
  departmentStats: {
    department: string;
    targeted: number;
    acknowledged: number;
    pending: number;
  }[];
  roleStats: {
    role: string;
    targeted: number;
    acknowledged: number;
    pending: number;
  }[];
  lastCalculated: Date;
  createdAt: Date;
  updatedAt: Date;
}

const policyAnalyticsSchema = new Schema<IPolicyAnalytics>({
  policyId: { type: Schema.Types.ObjectId, ref: 'Policy', required: true, unique: true },
  totalTargetedTeamMembers: { type: Number, default: 0 },
  totalAcknowledged: { type: Number, default: 0 },
  totalPending: { type: Number, default: 0 },
  totalOverdue: { type: Number, default: 0 },
  acknowledgmentRate: { type: Number, default: 0 },
  averageTimeToAcknowledge: { type: Number, default: 0 },
  departmentStats: [{
    department: String,
    targeted: Number,
    acknowledged: Number,
    pending: Number
  }],
  roleStats: [{
    role: String,
    targeted: Number,
    acknowledged: Number,
    pending: Number
  }],
  lastCalculated: { type: Date, default: Date.now }
}, { timestamps: true });

policyAnalyticsSchema.index({ policyId: 1 });
policyAnalyticsSchema.index({ lastCalculated: -1 });

export default mongoose.model<IPolicyAnalytics>('PolicyAnalytics', policyAnalyticsSchema);
