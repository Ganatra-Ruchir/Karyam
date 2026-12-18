import mongoose, { Document, Schema } from 'mongoose';

/**
 * A request to export or erase one team member's personal data.
 *
 *   requested → approved → processed        (export: on first download;
 *                                             anonymise: by the retention job)
 *   requested → rejected                    (reason required)
 *   approved  → processing → processed | failed   (anonymise only)
 *
 * The approver is never the subject nor the person who raised the request.
 */
export const RETENTION_REQUEST_TYPES = ['export', 'anonymise'] as const;
export type RetentionRequestType = (typeof RETENTION_REQUEST_TYPES)[number];

export const RETENTION_REQUEST_STATUSES = [
  'requested', 'approved', 'rejected', 'processing', 'processed', 'failed',
] as const;
export type RetentionRequestStatus = (typeof RETENTION_REQUEST_STATUSES)[number];

export interface IDataRetentionRequest extends Document {
  teamMember: mongoose.Types.ObjectId;
  type: RetentionRequestType;
  reason: string;
  status: RetentionRequestStatus;
  /** True until the request is rejected, processed or failed (drives the one-open-request index). */
  isOpen: boolean;
  requestedBy: mongoose.Types.ObjectId;
  decidedBy?: mongoose.Types.ObjectId;
  decidedAt?: Date;
  rejectionReason?: string;
  processingStartedAt?: Date;
  processedAt?: Date;
  /** Field names cleared / files removed — never the values. */
  result?: { fieldsCleared: string[]; documentsDeleted: number; lettersRedacted: number };
  failureReason?: string;
  downloadCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const dataRetentionRequestSchema = new Schema<IDataRetentionRequest>({
  teamMember: { type: Schema.Types.ObjectId, ref: 'TeamMember', required: true, index: true },
  type: { type: String, enum: RETENTION_REQUEST_TYPES, required: true },
  reason: { type: String, required: true, trim: true, minlength: 5, maxlength: 1000 },
  status: { type: String, enum: RETENTION_REQUEST_STATUSES, default: 'requested', index: true },
  isOpen: { type: Boolean, default: true },
  requestedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  decidedAt: Date,
  rejectionReason: { type: String, trim: true, maxlength: 1000 },
  processingStartedAt: Date,
  processedAt: Date,
  result: {
    fieldsCleared: [{ type: String }],
    documentsDeleted: { type: Number, default: 0 },
    lettersRedacted: { type: Number, default: 0 },
  },
  failureReason: { type: String, trim: true, maxlength: 1000 },
  downloadCount: { type: Number, default: 0 },
}, { timestamps: true });

dataRetentionRequestSchema.index({ status: 1, type: 1, createdAt: 1 });
// At most one open request of each type per member.
dataRetentionRequestSchema.index(
  { teamMember: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { isOpen: true },
    name: 'one_open_request_per_type',
  },
);

export default mongoose.model<IDataRetentionRequest>('DataRetentionRequest', dataRetentionRequestSchema);
