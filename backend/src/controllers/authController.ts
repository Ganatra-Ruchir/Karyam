//path: backend/src/controllers/authController.ts

import { Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import User, { UserRole, isAwaitingApproval } from '../models/User';
import Session from '../models/Session';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { logger } from '../utils/logger';
import { logLogin, logLogout } from '../middleware/activityLogger.middleware';
import { getSocketIO } from '../utils/socketManager';
import { sessionRoom } from '../utils/realtime';
import { disconnectSession } from '../utils/socketAuth';
import { revokeUserAccess } from '../utils/accessRevocation';
import { isRoot, holdsAllPermissions, refuseSuperiorTarget } from '../utils/authorization';
import {
  isAllowedEmailDomain,
  allowedEmailDomainsMessage,
  signupEmailDomainsConfigured,
} from '../utils/emailDomain';
import {
  getSecurityPolicy,
  publicPasswordPolicy,
  validatePasswordStrength,
  type SecurityPolicy,
} from '../services/securitySettings';
import {
  accountLockFromDate,
  accountLockMessage,
  clearFailedPasswordAttempts,
  recordFailedPasswordAttempt,
} from '../services/loginLockout';
import {
  CHALLENGE_MINUTES,
  confirmEnrollment,
  disableMfa,
  issueLoginChallenge,
  loginMfaMethodFor,
  mfaStatus,
  readLoginChallenge,
  regenerateRecoveryCodes,
  startEnrollment,
  verifyAccountCode,
} from '../services/totpMfa';
import {
  RESET_TOKEN_MINUTES,
  isPasswordResetAvailable,
  requestPasswordReset,
  resetPasswordWithToken,
} from '../services/passwordReset';

const NAME_MAX = 50;

/** Name/email/password checks shared by every account-creating endpoint. */
const validateNewAccount = async (
  name: unknown,
  email: unknown,
  password: unknown,
): Promise<{ ok: true; name: string; email: string } | { ok: false; message: string }> => {
  if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
    return { ok: false, message: 'Please provide your name, email and a password' };
  }
  if (name.trim().length > NAME_MAX) {
    return { ok: false, message: `Name cannot be more than ${NAME_MAX} characters` };
  }
  const weak = await validatePasswordStrength(password);
  if (weak) return { ok: false, message: weak };
  return { ok: true, name: name.trim(), email: email.trim().toLowerCase() };
};

/** Mongoose validation and duplicate-key errors are the caller's fault, not ours. */
const clientErrorMessage = (error: any): string | null => {
  if (error instanceof mongoose.Error.ValidationError) {
    return Object.values(error.errors)[0]?.message || 'Invalid account details';
  }
  if (error?.code === 11000) return 'An account with this email already exists';
  return null;
};

