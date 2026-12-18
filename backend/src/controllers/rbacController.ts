import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Role } from '../models/Role';
import { Permission } from '../models/Permission';
import User from '../models/User';
import { ALL_PERMISSIONS, PermissionName, isCatalogPermission } from '../constants/permissions';
import { logger } from '../utils/logger';
import { findRoleTemplate, ROLE_TEMPLATES } from '../constants/roleTemplates';
import { refreshUserAccess } from '../utils/accessRevocation';
import {
  isRoot,
  holdsAllPermissions,
  canGrantPermissions,
  isReservedRoleName,
  canonicalRoleName,
  refuseSuperiorTarget,
} from '../utils/authorization';

// `req.user` already carries the caller's effective permission set (resolved
// and cached by `protect`), so this never needs a database round-trip.
const hasPermission = (req: Request, permission: PermissionName): boolean =>
  holdsAllPermissions(req.user, [permission]);

/** Tell every holder of a role that their effective permissions changed. */
const refreshRoleHolders = async (roleId: string, reason: string): Promise<void> => {
  try {
    const holders = await User.find({ roles: roleId }).select('_id').lean();
    await Promise.all(holders.map((h) => refreshUserAccess(h._id, { reason, roleId })));
  } catch (e: any) {
    logger.warn(`Role ${roleId}: access refresh for holders failed: ${e?.message || e}`);
  }
};

/** Same name as an existing role once case, spaces and separators are ignored. */
const findRoleByCanonicalName = async (name: string, excludeId?: string) => {
  const canonical = canonicalRoleName(name);
  const roles = await Role.find(excludeId ? { _id: { $ne: excludeId } } : {}).select('name').lean();
  return roles.find((r) => canonicalRoleName(r.name) === canonical) ?? null;
};

const unknownPermissions = (permissions: unknown[]): string[] =>
  permissions.filter((p) => typeof p !== 'string' || !isCatalogPermission(p)).map(String);

// Roles Management - ROOT or users with manage_roles permission
export const getRoles = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const roles = await Role.find().sort({ createdAt: -1 });
    res.json(roles);
  } catch (error) {
    logger.error('Error fetching roles:', error);
    res.status(500).json({ message: 'Error fetching roles' });
  }
};

/**
 * Roles the caller may hand out: active roles whose every permission the
 * caller already holds (root: all of them). Serves the signup-approval and
 * user-management pickers, whose users approve or assign without necessarily
 * being allowed to manage roles.
 */
export const getAssignableRoles = async (req: Request, res: Response) => {
  try {
    const allowed: PermissionName[] = ['manage_roles', 'approve_signups', 'create_user', 'update_user'];
    if (!isRoot(req.user) && !allowed.some((p) => hasPermission(req, p))) {
      return res.status(403).json({ success: false, message: 'Insufficient permissions' });
    }
    const roles = await Role.find({ isActive: true })
      .select('name description permissions')
      .sort({ name: 1 })
      .lean();
    const assignable = roles
      .filter((role) => canGrantPermissions(req.user, role.permissions || []).ok === true)
      .map((role) => ({
        _id: String(role._id),
        name: role.name,
        description: role.description,
        permissionCount: (role.permissions || []).length,
      }));
    res.json({ success: true, data: assignable });
  } catch (error: any) {
    logger.error(`Error listing assignable roles: ${error.message}`);
    res.status(500).json({ success: false, message: 'Error listing assignable roles' });
  }
};

export const getRoleById = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { roleId } = req.params;
    const role = await Role.findById(roleId);

    if (!role) {
      return res.status(404).json({ message: 'Role not found' });
    }

    res.json(role);
  } catch (error) {
    logger.error('Error fetching role details:', error);
    res.status(500).json({ message: 'Error fetching role details' });
  }
};

export const createRole = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { name, description, permissions } = req.body;

    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ message: 'Role name is required' });
    }
    if (isReservedRoleName(name)) {
      return res.status(400).json({ message: `"${name}" is a reserved system role name` });
    }
    if (!Array.isArray(permissions)) {
      return res.status(400).json({ message: 'permissions must be an array' });
    }
    const unknown = unknownPermissions(permissions);
    if (unknown.length > 0) {
      return res.status(400).json({ message: `Unknown permissions: ${unknown.join(', ')}` });
    }

    // Superset rule: a non-root creator cannot mint a role that contains
    // permissions they do not themselves hold.
    const grantDecision = canGrantPermissions(req.user, permissions);
    if (grantDecision.ok !== true) {
      return res.status(403).json({ message: grantDecision.reason });
    }

    if (await findRoleByCanonicalName(name)) {
      return res.status(400).json({ message: 'A role with this name already exists' });
    }

    const role = new Role({
      name: name.trim(),
      description: typeof description === 'string' ? description : undefined,
      permissions: Array.from(new Set(permissions)),
    });
    await role.save();

    logger.info(`Role created: ${role.name}`);
    res.status(201).json(role);
  } catch (error: any) {
    logger.error(`Error creating role: ${error.message}`);
    res.status(500).json({ message: 'Error creating role' });
  }
};


