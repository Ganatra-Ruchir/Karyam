import mongoose, { Document, Schema } from 'mongoose';

export interface IPersonalInfoUpdate extends Document {
  teamMember: mongoose.Types.ObjectId;
  updateType: 'address' | 'contact' | 'emergency' | 'bank' | 'other';
  currentData: any;
  proposedData: any;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  /** The User who decided it (approved or rejected). */
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
}

/** A stage in the reimbursement approval chain. Both must pass before payment. */
export type ReimbursementApprovalStage = 'management' | 'finance';

export interface IReimbursementApproval {
  stage: ReimbursementApprovalStage;
  status: 'pending' | 'approved' | 'rejected';
  approver?: mongoose.Types.ObjectId;
  actedAt?: Date;
  reason?: string;
}

/** One entry in a reimbursement's audit trail. */
export interface IReimbursementHistory {
  action: 'submitted' | 'approved' | 'rejected' | 'paid';
  stage?: ReimbursementApprovalStage;
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

/**
 * Who clears the management stage, fixed at submission so a later change in the
 * reporting line cannot reroute a claim mid-flight:
 *   member  → the submitter's manager, or an admin-level approver
 *   manager → an admin-level approver only (a manager's claim never goes to a peer)
 */
export type ReimbursementRouting = 'member' | 'manager';

export interface IReimbursement extends Document {
  teamMember: mongoose.Types.ObjectId;
  category: 'travel' | 'medical' | 'food' | 'equipment' | 'other';
  /**
   * Authoritative amount, in integer paise. `amount` below is the same figure in
   * rupees, written alongside it so existing readers and reports keep working;
   * never do arithmetic on that one.
   */
  amountPaise: number;
  amount: number;
  date: Date;
  description: string;
  receipts: string[];
  // Mandatory fields on the reimbursement form.
  title: string;
  role: string;
  purpose: string;
  projectName: string;
  paidTo: string;
  billAvailable: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'paid';
  /** Two-stage chain; the management stage's required permission depends on
   *  whether the submitter is themselves a manager. */
  approvalChain: IReimbursementApproval[];
  routing?: ReimbursementRouting;
  /** User who cleared the final stage. */
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  paidAt?: Date;
  paidBy?: mongoose.Types.ObjectId;
  paymentReference?: string;
  rejectionReason?: string;
  history: IReimbursementHistory[];
}

export interface ICertificateRequest extends Document {
  teamMember: mongoose.Types.ObjectId;
  type: 'experience' | 'salary' | 'service' | 'noc' | 'other';
  purpose: string;
  addressedTo?: string;
  status: 'pending' | 'approved' | 'rejected' | 'issued';
  issuedBy?: mongoose.Types.ObjectId;
  issuedAt?: Date;
  certificateUrl?: string;
  rejectionReason?: string;
}

export interface IAsset extends Document {
  teamMember: mongoose.Types.ObjectId;
  assetType: 'laptop' | 'phone' | 'tablet' | 'monitor' | 'keyboard' | 'mouse' | 'other';
  assetName: string;
  serialNumber?: string;
  assignedDate: Date;
  returnDate?: Date;
  status: 'assigned' | 'returned' | 'damaged' | 'lost';
  condition: 'new' | 'good' | 'fair' | 'poor';
  notes?: string;
}

const personalInfoUpdateSchema = new Schema<IPersonalInfoUpdate>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  updateType: { type: String, enum: ['address', 'contact', 'emergency', 'bank', 'other'], required: true },
  currentData: { type: Schema.Types.Mixed, required: true },
  proposedData: { type: Schema.Types.Mixed, required: true },
  reason: { type: String, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', index: true },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: String
}, { timestamps: true });

const reimbursementHistorySchema = new Schema<IReimbursementHistory>({
  action: { type: String, enum: ['submitted', 'approved', 'rejected', 'paid'], required: true },
  stage: { type: String, enum: ['management', 'finance'] },
  by: { type: Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, required: true },
  reason: { type: String, trim: true, maxlength: 2000 }
}, { _id: false });

const reimbursementApprovalSchema = new Schema<IReimbursementApproval>({
  stage: { type: String, enum: ['management', 'finance'], required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  approver: { type: Schema.Types.ObjectId, ref: 'User' },
  actedAt: Date,
  reason: { type: String, trim: true, maxlength: 2000 }
}, { _id: false });

const reimbursementSchema = new Schema<IReimbursement>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  category: { type: String, enum: ['travel', 'medical', 'food', 'equipment', 'other'], required: true },
  // Integer paise is the source of truth. `amount` is the rupee mirror kept for
  // existing readers; `validate` rejects a fractional paise value outright rather
  // than letting a rounding error become the stored amount.
  amountPaise: {
    type: Number,
    required: true,
    min: 0,
    validate: {
      validator: Number.isInteger,
      message: 'amountPaise must be a whole number of paise'
    }
  },
  amount: { type: Number, required: true, min: 0 },
  date: { type: Date, required: true },
  description: { type: String, required: true },
  receipts: [String],
  title: { type: String, required: true, trim: true, maxlength: 200 },
  role: { type: String, required: true, trim: true, maxlength: 120 },
  purpose: { type: String, required: true, trim: true, maxlength: 2000 },
  projectName: { type: String, required: true, trim: true, maxlength: 200 },
  paidTo: { type: String, required: true, trim: true, maxlength: 200 },
  billAvailable: { type: Boolean, required: true },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'paid'], default: 'pending', index: true },
  approvalChain: { type: [reimbursementApprovalSchema], default: [] },
  routing: { type: String, enum: ['member', 'manager'] },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  paidAt: Date,
  paidBy: { type: Schema.Types.ObjectId, ref: 'User' },
  paymentReference: { type: String, trim: true, maxlength: 200 },
  rejectionReason: String,
  history: { type: [reimbursementHistorySchema], default: [] }
}, { timestamps: true });

const certificateRequestSchema = new Schema<ICertificateRequest>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  type: { type: String, enum: ['experience', 'salary', 'service', 'noc', 'other'], required: true },
  purpose: { type: String, required: true },
  addressedTo: String,
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'issued'], default: 'pending', index: true },
  issuedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  issuedAt: Date,
  certificateUrl: String,
  rejectionReason: String
}, { timestamps: true });

const assetSchema = new Schema<IAsset>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  assetType: { type: String, enum: ['laptop', 'phone', 'tablet', 'monitor', 'keyboard', 'mouse', 'other'], required: true },
  assetName: { type: String, required: true },
  serialNumber: String,
  assignedDate: { type: Date, required: true },
  returnDate: Date,
  status: { type: String, enum: ['assigned', 'returned', 'damaged', 'lost'], default: 'assigned', index: true },
  condition: { type: String, enum: ['new', 'good', 'fair', 'poor'], default: 'good' },
  notes: String
}, { timestamps: true });

export const PersonalInfoUpdate = mongoose.model<IPersonalInfoUpdate>('PersonalInfoUpdate', personalInfoUpdateSchema);
export const Reimbursement = mongoose.model<IReimbursement>('Reimbursement', reimbursementSchema);
export const CertificateRequest = mongoose.model<ICertificateRequest>('CertificateRequest', certificateRequestSchema);
export const Asset = mongoose.model<IAsset>('Asset', assetSchema);
