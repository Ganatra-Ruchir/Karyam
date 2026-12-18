import mongoose, { Document, Schema } from 'mongoose';

export const HR_AUDIT_ENTITY_TYPES = [
  'teamMember', 'document', 'policy', 'policy_category', 'policy_template', 'policy_version',
  'target_audience_group', 'statutory', 'retention', 'report',
  'probation', 'promotion', 'transfer', 'separation', 'exit_interview',
  'appointment_letter', 'training', 'performance', 'champion', 'onboarding',
  'department', 'location',
] as const;

export type HRAuditEntityType = (typeof HR_AUDIT_ENTITY_TYPES)[number];

export interface IHRAuditLog extends Document {
  action: string;
  entityType: HRAuditEntityType;
  /** Absent for org-wide events such as report generation, which target no single entity. */
  entityId?: mongoose.Types.ObjectId;
  performedBy: mongoose.Types.ObjectId;
  changes?: any;
  ipAddress?: string;
  userAgent?: string;
  timestamp: Date;
}

const hrAuditLogSchema = new Schema<IHRAuditLog>({
  action: { type: String, required: true },
  entityType: { 
    type: String, 
    enum: HR_AUDIT_ENTITY_TYPES,
    required: true 
  },
  // Not required: a report-generation entry covers a query, not one record.
  // It was required, and complianceReportController never supplied it, so every
  // compliance/audit/acknowledgment report 500'd on the awaited audit write.
  entityId: { type: Schema.Types.ObjectId },
  performedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  changes: Schema.Types.Mixed,
  ipAddress: String,
  userAgent: String,
  timestamp: { type: Date, default: Date.now }
}, { timestamps: false });

hrAuditLogSchema.index({ entityType: 1, entityId: 1, timestamp: -1 });
hrAuditLogSchema.index({ performedBy: 1, timestamp: -1 });

export default mongoose.model<IHRAuditLog>('HRAuditLog', hrAuditLogSchema);