// Register a new user: an administrator creating an account, or the very first
// account on a fresh install (which becomes root).
export const register = async (req: Request, res: Response) => {
  try {
    const { name, email, password } = req.body ?? {};

    const checked = await validateNewAccount(name, email, password);
    if (checked.ok !== true) {
      return res.status(400).json({ success: false, message: checked.message });
    }

    // Role assignment logic
    let assignedRole = UserRole.CUSTOM;
    let mustChangePassword = false;

    if (req.user) {
      // Creating a user is a permission, not a role. `super_admin` and `admin`
      // carry no built-in power (see utils/authorization.ts), so gate on the
      // grant rather than on a role label. The new account is always CUSTOM
      // with no permissions, so the superset rule is satisfied by construction.
      if (!isRoot(req.user) && !holdsAllPermissions(req.user, ['create_user'])) {
        return res.status(403).json({
          success: false,
          message: 'Insufficient permissions',
          required: 'create_user',
        });
      }
      // Official-domain rule applies to accounts an admin creates. It is
      // deliberately NOT applied to the bootstrap branch below: that account is
      // created before any configuration exists, and rejecting it would leave a
      // fresh install with no way to create its first user.
      if (!isAllowedEmailDomain(checked.email)) {
        return res.status(400).json({ success: false, message: allowedEmailDomainsMessage() });
      }
      assignedRole = UserRole.CUSTOM;
      // The administrator chose this password, so the holder replaces it on
      // first sign-in, the same as an HR-provisioned account.
      mustChangePassword = true;
    } else {
      // First user in system becomes ROOT
      const usersCount = await User.countDocuments();
      if (usersCount === 0) {
        assignedRole = UserRole.ROOT;
      } else {
        return res.status(403).json({
          success: false,
          message: 'Registration requires ROOT authentication'
        });
      }
    }

    const existingUser = await User.findOne({ email: checked.email }).select('_id').lean();
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User already exists with this email'
      });
    }

    const user = await User.create({
      name: checked.name,
      email: checked.email,
      password,
      role: assignedRole,
      mustChangePassword,
    });

    logger.info(`User registered: ${user._id} with role: ${assignedRole}`);

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      user: {
        _id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        status: user.status,
        mustChangePassword: user.mustChangePassword,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
    });
  } catch (error: any) {
    const clientMessage = clientErrorMessage(error);
    if (clientMessage) return res.status(400).json({ success: false, message: clientMessage });
    logger.error(`Registration error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'An error occurred during registration',
    });
  }
};

/**
 * Self-service signup.
 *
 * Deliberately does NOT hand out access. The account is created so the person
 * has somewhere to sign in and see where they stand, but it lands as
 * `role: pending` / `status: pending`, which the approval gate in
 * auth.middleware refuses for every route outside APPROVAL_EXEMPT. Access
 * begins only when an approver assigns a real role — see
 * signupApprovalController.approveSignup.
 *
 * Public and unauthenticated, so it is rate limited at the route and restricted
 * to the organisation's own email domains: the queue is a human's inbox, and an
 * open one is a spam target. With no domains configured, signup is closed.
 */
export const signup = async (req: Request, res: Response) => {
  try {
    const { name, email, password } = req.body ?? {};

    if (!signupEmailDomainsConfigured()) {
      return res.status(403).json({
        success: false,
        code: 'SIGNUP_DISABLED',
        message: 'Self-service signup is not enabled. Ask your administrator for an account.',
      });
    }

    const checked = await validateNewAccount(name, email, password);
    if (checked.ok !== true) {
      return res.status(400).json({ success: false, message: checked.message });
    }

    const normalizedEmail = checked.email;
    if (!isAllowedEmailDomain(normalizedEmail)) {
      return res.status(400).json({ success: false, message: allowedEmailDomainsMessage() });
    }

    // Refuse until the system has been set up. `checkInitialSetup` treats "no
    // users" as "needs a root account", so a signup landing first would leave a
    // fresh install with one pending user, no root, and no way to bootstrap one
    // — and nobody able to approve anything either.
    const usersCount = await User.countDocuments();
    if (usersCount === 0) {
      return res.status(409).json({
        success: false,
        message: 'This system has not been set up yet. The first account must be created by an administrator.',
      });
    }

    // A rejected address stays claimed on purpose — see the UserStatus notes on
    // the model. The message is identical in every case so signup cannot be used
    // to enumerate which addresses already hold accounts.
    const existingUser = await User.findOne({ email: normalizedEmail }).select('_id').lean();
    if (existingUser) {
      logger.info('Signup attempt for an address that already has an account');
      return res.status(202).json({
        success: true,
        message: 'If this address can be registered, your request has been submitted for approval.',
      });
    }

    const user = await User.create({
      name: checked.name,
      email: normalizedEmail,
      password,
      role: UserRole.PENDING,
      status: 'pending',
      signupRequestedAt: new Date(),
    });

    logger.info(`Signup request submitted: ${user._id}`);

    // Tell the approvers there is something waiting. A notification failure must
    // not fail the signup that triggered it — the request is already recorded and
    // the queue is visible in the UI regardless.
    try {
      const { notifyApproversOfSignup } = await import('../services/signupApprovalService');
      await notifyApproversOfSignup(user);
    } catch (notifyError: any) {
      logger.warn('Could not notify approvers of a new signup request', {
        userId: String(user._id),
        error: notifyError?.message,
      });
    }

    return res.status(202).json({
      success: true,
      message: 'If this address can be registered, your request has been submitted for approval.',
    });
  } catch (error: any) {
    const clientMessage = clientErrorMessage(error);
    if (clientMessage && error?.code !== 11000) {
      return res.status(400).json({ success: false, message: clientMessage });
    }
    if (error?.code === 11000) {
      // Lost a race with another signup for the same address: same answer as above.
      return res.status(202).json({
        success: true,
        message: 'If this address can be registered, your request has been submitted for approval.',
      });
    }
    logger.error(`Signup error: ${error.message}`);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while submitting your request',
    });
  }
};

  /**
 * Check if system requires initial setup (no users exist)
 */
export const checkInitialSetup = async (req: Request, res: Response) => {
  try {
    // Check if any users exist in the system
    const usersCount = await User.countDocuments();
    const isInitialSetup = usersCount === 0;

    res.status(200).json({
      success: true,
      isInitialSetup
    });
  } catch (error: any) {
    logger.error(`Check initial setup error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Error checking initial setup status',
    });
  }
};

