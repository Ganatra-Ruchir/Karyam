// path: backend/src/middleware/role.middleware.ts
import { Request, Response, NextFunction } from 'express';
import { UserRole } from '../models/User';

// Role-based authorization middleware
export const authorize = (...roles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    // Check if user exists and has a role
    if (!req.user || !req.user.role) {
      return res.status(403).json({ 
        success: false,
        message: 'Access forbidden: No role assigned'
      });
    }

    // Check if user's role is included in the allowed roles
    if (!roles.includes(req.user.role as UserRole)) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: Insufficient permissions'
      });
    }

    // User has the required role, proceed
    next();
  };
};

// Role hierarchy middleware
export const authorizeHierarchy = (minimumRole: UserRole) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.role) {
      return res.status(403).json({ 
        success: false,
        message: 'Access forbidden: No role assigned'
      });
    }

    // Project philosophy: ROOT is the only intrinsically privileged role.
    // Every other gate is a permission check, not a rank check.
    // `authorizeHierarchy(ROOT)` therefore reduces to "is the caller root?".
    const callerIsRoot = req.user.role === UserRole.ROOT;
    const requiresRoot = minimumRole === UserRole.ROOT;

    if (requiresRoot && !callerIsRoot) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: Insufficient permissions'
      });
    }

    next();
  };
};

// Simple role requirement middleware
export const requireRole = (allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !req.user.role) {
      return res.status(403).json({ 
        success: false,
        message: 'Access forbidden: No role assigned'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Access forbidden: Insufficient permissions'
      });
    }

    next();
  };
};