import mongoose, { Document, Schema } from 'mongoose';

/**
 * How long each kind of team member data is kept after the member leaves, and
 * what happens to it then.
 *
 * Organisation-wide rows (`scope: 'organisation'`, one per data type) are the
 * policy. The collection also holds older per-member rows written by the
 * previous screen (no `scope`); they are left untouched and ignored.
 */
export const RETENTION_DATA_TYPES = ['personal', 'documents', 'financial', 'attendance', 'performance'] as const;
export type RetentionDataType = (typeof RETENTION_DATA_TYPES)[number];

/**
 * - anonymise: personal fields are cleared on an approved request once the window has passed
 * - delete: stored files are removed on an approved request once the window has passed
 * - review: kept; statutory records (payroll, PF, attendance registers) are never auto-erased
 */
export const RETENTION_ACTIONS = ['anonymise', 'delete', 'review'] as const;
export type RetentionAction = (typeof RETENTION_ACTIONS)[number];

export interface IDataRetentionPolicy extends Document {
  scope?: 'organisation';
  dataType: RetentionDataType;
  /** Days after the member's separation before the action may be applied. */
  retentionPeriodDays: number;
  action?: RetentionAction;
  legalBasis?: string;
  description?: string;
  updatedBy?: mongoose.Types.ObjectId;

  // Legacy per-member fields (older rows only).
  teamMemberId?: mongoose.Types.ObjectId;
  lastReviewDate?: Date;
  gdprConsent?: boolean;
  consentDate?: Date;
  deletionRequested?: boolean;
  deletionRequestedAt?: Date;

  createdAt: Date;
  updatedAt: Date;
}

const dataRetentionPolicySchema = new Schema<IDataRetentionPolicy>({
  scope: { type: String, enum: ['organisation'] },
  dataType: { type: String, enum: RETENTION_DATA_TYPES, required: true },
  retentionPeriodDays: { type: Number, required: true, min: 0, max: 36500 },
  action: { type: String, enum: RETENTION_ACTIONS },
  legalBasis: { type: String, trim: true, maxlength: 500 },
  description: { type: String, trim: true, maxlength: 1000 },
  updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },

  teamMemberId: { type: Schema.Types.ObjectId, ref: 'TeamMember' },
  lastReviewDate: Date,
  gdprConsent: Boolean,
  consentDate: Date,
  deletionRequested: Boolean,
  deletionRequestedAt: Date,
}, { timestamps: true });

dataRetentionPolicySchema.index({ teamMemberId: 1, dataType: 1 });
// One organisation policy per data type; legacy per-member rows carry no scope.
dataRetentionPolicySchema.index(
  { dataType: 1 },
  { unique: true, partialFilterExpression: { scope: 'organisation' }, name: 'org_policy_per_data_type' },
);

export default mongoose.model<IDataRetentionPolicy>('DataRetentionPolicy', dataRetentionPolicySchema);