/* ------------------------------------------------------------------ *
 * Sign-in
 * ------------------------------------------------------------------ */

// Compared against when the email is unknown, so a wrong address takes as long
// as a wrong password and response time does not reveal who has an account.
const dummyPasswordHash = bcrypt.hash(crypto.randomBytes(16).toString('hex'), 12);

const MAX_SESSIONS_PER_USER = 2;

/** The signed-in user as the client sees it, from /login, /me and the code step. */
const buildUserResponse = (user: any, policy: SecurityPolicy, orgTimeZone: string) => {
  // Effective permissions: active roles plus direct grants. Root short-circuits
  // on the client, and is reported as '*' for uniformity.
  const permissions = new Set<string>();
  if (Array.isArray(user.roles)) {
    for (const role of user.roles as any[]) {
      if (role && role.isActive !== false && Array.isArray(role.permissions)) {
        role.permissions.forEach((perm: string) => permissions.add(perm));
      }
    }
  }
  if (Array.isArray(user.customPermissions)) {
    user.customPermissions.forEach((perm: string) => permissions.add(perm));
  }

  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    avatarUrl: user.avatarUrl,
    permissions: user.role === UserRole.ROOT ? ['*'] : Array.from(permissions),
    // The first-login gates, in order: the client must send the user to set a
    // new password, then to acknowledge every mandatory policy, before any other
    // dashboard route. Both are enforced server-side in `protect`.
    mustChangePassword: !!user.mustChangePassword,
    onboardingRequired: user.onboardingCompleted === false,
    // Set while a self-service signup is still waiting on an approver. The
    // client must route these accounts to /pending-approval; every other route
    // 403s with APPROVAL_PENDING until a role is assigned.
    approvalPending: isAwaitingApproval(user),
    status: user.status,
    signupRequestedAt: user.signupRequestedAt,
    // The client signs out after this much inactivity, matching the server.
    sessionTimeoutMinutes: policy.sessionTimeoutMinutes,
    // The zone the organisation's working day is measured in, so the client
    // shows "today" and deadlines the way the server judges them.
    orgTimeZone,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
};

/** Refusal for accounts that may not sign in, or null. */
const blockedAccountResponse = (status: unknown): { code: string; message: string } | null => {
  if (status === 'rejected') {
    return { code: 'ACCOUNT_REJECTED', message: 'This account request was not approved. Contact your administrator.' };
  }
  if (status === 'inactive') {
    return { code: 'ACCOUNT_INACTIVE', message: 'This account has been deactivated. Contact your administrator.' };
  }
  return null;
};

