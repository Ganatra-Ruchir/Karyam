import { Request, Response } from 'express';
import User from '../models/User';
import ActivityLog from '../models/ActivityLog';
import AdminSettings, { clearOrgTimeZoneCache } from '../models/AdminSettings';
import { BACKUP_FREQUENCIES, BACKUP_RETENTION_PERIODS } from '../services/backupService';
import { logger } from '../utils/logger';
import {
  SYSTEM_ALERT_WINDOW_DAYS,
  nonRootUsers,
  pendingSignupApprovalsFilter,
  systemAlertsFilter,
} from '../constants/adminStats';
import {
  rootActivityExclusions,
  rootUserIdentifiers,
  canGrantPermissions,
  isRoot,
  isSelf,
} from '../utils/authorization';
import { refreshUserAccess, revokeUserAccess } from '../utils/accessRevocation';
import { validatePasswordStrength } from '../services/securitySettings';
import {
  checkNewEmail,
  checkStatusChange,
  deactivateAccount,
  guardAdministeredTarget,
  resolveRoleGrant,
} from '../services/userAdministration';

/**
 * Fields an admin-user write may set directly. Everything else in the body is
 * dropped; `email`, `status`, `role`, `roles` and `customPermissions` are
 * validated individually below. Passing req.body straight to findByIdAndUpdate
 * once let any holder of `update_user` set their own role to 'root'.
 */
const ADMIN_USER_ALLOWED_FIELDS = ['name'] as const;

const pickAllowed = (body: Record<string, any>, allowed: readonly string[]) => {
  const out: Record<string, any> = {};
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(body, key)) out[key] = body[key];
  }
  return out;
};

// Helper: Log activity only for non-root users (root actions are never logged)
const safeLogActivity = async (req: Request, action: string, resource: string, details: string) => {
  const userRole = (req as any).user?.role;
  if (userRole === 'root' || userRole === 'ROOT') return; // Never log root user activities

  const userId = (req as any).user?._id || (req as any).user?.id;
  try {
    await ActivityLog.create({
      user: userId || 'System',
      action,
      resource,
      status: 'success',
      details,
      ipAddress: req.ip || 'unknown'
    });
  } catch (err) {
    // Swallow — logging should never break the main flow
  }
};

/**
 * The four figures on the Admin Dashboard's tile row.
 *
 * Two of them are counted more narrowly than they used to be — see
 * constants/adminStats.ts, which owns those definitions and explains why.
 */
