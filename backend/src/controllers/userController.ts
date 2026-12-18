import { Request, Response } from 'express';
import User, { isAwaitingApproval } from '../models/User';
import { logger } from '../utils/logger';
import { refreshUserAccess, revokeUserAccess } from '../utils/accessRevocation';
import { holdsAllPermissions, isRoot, isSelf, ROOT_ROLE } from '../utils/authorization';
import { validatePasswordStrength } from '../services/securitySettings';
import {
  accountLockMessage,
  clearFailedPasswordAttempts,
  getAccountLock,
  recordFailedPasswordAttempt,
} from '../services/loginLockout';
import {
  checkNewEmail,
  deactivateAccount,
  guardAdministeredTarget,
  resolveRoleGrant,
} from '../services/userAdministration';

// Get all users (admin access)
export const getAllUsers = async (req: Request, res: Response) => {
  try {
    const { includeInactive } = req.query;
    const filter: any = includeInactive === 'true' ? {} : { status: { $ne: 'inactive' } };

    // Root is a system account — never list it, regardless of who is asking
    filter.role = { $ne: 'root' };

    const users = await User.find(filter).select('-password').populate('roles', 'name').lean();

    res.status(200).json({
      success: true,
      count: users.length,
      users
    });
  } catch (error: any) {
    logger.error(`Get all users error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error retrieving users' });
  }
};

// Get user by ID
export const getUserById = async (req: Request, res: Response) => {
  try {
    const user = await User.findById(req.params.id).select('-password').populate('roles', 'name');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Hide root user from non-root users
    if (user.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    res.status(200).json({
      success: true,
      user
    });
  } catch (error: any) {
    logger.error(`Get user by ID error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error retrieving user' });
  }
};

/**
 * Give a user a role.
 *
 *   - You cannot change your own role, and only root may act on root.
 *   - The role must be an active Role document (by id or name) whose every
 *     permission the caller holds; bare labels such as "admin" grant nothing
 *     and are refused. Only root assigns `root`.
 *   - The target's current permissions must be a subset of the caller's.
 */
export const updateUserRole = async (req: Request, res: Response) => {
  try {
    const userId = req.params.id;

    if (isSelf(req.user, userId)) {
      return res.status(403).json({ success: false, message: 'You cannot change your own role' });
    }
    if (!isRoot(req.user) && !holdsAllPermissions(req.user, ['update_user'])) {
      return res.status(403).json({ success: false, message: 'Forbidden: update_user required' });
    }

    const targetUser = await User.findById(userId).select('role status signupRequestedAt').lean();
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const refusal = await guardAdministeredTarget(req.user, targetUser);
    if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });
    if (isAwaitingApproval(targetUser)) {
      return res.status(409).json({ success: false, message: 'This account is awaiting signup approval. Approve it from the signup queue.' });
    }

    const grant = await resolveRoleGrant(req.user, req.body?.roleId ?? req.body?.role);
    if (grant.ok !== true) return res.status(grant.status).json({ success: false, message: grant.message });

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      { role: grant.role, roles: grant.roles },
      { new: true, runValidators: true }
    ).select('-password').populate('roles', 'name');

    if (!updatedUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    logger.info(`Updated role for user ${updatedUser._id} by ${req.user?._id}`);

    // Cached permissions, HTTP checks and socket rooms follow the new role now.
    await refreshUserAccess(userId, { reason: 'role_updated' });

    res.status(200).json({
      success: true,
      message: 'User role updated successfully',
      user: updatedUser
    });
  } catch (error: any) {
    logger.error(`Update user role error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error updating user role' });
  }
};

/**
 * Update another user's name or email (route requires update_user).
 * An email change is checked against the official domains and is never
 * self-service: the address is what links an account to its team-member record.
 */
export const updateUser = async (req: Request, res: Response) => {
  try {
    const userId = req.params.id;
    const { name, email } = req.body ?? {};

    const targetUser = await User.findById(userId).select('role email').lean();
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const refusal = await guardAdministeredTarget(req.user, targetUser);
    if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });

    const updates: Record<string, string> = {};
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 50) {
        return res.status(400).json({ success: false, message: 'Name must be 1-50 characters' });
      }
      updates.name = name.trim();
    }
    if (email !== undefined && String(email).trim().toLowerCase() !== targetUser.email) {
      if (isSelf(req.user, userId) && !isRoot(req.user)) {
        return res.status(403).json({ success: false, message: 'Ask another administrator to change your email' });
      }
      const checked = await checkNewEmail(email, userId);
      if (!('email' in checked)) return res.status(checked.status).json({ success: false, message: checked.message });
      updates.email = checked.email;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    const updatedUser = await User.findByIdAndUpdate(userId, { $set: updates }, { new: true, runValidators: true })
      .select('-password');
    if (!updatedUser) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (updates.email) await revokeUserAccess(userId, { reason: 'Your sign-in email was changed. Sign in with the new address.' });

    logger.info(`Updated user ${updatedUser._id} by ${req.user?._id}`);

    res.status(200).json({
      success: true,
      message: 'User updated successfully',
      user: updatedUser
    });
  } catch (error: any) {
    logger.error(`Update user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error updating user' });
  }
};

