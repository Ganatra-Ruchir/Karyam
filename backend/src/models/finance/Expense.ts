import mongoose, { Document, Schema } from 'mongoose';

/**
 * Company spend charged to a project or budget: a vendor invoice, a purchase,
 * a subscription. Distinct from a Reimbursement, which repays a team member for
 * money they spent themselves.
 *
 *   draft → submitted → approved → paid
 *   submitted → rejected (reason required); draft | submitted → cancelled
 *
 * Approval and payment are separate duties: the approver may not be the
 * submitter, and the payer may not be the approver. Money is integer paise.
 */
export type ExpenseStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'cancelled';

export const EXPENSE_CATEGORIES = ['travel', 'procurement', 'software', 'services', 'marketing', 'utilities', 'events', 'other'] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface IExpenseLine {
  description: string;
  quantity: number;
  unitPaise: number;
  amountPaise: number;
}

export interface IExpenseHistory {
  action: 'created' | 'updated' | 'submitted' | 'approved' | 'rejected' | 'paid' | 'cancelled';
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

export interface IExpense extends Document {
  /** The submitter's team member record. */
  teamMemberId: mongoose.Types.ObjectId;
  submittedBy?: mongoose.Types.ObjectId;
  title?: string;
  category?: ExpenseCategory;
  description?: string;
  vendor?: string;
  invoiceNumber?: string;
  expenseDate?: Date;
  project?: mongoose.Types.ObjectId;
  budget?: mongoose.Types.ObjectId;
  lineItems: IExpenseLine[];
  amountPaise: number;
  receipts: string[];
  status: ExpenseStatus;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  paidBy?: mongoose.Types.ObjectId;
  paidAt?: Date;
  paymentReference?: string;
  history: IExpenseHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const lineSchema = new Schema<IExpenseLine>({
  description: { type: String, required: true, trim: true, maxlength: 300 },
  quantity: { type: Number, required: true, min: 0.01 },
  unitPaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
  amountPaise: { type: Number, required: true, min: 0, validate: Number.isInteger },
}, { _id: true });

const historySchema = new Schema<IExpenseHistory>({
  action: { type: String, enum: ['created', 'updated', 'submitted', 'approved', 'rejected', 'paid', 'cancelled'], required: true },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 2000 },
}, { _id: false });

const ExpenseSchema = new Schema<IExpense>(
  {
    teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
    submittedBy: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    title: { type: String, trim: true, maxlength: 200 },
    category: { type: String, enum: EXPENSE_CATEGORIES },
    description: { type: String, trim: true, maxlength: 2000 },
    vendor: { type: String, trim: true, maxlength: 200 },
    invoiceNumber: { type: String, trim: true, maxlength: 100 },
    expenseDate: Date,
    project: { type: Schema.Types.ObjectId, ref: 'Project', index: true },
    budget: { type: Schema.Types.ObjectId, ref: 'Budget', index: true },
    lineItems: { type: [lineSchema], default: [] },
    amountPaise: { type: Number, default: 0, min: 0, validate: Number.isInteger },
    receipts: { type: [String], default: [] },
    status: { type: String, enum: ['draft', 'submitted', 'approved', 'rejected', 'paid', 'cancelled'], default: 'draft', index: true },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date },
    rejectionReason: { type: String, trim: true },
    paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
    paidAt: Date,
    paymentReference: { type: String, trim: true, maxlength: 200 },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true }
);

ExpenseSchema.index({ status: 1, createdAt: -1 });

export default mongoose.model<IExpense>('Expense', ExpenseSchema);