/** Create a session for a fully authenticated user and send it back. */
const issueSession = async (req: Request, res: Response, userId: unknown) => {
  const userWithRoles = await User.findById(userId).populate('roles').select('-password');
  if (!userWithRoles) {
    return res.status(401).json({ success: false, message: 'Invalid credentials' });
  }

  const token = userWithRoles.generateAuthToken();

  // At most two concurrent sessions: signing in a third time ends the oldest.
  const existingSessions = await Session.find({ userId: userWithRoles._id }).sort({ createdAt: 1 }).select('_id').lean();
  if (existingSessions.length >= MAX_SESSIONS_PER_USER) {
    const oldestSession = existingSessions[0];
    await Session.findByIdAndDelete(oldestSession._id);

    // Only the displaced session's tabs are signed out.
    getSocketIO()?.to(sessionRoom(String(oldestSession._id))).emit('forceLogout', {
      reason: 'You signed in on another device, so this older session was ended',
    });
    disconnectSession(oldestSession._id);

    logger.info(`Removed oldest session for user ${userWithRoles._id} due to max limit`);
  }

  // Session lifetime must match the JWT's `expiresIn` (7d, see User.generateAuthToken).
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  await Session.create({
    userId: userWithRoles._id,
    token,
    deviceInfo: req.headers['user-agent'],
    ipAddress: req.ip || req.socket.remoteAddress,
    userAgent: req.headers['user-agent'],
    lastActivity: new Date(),
    expiresAt
  });

  await User.updateOne({ _id: userWithRoles._id }, { $set: { lastLogin: new Date() } });

  logger.info(`User logged in successfully: ${userWithRoles._id} with role: ${userWithRoles.role}`);

  // Log login activity (skip ROOT)
  logLogin(userWithRoles._id.toString(), req.ip || req.socket.remoteAddress || 'unknown', userWithRoles.role);

  const policy = await getSecurityPolicy();
  return res.status(200).json({
    success: true,
    message: 'Login successful',
    user: buildUserResponse(userWithRoles, policy, await resolveOrgTimeZone()),
    token,
  });
};

/**
 * Password step of sign-in. An account with an authenticator, or any account
 * when the organisation requires MFA, gets a short-lived challenge instead of
 * a session: `verifyLoginCode` (enrolled) or the enrolment pair (not yet
 * enrolled) issue the session. Root is not exempt.
 */
export const login = async (req: Request, res: Response) => {
  try {
    const { email: rawEmail, password } = req.body ?? {};

    if (typeof rawEmail !== 'string' || !rawEmail.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password'
      });
    }
    const email = rawEmail.trim().toLowerCase();

    const user = await User.findOne({ email }).select('+password +lockUntil');

    if (!user) {
      await bcrypt.compare(password, await dummyPasswordHash);
      logger.warn('Login attempt for an unknown account');
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const lock = accountLockFromDate(user.lockUntil);
    if (lock.locked) {
      return res.status(423).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(lock) });
    }

    const isPasswordCorrect = await user.comparePassword(password);
    if (!isPasswordCorrect) {
      logger.warn("Login failed: invalid password", { userId: String(user._id) });
      const after = await recordFailedPasswordAttempt(user._id);
      if (after.locked) {
        return res.status(423).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(after) });
      }
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Account lifecycle gate. `pending` is the one non-active status that is
    // still allowed through: the holder needs to reach the "awaiting approval"
    // screen, and the approval gate in auth.middleware shuts everything else.
    const blocked = blockedAccountResponse(user.status);
    if (blocked) {
      logger.warn(`Login attempt on a ${user.status} account: ${user._id}`);
      return res.status(403).json({ success: false, ...blocked });
    }

    await clearFailedPasswordAttempts(user._id);

    const policy = await getSecurityPolicy();
    const method = loginMfaMethodFor(user, policy.requireMfa);
    if (method) {
      return res.status(200).json({
        success: true,
        mfaRequired: true,
        method,
        mfaToken: issueLoginChallenge(user._id, method),
        challengeMinutes: CHALLENGE_MINUTES,
      });
    }

    return await issueSession(req, res, user._id);
  } catch (error: any) {
    logger.error(`Login error: ${error.message}`, error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred during login. Please try again.',
    });
  }
};