/**
 * Change a password.
 *   - Self-change requires the current password; it also completes the
 *     first-login step for an HR-provisioned account.
 *   - Resetting someone else's needs `change_user_passwords` (or root), only
 *     works on accounts whose permissions the caller already holds, and makes
 *     the holder choose a new password at next sign-in.
 *   - Either way every session of the account ends.
 */
export const changeUserPassword = async (req: Request, res: Response) => {
  try {
    const { password, currentPassword } = req.body ?? {};
    const userId = req.params.id;

    const requesterId = (req.user as any)?._id?.toString();
    if (!requesterId) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }
    const policyError = await validatePasswordStrength(password);
    if (policyError) return res.status(400).json({ success: false, message: policyError });

    const selfChange = isSelf(req.user, userId);
    if (!selfChange && !isRoot(req.user) && !holdsAllPermissions(req.user, ['change_user_passwords'])) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    // Need +password for self-change comparison.
    const user = await User.findById(userId).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (user.role === ROOT_ROLE && !isRoot(req.user)) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (selfChange) {
      if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
        return res.status(400).json({ success: false, message: 'currentPassword is required' });
      }
      // Wrong current passwords count against the same per-account limit as sign-in.
      const lock = await getAccountLock(user._id);
      if (lock.locked) return res.status(429).json({ success: false, code: 'ACCOUNT_LOCKED', message: accountLockMessage(lock) });
      const ok = await user.comparePassword(currentPassword);
      if (!ok) {
        const after = await recordFailedPasswordAttempt(user._id);
        return res.status(after.locked ? 429 : 401).json({
          success: false,
          ...(after.locked ? { code: 'ACCOUNT_LOCKED' } : {}),
          message: after.locked ? accountLockMessage(after) : 'Current password is incorrect',
        });
      }
      await clearFailedPasswordAttempts(user._id);
      if (await user.comparePassword(password)) {
        return res.status(400).json({ success: false, message: 'Choose a password different from your current one' });
      }
    } else {
      const refusal = await guardAdministeredTarget(req.user, user);
      if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });
    }

    user.password = password;
    // An administrator's reset hands out a password someone else knows.
    user.mustChangePassword = !selfChange;
    // An HR-provisioned account is 'pending' until its holder sets their own
    // password. A self-service signup stays pending: that is the approval gate.
    if (selfChange && user.status === 'pending' && !isAwaitingApproval(user)) {
      user.status = 'active';
    }
    await user.save();

    await revokeUserAccess(user._id, {
      reason: selfChange
        ? 'Your password was changed. Sign in again with the new password.'
        : 'Your password was reset by an administrator. Sign in with the new password.',
    });

    logger.info(`Changed password for user ${user._id} (${selfChange ? 'self' : `by ${requesterId}`})`);

    res.status(200).json({ success: true, message: 'Password changed successfully' });
  } catch (error: any) {
    logger.error(`Change password error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error changing password' });
  }
};

// Delete user (soft delete). Route requires delete_user.
export const deleteUser = async (req: Request, res: Response) => {
  try {
    const userId = req.params.id;
    if (isSelf(req.user, userId)) {
      return res.status(400).json({ success: false, message: 'You cannot delete your own account' });
    }

    const user = await User.findById(userId).select('role').lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (user.role === ROOT_ROLE) {
      return res.status(isRoot(req.user) ? 403 : 404).json({
        success: false,
        message: isRoot(req.user) ? 'The root user cannot be deleted' : 'User not found',
      });
    }
    const refusal = await guardAdministeredTarget(req.user, user);
    if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });

    await deactivateAccount(userId, 'Your account has been deactivated');

    logger.info(`Deactivated user account ${userId} by ${req.user?._id}`);

    res.status(200).json({
      success: true,
      message: 'User account deactivated successfully'
    });
  } catch (error: any) {
    logger.error(`Delete user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error deleting user' });
  }
};
