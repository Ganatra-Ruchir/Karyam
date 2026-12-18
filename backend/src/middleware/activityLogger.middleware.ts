import { Request, Response, NextFunction } from 'express';
import ActivityLog from '../models/ActivityLog';
import { logger } from '../utils/logger';

const CLIENT_LOG_PATH = /^\/api\/activity\/batch\/?$/;

interface AuthRequest extends Request {
  user?: any;
}

// Fire-and-forget async queue to avoid blocking the response path
const logQueue: Array<() => Promise<any>> = [];
let draining = false;

const drainQueue = async () => {
  if (draining) return;
  draining = true;
  while (logQueue.length > 0) {
    const task = logQueue.shift()!;
    try { await task(); } catch { /* swallow */ }
  }
  draining = false;
};

export const activityLogger = (req: AuthRequest, res: Response, next: NextFunction) => {
  // Attach a finish listener instead of wrapping res.send — zero latency impact
  res.on('finish', () => {
    // Reads are not logged; every mutation is, root included. Root used to be
    // excluded, which inverted the point of an audit trail — the account with
    // unrestricted power is precisely the one whose actions have to be
    // attributable afterwards.
    // The client-log endpoint records its own entries; logging the POST too
    // would double every one.
    if (req.user && req.method !== 'GET' && !CLIENT_LOG_PATH.test(req.path)) {
      const action = getActionFromMethod(req.method);
      const resource = getResourceFromPath(req.path);
      // A refused or invalid request (4xx) is the caller's problem, not the
      // system's; only server failures count as errors, which is what the
      // Admin Dashboard's System Alerts tile reports.
      const status = res.statusCode < 400 ? 'success' : res.statusCode < 500 ? 'warning' : 'error';
      const userId = req.user.id || req.user._id;
      const ipAddress = req.ip || req.socket?.remoteAddress || 'unknown';

      logQueue.push(() =>
        ActivityLog.create({
          user: userId,
          action,
          resource,
          status,
          details: `${action} ${resource}`,
          ipAddress,
          timestamp: new Date()
        })
      );

      // Drain asynchronously without awaiting
      setImmediate(drainQueue);
    }
  });

  next();
};

const getActionFromMethod = (method: string): string => {
  const methodMap: Record<string, string> = {
    POST: 'create',
    PUT: 'update',
    PATCH: 'update',
    DELETE: 'delete',
    GET: 'view'
  };
  return methodMap[method] || 'view';
};

const getResourceFromPath = (path: string): string => {
  const parts = path.split('/').filter(p => p && p !== 'api');
  return parts[0] || 'unknown';
};

// `userRole` is retained for call-site compatibility but no longer filters:
// root logins are the ones most worth having in the login history.
export const logLogin = async (userId: string, ipAddress: string, _userRole?: string) => {
  try {
    await ActivityLog.create({
      user: userId,
      action: 'login',
      resource: 'auth',
      status: 'success',
      details: 'User logged in',
      ipAddress,
      timestamp: new Date()
    });
  } catch (error) {
    logger.error('Login activity log error', { error: (error as Error)?.message });
  }
};

export const logLogout = async (userId: string, ipAddress: string, _userRole?: string) => {
  try {
    await ActivityLog.create({
      user: userId,
      action: 'logout',
      resource: 'auth',
      status: 'success',
      details: 'User logged out',
      ipAddress,
      timestamp: new Date()
    });
  } catch (error) {
    logger.error('Logout activity log error', { error: (error as Error)?.message });
  }
};