/**
 * The standard role bundles an organisation can start from.
 *
 * Listed with the permissions they carry and which already exist as roles, so
 * the Access Control screen can show what applying one would do before it is
 * applied.
 */
export const getRoleTemplates = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const existing = await Role.find({ name: { $in: ROLE_TEMPLATES.map(t => t.name) } })
      .select('name')
      .lean();
    const existingNames = new Set(existing.map(r => r.name));

    res.json({
      success: true,
      data: ROLE_TEMPLATES.map(template => ({
        ...template,
        // Applying a template that already exists would collide on the unique
        // name, so the screen needs to know before offering the button.
        alreadyExists: existingNames.has(template.name),
      })),
    });
  } catch (error: any) {
    logger.error(`Error listing role templates: ${error.message}`);
    res.status(500).json({ message: 'Error listing role templates' });
  }
};

/**
 * Create a real Role document from a template.
 *
 * The result is an ordinary role: editable, deletable, and in no way special
 * afterwards. The template is a starting point, not a contract — an
 * organisation's idea of what Finance does is theirs to adjust.
 *
 * The superset rule still applies. A non-root caller cannot mint a role
 * carrying permissions they do not hold themselves, template or not; that is
 * the whole point of the rule and a template must not be a way around it.
 */
export const applyRoleTemplate = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const template = findRoleTemplate(String(req.body?.template ?? ''));
    if (!template) {
      return res.status(400).json({
        message: `Unknown template. Available: ${ROLE_TEMPLATES.map(t => t.name).join(', ')}`,
      });
    }

    const grantDecision = canGrantPermissions(req.user, template.permissions);
    if (grantDecision.ok !== true) {
      return res.status(403).json({ message: grantDecision.reason });
    }

    const existing = await Role.findOne({ name: template.name });
    if (existing) {
      return res.status(400).json({ message: `A role named "${template.name}" already exists` });
    }

    const role = await Role.create({
      name: template.name,
      description: template.description,
      permissions: template.permissions,
    });

    logger.info(`Role created from template: ${role.name}`);
    res.status(201).json({ success: true, data: role });
  } catch (error: any) {
    logger.error(`Error applying role template: ${error.message}`);
    res.status(500).json({ message: 'Error applying role template' });
  }
};

