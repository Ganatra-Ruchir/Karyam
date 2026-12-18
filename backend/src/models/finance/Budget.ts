import mongoose, { Document, Schema } from 'mongoose';

export type BudgetType = 'organization' | 'department' | 'project';
export type BudgetStatus = 'draft' | 'approved' | 'active' | 'closed';

export interface IBudget extends Document {
  name?: string;
  fiscalYear: string;
  /** Rupees, rounded to 2 decimals. */
  totalAmount: number;
  type: BudgetType;
  /** Set when the budget is assigned to a project. */
  project?: mongoose.Types.ObjectId;
  department?: string;
  description?: string;
  status: BudgetStatus;
  createdBy?: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const BudgetSchema = new Schema<IBudget>(
  {
    name: { type: String, trim: true, maxlength: 200 },
    fiscalYear: { type: String, required: true, trim: true },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
      set: (v: number) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v),
    },
    type: { type: String, enum: ['organization', 'department', 'project'], default: 'organization' },
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    department: { type: String, trim: true },
    description: { type: String, trim: true, maxlength: 2000 },
    status: { type: String, enum: ['draft', 'approved', 'active', 'closed'], default: 'draft', index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: Date,
  },
  { timestamps: true }
);

export default mongoose.model<IBudget>('Budget', BudgetSchema);
