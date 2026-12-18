import mongoose, { Document, Schema } from 'mongoose';

export interface ILeavePolicy extends Document {
  department: string;
  leaveTypes: {
    type: string;
    displayName?: string;
    totalDays: number;
    /** No annual ceiling — balance checks skip this category. */
    unlimited?: boolean;
    accrualType: 'annual' | 'monthly';
    carryForwardLimit: number;
    encashmentAllowed: boolean;
    maxEncashmentDays: number;
    requiresApproval: boolean;
    maxConsecutiveDays: number;
    documentRequired: boolean;
    priorityLevel: 'normal' | 'urgent' | 'critical' | 'sos';
    sandwichRuleApplies: boolean;
    extendedSandwichRuleApplies: boolean;
  }[];
  approvalLevels: {
    label: string;
    role: string;
  }[];
  /**
   * One shared annual allowance across several categories.
   *
   * Off by default, and off means every category keeps its own `totalDays`
   * exactly as before — so enabling it is a deliberate policy decision and no
   * existing deployment changes behaviour by upgrading.
   *
   * On, the categories named here draw from a single `totalDays` ceiling
   * instead of their own: taking sick leave spends the same allowance casual
   * leave does, which is the "sick leave counted inside the 12" rule. A
   * category left out of `categories` is unaffected and keeps its own total.
   */
  annualLeavePool?: {
    enabled: boolean;
    totalDays: number;
    categories: string[];
    /**
     * What days beyond the allowance are treated as — the organisation's
     * paid/unpaid rule. Exceeding the allowance does not refuse the absence;
     * the excess days are recorded against this category instead, so somebody
     * who has genuinely run out can still be away and payroll can see on what
     * terms.
     */
    overflowLeaveType: 'paid' | 'unpaid';
  };
  isDefault: boolean;
  validFrom?: Date;
  validTo?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const leavePolicySchema = new Schema<ILeavePolicy>({
  department: { type: String, required: false },
  leaveTypes: [{
    type: { type: String, required: true },
    displayName: { type: String },
    totalDays: { type: Number, required: true },
    unlimited: { type: Boolean, default: false },
    accrualType: { type: String, enum: ['annual', 'monthly'], default: 'annual' },
    carryForwardLimit: { type: Number, default: 0 },
    encashmentAllowed: { type: Boolean, default: false },
    maxEncashmentDays: { type: Number, default: 0 },
    requiresApproval: { type: Boolean, default: true },
    maxConsecutiveDays: { type: Number, default: 0 },
    documentRequired: { type: Boolean, default: false },
    priorityLevel: { type: String, enum: ['normal', 'urgent', 'critical', 'sos'], default: 'normal' },
    sandwichRuleApplies: { type: Boolean, default: false },
    extendedSandwichRuleApplies: { type: Boolean, default: false }
  }],
  approvalLevels: [{
    label: { type: String, required: false },
    role: { type: String, required: false }
  }],
  annualLeavePool: {
    enabled: { type: Boolean, default: false },
    totalDays: { type: Number, default: 12, min: 0 },
    categories: { type: [String], default: [] },
    overflowLeaveType: { type: String, enum: ['paid', 'unpaid'], default: 'unpaid' },
  },
  isDefault: { type: Boolean, default: false },
  validFrom: { type: Date },
  validTo: { type: Date }
}, { timestamps: true });

// Ensure department is unique only for non-default policies
leavePolicySchema.index({ department: 1 }, { unique: true, partialFilterExpression: { isDefault: false } });

// Validation: department required if not default, approval levels must have both label and role if provided
leavePolicySchema.pre('save', function(next) {
  if (!this.isDefault && !this.department) {
    return next(new Error('Department is required when isDefault is false'));
  }
  
  // Validate approval levels - if any field is provided, both must be provided
  if (this.approvalLevels && this.approvalLevels.length > 0) {
    for (const level of this.approvalLevels) {
      if ((level.label && !level.role) || (!level.label && level.role)) {
        return next(new Error('Both label and role are required for approval levels'));
      }
    }
  }
  
  next();
});

export default mongoose.model<ILeavePolicy>('LeavePolicy', leavePolicySchema);