const CHALLENGE_EXPIRED = 'This sign-in has expired. Sign in again.';

/** Load the account behind a challenge, refusing blocked or locked ones. */
const challengeAccount = async (
  res: Response,
  mfaToken: unknown,
  expected: 'totp' | 'enroll',
): Promise<{ userId: string } | null> => {
  const challenge = readLoginChallenge(mfaToken);
  if (!challenge || challenge.method !== expected) {
    res.status(401).json({ success: false, code: 'MFA_CHALLENGE_EXPIRED', message: CHALLENGE_EXPIRED });
    return null;
  }
  const user = await User.findById(challenge.userId).select('status mfaEnabled +lockUntil').lean();
  if (!user) {
    res.status(401).json({ success: false, code: 'MFA_CHALLENGE_EXPIRED', message: CHALLENGE_EXPIRED });
    return null;
  }
  // The account may have been deactivated between the two steps.
  const blocked = blockedAccountResponse(user.status);
  if (blocked) {
    res.status(403).json({ success: false, ...blocked });
    return null;
  }
  const lock = accountLockFromDate(user.lockUntil);
  if (lock.locked) {
    res.status(423).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(lock) });
    return null;
  }
  // Enrolment cannot be used to replace an authenticator that is already set.
  if (expected === 'enroll' && user.mfaEnabled) {
    res.status(401).json({ success: false, code: 'MFA_CHALLENGE_EXPIRED', message: CHALLENGE_EXPIRED });
    return null;
  }
  return { userId: challenge.userId };
};

/** A wrong second-step code counts towards the account lockout. */
const refuseWrongCode = async (res: Response, userId: string, message: string) => {
  const after = await recordFailedPasswordAttempt(userId);
  if (after.locked) {
    return res.status(423).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(after) });
  }
  return res.status(401).json({ success: false, code: 'MFA_CODE_INVALID', message });
};

/** Second sign-in step: an authenticator code (or a recovery code) for a session. */
export const verifyLoginCode = async (req: Request, res: Response) => {
  try {
    const account = await challengeAccount(res, req.body?.mfaToken, 'totp');
    if (!account) return;
    const check = await verifyAccountCode(account.userId, req.body?.code);
    if (check.ok !== true) return await refuseWrongCode(res, account.userId, check.message);
    await clearFailedPasswordAttempts(account.userId);
    if (check.usedRecoveryCode) {
      logger.warn('Sign-in completed with a recovery code', { userId: account.userId });
    }
    return await issueSession(req, res, account.userId);
  } catch (error: any) {
    logger.error(`Sign-in code verification error: ${error.message}`);
    return res.status(500).json({ success: false, message: 'An error occurred during sign-in. Please try again.' });
  }
};

