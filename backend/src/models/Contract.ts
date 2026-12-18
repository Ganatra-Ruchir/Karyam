import mongoose, { Document, Schema } from 'mongoose';

export const CONTRACT_TYPES = ['permanent', 'contract', 'temporary', 'internship'] as const;
export const CONTRACT_STATUSES = ['active', 'expired', 'renewed', 'terminated'] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];

export interface IContractRenewal {
  renewedOn: Date;
  previousEndDate?: Date;
  newEndDate: Date;
  /** The login that renewed it — taken from the session, never the request body. */
  renewedBy: mongoose.Types.ObjectId;
  /** Monthly salary change in INR (may be negative); the stored salary never drops below 0. */
  salaryChange?: number;
}

export interface IContract extends Document {
  teamMember: mongoose.Types.ObjectId;
  contractType: (typeof CONTRACT_TYPES)[number];
  startDate: Date;
  endDate?: Date;
  salary: number;
  terms: string;
  status: ContractStatus;
  /** Set by the daily expiry job when endDate falls within the renewal notice window. */
  renewalDue: boolean;
  renewalHistory: IContractRenewal[];
  terminatedAt?: Date;
  terminatedBy?: mongoose.Types.ObjectId;
  terminationReason?: string;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const contractSchema = new Schema<IContract>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  contractType: { type: String, enum: CONTRACT_TYPES, required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, index: true },
  salary: { type: Number, required: true, min: 0 },
  terms: { type: String, trim: true, maxlength: 5000 },
  status: { type: String, enum: CONTRACT_STATUSES, default: 'active', index: true },
  renewalDue: { type: Boolean, default: false },
  renewalHistory: [{
    renewedOn: { type: Date, required: true },
    previousEndDate: { type: Date },
    newEndDate: { type: Date, required: true },
    renewedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    salaryChange: Number,
    _id: false,
  }],
  terminatedAt: { type: Date },
  terminatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  terminationReason: { type: String, trim: true, maxlength: 1000 },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

contractSchema.pre('validate', function (next) {
  if (this.startDate && this.endDate && this.endDate < this.startDate) {
    return next(new Error('endDate must not be before startDate'));
  }
  next();
});

export default mongoose.model<IContract>('Contract', contractSchema);
