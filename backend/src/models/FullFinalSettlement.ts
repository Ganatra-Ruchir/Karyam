import mongoose, { Document, Schema } from 'mongoose';

/**
 * Full and final settlement for a leaver.
 *
 *   calculated → approved → processed (paid)
 *   calculated → rejected
 *
 * Figures are integer paise in `amounts`; `components`/`totalAmount` are the
 * rupee mirrors existing readers use. Frozen once approved. Creator, approver
 * and payer must be three different people.
 */
export interface ISettlementHistory {
  action: 'calculated' | 'approved' | 'rejected' | 'processed';
  by?: mongoose.Types.ObjectId;
  at: Date;
  reason?: string;
}

export interface IFullFinalSettlement extends Document {
  teamMember: mongoose.Types.ObjectId;
  separation: mongoose.Types.ObjectId;
  /** Separation id while the settlement is live; unset on rejection so a new one can be made. */
  activeKey?: string;
  lastWorkingDate: Date;
  amounts: {
    outstandingSalaryPaise: number;
    leaveEncashmentPaise: number;
    gratuityPaise: number;
    bonusPaise: number;
    otherPaymentsPaise: number;
    noticeRecoveryPaise: number;
    deductionsPaise: number;
    totalPaise: number;
  };
  breakdown: Record<string, unknown>;
  components: {
    outstandingSalary: number;
    leaveEncashment: number;
    bonus: number;
    gratuity: number;
    otherPayments: number;
    noticeRecovery: number;
    deductions: number;
  };
  totalAmount: number;
  notes?: string;
  status: 'pending' | 'calculated' | 'approved' | 'rejected' | 'processed';
  createdBy?: mongoose.Types.ObjectId;
  approvedBy?: mongoose.Types.ObjectId;
  approvedAt?: Date;
  rejectionReason?: string;
  processedBy?: mongoose.Types.ObjectId;
  processedDate?: Date;
  paymentMode?: string;
  paymentReference?: string;
  history: ISettlementHistory[];
  createdAt: Date;
  updatedAt: Date;
}

const paise = { type: Number, default: 0, validate: Number.isInteger };

const fullFinalSettlementSchema = new Schema<IFullFinalSettlement>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  separation: { type: Schema.Types.ObjectId, ref: 'Separation', required: true, index: true },
  activeKey: { type: String },
  lastWorkingDate: { type: Date, required: true },
  amounts: {
    outstandingSalaryPaise: paise,
    leaveEncashmentPaise: paise,
    gratuityPaise: paise,
    bonusPaise: paise,
    otherPaymentsPaise: paise,
    noticeRecoveryPaise: paise,
    deductionsPaise: paise,
    totalPaise: paise,
  },
  breakdown: { type: Schema.Types.Mixed, default: {} },
  components: {
    outstandingSalary: { type: Number, default: 0 },
    leaveEncashment: { type: Number, default: 0 },
    bonus: { type: Number, default: 0 },
    gratuity: { type: Number, default: 0 },
    otherPayments: { type: Number, default: 0 },
    noticeRecovery: { type: Number, default: 0 },
    deductions: { type: Number, default: 0 }
  },
  totalAmount: { type: Number, required: true },
  notes: { type: String, trim: true, maxlength: 2000 },
  status: { type: String, enum: ['pending', 'calculated', 'approved', 'rejected', 'processed'], default: 'calculated', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  approvedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 2000 },
  processedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  processedDate: Date,
  paymentMode: { type: String, trim: true, maxlength: 60 },
  paymentReference: { type: String, trim: true, maxlength: 200 },
  history: {
    type: [new Schema<ISettlementHistory>({
      action: { type: String, enum: ['calculated', 'approved', 'rejected', 'processed'], required: true },
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      at: { type: Date, required: true },
      reason: { type: String, trim: true, maxlength: 2000 },
    }, { _id: false })],
    default: [],
  },
}, { timestamps: true, minimize: false });

fullFinalSettlementSchema.index({ activeKey: 1 }, { unique: true, sparse: true });

export default mongoose.model<IFullFinalSettlement>('FullFinalSettlement', fullFinalSettlementSchema);
