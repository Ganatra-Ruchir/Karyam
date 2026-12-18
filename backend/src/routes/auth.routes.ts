import express from 'express';
import {
  register,
  signup,
  login,
  verifyLoginCode,
  startLoginEnrollment,
  confirmLoginEnrollment,
  getMyMfa,
  startMyMfaSetup,
  confirmMyMfaSetup,
  regenerateMyRecoveryCodes,
  disableMyMfa,
  resetUserMfa,
  forgotPassword,
  resetPassword,
  getPasswordPolicy,
  getCurrentUser,
  logout,
  checkInitialSetup,
  checkAuth,
  forceLogout,
  getOnboardingStatus,
  completeOnboarding,
} from '../controllers/authController';
import { getUserSessions, revokeSession, revokeAllUserSessions } from '../controllers/sessionController';
import { protect } from '../middleware/auth.middleware';
import { authorize, authorizeHierarchy } from '../middleware/role.middleware';
import { UserRole } from '../models/User';
import { updateUserRole, getAllUsers, updateUser, changeUserPassword, deleteUser } from '../controllers/userController';
import {
  authLimiter,
  loginAccountLimiter,
  loginCodeLimiter,
  loginIpLimiter,
  passwordResetIpLimiter,
  passwordResetRequestLimiter,
} from '../middleware/rateLimit.middleware';
import { requirePermission } from '../middleware/rbac.middleware';
import { selfOrPermission } from '../middleware/selfOrPermission.middleware';
import { validateObjectId } from '../middleware/validation.middleware';

const router = express.Router();

// Public routes. Sign-in limits count failures only (an office shares one IP);
// the per-account lockout lives in services/loginLockout.ts.
router.post('/login', loginIpLimiter, loginAccountLimiter, login);
// Second step: authenticator-app code (or recovery code), or first-time
// enrolment when the organisation requires two-step verification.
router.post('/login/verify-otp', loginCodeLimiter, verifyLoginCode);
router.post('/login/mfa/enroll', loginCodeLimiter, startLoginEnrollment);
router.post('/login/mfa/confirm', loginCodeLimiter, confirmLoginEnrollment);
router.post('/logout', logout);
// Self-service password reset by emailed single-use link.
router.post('/forgot-password', passwordResetIpLimiter, passwordResetRequestLimiter, forgotPassword);
router.post('/reset-password', loginCodeLimiter, resetPassword);
// What password forms should tell people before they submit.
router.get('/password-policy', getPasswordPolicy);
// Self-service signup. Creates a `pending` account that can authenticate and
// reach nothing; an approver assigning a role is what grants access. Rate
// limited because it is the only unauthenticated write in the app.
router.post('/signup', authLimiter, signup);

// Protected routes
router.get('/me', protect, getCurrentUser);
router.get('/check', protect, checkAuth);

// The signed-in user's own two-step verification.
router.get('/mfa', protect, getMyMfa);
router.post('/mfa/setup', protect, startMyMfaSetup);
router.post('/mfa/confirm', protect, loginCodeLimiter, confirmMyMfaSetup);
router.post('/mfa/recovery-codes', protect, loginCodeLimiter, regenerateMyRecoveryCodes);
router.delete('/mfa', protect, loginCodeLimiter, disableMyMfa);

// First-login onboarding. Both are reachable while the onboarding gate is up —
// see ONBOARDING_EXEMPT in auth.middleware.
router.get('/onboarding', protect, getOnboardingStatus);
router.post('/onboarding/complete', protect, completeOnboarding);

// Role-protected routes
router.post('/register', protect, register);

// User management routes with role-based access
router.get('/users', protect, requirePermission('view_users'), getAllUsers);
router.patch('/users/:id/role', protect, validateObjectId(), updateUserRole);
router.put('/users/:id/role', protect, validateObjectId(), updateUserRole);
router.patch('/users/:id', protect, validateObjectId(), requirePermission('update_user'), updateUser);
router.patch('/users/:id/password', protect, validateObjectId(), changeUserPassword);
router.delete('/users/:id', protect, validateObjectId(), requirePermission('delete_user'), deleteUser);
router.post('/users/:userId/force-logout', protect, validateObjectId('userId'), requirePermission('update_user'), forceLogout);
router.delete('/users/:userId/mfa', protect, validateObjectId('userId'), requirePermission('update_user'), resetUserMfa);

// Session management routes
router.get('/users/:userId/sessions', protect, validateObjectId('userId'), selfOrPermission('userId', 'update_user'), getUserSessions);
router.delete('/sessions/:sessionId', protect, validateObjectId('sessionId'), revokeSession);
router.delete('/users/:userId/sessions', protect, validateObjectId('userId'), selfOrPermission('userId', 'update_user'), revokeAllUserSessions);

// Special case: Allow first user registration without authentication
router.post('/initial-setup', authLimiter, register);
router.get('/initial-setup', checkInitialSetup);

export default router;