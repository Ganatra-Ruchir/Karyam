import mongoose, { Document, Schema } from 'mongoose';

export interface ICertification extends Document {
  teamMember: mongoose.Types.ObjectId;
  name: string;
  issuingOrganization: string;
  issueDate: Date;
  expiryDate?: Date;
  credentialId?: string;
  verificationUrl?: string;
  status: 'active' | 'expired' | 'revoked';
  skills: string[];
  attachments: string[];
  /** Set when the expiry warning went out, so the daily job does not repeat it. */
  expiryAlertSentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const certificationSchema = new Schema<ICertification>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  name: { type: String, required: true },
  issuingOrganization: { type: String, required: true },
  issueDate: { type: Date, required: true },
  expiryDate: Date,
  credentialId: String,
  verificationUrl: String,
  status: { type: String, enum: ['active', 'expired', 'revoked'], default: 'active' },
  skills: [String],
  attachments: [String],
  expiryAlertSentAt: Date
}, { timestamps: true });

certificationSchema.index({ status: 1, expiryDate: 1 });

export default mongoose.model<ICertification>('Certification', certificationSchema);
