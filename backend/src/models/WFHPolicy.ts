import mongoose, { Document, Schema } from 'mongoose';

export interface IWFHPolicy extends Document {
  name: string;
  department?: string;
  maxWFHDaysPerWeek: number;
  maxWFHDaysPerMonth: number;
  requiresApproval: boolean;
  mandatoryOfficeDays?: number[];
  allowRecurring: boolean;
  advanceNoticeDays: number;
  isDefault: boolean;
  isActive: boolean;
  eligibilityCriteria?: {
    minTenureMonths?: number;
    minPerformanceRating?: number;
    allowedDesignations?: string[];
  };
  createdAt: Date;
  updatedAt: Date;
}

const wfhPolicySchema = new Schema<IWFHPolicy>({
  name: { type: String, required: true },
  department: { type: String, index: true },
  maxWFHDaysPerWeek: { type: Number, required: true, default: 2 },
  maxWFHDaysPerMonth: { type: Number, required: true, default: 8 },
  requiresApproval: { type: Boolean, default: true },
  mandatoryOfficeDays: [{ type: Number, min: 0, max: 6 }],
  allowRecurring: { type: Boolean, default: false },
  advanceNoticeDays: { type: Number, default: 1 },
  isDefault: { type: Boolean, default: false, index: true },
  isActive: { type: Boolean, default: true, index: true },
  eligibilityCriteria: {
    minTenureMonths: { type: Number },
    minPerformanceRating: { type: Number, min: 1, max: 5 },
    allowedDesignations: [{ type: String }]
  }
}, { timestamps: true });

wfhPolicySchema.index({ department: 1, isActive: 1 });

export default mongoose.model<IWFHPolicy>('WFHPolicy', wfhPolicySchema);
