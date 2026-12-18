import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyTemplate extends Document {
  name: string;
  description: string;
  category: string;
  content: string;
  defaultAcknowledgmentType: 'mandatory_immediate' | 'mandatory_grace' | 'optional';
  defaultGracePeriodDays?: number;
  defaultTargetAudience: {
    type: 'all' | 'department' | 'role' | 'specific';
    departments?: string[];
    roles?: string[];
  };
  tags: string[];
  isActive: boolean;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const policyTemplateSchema = new Schema<IPolicyTemplate>({
  name: { type: String, required: true, trim: true },
  description: { type: String, required: true },
  category: { type: String, required: true, trim: true },
  content: { type: String, required: true },
  defaultAcknowledgmentType: { 
    type: String, 
    enum: ['mandatory_immediate', 'mandatory_grace', 'optional'],
    default: 'optional'
  },
  defaultGracePeriodDays: { type: Number },
  defaultTargetAudience: {
    type: { type: String, enum: ['all', 'department', 'role', 'specific'], default: 'all' },
    departments: [{ type: String }],
    roles: [{ type: String }]
  },
  tags: [{ type: String }],
  isActive: { type: Boolean, default: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

policyTemplateSchema.index({ category: 1, isActive: 1 });
policyTemplateSchema.index({ tags: 1 });

export default mongoose.model<IPolicyTemplate>('PolicyTemplate', policyTemplateSchema);