export const updateRole = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { roleId } = req.params;
    const { name, description, permissions, isActive } = req.body;

    if (typeof name === 'string' && isReservedRoleName(name)) {
      return res.status(400).json({ message: `"${name}" is a reserved system role name` });
    }
    if (typeof name === 'string' && (await findRoleByCanonicalName(name, roleId))) {
      return res.status(400).json({ message: 'A role with this name already exists' });
    }
    if (Array.isArray(permissions)) {
      const unknown = unknownPermissions(permissions);
      if (unknown.length > 0) {
        return res.status(400).json({ message: `Unknown permissions: ${unknown.join(', ')}` });
      }
    }
    if (isActive !== undefined && typeof isActive !== 'boolean') {
      return res.status(400).json({ message: 'isActive must be a boolean' });
    }

    // Self-edit ban: a non-root caller cannot edit a Role they currently hold —
    // that would let them grant themselves new permissions.
    if (!isRoot(req.user)) {
      const currentUserId = req.user?.id || req.user?._id;
      const currentUser = await User.findById(currentUserId).populate('roles');

      if (currentUser && currentUser.roles) {
        const userRoleIds = (currentUser.roles as any[]).map((role: any) => role._id.toString());
        if (userRoleIds.includes(roleId)) {
          return res.status(403).json({ message: "You cannot modify your own role's permissions" });
        }
      }
    }

    // Superset rule (CLAUDE.md §2): a non-root caller cannot inject permissions
    // into a role that they do not themselves hold. Without this check, a user
    // with manage_roles can transitively grant arbitrary perms to anyone holding
    // the edited role on next login.
    if (Array.isArray(permissions)) {
      const grantDecision = canGrantPermissions(req.user, permissions);
      if (grantDecision.ok !== true) {
        return res.status(403).json({ message: grantDecision.reason });
      }
    }

    // Reactivating a role re-grants its permissions to all holders — apply the
    // superset rule against the role's *current* (or new) permission list.
    if (isActive === true) {
      const targetRole = await Role.findById(roleId).lean();
      if (!targetRole) {
        return res.status(404).json({ message: 'Role not found' });
      }
      const permsToCheck = Array.isArray(permissions) ? permissions : (targetRole.permissions || []);
      const activateDecision = canGrantPermissions(req.user, permsToCheck);
      if (activateDecision.ok !== true) {
        return res.status(403).json({ message: activateDecision.reason });
      }
    }

    const updateData: Record<string, unknown> = {};
    if (typeof name === 'string' && name.trim()) updateData.name = name.trim();
    if (typeof description === 'string') updateData.description = description;
    if (Array.isArray(permissions)) updateData.permissions = Array.from(new Set(permissions));
    if (isActive !== undefined) updateData.isActive = isActive;

    const role = await Role.findByIdAndUpdate(roleId, updateData, { new: true, runValidators: true });

    if (!role) {
      return res.status(404).json({ message: 'Role not found' });
    }

    // Effective permissions for every holder just changed: the cached sets,
    // HTTP checks and socket permission rooms all move to the new set now.
    await refreshRoleHolders(roleId, 'role_updated');

    logger.info(`Role updated: ${role.name}`);
    res.json(role);
  } catch (error: any) {
    logger.error(`Error updating role: ${error.message}`);
    res.status(500).json({ message: 'Error updating role' });
  }
};

/**
 * Delete a role nobody holds. A role still assigned to anyone is refused — the
 * caller deactivates it instead (toggle-status), which keeps the assignment
 * history readable. Deleting frees the name for reuse.
 */
export const deleteRole = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { roleId } = req.params;

    const assignedUserCount = await User.countDocuments({ roles: roleId });
    if (assignedUserCount > 0) {
      return res.status(400).json({
        message: 'Cannot delete a role that is assigned to users. Unassign it or deactivate it instead.',
        assignedUserCount,
      });
    }

    const role = await Role.findByIdAndDelete(roleId);
    if (!role) {
      return res.status(404).json({ message: 'Role not found' });
    }
    logger.info(`Role deleted: ${role.name}`);
    res.json({ message: 'Role deleted successfully' });
  } catch (error: any) {
    logger.error(`Error deleting role: ${error.message}`);
    res.status(500).json({ message: 'Error deleting role' });
  }
};

export const toggleRoleStatus = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { roleId } = req.params;

    const role = await Role.findById(roleId);
    if (!role) {
      return res.status(404).json({ message: 'Role not found' });
    }

    // Self-edit ban: a non-root caller cannot toggle a role they currently
    // hold — deactivating it would drop their own perms mid-session in a
    // confusing way, and reactivating their own role is meaningless.
    if (!isRoot(req.user)) {
      const currentUserId = req.user?.id || req.user?._id;
      const currentUser = await User.findById(currentUserId).populate('roles');
      if (currentUser && currentUser.roles) {
        const userRoleIds = (currentUser.roles as any[]).map((r: any) => r._id.toString());
        if (userRoleIds.includes(roleId)) {
          return res.status(403).json({ message: "You cannot toggle a role you currently hold" });
        }
      }
    }

    // Superset rule on activation only: reactivating a dormant role re-grants
    // its permissions to every holder, so the caller must hold them.
    // Deactivation is a de-privilege operation and stays open.
    const willActivate = !role.isActive;
    if (willActivate) {
      const activateDecision = canGrantPermissions(req.user, role.permissions || []);
      if (activateDecision.ok !== true) {
        return res.status(403).json({ message: activateDecision.reason });
      }
    }

    role.isActive = willActivate;
    await role.save();

    await refreshRoleHolders(roleId, 'role_toggled');

    res.json({ message: `Role ${role.isActive ? 'activated' : 'deactivated'} successfully`, role });
  } catch (error: any) {
    logger.error(`Error toggling role status: ${error.message}`);
    res.status(500).json({ message: 'Error toggling role status' });
  }
};

// Permissions Management
//
// The catalog in constants/permissions.ts is the source of truth: serving it
// directly means a newly added permission is offered in the role editor the
// moment it ships, not after someone remembers to re-run the seeder.
export const getPermissions = async (req: Request, res: Response) => {
  res.json(ALL_PERMISSIONS.map((p) => ({ _id: p.name, name: p.name, description: p.description, category: p.category })));
};

