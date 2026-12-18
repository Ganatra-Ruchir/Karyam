import { Request, Response, NextFunction } from 'express';
import PolicyPermission, { IPolicyPermission } from '../models/PolicyPermission';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import type { PermissionName } from '../constants/permissions';

type PolicyPermissionKey = keyof IPolicyPermission['permissions'];

// Catalog permission → the fine-grained PolicyPermission flag that can narrow it.
const RBAC_TO_POLICY_PERM: Partial<Record<PermissionName, PolicyPermissionKey>> = {
  create_policy: 'canCreate',
  view_policies: 'canRead',
  update_policy: 'canUpdate',
  delete_policy: 'canDelete',
  publish_policy: 'canPublish',
  view_policy_acknowledgments: 'canViewAnalytics',
  view_audit_trail: 'canViewAuditLogs',
  view_policy_categories: 'canManageCategories',
  create_policy_category: 'canManageCategories',
  update_policy_category: 'canManageCategories',
  delete_policy_category: 'canManageCategories',
};

/**
 * Require a catalog permission for a policy route. An active PolicyPermission
 * record for the user can only NARROW that (switch a capability off); it never
 * grants something the user's roles do not.
 */
export const requirePolicyPermission = (permission: PermissionName) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user as any;
      if (!user) return res.status(401).json({ message: 'Authentication required' });
      if (isRoot(user)) return next();

      if (!holdsAllPermissions(user, [permission])) {
        return res.status(403).json({ message: 'Insufficient permissions', required: [permission] });
      }

      const key = RBAC_TO_POLICY_PERM[permission];
      if (key) {
        const record = await PolicyPermission.findOne({
          userId: user._id,
          isActive: true,
          $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }],
        }).select('permissions').lean();
        if (record && !record.permissions?.[key]) {
          return res.status(403).json({ message: 'Insufficient policy permissions' });
        }
      }
      return next();
    } catch {
      return res.status(500).json({ message: 'Internal server error' });
    }
  };
};
