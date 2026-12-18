import mongoose, { Document, Schema } from 'mongoose';

export const POLICY_OTP_MAX_ATTEMPTS = 5;

export interface IPolicyOTP extends Document {
  teamMemberId: mongoose.Types.ObjectId;
  policyId: mongoose.Types.ObjectId;
  /** HMAC of the code, never the code itself. */
  otpHash: string;
  expiresAt: Date;
  verified: boolean;
  verifiedAt?: Date;
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

const policyOTPSchema = new Schema<IPolicyOTP>({
  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  policyId: { type: Schema.Types.ObjectId, ref: 'Policy', required: true },
  otpHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  verified: { type: Boolean, default: false },
  verifiedAt: { type: Date },
  attempts: { type: Number, default: 0 }
}, { timestamps: true });

policyOTPSchema.index({ teamMemberId: 1, policyId: 1 });
policyOTPSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 }); // Auto-delete expired OTPs

export default mongoose.model<IPolicyOTP>('PolicyOTP', policyOTPSchema);