export const createPermission = async (req: Request, res: Response) => {
  try {
    // Permission documents are atomic privilege primitives; minting one without
    // a corresponding grant elsewhere is a root-only operation. Everything else
    // is seeded from constants/permissions.ts.
    if (!isRoot(req.user)) {
      return res.status(403).json({ message: 'Only root may create permissions' });
    }

    const { name, description, category } = req.body;
    if (!isCatalogPermission(name)) {
      return res.status(400).json({ message: 'Only permissions defined in the catalog can be registered' });
    }

    const existingPermission = await Permission.findOne({ name });
    if (existingPermission) {
      return res.status(400).json({ message: 'Permission already exists' });
    }

    const permission = new Permission({
      name,
      description: typeof description === 'string' ? description : undefined,
      category: typeof category === 'string' ? category : undefined,
    });
    await permission.save();

    res.status(201).json(permission);
  } catch (error) {
    logger.error('Error creating permission:', error);
    res.status(500).json({ message: 'Error creating permission' });
  }
};

// User Role Assignment - ROOT or users with manage_roles permission
export const assignRolesToUser = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { userId } = req.params;
    const { roleIds } = req.body;
    if (!Array.isArray(roleIds) || !roleIds.every((id) => typeof id === 'string' && mongoose.isValidObjectId(id))) {
      return res.status(400).json({ message: 'roleIds must be an array of role ids' });
    }
    const uniqueRoleIds = Array.from(new Set(roleIds as string[]));

    // Prevent non-root users from modifying root user's roles
    const targetUser = await User.findById(userId).select('role status').lean();
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (targetUser.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({ message: 'User not found' });
    }

    // Prevent users from modifying their own roles (unless ROOT)
    const currentUserId = req.user?.id || req.user?._id;
    if (!isRoot(req.user) && currentUserId?.toString() === userId) {
      return res.status(403).json({ message: 'You cannot modify your own roles' });
    }
    // A pending signup is admitted only through the approval queue.
    if (targetUser.role === 'pending' && targetUser.status === 'pending') {
      return res.status(409).json({ message: 'This account is awaiting signup approval. Approve it from the signup queue.' });
    }
    const superior = await refuseSuperiorTarget(req.user, userId);
    if (superior) return res.status(403).json({ message: superior });

    const rolesToAssign = await Role.find({ _id: { $in: uniqueRoleIds } }).lean();
    if (rolesToAssign.length !== uniqueRoleIds.length) {
      return res.status(400).json({ message: 'One or more roles do not exist' });
    }

    // Superset rule: a non-root caller may only assign roles whose permission
    // union is a subset of the caller's effective perms.
    if (!isRoot(req.user)) {
      const missingPermissions: string[] = [];
      const rolesWithMissingPerms: string[] = [];

      for (const role of rolesToAssign) {
        const rolePerms = role.permissions || [];
        if (canGrantPermissions(req.user, rolePerms).ok !== true) {
          rolesWithMissingPerms.push(role.name);
          for (const perm of rolePerms) {
            if (canGrantPermissions(req.user, [perm]).ok !== true && !missingPermissions.includes(perm)) {
              missingPermissions.push(perm);
            }
          }
        }
      }

      if (missingPermissions.length > 0) {
        return res.status(403).json({
          message: 'You cannot assign roles with permissions you do not have',
          rolesWithMissingPermissions: rolesWithMissingPerms,
          missingPermissions
        });
      }
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { roles: uniqueRoleIds },
      { new: true }
    ).populate('roles').select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Effective permissions just changed: cache, HTTP checks and socket rooms
    // follow immediately, and the client refetches.
    await refreshUserAccess(userId, { reason: 'roles_updated' });

    logger.info(`Roles updated for user ${user.email}: ${uniqueRoleIds.length} role(s)`);

    const formattedUser = {
      _id: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      roles: user.roles || [],
      status: user.status || 'active',
      lastLogin: user.lastLogin || user.createdAt,
    };

    res.json(formattedUser);
  } catch (error: any) {
    logger.error(`Error assigning roles: ${error.message}`);
    res.status(500).json({ message: 'Error assigning roles' });
  }
};

