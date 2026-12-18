import mongoose, { Document, Schema } from 'mongoose';

/**
 * Approval gate for releasing payslips and other financial documents to team
 * members.
 *
 * A payslip becomes visible to its member only once its release is approved;
 * sending it notifies and emails them. The chain is sequential — manager, then
 * admin, then finance/HR — each stage cleared by a different person, and any
 * rejection ends the request.
 *
 *   payslip            one member's payslip from an approved payroll run
 *   payslip_batch      every payslip of an approved payroll run
 *   salary_receipt /   other documents; may point at a Salary record
 *   financial_document
 */

export type FinancialDocumentType = 'payslip' | 'payslip_batch' | 'salary_receipt' | 'financial_document';

export type FinancialReleaseStage = 'manager' | 'admin' | 'finance_hr';

/** Stages in order. The chain is seeded from this, so order is the approval order. */
export const FINANCIAL_RELEASE_STAGES: FinancialReleaseStage[] = ['manager', 'admin', 'finance_hr'];

export interface IFinancialReleaseApproval {
  stage: FinancialReleaseStage;
  status: 'pending' | 'approved' | 'rejected';
  approver?: mongoose.Types.ObjectId;
  actedAt?: Date;
  reason?: string;
}

export interface IFinancialReleaseHistory {
  action: 'requested' | 'approved' | 'rejected' | 'sent';
  stage?: FinancialReleaseStage;
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

export interface IFinancialDocumentRelease extends Document {
  documentType: FinancialDocumentType;
  payslip?: mongoose.Types.ObjectId;
  payrollRun?: mongoose.Types.ObjectId;
  /** Legacy pointer for salary receipts. */
  salary?: mongoose.Types.ObjectId;
  documentLabel?: string;
  /** Absent only for a payslip_batch. */
  teamMember?: mongoose.Types.ObjectId;
  requestedBy: mongoose.Types.ObjectId;
  reason: string;
  approvalChain: IFinancialReleaseApproval[];
  status: 'pending' | 'approved' | 'rejected' | 'sent';
  rejectionReason?: string;
  sentAt?: Date;
  sentBy?: mongoose.Types.ObjectId;
  history: IFinancialReleaseHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const approvalSchema = new Schema<IFinancialReleaseApproval>({
  stage: { type: String, enum: FINANCIAL_RELEASE_STAGES, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  approver: { type: Schema.Types.ObjectId, ref: 'User' },
  actedAt: Date,
  reason: { type: String, trim: true, maxlength: 2000 }
}, { _id: false });

const historySchema = new Schema<IFinancialReleaseHistory>({
  action: { type: String, enum: ['requested', 'approved', 'rejected', 'sent'], required: true },
  stage: { type: String, enum: FINANCIAL_RELEASE_STAGES },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 2000 }
}, { _id: false });

const financialDocumentReleaseSchema = new Schema<IFinancialDocumentRelease>({
  documentType: {
    type: String,
    enum: ['payslip', 'payslip_batch', 'salary_receipt', 'financial_document'],
    required: true
  },
  payslip: { type: Schema.Types.ObjectId, ref: 'Payslip', index: true },
  payrollRun: { type: Schema.Types.ObjectId, ref: 'PayrollRun', index: true },
  salary: { type: Schema.Types.ObjectId, ref: 'Salary', index: true },
  documentLabel: { type: String, trim: true, maxlength: 200 },
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', index: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reason: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
  approvalChain: { type: [approvalSchema], default: [] },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected', 'sent'],
    default: 'pending',
    index: true
  },
  rejectionReason: { type: String, trim: true, maxlength: 2000 },
  sentAt: Date,
  sentBy: { type: Schema.Types.ObjectId, ref: 'User' },
  history: { type: [historySchema], default: [] }
}, { timestamps: true });

financialDocumentReleaseSchema.index({ status: 1, createdAt: -1 });
financialDocumentReleaseSchema.index({ teamMember: 1, status: 1 });

export default mongoose.model<IFinancialDocumentRelease>(
  'FinancialDocumentRelease',
  financialDocumentReleaseSchema
);
