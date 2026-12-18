import mongoose, { Document, Schema } from 'mongoose';

export const POLICY_AUDIENCE_TYPES = ['all', 'department', 'role', 'specific', 'group'] as const;
export type PolicyAudienceType = (typeof POLICY_AUDIENCE_TYPES)[number];

/** AES-GCM parameters for an encrypted document; the ciphertext itself sits in `filePath`. */
export interface IPolicyFileEncryption {
  iv: string;
  tag: string;
  salt: string;
}

export interface IPolicy extends Document {
  title: string;
  description: string;
  category: string;
  /** `data:<mime>;base64,<bytes>`, or `enc:<base64 ciphertext>` when `isEncrypted`. Never sent in lists. */
  filePath: string;
  fileName?: string;
  fileSize: number;
  mimeType: string;
  isEncrypted: boolean;
  encryption?: IPolicyFileEncryption;
  version: string;
  isMandatory: boolean;
  acknowledgmentType: 'mandatory_immediate' | 'mandatory_grace' | 'optional';
  gracePeriodDays?: number;
  /** Acknowledging requires a one-time code emailed to the signer. */
  requiresOtp: boolean;
  targetAudience: {
    type: PolicyAudienceType;
    departments?: string[];
    roles?: string[];
    teamMembers?: mongoose.Types.ObjectId[];
    groups?: mongoose.Types.ObjectId[];
  };
  status: 'draft' | 'published' | 'archived' | 'scheduled';
  scheduledForPublish: boolean;
  effectiveDate: Date;
  expiryDate?: Date;
  uploadedBy: mongoose.Types.ObjectId;
  publishedBy?: mongoose.Types.ObjectId;
  publishedAt?: Date;
  /**
   * When the current acknowledgment cycle began: first publish, or the publish
   * of a version that required everyone to sign again. Only acknowledgments made
   * at or after this instant count, and grace periods run from it.
   */
  acknowledgmentCycleStartedAt?: Date;
  /** The version people were last told about, so re-publishing does not notify twice. */
  lastNotifiedVersion?: string;
  createdAt: Date;
  updatedAt: Date;
}

const policySchema = new Schema<IPolicy>({
  title: { type: String, required: true, trim: true, maxlength: 200 },
  description: { type: String, required: true, maxlength: 5000 },
  category: {
    type: String,
    required: true,
    trim: true
  },
  filePath: { type: String, required: true, select: false },
  fileName: { type: String },
  fileSize: { type: Number, required: true },
  mimeType: { type: String, required: true },
  isEncrypted: { type: Boolean, default: false },
  encryption: {
    iv: String,
    tag: String,
    salt: String,
  },
  version: { type: String, required: true, default: '1.0', trim: true, maxlength: 20 },
  isMandatory: { type: Boolean, default: true },
  acknowledgmentType: {
    type: String,
    enum: ['mandatory_immediate', 'mandatory_grace', 'optional'],
    default: 'optional'
  },
  gracePeriodDays: { type: Number, min: 1, max: 365 },
  requiresOtp: { type: Boolean, default: false },
  targetAudience: {
    type: { type: String, enum: POLICY_AUDIENCE_TYPES, default: 'all' },
    departments: [{ type: String }],
    roles: [{ type: String }],
    teamMembers: [{ type: Schema.Types.ObjectId, ref: 'TeamMember' }],
    groups: [{ type: Schema.Types.ObjectId, ref: 'TargetAudienceGroup' }]
  },
  status: { type: String, enum: ['draft', 'published', 'archived', 'scheduled'], default: 'draft' },
  scheduledForPublish: { type: Boolean, default: false },
  effectiveDate: { type: Date, required: true },
  expiryDate: { type: Date },
  uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  publishedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  publishedAt: { type: Date },
  acknowledgmentCycleStartedAt: { type: Date },
  lastNotifiedVersion: { type: String }
}, { timestamps: true });

policySchema.index({ status: 1, category: 1 });
policySchema.index({ effectiveDate: 1, expiryDate: 1 });
policySchema.index({ 'targetAudience.type': 1 });

export default mongoose.model<IPolicy>('Policy', policySchema);