/** Sign-in enrolment, step 1: a new authenticator key for the challenged account. */
export const startLoginEnrollment = async (req: Request, res: Response) => {
  try {
    const account = await challengeAccount(res, req.body?.mfaToken, 'enroll');
    if (!account) return;
    const { secret, otpauthUrl } = await startEnrollment(account.userId);
    return res.json({ success: true, secret, otpauthUrl });
  } catch (error: any) {
    logger.error(`MFA enrolment start error: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Could not start two-step set-up. Please try again.' });
  }
};

/**
 * Sign-in enrolment, step 2: confirm the first code, then sign in. The
 * response carries the recovery codes, shown once.
 */
export const confirmLoginEnrollment = async (req: Request, res: Response) => {
  try {
    const account = await challengeAccount(res, req.body?.mfaToken, 'enroll');
    if (!account) return;
    const result = await confirmEnrollment(account.userId, req.body?.code);
    if (result.ok !== true) return await refuseWrongCode(res, account.userId, result.message);
    await clearFailedPasswordAttempts(account.userId);
    logger.info('Two-step verification enrolled at sign-in', { userId: account.userId });
    // issueSession writes the response; the codes ride along on it.
    const json = res.json.bind(res);
    res.json = ((body: Record<string, unknown>) => json({ ...body, recoveryCodes: result.recoveryCodes })) as Response['json'];
    return await issueSession(req, res, account.userId);
  } catch (error: any) {
    logger.error(`MFA enrolment confirm error: ${error.message}`);
    return res.status(500).json({ success: false, message: 'Could not finish two-step set-up. Please try again.' });
  }
};

/* ------------------------------------------------------------------ *
 * Two-step verification for the signed-in user
 * ------------------------------------------------------------------ */

export const getMyMfa = async (req: Request, res: Response) => {
  try {
    const [status, policy] = await Promise.all([mfaStatus(req.user?._id), getSecurityPolicy()]);
    res.json({ success: true, ...status, required: policy.requireMfa });
  } catch (error: any) {
    logger.error(`MFA status error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not load two-step verification status' });
  }
};

export const startMyMfaSetup = async (req: Request, res: Response) => {
  try {
    const status = await mfaStatus(req.user?._id);
    if (status.enabled) {
      return res.status(409).json({ success: false, message: 'Two-step verification is already on. Turn it off first to move it to a new device.' });
    }
    const { secret, otpauthUrl } = await startEnrollment(req.user?._id);
    res.json({ success: true, secret, otpauthUrl });
  } catch (error: any) {
    logger.error(`MFA setup error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not start two-step set-up' });
  }
};

export const confirmMyMfaSetup = async (req: Request, res: Response) => {
  try {
    const result = await confirmEnrollment(req.user?._id, req.body?.code);
    if (result.ok !== true) return res.status(400).json({ success: false, message: result.message });
    logger.info('Two-step verification enrolled', { userId: String(req.user?._id) });
    res.json({ success: true, recoveryCodes: result.recoveryCodes });
  } catch (error: any) {
    logger.error(`MFA confirm error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not finish two-step set-up' });
  }
};

/** Proves the caller still holds the account: current password plus a current code. */
const reauthenticate = async (req: Request, res: Response): Promise<boolean> => {
  const userId = String(req.user?._id);
  const user = await User.findById(userId).select('+password +lockUntil');
  if (!user) {
    res.status(401).json({ success: false, message: 'Not authenticated' });
    return false;
  }
  const lock = accountLockFromDate(user.lockUntil);
  if (lock.locked) {
    res.status(423).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(lock) });
    return false;
  }
  const password = req.body?.password;
  if (typeof password !== 'string' || !(await user.comparePassword(password))) {
    await refuseWrongCode(res, userId, 'Your current password is not correct');
    return false;
  }
  const check = await verifyAccountCode(userId, req.body?.code);
  if (check.ok !== true) {
    await refuseWrongCode(res, userId, check.message);
    return false;
  }
  await clearFailedPasswordAttempts(userId);
  return true;
};

