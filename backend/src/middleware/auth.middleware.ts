//path: backend/src/middleware/auth.middleware.ts
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import User, { IUser, UserRole, isAwaitingApproval } from '../models/User';
import Session from '../models/Session';
import { getCachedResult, invalidateCache } from '../utils/cache';
import { logger } from '../utils/logger';
import { resolveSessionIdleTimeoutMs } from '../services/securitySettings';

// Extend the Express Request interface
declare global {
  namespace Express {
    interface Request {
      user?: IUser;
    }
  }
}

interface JwtPayload {
  id: string;
  role: UserRole;
}

// Cached at first use (after dotenv.config() has run in server.ts)
let JWT_SECRET: string | undefined;

/**
 * Endpoints a user still carrying `mustChangePassword` may reach. Without these
 * the gate would be a dead end: they need to read their own identity to render
 * the change-password screen, set the new password, and be able to log out.
 * Matched on `originalUrl` because `protect` runs inside mounted routers, where
 * `req.path` is relative to the mount point.
 */
const PASSWORD_CHANGE_EXEMPT: Array<{ method: string; pattern: RegExp }> = [
  { method: 'PATCH', pattern: /^\/api\/auth\/users\/[^/]+\/password(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/auth\/me(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/auth\/check(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/auth\/logout(?:\?|$)/ },
];

const isPasswordChangeExempt = (req: Request): boolean =>
  PASSWORD_CHANGE_EXEMPT.some(e => e.method === req.method && e.pattern.test(req.originalUrl));

/**
 * Endpoints reachable while onboarding is still outstanding. The joiner has to
 * be able to read the policies they are being asked to accept, acknowledge them
 * (including the OTP round-trip for OTP-verified policies), download the policy
 * document itself, and finally mark onboarding done.
 *
 * Deliberately narrow: everything not listed here stays shut until every
 * mandatory policy is acknowledged, which is the whole point of the gate.
 */
const ONBOARDING_EXEMPT: Array<{ method: string; pattern: RegExp }> = [
  ...PASSWORD_CHANGE_EXEMPT,
  { method: 'GET', pattern: /^\/api\/auth\/onboarding(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/auth\/onboarding\/complete(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/policy-acknowledgments(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/policy-acknowledgments\/(?:send|verify)-otp(?:\?|$)/ },
  // Reads are the `published` variants, which carry no `view_policies` guard —
  // a joiner has not been granted anything yet, so gating their own onboarding
  // reading on a permission would deadlock the flow.
  { method: 'GET', pattern: /^\/api\/policies\/published(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/policies\/published\/[^/]+(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/policies\/pending\/[^/]+(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/policies\/compliance\/[^/]+(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/policies\/[^/]+\/file(?:\?|$)/ },
];

const isOnboardingExempt = (req: Request): boolean =>
  ONBOARDING_EXEMPT.some(e => e.method === req.method && e.pattern.test(req.originalUrl));

/**
 * Endpoints an unapproved signup may reach. Narrower than either gate above:
 * the holder has been granted nothing at all, so they get exactly enough to see
 * that they are waiting and to sign back out.
 *
 * This is the gate that makes self-service signup safe. The `pending` role
 * carries no permissions either, but that alone would still leave every route
 * that has no `requirePermission` guard wide open — this closes them all.
 */
const APPROVAL_EXEMPT: Array<{ method: string; pattern: RegExp }> = [
  { method: 'GET', pattern: /^\/api\/auth\/me(?:\?|$)/ },
  { method: 'GET', pattern: /^\/api\/auth\/check(?:\?|$)/ },
  { method: 'POST', pattern: /^\/api\/auth\/logout(?:\?|$)/ },
];

const isApprovalExempt = (req: Request): boolean =>
  APPROVAL_EXEMPT.some(e => e.method === req.method && e.pattern.test(req.originalUrl));

const LAST_ACTIVITY_WRITE_INTERVAL_MS = 5 * 60 * 1000;

/** The signed-in user as every authorization check sees it. */
export type AuthUser = Record<string, any> & {
  _id: unknown;
  id: string;
  role: string;
  status?: string;
  permissions: string[];
};

/**
 * Load a user with their effective permission set (active roles + direct
 * grants), cached for 10 minutes. Shared by HTTP `protect` and the Socket.IO
 * handshake so both judge a user identically; `invalidateAuthCache` drops it.
 *
 * Resolves to a PLAIN object, never a Mongoose document: the Redis adapter
 * stores JSON, and `JSON.stringify(doc)` keeps only schema paths, which silently
 * dropped the `id` virtual and the `permissions` array and made every warm-cache
 * request see `req.user.id === undefined` and an empty permission set.
 */
export const resolveAuthUser = (userId: string): Promise<AuthUser | null> =>
  getCachedResult(`auth:user:${userId}`, async () => {
    const u = await User.findById(userId).select('-password').populate('roles').lean();
    if (!u) return null;

    const perms = new Set<string>();
    if (u.roles && Array.isArray(u.roles)) {
      for (const role of u.roles as any[]) {
        if (role && role.isActive !== false && Array.isArray(role.permissions)) {
          role.permissions.forEach((p: string) => perms.add(p));
        }
      }
    }
    if (u.customPermissions && Array.isArray(u.customPermissions)) {
      u.customPermissions.forEach((p: string) => perms.add(p));
    }

    return { ...(u as any), id: String(u._id), permissions: Array.from(perms) } as AuthUser;
  }, 600);

export const protect = async (req: Request, res: Response, next: NextFunction) => {
  try {
    let token: string | undefined;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
      token = req.headers.authorization.split(' ')[1];
    }

    const UNDEFINED_TOKEN = Buffer.from('undefined');
    const NULL_TOKEN = Buffer.from('null');
    const tokenBuf = token ? Buffer.from(token) : null;
    const isSentinel =
      tokenBuf &&
      ((tokenBuf.length === UNDEFINED_TOKEN.length &&
        crypto.timingSafeEqual(tokenBuf, UNDEFINED_TOKEN)) ||
        (tokenBuf.length === NULL_TOKEN.length &&
          crypto.timingSafeEqual(tokenBuf, NULL_TOKEN)));

    if (!token || isSentinel) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required - no token provided'
      });
    }

    if (!JWT_SECRET) {
      JWT_SECRET = process.env.JWT_SECRET;
      if (!JWT_SECRET) {
        logger.error('JWT_SECRET is not defined in environment variables');
        return res.status(500).json({ success: false, message: 'Server configuration error' });
      }
    }
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as JwtPayload;

    const session = await Session.findOne({ token, userId: decoded.id });
    if (!session) {
      return res.status(401).json({
        success: false,
        message: 'Session expired or invalid'
      });
    }

    if (session.expiresAt < new Date()) {
      await Session.findByIdAndDelete(session._id);
      return res.status(401).json({
        success: false,
        message: 'Session has expired'
      });
    }

    // Idle sessions end after the organisation's configured timeout.
    const idleLimitMs = await resolveSessionIdleTimeoutMs();
    if (idleLimitMs && Date.now() - new Date(session.lastActivity).getTime() > idleLimitMs) {
      await Session.findByIdAndDelete(session._id);
      return res.status(401).json({
        success: false,
        code: 'SESSION_IDLE_TIMEOUT',
        message: 'Your session timed out after a period of inactivity',
      });
    }

    // Throttled: a write on every request is needless load for a "last seen" value.
    // Written often enough that the idle timeout above stays accurate.
    const writeEveryMs = idleLimitMs ? Math.min(LAST_ACTIVITY_WRITE_INTERVAL_MS, idleLimitMs / 5) : LAST_ACTIVITY_WRITE_INTERVAL_MS;
    if (Date.now() - new Date(session.lastActivity).getTime() > writeEveryMs) {
      await Session.findByIdAndUpdate(session._id, { lastActivity: new Date() });
    }

    const userData = await resolveAuthUser(decoded.id);

    if (!userData) {
      return res.status(401).json({
        success: false,
        message: 'User no longer exists'
      });
    }

    // `req.user` is declared as IUser for historical reasons, but nothing reads it
    // as a Mongoose document — every consumer touches plain fields only. The cast
    // keeps that declaration while the value is the lean object built above.
    req.user = userData as unknown as IUser;

    // Approval gate — checked before the first-login gates because an
    // unapproved account has no business changing a password or acknowledging
    // policies for a portal it has not been admitted to.
    //
    // `isAwaitingApproval` requires both the holding role and the pending
    // status — see the note on it. Matching on status alone would also catch
    // every account `createTeamMember` provisions, which is pending for an
    // unrelated reason and must reach the change-password flow.
    if (isAwaitingApproval(userData as any) && !isApprovalExempt(req)) {
      return res.status(403).json({
        success: false,
        code: 'APPROVAL_PENDING',
        message: 'Your account is waiting for administrator approval',
      });
    }

    // Rejected and deactivated accounts are refused at login, but a token
    // issued before the status changed would otherwise stay usable for its full
    // lifetime. Approval and rejection both clear sessions; this is the backstop.
    if ((userData as any).status === 'rejected' || (userData as any).status === 'inactive') {
      return res.status(403).json({
        success: false,
        code: (userData as any).status === 'rejected' ? 'ACCOUNT_REJECTED' : 'ACCOUNT_INACTIVE',
        message: 'This account is no longer active',
      });
    }

    // First-login gate. An account created by `createTeamMember` carries
    // `mustChangePassword` until its holder sets their own password; until then
    // it may only reach the endpoints needed to do that (and to log back out).
    // Enforced here rather than per-route so a new route cannot forget it, and
    // server-side because the client flag alone is trivially bypassed.
    if ((userData as any).mustChangePassword && !isPasswordChangeExempt(req)) {
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_CHANGE_REQUIRED',
        message: 'You must set a new password before continuing',
      });
    }

    // Onboarding gate. Tests for an explicit `false` — the flag is only ever set
    // by `createTeamMember`, so accounts predating onboarding read as `undefined`
    // and pass straight through. The flag is a cheap cache of the real condition
    // (nothing mandatory left unacknowledged), which is recomputed and verified
    // server-side by POST /api/auth/onboarding/complete before it is cleared.
    if ((userData as any).onboardingCompleted === false && !isOnboardingExempt(req)) {
      return res.status(403).json({
        success: false,
        code: 'ONBOARDING_REQUIRED',
        message: 'You must complete onboarding before continuing',
      });
    }

    next();
  } catch (error: any) {
    logger.warn('Auth middleware rejection', { error: error?.message });

    if (error.name === 'JsonWebTokenError') {
      return res.status(401).json({ 
        success: false,
        message: 'Invalid token format' 
      });
    } else if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        success: false,
        message: 'Token has expired' 
      });
    }
    
    return res.status(401).json({ 
      success: false,
      message: 'Authentication failed' 
    });
  }
};

// Alias for consistency with admin routes
export const authenticateToken = protect;
export const authenticate = protect;

// Call this whenever a user's roles or permissions change
export const invalidateAuthCache = (userId: string) => invalidateCache(`auth:user:${userId}`);