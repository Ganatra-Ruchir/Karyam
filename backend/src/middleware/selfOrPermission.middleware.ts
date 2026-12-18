import { Request, Response, NextFunction } from 'express';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { PermissionName } from '../constants/permissions';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';

/**
 * Lets a request through when the caller is acting on their OWN record (the id in
 * `req.params[param]`), or holds `permission`. Used where a person legitimately
 * manages their own data — e.g. their active sessions — but must not reach anyone
 * else's without administrative rights.
 */
export const selfOrPermission =
  (param: string, permission: PermissionName) =>
  (req: Request, res: Response, next: NextFunction) => {
    const user: any = req.user;
    const target = req.params[param];
    if (user && (isRoot(user) || holdsAllPermissions(user, [permission]) || String(user._id) === String(target))) {
      return next();
    }
    return res.status(403).json({ success: false, message: 'You do not have permission to perform this action' });
  };

/**
 * Like selfOrPermission, but the id in the URL is a TEAM MEMBER id: it passes when that
 * record is the caller's own, or the caller holds `permission`.
 */
export const ownTeamMemberOrPermission =
  (param: string, permission: PermissionName) =>
  async (req: Request, res: Response, next: NextFunction) => {
    const user: any = req.user;
    if (!user) return res.status(401).json({ success: false, message: 'Not authenticated' });
    if (isRoot(user) || holdsAllPermissions(user, [permission])) return next();
    try {
      const own = await findLinkedTeamMemberId(user);
      if (own && String(own) === String(req.params[param])) return next();
    } catch {
      /* fall through to 403 */
    }
    return res.status(403).json({ success: false, message: 'You do not have permission to perform this action' });
  };