export const regenerateMyRecoveryCodes = async (req: Request, res: Response) => {
  try {
    if (!(await reauthenticate(req, res))) return;
    res.json({ success: true, recoveryCodes: await regenerateRecoveryCodes(req.user?._id) });
  } catch (error: any) {
    logger.error(`Recovery code regeneration error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not create new recovery codes' });
  }
};

export const disableMyMfa = async (req: Request, res: Response) => {
  try {
    const policy = await getSecurityPolicy();
    if (policy.requireMfa) {
      return res.status(409).json({ success: false, message: 'Your organisation requires two-step verification, so it cannot be turned off.' });
    }
    if (!(await reauthenticate(req, res))) return;
    await disableMfa(req.user?._id);
    logger.info('Two-step verification turned off', { userId: String(req.user?._id) });
    res.json({ success: true });
  } catch (error: any) {
    logger.error(`MFA disable error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not turn off two-step verification' });
  }
};

/**
 * Administrator reset for someone who lost both their device and recovery
 * codes. Their sessions end; they enrol again at next sign-in if required.
 */
export const resetUserMfa = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    if (String(req.user?._id) === String(userId)) {
      return res.status(400).json({ success: false, message: 'Use your own security settings to change your two-step verification' });
    }
    const target = await User.findById(userId).select('role').lean();
    if (!target || (target.role === 'root' && !isRoot(req.user))) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const refusal = await refuseSuperiorTarget(req.user, userId);
    if (refusal) return res.status(403).json({ success: false, message: refusal });

    await disableMfa(userId);
    await revokeUserAccess(userId, { reason: 'Your two-step verification was reset by an administrator. Sign in again.' });
    logger.info('Two-step verification reset by administrator', { userId, by: String(req.user?._id) });
    res.json({ success: true, message: 'Two-step verification was reset' });
  } catch (error: any) {
    logger.error(`MFA reset error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not reset two-step verification' });
  }
};

/* ------------------------------------------------------------------ *
 * Password reset and policy
 * ------------------------------------------------------------------ */

/** Public: the rule password forms should show, and whether reset is offered. */
export const getPasswordPolicy = async (_req: Request, res: Response) => {
  try {
    res.json({ success: true, ...(await publicPasswordPolicy()) });
  } catch (error: any) {
    logger.error(`Password policy error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not load the password policy' });
  }
};

/**
 * Start a reset. The answer is the same whether or not the address has an
 * account, and the email is sent after responding so timing does not tell
 * either.
 */
export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || email.length > 254 || !email.includes('@')) {
      return res.status(400).json({ success: false, message: 'Enter the email address you sign in with' });
    }
    if (!(await isPasswordResetAvailable())) {
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_RESET_DISABLED',
        message: 'Password reset by email is turned off. Ask your administrator to reset your password.',
      });
    }

    void requestPasswordReset(email).catch((error) =>
      logger.error('Password reset request failed', { error: (error as Error)?.message }),
    );

    res.json({
      success: true,
      message: `If an account exists for that address, a reset link is on its way. It expires in ${RESET_TOKEN_MINUTES} minutes.`,
    });
  } catch (error: any) {
    logger.error(`Forgot password error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not start a password reset. Please try again.' });
  }
};

/** Finish a reset with the emailed token. Ends every session the account had. */
export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token, password } = req.body ?? {};
    if (typeof token !== 'string' || typeof password !== 'string' || !token || !password) {
      return res.status(400).json({ success: false, message: 'A reset link and a new password are required' });
    }
    if (!(await isPasswordResetAvailable())) {
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_RESET_DISABLED',
        message: 'Password reset by email is turned off. Ask your administrator to reset your password.',
      });
    }

    const outcome = await resetPasswordWithToken(token, password);
    if (outcome.ok !== true) {
      return res.status(outcome.status).json({ success: false, message: outcome.message });
    }
    res.json({ success: true, message: 'Your password has been changed. Sign in with your new password.' });
  } catch (error: any) {
    const clientMessage = clientErrorMessage(error);
    if (clientMessage) return res.status(400).json({ success: false, message: clientMessage });
    logger.error(`Reset password error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Could not reset the password. Please try again.' });
  }
};

/* ------------------------------------------------------------------ *
 * Current user
 * ------------------------------------------------------------------ */

