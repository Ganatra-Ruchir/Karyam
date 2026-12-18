import mongoose, { Document, Schema } from 'mongoose';

/**
 * A team member's statutory and payroll identifiers.
 *
 * PAN, Aadhaar, UAN, PF/ESI numbers and the bank account number are written
 * through services/finance/fieldCrypto (encrypted with STATUTORY_ENCRYPTION_KEY)
 * and are only ever returned masked, except to `manage_statutory`.
 */
export interface IStatutoryCompliance extends Document {
  teamMemberId: mongoose.Types.ObjectId;
  pfNumber?: string;
  pfJoinDate?: Date;
  pfNominee?: string;
  /** Provident fund deducted in payroll. */
  pfApplicable: boolean;
  esiNumber?: string;
  esiJoinDate?: Date;
  esiNominee?: string;
  /** ESI deducted in payroll while gross is within the ESI ceiling. */
  esiApplicable: boolean;
  panNumber?: string;
  aadharNumber?: string;
  uanNumber?: string;
  ptApplicable: boolean;
  ptState?: string;
  taxRegime: 'old' | 'new';
  bankName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const statutoryComplianceSchema = new Schema<IStatutoryCompliance>({
  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, unique: true },
  pfNumber: String,
  pfJoinDate: Date,
  pfNominee: String,
  pfApplicable: { type: Boolean, default: true },
  esiNumber: String,
  esiJoinDate: Date,
  esiNominee: String,
  esiApplicable: { type: Boolean, default: true },
  panNumber: String,
  aadharNumber: String,
  uanNumber: String,
  ptApplicable: { type: Boolean, default: false },
  ptState: String,
  taxRegime: { type: String, enum: ['old', 'new'], default: 'new' },
  bankName: { type: String, trim: true, maxlength: 120 },
  bankAccountNumber: String,
  bankIfsc: { type: String, trim: true, uppercase: true, maxlength: 11 },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

export default mongoose.model<IStatutoryCompliance>('StatutoryCompliance', statutoryComplianceSchema);
