import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import User from '../models/User';
import { logger } from '../utils/logger';
import { isRoot } from '../utils/authorization';
import { PermissionName } from '../constants/permissions';

interface AuthenticatedRequest extends Request {
  user?: any;
}

async function resolveUserPermissions(userId: string): Promise<Set<string> | null> {
  const user = await User.findById(userId);
  if (!user) return null;

  if (isRoot(user)) {
    return new Set(['*']);
  }

  const userPermissions = new Set<string>();
  const validRoleIds = (user.roles || []).filter((r: any) => mongoose.Types.ObjectId.isValid(r));

  if (validRoleIds.length > 0) {
    const { Role } = await import('../models/Role');
    const roles = await Role.find({ _id: { $in: validRoleIds }, isActive: { $ne: false } }).lean();
    for (const role of roles) {
      role.permissions?.forEach((perm: string) => userPermissions.add(perm));
    }
  }

  if (user.customPermissions) {
    user.customPermissions.forEach((perm: string) => userPermissions.add(perm));
  }

  return userPermissions;
}

// PermissionName ties every check to the catalog in constants/permissions.ts —
// a string that isn't registered there fails typecheck instead of silently
// creating a root-only route.
export const requirePermission = (permission: PermissionName) => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }

      if (isRoot(req.user)) {
        return next();
      }

      const userId = req.user.id || req.user._id;
      const userPermissions = await resolveUserPermissions(userId);

      if (!userPermissions) {
        return res.status(401).json({ success: false, message: 'User not found' });
      }
      if (userPermissions.has('*') || userPermissions.has(permission)) {
        return next();
      }

      // Audit-log the denial server-side; do NOT echo the user's full permission
      // set in the response body (info-disclosure regression — see SECURITY_AUDIT #6).
      logger.warn(`Permission denied: user=${userId} required=${permission}`);
      return res.status(403).json({
        success: false,
        message: 'Insufficient permissions',
        required: permission,
      });
    } catch (error: any) {
      logger.error('RBAC middleware error', { error: error?.message });
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  };
};

/**
 * Root only.
 *
 * For reference data that everyone must be able to read but nobody but root may
 * change — the Holiday Calendar, Partners, Contacts and Messages. Expressing it
 * as a permission would not do: any role granted that permission would be able
 * to edit, and the requirement is that exactly one account can.
 */
export const requireRoot = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Authentication required' });
  }
  if (isRoot(req.user)) {
    return next();
  }
  logger.warn(`Root-only action refused: user=${req.user.id || req.user._id} path=${req.originalUrl}`);
  return res.status(403).json({
    success: false,
    message: 'Only the Root account can add, edit or delete here',
  });
};

export const requireAnyPermission = (permissions: PermissionName[]) => {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Authentication required' });
      }

      if (isRoot(req.user)) {
        return next();
      }

      const userId = req.user.id || req.user._id;
      const userPermissions = await resolveUserPermissions(userId);

      if (!userPermissions) {
        return res.status(401).json({ success: false, message: 'User not found' });
      }
      if (userPermissions.has('*') || permissions.some(p => userPermissions.has(p))) {
        return next();
      }

      logger.warn(`Permission denied: user=${userId} required-any=${permissions.join(',')}`);
      return res.status(403).json({
        success: false,
        message: 'Insufficient permissions',
        required: permissions,
      });
    } catch (error: any) {
      logger.error('RBAC middleware error', { error: error?.message });
      return res.status(500).json({ success: false, message: 'Internal server error' });
    }
  };
};
