//path: backend/src/models/Project.ts

import mongoose, { Document, Schema } from 'mongoose';

export interface IProject extends Document {
  name: string;
  description: string;
  status: 'planning' | 'active' | 'on-hold' | 'completed' | 'cancelled';
  priority: 'low' | 'medium' | 'high' | 'critical';
  startDate: Date;
  endDate?: Date;
  isOngoing: boolean;
  budget: number;
  /** What the budget figure is denominated in — a lump sum, or a rate. */
  budgetUnit: 'fixed' | 'per_hour' | 'per_day' | 'per_month';
  spentBudget: number;
  assignedBudget?: mongoose.Types.ObjectId;
  progress: number;
  manager: mongoose.Types.ObjectId;
  team: mongoose.Types.ObjectId[];
  partner?: mongoose.Types.ObjectId;
  collaboratingPartners: mongoose.Types.ObjectId[];
  tags: string[];
  actualEndDate?: Date;
  feedback?: mongoose.Types.ObjectId;
  finance: {
    totalExpenses: number;
    totalRevenue: number;
    profitLoss: number;
    expenseIds: mongoose.Types.ObjectId[];
    budgetAllocations: mongoose.Types.ObjectId[];
    budgets: mongoose.Types.ObjectId[];
  };
  files: Array<{
    name: string;
    url: string;
    size: number;
    type: string;
    uploadedBy: mongoose.Types.ObjectId;
    uploadedAt: Date;
    category?: string;
    description?: string;
    tags?: string[];
    uploadBatch?: string;
  }>;
  isArchived: boolean;
  /** The login that created the project (a USER id, unlike manager/team). */
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const projectSchema = new Schema<IProject>({
  name: { type: String, required: true },
  description: { type: String, required: true },
  status: { 
    type: String, 
    enum: ['planning', 'active', 'on-hold', 'completed', 'cancelled'], 
    default: 'planning' 
  },
  priority: { 
    type: String, 
    enum: ['low', 'medium', 'high', 'critical'], 
    default: 'medium' 
  },
  startDate: { type: Date, required: true },
  // Ongoing projects have no committed end date, so `endDate` cannot be required
  // at the schema level. The real rule — an end date unless the project is
  // explicitly marked ongoing — is enforced at the HTTP boundary, where the
  // caller's intent is known and a partial update can be told apart from an
  // omission. `isOngoing` is that stated intent: it is what distinguishes
  // "no end date yet, on purpose" from "the end date was forgotten".
  endDate: { type: Date },
  isOngoing: { type: Boolean, default: false },
  // Denominated in rupees. Callers quantise through integer paise before they
  // write here (see parseBudgetToRupees in projectController) so no float
  // artefact reaches the database; the stored unit stays rupees because every
  // existing record and projectBudgetAssignmentController already read it that way.
  budget: { type: Number, default: 0 },
  budgetUnit: { type: String, enum: ['fixed', 'per_hour', 'per_day', 'per_month'], default: 'fixed' },
  spentBudget: { type: Number, default: 0 },
  assignedBudget: { type: Schema.Types.ObjectId, ref: 'Budget' },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  manager: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  team: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
  partner: { type: Schema.Types.ObjectId, ref: 'Partner' },
  collaboratingPartners: [{ type: Schema.Types.ObjectId, ref: 'Partner' }],
  tags: [String],
  actualEndDate: Date,
  feedback: { type: Schema.Types.ObjectId, ref: 'ProjectFeedback' },
  finance: {
    totalExpenses: { type: Number, default: 0 },
    totalRevenue: { type: Number, default: 0 },
    profitLoss: { type: Number, default: 0 },
    expenseIds: [{ type: Schema.Types.ObjectId, ref: 'Expense' }],
    budgetAllocations: [{ type: Schema.Types.ObjectId, ref: 'BudgetAllocation' }],
    budgets: [{ type: Schema.Types.ObjectId, ref: 'Budget' }]
  },
  files: {
    type: [{
      name: { type: String },
      url: { type: String },
      size: { type: Number },
      type: { type: String },
      uploadedBy: { type: Schema.Types.ObjectId, ref: 'User' },
      uploadedAt: { type: Date, default: Date.now },
      category: { type: String },
      description: { type: String },
      tags: [{ type: String }],
      uploadBatch: { type: String }
    }],
    default: []
  },
  isArchived: { type: Boolean, default: false },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

// Critical indexes for performance
projectSchema.index({ status: 1 });
projectSchema.index({ manager: 1 });
projectSchema.index({ team: 1 });
projectSchema.index({ collaboratingPartners: 1 });
projectSchema.index({ startDate: 1, endDate: 1 });
projectSchema.index({ status: 1, manager: 1 });
projectSchema.index({ priority: 1 });
projectSchema.index({ partner: 1 });
projectSchema.index({ tags: 1 });
projectSchema.index({ 'finance.totalExpenses': 1 });
projectSchema.index({ createdAt: 1 });
projectSchema.index({ createdBy: 1 });

// Update finance totals when project is saved
projectSchema.pre('save', function(next) {
  if (this.finance) {
    this.finance.profitLoss = this.finance.totalRevenue - this.finance.totalExpenses;
    this.spentBudget = this.finance.totalExpenses;
  }
  // Recording an end date is exactly the act that ends the ongoing state, so the
  // two are reconciled here instead of leaving every read site to do it.
  this.isOngoing = !this.endDate;
  next();
});

export default mongoose.model<IProject>('Project', projectSchema);
