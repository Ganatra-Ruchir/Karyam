import { Router } from 'express';
import User from '../models/User';
import { protect } from '../middleware/auth.middleware';
import { holdsAllPermissions, isRoot, isSelf, ROOT_ROLE } from '../utils/authorization';
import { logger } from '../utils/logger';
import { refreshUserAccess, revokeUserAccess } from '../utils/accessRevocation';
import { validatePasswordStrength } from '../services/securitySettings';
import {
  checkNewEmail,
  checkStatusChange,
  deactivateAccount,
  guardAdministeredTarget,
  resolveRoleGrant,
} from '../services/userAdministration';

const router = Router();

// Capability permissions used by these endpoints. They are just strings —
// root grants them to whichever roles he wants. There is no hardcoded
// admin/super_admin allowlist anywhere. Names come from the catalog in
// constants/permissions.ts (same ones admin.routes.ts enforces).
const VIEW_USERS = 'view_users';
const CREATE_USERS = 'create_user';
const MANAGE_USERS = 'update_user';
const DELETE_USERS = 'delete_user';

const canSeeDirectory = (user: unknown) =>
  isRoot(user as any) || holdsAllPermissions(user, [VIEW_USERS]) || holdsAllPermissions(user, [MANAGE_USERS]);

// GET /api/users
// Account administrators get the account list. Everyone else gets the people
// picker used by tasks, meetings and messages: live accounts, name and email only.
router.get('/', protect, async (req, res) => {
  try {
    if (canSeeDirectory(req.user)) {
      // Root is a system account — it never appears in listings, even for root itself.
      const filter: any = req.query.includeInactive === 'true'
        ? { role: { $ne: ROOT_ROLE } }
        : { status: { $ne: 'inactive' }, role: { $ne: ROOT_ROLE } };
      const users = await User.find(filter).select('name email role status lastLogin').lean();
      return res.json({ users });
    }

    const users = await User.find({
      status: { $nin: ['inactive', 'rejected'] },
      role: { $nin: [ROOT_ROLE, 'pending'] },
    })
      .select('name email avatarUrl')
      .sort({ name: 1 })
      .lean();
    res.json({ users });
  } catch (error: any) {
    logger.error(`List users error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error retrieving users' });
  }
});

// GET /api/users/:id — your own account, or anyone's with view_users/update_user.
router.get('/:id', protect, async (req, res) => {
  try {
    if (!isSelf(req.user, req.params.id) && !canSeeDirectory(req.user)) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const user = await User.findById(req.params.id)
      .select('name email role roles status lastLogin avatarUrl createdAt updatedAt')
      .populate('roles', 'name')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (user.role === ROOT_ROLE && !isRoot(req.user)) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, user });
  } catch (error: any) {
    logger.error(`Get user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error retrieving user' });
  }
});

// POST /api/users — create a user (root or create_user).
// The account starts with a password the administrator chose, so its holder
// must replace it at first sign-in. An optional role must be an active Role the
// caller could grant; otherwise the account starts with no permissions.
router.post('/', protect, async (req, res) => {
  try {
    if (!isRoot(req.user) && !holdsAllPermissions(req.user, [CREATE_USERS])) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const { name, email, password } = req.body ?? {};
    const requestedRole = req.body?.roleId ?? req.body?.role;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 50) {
      return res.status(400).json({ success: false, message: 'Name must be 1-50 characters' });
    }
    const policyError = await validatePasswordStrength(password);
    if (policyError) return res.status(400).json({ success: false, message: policyError });

    const checked = await checkNewEmail(email);
    if (!('email' in checked)) return res.status(checked.status).json({ success: false, message: checked.message });

    let role = 'custom';
    let roles: unknown[] = [];
    if (requestedRole !== undefined && requestedRole !== '' && requestedRole !== 'custom') {
      const grant = await resolveRoleGrant(req.user, requestedRole);
      if (grant.ok !== true) return res.status(grant.status).json({ success: false, message: grant.message });
      role = grant.role;
      roles = grant.roles;
    }

    const user = await User.create({
      name: name.trim(),
      email: checked.email,
      password,
      role,
      roles,
      mustChangePassword: true,
    });
    res.status(201).json({
      success: true,
      user: { _id: user._id, name: user.name, email: user.email, role: user.role, roles: user.roles },
    });
  } catch (error: any) {
    logger.error(`Create user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error creating user' });
  }
});

// PUT /api/users/:id — update a user.
// Self-edit covers your name only: the email links an account to its
// team-member record, and the avatar is managed through /avatars. Email,
// status and role changes need update_user, follow the target-privilege rule,
// and never apply to yourself.
router.put('/:id', protect, async (req, res) => {
  try {
    const targetUser = await User.findById(req.params.id).select('role status email signupRequestedAt').lean();
    if (!targetUser) return res.status(404).json({ success: false, message: 'User not found' });

    const callerIsSelf = isSelf(req.user, req.params.id);
    const callerCanManage = isRoot(req.user) || holdsAllPermissions(req.user, [MANAGE_USERS]);
    if (!callerIsSelf && !callerCanManage) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    const refusal = await guardAdministeredTarget(req.user, targetUser);
    if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });

    const { name, email, status, role } = req.body ?? {};
    const safeFields: Record<string, unknown> = {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 50) {
        return res.status(400).json({ success: false, message: 'Name must be 1-50 characters' });
      }
      safeFields.name = name.trim();
    }

    if (email !== undefined && String(email).trim().toLowerCase() !== targetUser.email) {
      if (callerIsSelf && !isRoot(req.user)) {
        return res.status(403).json({ success: false, message: 'Ask an administrator to change your email' });
      }
      if (!callerCanManage) {
        return res.status(403).json({ success: false, message: 'Forbidden: update_user required to change email' });
      }
      const checked = await checkNewEmail(email, req.params.id);
      if (!('email' in checked)) return res.status(checked.status).json({ success: false, message: checked.message });
      safeFields.email = checked.email;
    }

    if (status !== undefined && status !== targetUser.status) {
      if (!callerCanManage) {
        return res.status(403).json({ success: false, message: 'Forbidden: update_user required to change status' });
      }
      const statusRefusal = checkStatusChange(req.user, targetUser, status);
      if (statusRefusal) return res.status(statusRefusal.status).json({ success: false, message: statusRefusal.message });
      safeFields.status = status;
    }

    let privilegeChanged = false;
    if (role !== undefined && role !== targetUser.role) {
      if (callerIsSelf) {
        return res.status(403).json({ success: false, message: 'You cannot change your own role' });
      }
      if (!callerCanManage) {
        return res.status(403).json({ success: false, message: 'Forbidden: update_user required to change role' });
      }
      const grant = await resolveRoleGrant(req.user, role);
      if (grant.ok !== true) return res.status(grant.status).json({ success: false, message: grant.message });
      safeFields.role = grant.role;
      safeFields.roles = grant.roles;
      privilegeChanged = true;
    }

    if (Object.keys(safeFields).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    const user = await User.findByIdAndUpdate(req.params.id, { $set: safeFields }, { new: true, runValidators: true })
      .select('name email role status')
      .lean();
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (safeFields.status === 'inactive') {
      await deactivateAccount(req.params.id, 'Your account has been deactivated');
    } else if (safeFields.email) {
      await revokeUserAccess(req.params.id, { reason: 'Your sign-in email was changed. Sign in with the new address.' });
    } else if (privilegeChanged) {
      await refreshUserAccess(req.params.id, { reason: 'role_updated' });
    }

    res.json({ success: true, user });
  } catch (error: any) {
    logger.error(`Update user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error updating user' });
  }
});

// DELETE /api/users/:id — soft-delete (deactivate).
// Allowed for: root, or anyone holding `delete_user`. Cannot self-delete.
router.delete('/:id', protect, async (req, res) => {
  try {
    if (isSelf(req.user, req.params.id)) {
      return res.status(400).json({ success: false, message: 'Cannot delete your own account' });
    }
    if (!isRoot(req.user) && !holdsAllPermissions(req.user, [DELETE_USERS])) {
      return res.status(403).json({ success: false, message: 'Forbidden' });
    }

    const targetUser = await User.findById(req.params.id).select('role').lean();
    if (!targetUser) return res.status(404).json({ success: false, message: 'User not found' });
    // Root is undeletable through this endpoint, even by another root (would be self-lockout risk).
    if (targetUser.role === ROOT_ROLE) {
      return res.status(isRoot(req.user) ? 403 : 404).json({
        success: false,
        message: isRoot(req.user) ? 'The root user cannot be deleted' : 'User not found',
      });
    }
    const refusal = await guardAdministeredTarget(req.user, targetUser);
    if (refusal) return res.status(refusal.status).json({ success: false, message: refusal.message });

    await deactivateAccount(req.params.id, 'Your account has been deactivated');
    res.json({ success: true, message: 'User deactivated successfully' });
  } catch (error: any) {
    logger.error(`Delete user error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error deleting user' });
  }
});

export default router;
