import mongoose, { Document, Schema } from 'mongoose';

/**
 * The only team-member fields a dynamic group may filter on. A free-text field
 * name let anyone with policy rights probe salary, date of birth or address by
 * watching member counts change, so the set is fixed and contains nothing
 * sensitive.
 */
export const TARGET_RULE_FIELDS = ['department', 'position', 'hireDate', 'address.city', 'address.state', 'address.country', 'manager'] as const;
export type TargetRuleField = (typeof TARGET_RULE_FIELDS)[number];

export const TARGET_RULE_OPERATORS = ['equals', 'notEquals', 'contains', 'greaterThan', 'lessThan', 'in', 'notIn'] as const;
export type TargetRuleOperator = (typeof TARGET_RULE_OPERATORS)[number];

export interface ITargetRule {
  field: TargetRuleField;
  operator: TargetRuleOperator;
  /** A string, an ISO date (hireDate), or — for in / notIn — an array of strings. */
  value: string | string[];
  logicalOperator?: 'AND' | 'OR';
}

export interface ITargetAudienceGroup extends Document {
  name: string;
  description: string;
  type: 'static' | 'dynamic';
  rules: ITargetRule[];
  staticMembers?: mongoose.Types.ObjectId[]; // For static groups
  excludedMembers?: mongoose.Types.ObjectId[]; // Exclude specific team members
  autoUpdate: boolean; // Auto-update membership based on rules
  lastCalculated?: Date;
  memberCount?: number;
  createdBy: mongoose.Types.ObjectId;
  isActive: boolean;
  tags: string[];
  createdAt: Date;
  updatedAt: Date;
}

const targetAudienceGroupSchema = new Schema<ITargetAudienceGroup>({
  name: { type: String, required: true, unique: true, trim: true, maxlength: 100 },
  description: { type: String, default: '', maxlength: 1000 },
  type: {
    type: String,
    enum: ['static', 'dynamic'],
    default: 'dynamic'
  },
  rules: [{
    field: { type: String, enum: TARGET_RULE_FIELDS, required: true },
    operator: {
      type: String,
      enum: TARGET_RULE_OPERATORS,
      required: true
    },
    value: { type: Schema.Types.Mixed, required: true },
    logicalOperator: { type: String, enum: ['AND', 'OR'], default: 'AND' },
    _id: false
  }],
  staticMembers: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
  excludedMembers: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
  autoUpdate: { type: Boolean, default: true },
  lastCalculated: { type: Date },
  memberCount: { type: Number, default: 0 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  isActive: { type: Boolean, default: true },
  tags: [{ type: String, trim: true }]
}, { timestamps: true });

targetAudienceGroupSchema.index({ type: 1, isActive: 1 });
targetAudienceGroupSchema.index({ tags: 1 });

export default mongoose.model<ITargetAudienceGroup>('TargetAudienceGroup', targetAudienceGroupSchema);
