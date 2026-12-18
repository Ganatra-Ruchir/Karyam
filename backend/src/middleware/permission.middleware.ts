// backend/src/middleware/permission.middleware.ts
import { Request, Response, NextFunction } from 'express';
import User from '../models/User';
import { Role } from '../models/Role';
import { PermissionName } from '../constants/permissions';
import { logger } from '../utils/logger';

// PermissionName ties every check to the catalog in constants/permissions.ts —
// a string that isn't registered there fails typecheck instead of silently
// creating a root-only route.
export const requirePermission = (permission: PermissionName | PermissionName[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      // ROOT has all permissions
      if (req.user.role === 'root') {
        return next();
      }

      const permissions = Array.isArray(permission) ? permission : [permission];
      // `_id` is the fallback: the auth cache used to drop the `id` virtual, and a
      // missing caller id must never be reported as 404 — that made an authorization
      // failure look like a missing route (the planner/meeting "404"s).
      const callerId = (req.user as any).id || (req.user as any)._id;
      const user = await User.findById(callerId).populate('roles');

      if (!user) {
        return res.status(401).json({ message: 'User not found' });
      }

      // Collect all user permissions
      const userPermissions = new Set<string>();

      // Add permissions from roles
      if (user.roles && Array.isArray(user.roles)) {
        for (const role of user.roles as any[]) {
          if (role.permissions && role.isActive) {
            role.permissions.forEach((perm: string) => userPermissions.add(perm));
          }
        }
      }

      // Add custom permissions
      if (user.customPermissions) {
        user.customPermissions.forEach(perm => userPermissions.add(perm));
      }

      // Check if user has at least one of the required permissions
      const hasPermission = permissions.some(perm => userPermissions.has(perm));

      if (!hasPermission) {
        // Do NOT echo the user's full permission set in the response body
        // (info-disclosure — same class as SECURITY_AUDIT #6).
        logger.warn(`Permission denied: user=${callerId} required=${permissions.join(',')}`);
        return res.status(403).json({
          message: 'Insufficient permissions',
          required: permissions
        });
      }

      next();
    } catch (error: any) {
      logger.error('Permission check error', { error: error?.message });
      res.status(500).json({ message: 'Error checking permissions' });
    }
  };
};

export const requireAllPermissions = (permissions: PermissionName[]) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) {
        return res.status(401).json({ message: 'Authentication required' });
      }

      // ROOT has all permissions
      if (req.user.role === 'root') {
        return next();
      }

      const callerId = (req.user as any).id || (req.user as any)._id;
      const user = await User.findById(callerId).populate('roles');

      if (!user) {
        return res.status(401).json({ message: 'User not found' });
      }

      // Collect all user permissions
      const userPermissions = new Set<string>();

      // Add permissions from roles
      if (user.roles && Array.isArray(user.roles)) {
        for (const role of user.roles as any[]) {
          if (role.permissions && role.isActive) {
            role.permissions.forEach((perm: string) => userPermissions.add(perm));
          }
        }
      }

      // Add custom permissions
      if (user.customPermissions) {
        user.customPermissions.forEach(perm => userPermissions.add(perm));
      }

      // Check if user has ALL required permissions
      const hasAllPermissions = permissions.every(perm => userPermissions.has(perm));

      if (!hasAllPermissions) {
        const missing = permissions.filter(perm => !userPermissions.has(perm));
        return res.status(403).json({ 
          message: 'Insufficient permissions',
          required: permissions,
          missing: missing
        });
      }

      next();
    } catch (error: any) {
      logger.error('Permission check error', { error: error?.message });
      res.status(500).json({ message: 'Error checking permissions' });
    }
  };
};
