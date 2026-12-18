import mongoose, { Document, Schema } from 'mongoose';

export interface ISalary extends Document {
  teamMember: mongoose.Types.ObjectId;
  basicSalary: number;
  allowances: {
    hra: number;
    transport: number;
    medical: number;
    other: number;
  };
  deductions: {
    tax: number;
    providentFund: number;
    insurance: number;
    other: number;
  };
  grossSalary: number;
  netSalary: number;
  effectiveFrom: Date;
  effectiveTo?: Date;
  status: 'active' | 'inactive';
  updatedBy: mongoose.Types.ObjectId;
  reason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const salarySchema = new Schema<ISalary>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  basicSalary: { type: Number, required: true, min: 0 },
  allowances: {
    hra: { type: Number, default: 0, min: 0 },
    transport: { type: Number, default: 0, min: 0 },
    medical: { type: Number, default: 0, min: 0 },
    other: { type: Number, default: 0, min: 0 }
  },
  deductions: {
    tax: { type: Number, default: 0, min: 0 },
    providentFund: { type: Number, default: 0, min: 0 },
    insurance: { type: Number, default: 0, min: 0 },
    other: { type: Number, default: 0, min: 0 }
  },
  grossSalary: { type: Number, required: true },
  netSalary: { type: Number, required: true },
  effectiveFrom: { type: Date, required: true, index: true },
  effectiveTo: Date,
  status: { type: String, enum: ['active', 'inactive'], default: 'active', index: true },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, trim: true }
}, { timestamps: true });

salarySchema.index({ teamMember: 1, effectiveFrom: -1 });
salarySchema.index({ teamMember: 1, status: 1 });
// At most one active structure per member; two concurrent revisions cannot both stay active.
salarySchema.index({ teamMember: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_salary_per_member' });

export default mongoose.model<ISalary>('Salary', salarySchema);