// Get current user (me)
export const getCurrentUser = async (req: Request, res: Response) => {
  try {
    const userWithRoles = await User.findById(req.user?._id).populate('roles').select('-password');

    if (!userWithRoles) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // /api/auth/me is APPROVAL_EXEMPT precisely so the pending screen can read
    // `approvalPending` from this response.
    res.status(200).json({
      success: true,
      user: buildUserResponse(userWithRoles, await getSecurityPolicy(), await resolveOrgTimeZone()),
    });
  } catch (error: any) {
    logger.error(`Get current user error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Error retrieving user information',
    });
  }
};

// Check authentication status
export const checkAuth = async (req: Request, res: Response) => {
  try {
    // User is already attached to req by the auth middleware
    const user = req.user;

    res.status(200).json({
      success: true,
      authenticated: true,
      user,
    });
  } catch (error: any) {
    logger.error(`Check auth error: ${error.message}`);
    res.status(500).json({
      success: false,
      authenticated: false,
      message: 'Error checking authentication',
    });
  }
};

/**
 * What the signed-in user must still acknowledge before onboarding is done.
 *
 * Returns the real policy content — title, description, category, version — so
 * the onboarding screen explains the actual company policies, rules and code of
 * conduct that HR published, rather than restating them somewhere they could
 * drift out of date.
 */
export const getOnboardingStatus = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id?.toString();
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    const { outstandingOnboardingPolicies, teamMemberIdForUser } =
      await import('../services/onboardingService');
    const [outstanding, teamMemberId] = await Promise.all([
      outstandingOnboardingPolicies(userId),
      teamMemberIdForUser(userId),
    ]);

    res.json({
      success: true,
      data: {
        required: (req.user as any).onboardingCompleted === false,
        complete: outstanding.length === 0,
        // The acknowledgment API is keyed by team member, and /team-members/me is shut
        // while the gate is up.
        teamMemberId: teamMemberId ? teamMemberId.toString() : null,
        outstandingPolicies: outstanding,
      },
    });
  } catch (error: any) {
    logger.error('Error resolving onboarding status', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error resolving onboarding status' });
  }
};

/**
 * Mark onboarding complete.
 *
 * The client does not get to assert this: the outstanding set is recomputed here
 * and the request is refused while anything is left. Otherwise the gate would be
 * a client-side suggestion.
 */
export const completeOnboarding = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id?.toString();
    if (!userId) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }

    const { outstandingOnboardingPolicies } = await import('../services/onboardingService');
    const outstanding = await outstandingOnboardingPolicies(userId);

    if (outstanding.length > 0) {
      return res.status(400).json({
        success: false,
        message: `You still have ${outstanding.length} ${outstanding.length === 1 ? 'policy' : 'policies'} to acknowledge`,
        outstandingPolicies: outstanding,
      });
    }

    await User.findByIdAndUpdate(userId, {
      onboardingCompleted: true,
      onboardingCompletedAt: new Date(),
    });

    // The auth cache holds `onboardingCompleted` for 600s; without this the gate
    // would keep rejecting the user for ten minutes after they finished.
    const { invalidateAuthCache } = await import('../middleware/auth.middleware');
    invalidateAuthCache(userId);

    res.json({ success: true, message: 'Onboarding complete' });
  } catch (error: any) {
    logger.error('Error completing onboarding', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error completing onboarding' });
  }
};

// Logout user
export const logout = async (req: Request, res: Response) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (token) {
      const ended = await Session.findOne({ token }).select('_id').lean();
      if (ended) {
        await Session.deleteOne({ _id: ended._id });
        disconnectSession(ended._id);
      }
    }

    res.cookie('token', 'none', {
      expires: new Date(Date.now() + 10 * 1000),
      httpOnly: true,
    });

    logger.info('User logged out');

    if (req.user?._id) {
      logLogout(req.user._id.toString(), req.ip || req.socket.remoteAddress || 'unknown', req.user.role);
    }

    res.status(200).json({
      success: true,
      message: 'Logged out successfully',
    });
  } catch (error: any) {
    logger.error(`Logout error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Error during logout',
    });
  }
};

// Force logout user (admin only)
export const forceLogout = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { reason } = req.body;

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Prevent non-root users from force-logging out root users
    if (user.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }
    const refusal = await refuseSuperiorTarget(req.user, userId);
    if (refusal) return res.status(403).json({ success: false, message: refusal });

    await revokeUserAccess(userId, {
      reason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 200) : 'Logged out by administrator',
    });

    logger.info(`User ${user._id} force logged out by ${req.user?._id}`);

    res.status(200).json({
      success: true,
      message: 'User logged out successfully'
    });
  } catch (error: any) {
    logger.error(`Force logout error: ${error.message}`);
    res.status(500).json({
      success: false,
      message: 'Error during force logout'
    });
  }
};