import mongoose, { Document, Schema } from 'mongoose';
import type { IPolicyFileEncryption } from './Policy';

export interface IPolicyVersion extends Document {
  policyId: mongoose.Types.ObjectId;
  version: string;
  title: string;
  description: string;
  /** This version's own document — never shared with, or overwritten by, a later one. */
  filePath: string;
  fileName?: string;
  fileSize: number;
  mimeType: string;
  isEncrypted: boolean;
  encryption?: IPolicyFileEncryption;
  changes: string;
  changeType: 'major' | 'minor' | 'patch';
  requiresReacknowledgment: boolean;
  previousVersion?: string;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  publishedAt?: Date;
}

const policyVersionSchema = new Schema<IPolicyVersion>({
  policyId: { type: Schema.Types.ObjectId, ref: 'Policy', required: true },
  version: { type: String, required: true },
  title: { type: String, required: true },
  description: { type: String, required: true },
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
  changes: { type: String, required: true, maxlength: 2000 },
  changeType: {
    type: String,
    enum: ['major', 'minor', 'patch'],
    default: 'minor'
  },
  requiresReacknowledgment: { type: Boolean, default: false },
  previousVersion: { type: String },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  publishedAt: { type: Date }
}, { timestamps: true });

policyVersionSchema.index({ policyId: 1, version: -1 });
policyVersionSchema.index({ policyId: 1, createdAt: -1 });

export default mongoose.model<IPolicyVersion>('PolicyVersion', policyVersionSchema);