export const getUserPermissions = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;

    // Your own permissions are yours to read; anyone else's needs user or role
    // administration rights.
    const self = String(req.user?._id) === String(userId);
    if (!self && !isRoot(req.user) && !hasPermission(req, 'manage_roles') && !hasPermission(req, 'view_users')) {
      return res.status(403).json({ message: 'Insufficient permissions' });
    }

    const user = await User.findById(userId).populate('roles');
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    // Root is invisible to non-root callers.
    if (user.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({ message: 'User not found' });
    }

    const rolePermissions = new Set<string>();
    if (user.roles && Array.isArray(user.roles)) {
      for (const role of user.roles as any[]) {
        if (role && role.isActive !== false && Array.isArray(role.permissions)) {
          role.permissions.forEach((permission: string) => rolePermissions.add(permission));
        }
      }
    }

    const customPermissions = Array.isArray(user.customPermissions) ? [...user.customPermissions] : [];

    // Combined effective set (union of role perms + direct perms).
    const combined = new Set<string>([...rolePermissions, ...customPermissions]);

    res.json({
      permissions: Array.from(combined),
      rolePermissions: Array.from(rolePermissions),
      customPermissions,
    });
  } catch (error: any) {
    logger.error(`Error fetching user permissions: ${error.message}`);
    res.status(500).json({ message: 'Error fetching user permissions' });
  }
};

// Assign custom permissions to user - ROOT or users with manage_roles permission
export const assignPermissionsToUser = async (req: Request, res: Response) => {
  try {
    if (!hasPermission(req, 'manage_roles')) {
      return res.status(403).json({ message: 'Insufficient permissions. Required: manage_roles' });
    }

    const { userId } = req.params;
    const { permissions: requested } = req.body;
    if (!Array.isArray(requested)) {
      return res.status(400).json({ message: 'permissions must be an array' });
    }
    const unknown = unknownPermissions(requested);
    if (unknown.length > 0) {
      return res.status(400).json({ message: `Unknown permissions: ${unknown.join(', ')}` });
    }
    const permissions = Array.from(new Set(requested as string[]));

    // Prevent non-root users from modifying root user's permissions
    const targetUser = await User.findById(userId).select('role').lean();
    if (!targetUser) {
      return res.status(404).json({ message: 'User not found' });
    }
    if (targetUser.role === 'root' && req.user?.role !== 'root') {
      return res.status(404).json({ message: 'User not found' });
    }

    // Prevent users from modifying their own permissions (unless ROOT)
    const currentUserId = req.user?.id || req.user?._id;
    if (!isRoot(req.user) && currentUserId?.toString() === userId) {
      return res.status(403).json({ message: 'You cannot modify your own permissions' });
    }

    const superior = await refuseSuperiorTarget(req.user, userId);
    if (superior) return res.status(403).json({ message: superior });

    // Superset rule: caller must hold every permission they grant.
    if (!isRoot(req.user)) {
      const missingPermissions = permissions.filter(
        (perm) => canGrantPermissions(req.user, [perm]).ok !== true
      );
      if (missingPermissions.length > 0) {
        return res.status(403).json({
          message: 'You cannot assign permissions you do not have',
          missingPermissions
        });
      }
    }

    const user = await User.findByIdAndUpdate(
      userId,
      { customPermissions: permissions },
      { new: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    await refreshUserAccess(userId, { reason: 'permissions_updated' });

    logger.info(`Custom permissions updated for user ${user.email}: ${permissions.length} permission(s)`);

    res.json({ message: 'Permissions assigned successfully', user });
  } catch (error: any) {
    logger.error(`Error assigning permissions: ${error.message}`);
    res.status(500).json({ message: 'Error assigning permissions' });
  }
};

// Initialize default permissions
export const initializePermissions = async () => {
  try {
    logger.info('Initializing permissions from ALL_PERMISSIONS constant');
    
    let createdCount = 0;
    let existingCount = 0;
    let updatedCount = 0;
    
    for (const permData of ALL_PERMISSIONS) {
      const existing = await Permission.findOne({ name: permData.name });
      if (!existing) {
        await Permission.create({ ...permData, isActive: true });
        createdCount++;
      } else {
        // Update existing permission to ensure it has all fields
        await Permission.findByIdAndUpdate(existing._id, {
          description: permData.description,
          category: permData.category,
          isActive: true
        });
        existingCount++;
        updatedCount++;
      }
    }
    
    logger.info(`Permissions initialized: ${createdCount} created, ${existingCount} already existed, ${updatedCount} updated. Total available: ${ALL_PERMISSIONS.length}`);
  } catch (error: any) {
    logger.error(`Error initializing permissions: ${error.message}`);
  }
};