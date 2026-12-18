import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyAcknowledgment extends Document {
  teamMemberId: mongoose.Types.ObjectId;
  policyId: mongoose.Types.ObjectId;
  policyName: string;
  policyVersion: string;
  policyContent: string;
  acknowledgedAt: Date;
  ipAddress?: string;
  deviceInfo?: string;
  signature?: string;
  signatureHash?: string;
  /** The login that made the acknowledgment — always the team member's own. */
  signedByUser?: mongoose.Types.ObjectId;
  // The three confirmations a reader must make individually. `agreedToTerms` is
  // kept as the roll-up (true only when all three are) so existing reads and
  // compliance reports keep working.
  hasRead: boolean;
  hasUnderstood: boolean;
  agreesToFollow: boolean;
  agreedToTerms: boolean;
  verificationMethod: 'signature' | 'otp';
  otpVerified?: boolean;
  isValid: boolean;
  invalidatedAt?: Date;
  invalidatedReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const policyAcknowledgmentSchema = new Schema<IPolicyAcknowledgment>({
  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true },
  policyId: { type: Schema.Types.ObjectId, ref: 'Policy', required: true },
  policyName: { type: String, required: true },
  policyVersion: { type: String, required: true },
  policyContent: { type: String, required: true },
  acknowledgedAt: { type: Date, default: Date.now },
  ipAddress: String,
  deviceInfo: String,
  signature: String,
  signatureHash: String,
  signedByUser: { type: Schema.Types.ObjectId, ref: 'User' },
  hasRead: { type: Boolean, required: true, default: false },
  hasUnderstood: { type: Boolean, required: true, default: false },
  agreesToFollow: { type: Boolean, required: true, default: false },
  agreedToTerms: { type: Boolean, required: true, default: false },
  verificationMethod: { type: String, enum: ['signature', 'otp'], required: true },
  otpVerified: { type: Boolean, default: false },
  isValid: { type: Boolean, default: true },
  invalidatedAt: Date,
  invalidatedReason: String
}, { timestamps: true });

/**
 * One VALID acknowledgment per member, policy and version. Revoked rows stay
 * as history, so a member whose signature was revoked can sign the same
 * version again — a plain unique index made that impossible.
 */
export const ACTIVE_ACK_INDEX_NAME = 'one_valid_ack_per_member_policy_version';
/** The superseded full unique index; dropped once at startup (jobs/policyCrmJobs.ts). */
export const LEGACY_ACK_INDEX_NAME = 'teamMemberId_1_policyId_1_policyVersion_1';

policyAcknowledgmentSchema.index(
  { teamMemberId: 1, policyId: 1, policyVersion: 1 },
  { unique: true, partialFilterExpression: { isValid: true }, name: ACTIVE_ACK_INDEX_NAME },
);
policyAcknowledgmentSchema.index({ teamMemberId: 1, policyName: 1 });
policyAcknowledgmentSchema.index({ policyId: 1, isValid: 1 });

export default mongoose.model<IPolicyAcknowledgment>('PolicyAcknowledgment', policyAcknowledgmentSchema);