export const getAdminStats = async (req: Request, res: Response) => {
  try {
    const countFilter = nonRootUsers();

    const totalUsers = await User.countDocuments(countFilter);
    const activeUsers = await User.countDocuments({ ...countFilter, status: 'active' });
    const pendingApprovals = await User.countDocuments(pendingSignupApprovalsFilter());
    const systemAlerts = await ActivityLog.countDocuments(systemAlertsFilter());

    res.json({
      totalUsers,
      activeUsers,
      pendingApprovals,
      systemAlerts,
      systemAlertWindowDays: SYSTEM_ALERT_WINDOW_DAYS
    });
  } catch (error: any) {
    logger.error(`Get admin stats error: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
};

// Get all users for admin
export const getAdminUsers = async (req: Request, res: Response) => {
  try {
    const TeamMember = (await import('../models/TeamMember')).default;

    // Root is a system account — never list it, regardless of who is asking
    const userFilter: any = { role: { $ne: 'root' } };

    // Get all users with their roles
    const users = await User.find(userFilter).select('-password').populate('roles').sort({ createdAt: -1 });

    // Get all team members to check which users have team member records
    const teamMembers = await TeamMember.find().select('userId email firstName lastName teamMemberId').lean();
    const teamMemberMap = new Map();
    teamMembers.forEach(emp => {
      if (emp.userId) {
        teamMemberMap.set(emp.userId.toString(), emp);
      }
      if (emp.email) {
        teamMemberMap.set(emp.email, emp);
      }
    });

    const formattedUsers = users.map(user => {
      const teamMember = teamMemberMap.get(user._id.toString()) || teamMemberMap.get(user.email);
      return {
        _id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        roles: user.roles || [],
        status: user.status || 'active',
        lastLogin: user.lastLogin || user.createdAt,
        hasTeamMemberRecord: !!teamMember,
        teamMemberId: teamMember?.teamMemberId || null,
        teamMemberName: teamMember ? `${teamMember.firstName} ${teamMember.lastName}` : null
      };
    });

    res.json(formattedUsers);
  } catch (error: any) {
    logger.error(`Get admin users error: ${error.message}`);
    res.status(500).json({ error: 'Error retrieving users' });
  }
};

/**
 * Create an account. The administrator chose its password, so the holder must
 * replace it at first sign-in. A role, when given, must be an active Role the
 * caller could grant; without one the account holds no permissions.
 */
export const createAdminUser = async (req: Request, res: Response) => {
  try {
    const { name, email, password } = req.body ?? {};
    const requestedRole = req.body?.roleId ?? req.body?.role;

    if (typeof name !== 'string' || !name.trim() || name.trim().length > 50) {
      return res.status(400).json({ error: 'Name must be 1-50 characters' });
    }
    const policyError = await validatePasswordStrength(password);
    if (policyError) return res.status(400).json({ error: policyError });
    const checked = await checkNewEmail(email);
    if (!('email' in checked)) return res.status(checked.status).json({ error: checked.message });

    let role = 'custom';
    let roles: unknown[] = [];
    if (requestedRole !== undefined && requestedRole !== '' && requestedRole !== 'custom') {
      const grant = await resolveRoleGrant((req as any).user, requestedRole);
      if (grant.ok !== true) return res.status(grant.status).json({ error: grant.message });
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

    // Log activity (skipped for root users)
    await safeLogActivity(req, 'create', 'user', `Created user: ${user.email}`);

    res.status(201).json({
      id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      roles: user.roles,
      status: user.status || 'active',
      lastLogin: user.createdAt
    });
  } catch (error: any) {
    logger.error(`Create admin user error: ${error.message}`);
    res.status(500).json({ error: 'Error creating user' });
  }
};

/**
 * Update an account. Every change to someone else needs the target's
 * permissions to be a subset of the caller's; nobody but root edits their own
 * privilege, status or email; signup requests are decided only in the queue.
 */
export const updateAdminUser = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const caller = (req as any).user;
    const body = req.body ?? {};

    const targetUser = await User.findById(userId);
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }
    const refusal = await guardAdministeredTarget(caller, targetUser);
    if (refusal) return res.status(refusal.status).json({ error: refusal.message });

    const updates: Record<string, any> = pickAllowed(body, ADMIN_USER_ALLOWED_FIELDS);
    if (updates.name !== undefined && (typeof updates.name !== 'string' || !updates.name.trim() || updates.name.trim().length > 50)) {
      return res.status(400).json({ error: 'Name must be 1-50 characters' });
    }
    if (typeof updates.name === 'string') updates.name = updates.name.trim();
    let privilegeChanged = false;

    // No self-elevation: nobody but root edits their own privilege level.
    const editingSelf = isSelf(caller, userId);

    if (body.email !== undefined && String(body.email).trim().toLowerCase() !== targetUser.email) {
      if (editingSelf && !isRoot(caller)) {
        return res.status(403).json({ error: 'Ask another administrator to change your email' });
      }
      const checked = await checkNewEmail(body.email, userId);
      if (!('email' in checked)) return res.status(checked.status).json({ error: checked.message });
      updates.email = checked.email;
    }

    if (body.status !== undefined && body.status !== targetUser.status) {
      const statusRefusal = checkStatusChange(caller, targetUser, body.status);
      if (statusRefusal) return res.status(statusRefusal.status).json({ error: statusRefusal.message });
      updates.status = body.status;
    }

    if (body.role !== undefined && body.role !== targetUser.role) {
      if (editingSelf) {
        return res.status(403).json({ error: 'You cannot change your own role' });
      }
      const grant = await resolveRoleGrant(caller, body.role);
      if (grant.ok !== true) return res.status(grant.status).json({ error: grant.message });
      updates.role = grant.role;
      if (body.roles === undefined) updates.roles = grant.roles;
      privilegeChanged = true;
    }

    if (body.customPermissions !== undefined) {
      if (editingSelf) {
        return res.status(403).json({ error: 'You cannot change your own permissions' });
      }
      const requested: string[] = Array.isArray(body.customPermissions)
        ? body.customPermissions.filter((p: unknown) => typeof p === 'string')
        : [];
      const verdict = canGrantPermissions(caller, requested);
      if (verdict.ok !== true) {
        return res.status(403).json({ error: verdict.reason });
      }
      updates.customPermissions = Array.from(new Set(requested));
      privilegeChanged = true;
    }

    // Role documents carry permission bundles, so assigning one is a grant and
    // gets the same superset treatment as a bare role string.
    if (body.roles !== undefined) {
      if (editingSelf) {
        return res.status(403).json({ error: 'You cannot change your own roles' });
      }
      const roleIds: string[] = Array.isArray(body.roles) ? body.roles.map(String) : [];
      const { Role } = await import('../models/Role');
      const roleDocs = await Role.find({ _id: { $in: roleIds }, isActive: true }).lean();
      if (roleDocs.length !== new Set(roleIds).size) {
        return res.status(400).json({ error: 'One or more roles do not exist or are inactive' });
      }
      for (const roleDoc of roleDocs) {
        const verdict = canGrantPermissions(caller, (roleDoc as any).permissions || []);
        if (verdict.ok !== true) {
          return res.status(403).json({ error: verdict.reason });
        }
      }
      updates.roles = Array.from(new Set(roleIds));
      privilegeChanged = true;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No editable fields provided' });
    }

    const user = await User.findByIdAndUpdate(userId, { $set: updates }, { new: true, runValidators: true }).populate('roles').select('-password');
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Access changes take effect now, not when the 600s auth cache expires.
    if (updates.status === 'inactive') {
      await deactivateAccount(userId, 'Your account has been deactivated');
    } else if (updates.email) {
      await revokeUserAccess(userId, { reason: 'Your sign-in email was changed. Sign in with the new address.' });
    } else if (privilegeChanged) {
      await refreshUserAccess(userId, { reason: 'permissions_updated' });
    }

    // Log activity (skipped for root users)
    await safeLogActivity(req, 'update', 'user', `Updated user: ${user.email}`);

    res.json({
      _id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      roles: user.roles || [],
      status: user.status || 'active',
      lastLogin: user.lastLogin || user.createdAt
    });
  } catch (error: any) {
    logger.error(`Update admin user error: ${error.message}`);
    res.status(500).json({ error: 'Error updating user' });
  }
};

/**
 * Deactivate an account. A soft delete: the record and its team-member link
 * stay (payslips, attendance and audit history refer to it); access ends now.
 */
export const deleteAdminUser = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    if (isSelf(req.user, userId)) {
      return res.status(400).json({ error: 'You cannot delete your own account' });
    }

    const targetUser = await User.findById(userId).select('role email').lean();
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (targetUser.role === 'root') {
      return isRoot(req.user)
        ? res.status(403).json({ error: 'The root user cannot be deleted' })
        : res.status(404).json({ error: 'User not found' });
    }
    const refusal = await guardAdministeredTarget(req.user, targetUser);
    if (refusal) return res.status(refusal.status).json({ error: refusal.message });

    await deactivateAccount(userId, 'Your account has been deactivated');

    // Log activity (skipped for root users)
    await safeLogActivity(req, 'delete', 'user', `Deactivated user: ${targetUser.email}`);

    res.json({ message: 'User deactivated successfully' });
  } catch (error: any) {
    logger.error(`Delete admin user error: ${error.message}`);
    res.status(500).json({ error: 'Error deleting user' });
  }
};

// Get activity logs — gated by `view_activity_logs` permission at the route level.
// Root entries are excluded for everyone, including root itself.
export const getActivityLogs = async (req: Request, res: Response) => {
  try {
    const { action, status, limit = 100, page = 1 } = req.query;
    const pageNum = Math.max(1, parseInt(page as string));
    const limitNum = Math.min(500, Math.max(1, parseInt(limit as string)));
    const skip = (pageNum - 1) * limitNum;

    const filter: any = {};
    if (action && action !== 'all') filter.action = action;
    if (status && status !== 'all') filter.status = status;

    // Root activity is never visible — to anyone
    const exclusions = rootActivityExclusions(await rootUserIdentifiers());
    if (exclusions.length > 0) filter.$and = exclusions;

    const [logs, totalCount] = await Promise.all([
      ActivityLog.find(filter)
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(limitNum)
        .populate('user', 'name email role'),
      ActivityLog.countDocuments(filter)
    ]);

    const formattedLogs = logs
      .filter(log => {
        const logUser = log.user as any;
        return !(logUser && typeof logUser === 'object' && (logUser.role === 'root' || logUser.role === 'ROOT'));
      })
      .map(log => ({
      id: log._id.toString(),
      timestamp: log.timestamp.toISOString(),
      user: log.user,
      action: log.action,
      resource: log.resource,
      status: log.status,
      details: log.details,
      ipAddress: log.ipAddress
    }));

    res.json({
      success: true,
      data: formattedLogs,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total: totalCount,
        totalPages: Math.ceil(totalCount / limitNum)
      }
    });
  } catch (error: any) {
    logger.error(`Get activity logs error: ${error.message}`);
    res.status(500).json({ 
      success: false,
      message: 'Failed to fetch activity logs',
      error: error.message 
    });
  }
};

const generalSettingsView = (general: Record<string, any> | undefined) => ({
  companyName: general?.companyName ?? '',
  supportEmail: general?.supportEmail ?? '',
  timezone: general?.timezone ?? 'UTC',
});

const isIanaTimeZone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const SUPPORT_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Get admin settings. Only settings the server applies are returned; security
// values come back normalised, with the bounds the server enforces.
export const getAdminSettings = async (req: Request, res: Response) => {
  try {
    let settings = await AdminSettings.findOne();

    if (!settings) {
      settings = await AdminSettings.create({});
    }

    const { normaliseSecurityPolicy, securitySettingsForAdmin } = await import('../services/securitySettings');
    const { notifications: _retired, ...rest } = settings.toObject() as Record<string, any>;
    res.json({
      ...rest,
      general: generalSettingsView(rest.general),
      security: securitySettingsForAdmin(normaliseSecurityPolicy(rest.security)),
    });
  } catch (error: any) {
    logger.error(`Get admin settings error: ${error.message}`);
    res.status(500).json({ error: 'Could not load settings' });
  }
};

// Update general settings. Fields are allowlisted and validated; anything else
// in the body (including retired fields older screens still send) is ignored.
export const updateGeneralSettings = async (req: Request, res: Response) => {
  try {
    const { companyName, supportEmail, timezone } = req.body ?? {};
    const set: Record<string, unknown> = {};

    if (companyName !== undefined) {
      if (typeof companyName !== 'string' || !companyName.trim() || companyName.trim().length > 100) {
        return res.status(400).json({ error: 'Company name is required (up to 100 characters)', message: 'Company name is required (up to 100 characters)' });
      }
      set['general.companyName'] = companyName.trim();
    }
    if (supportEmail !== undefined) {
      if (typeof supportEmail !== 'string' || (supportEmail.trim() && !SUPPORT_EMAIL.test(supportEmail.trim()))) {
        return res.status(400).json({ error: 'Support email must be a valid address', message: 'Support email must be a valid address' });
      }
      set['general.supportEmail'] = supportEmail.trim().toLowerCase();
    }
    if (timezone !== undefined) {
      if (typeof timezone !== 'string' || !isIanaTimeZone(timezone)) {
        return res.status(400).json({ error: 'Unknown time zone', message: 'Unknown time zone' });
      }
      set['general.timezone'] = timezone;
    }
    if (Object.keys(set).length === 0) {
      return res.status(400).json({ error: 'No general settings provided', message: 'No general settings provided' });
    }

    const settings = await AdminSettings.findOneAndUpdate(
      {},
      { $set: set },
      { new: true, upsert: true, runValidators: true }
    );

    // general.timezone is what every attendance decision is measured in, and it
    // is cached — drop the cache so the change takes effect on the next check-in
    // rather than up to a minute later.
    clearOrgTimeZoneCache();

    await safeLogActivity(req, 'update', 'settings', 'Updated general settings');

    res.json(generalSettingsView(settings?.general));
  } catch (error: any) {
    logger.error(`Update general settings error: ${error.message}`);
    res.status(500).json({ error: 'Could not save general settings' });
  }
};

// Update security settings. Validated and written field by field; the policy
// cache is dropped so logins and requests enforce the change immediately.
export const updateSecuritySettings = async (req: Request, res: Response) => {
  try {
    const {
      parseSecuritySettingsUpdate,
      clearSecuritySettingsCache,
      getSecurityPolicy,
      securitySettingsForAdmin,
    } = await import('../services/securitySettings');

    const parsed = parseSecuritySettingsUpdate(req.body ?? {});
    if (parsed.ok !== true) {
      return res.status(400).json({ error: parsed.message, message: parsed.message });
    }

    await AdminSettings.findOneAndUpdate({}, { $set: parsed.set }, { upsert: true });
    clearSecuritySettingsCache();

    await safeLogActivity(req, 'update', 'settings', 'Updated security settings');

    res.json(securitySettingsForAdmin(await getSecurityPolicy()));
  } catch (error: any) {
    logger.error(`Update security settings error: ${error.message}`);
    res.status(500).json({ error: 'Could not save security settings' });
  }
};

// The notification toggles were never acted on by anything, so they were
// removed rather than left to look like working switches.
export const updateNotificationSettings = async (_req: Request, res: Response) => {
  res.status(410).json({
    error: 'Notification settings have been retired',
    message: 'Notification settings have been retired: they were not applied anywhere.',
  });
};

// Update backup settings. Only the schedule is writable here: the run state
// (lastBackupDate, status, lock) is written by services/backupService alone.
export const updateBackupSettings = async (req: Request, res: Response) => {
  try {
    const { autoBackup, backupFrequency, retentionPeriod } = req.body ?? {};
    const updates: Record<string, unknown> = {};

    if (autoBackup !== undefined) {
      if (typeof autoBackup !== 'boolean') {
        return res.status(400).json({ error: 'autoBackup must be true or false' });
      }
      updates['backup.autoBackup'] = autoBackup;
    }
    if (backupFrequency !== undefined) {
      if (!(BACKUP_FREQUENCIES as readonly string[]).includes(backupFrequency)) {
        return res.status(400).json({ error: `backupFrequency must be one of: ${BACKUP_FREQUENCIES.join(', ')}` });
      }
      updates['backup.backupFrequency'] = backupFrequency;
    }
    if (retentionPeriod !== undefined) {
      if (!(BACKUP_RETENTION_PERIODS as readonly string[]).includes(retentionPeriod)) {
        return res.status(400).json({ error: `retentionPeriod must be one of: ${BACKUP_RETENTION_PERIODS.join(', ')}` });
      }
      updates['backup.retentionPeriod'] = retentionPeriod;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: 'No backup settings provided' });
    }

    const settings = await AdminSettings.findOneAndUpdate(
      {},
      { $set: updates },
      { new: true, upsert: true }
    );

    await safeLogActivity(req, 'update', 'settings', 'Updated backup settings');

    res.json({
      autoBackup: settings?.backup?.autoBackup === true,
      backupFrequency: settings?.backup?.backupFrequency,
      retentionPeriod: settings?.backup?.retentionPeriod,
    });
  } catch (error: any) {
    logger.error(`Update backup settings error: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
};

// Attendance settings validation
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const REVIEW_DAY_TYPES = ['full_day', 'half_day', 'absent'];

const toMinutesSinceMidnight = (time: string): number => {
  const [hours, minutes] = time.split(':');
  return parseInt(hours, 10) * 60 + parseInt(minutes, 10);
};

const isWorkHours = (value: any): boolean => Number.isFinite(value) && value > 0 && value <= 24;

// Update attendance settings
export const updateAttendanceSettings = async (req: Request, res: Response) => {
  try {
    const {
      checkInOpensAt,
      checkInClosesAt,
      minWorkHours,
      maxWorkHours,
      earlyCheckInRequiresReview,
      lateCheckInRequiresReview,
      reviewDayTypeOptions
    } = req.body;

    if (typeof checkInOpensAt !== 'string' || !TIME_OF_DAY_PATTERN.test(checkInOpensAt)) {
      return res.status(400).json({ error: 'checkInOpensAt must be a 24-hour time in HH:mm format' });
    }

    if (typeof checkInClosesAt !== 'string' || !TIME_OF_DAY_PATTERN.test(checkInClosesAt)) {
      return res.status(400).json({ error: 'checkInClosesAt must be a 24-hour time in HH:mm format' });
    }

    if (toMinutesSinceMidnight(checkInOpensAt) >= toMinutesSinceMidnight(checkInClosesAt)) {
      return res.status(400).json({ error: 'Check-in window must open before it closes' });
    }

    if (!isWorkHours(minWorkHours)) {
      return res.status(400).json({ error: 'minWorkHours must be a number greater than 0 and at most 24' });
    }

    if (!isWorkHours(maxWorkHours)) {
      return res.status(400).json({ error: 'maxWorkHours must be a number greater than 0 and at most 24' });
    }

    if (minWorkHours > maxWorkHours) {
      return res.status(400).json({ error: 'Minimum work hours cannot exceed maximum work hours' });
    }

    if (earlyCheckInRequiresReview !== undefined && typeof earlyCheckInRequiresReview !== 'boolean') {
      return res.status(400).json({ error: 'earlyCheckInRequiresReview must be a boolean' });
    }

    if (lateCheckInRequiresReview !== undefined && typeof lateCheckInRequiresReview !== 'boolean') {
      return res.status(400).json({ error: 'lateCheckInRequiresReview must be a boolean' });
    }

    let dayTypeOptions = [...REVIEW_DAY_TYPES];
    if (reviewDayTypeOptions !== undefined) {
      const isValidOptionList =
        Array.isArray(reviewDayTypeOptions) &&
        reviewDayTypeOptions.length > 0 &&
        reviewDayTypeOptions.every(
          (option: unknown) => typeof option === 'string' && REVIEW_DAY_TYPES.includes(option)
        );

      if (!isValidOptionList) {
        return res.status(400).json({
          error: `reviewDayTypeOptions must be a non-empty array containing only: ${REVIEW_DAY_TYPES.join(', ')}`
        });
      }

      dayTypeOptions = Array.from(new Set(reviewDayTypeOptions as string[]));
    }

    const settings = await AdminSettings.findOneAndUpdate(
      {},
      {
        $set: {
          attendance: {
            checkInOpensAt,
            checkInClosesAt,
            minWorkHours,
            maxWorkHours,
            earlyCheckInRequiresReview: earlyCheckInRequiresReview ?? true,
            lateCheckInRequiresReview: lateCheckInRequiresReview ?? true,
            reviewDayTypeOptions: dayTypeOptions
          }
        }
      },
      { new: true, upsert: true }
    );

    await safeLogActivity(req, 'update', 'settings', 'Updated attendance settings');

    res.json(settings?.attendance);
  } catch (error: any) {
    logger.error(`Update attendance settings error: ${error.message}`);
    res.status(500).json({ error: error.message });
  }
};