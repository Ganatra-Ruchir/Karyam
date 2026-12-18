import mongoose, { Document, Schema } from 'mongoose';

export interface IPolicyPermission extends Document {
  userId: mongoose.Types.ObjectId;
  roleId?: mongoose.Types.ObjectId;
  departmentId?: string;
  permissions: {
    canCreate: boolean;
    canRead: boolean;
    canUpdate: boolean;
    canDelete: boolean;
    canPublish: boolean;
    canArchive: boolean;
    canManageVersions: boolean;
    canViewAnalytics: boolean;
    canExportReports: boolean;
    canManageCategories: boolean;
    canManageTemplates: boolean;
    canViewAuditLogs: boolean;
    canAssignPolicies: boolean;
    canOverrideDeadlines: boolean;
  };
  categoryRestrictions?: string[]; // Limit to specific categories
  policyRestrictions?: mongoose.Types.ObjectId[]; // Limit to specific policies
  isActive: boolean;
  grantedBy: mongoose.Types.ObjectId;
  grantedAt: Date;
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const policyPermissionSchema = new Schema<IPolicyPermission>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  roleId: { type: Schema.Types.ObjectId, ref: 'Role' },
  departmentId: { type: String },
  permissions: {
    canCreate: { type: Boolean, default: false },
    canRead: { type: Boolean, default: true },
    canUpdate: { type: Boolean, default: false },
    canDelete: { type: Boolean, default: false },
    canPublish: { type: Boolean, default: false },
    canArchive: { type: Boolean, default: false },
    canManageVersions: { type: Boolean, default: false },
    canViewAnalytics: { type: Boolean, default: false },
    canExportReports: { type: Boolean, default: false },
    canManageCategories: { type: Boolean, default: false },
    canManageTemplates: { type: Boolean, default: false },
    canViewAuditLogs: { type: Boolean, default: false },
    canAssignPolicies: { type: Boolean, default: false },
    canOverrideDeadlines: { type: Boolean, default: false }
  },
  categoryRestrictions: [{ type: String }],
  policyRestrictions: [{ type: Schema.Types.ObjectId, ref: 'Policy' }],
  isActive: { type: Boolean, default: true },
  grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  grantedAt: { type: Date, default: Date.now },
  expiresAt: { type: Date }
}, { timestamps: true });

policyPermissionSchema.index({ userId: 1, isActive: 1 });
policyPermissionSchema.index({ roleId: 1 });
policyPermissionSchema.index({ expiresAt: 1 });

export default mongoose.model<IPolicyPermission>('PolicyPermission', policyPermissionSchema);
