/**
 * Authorization helpers — enforce the ERP's permission philosophy:
 *
 *   1. There is exactly ONE truly privileged user: `role === 'root'`.
 *      Root bypasses every check.
 *
 *   2. Every other user's power comes from grants made (directly or transitively)
 *      by root. A role is just a named bundle of permissions.
 *
 *   3. Self-edit ban: no user (other than root) may change their OWN role or
 *      grant themselves new permissions.
 *
 *   4. Superset rule: a non-root user may grant another user only those
 *      permissions/roles that they themselves currently hold. They cannot
 *      "promote" anyone above their own effective privilege level.
 */

import { Role, IRole } from '../models/Role';
import User, { IUser } from '../models/User';
import type { PermissionName } from '../constants/permissions';

export const ROOT_ROLE = 'root';

/**
 * Role labels that mean something to the code itself: `root` bypasses every
 * check and `pending` marks an unapproved signup. No Role document may carry
 * one of these names, and only root may hand them out.
 */
const RESERVED_ROLE_LABELS = new Set<string>([ROOT_ROLE, 'pending']);

/**
 * The form two role names are compared in. The User model lowercases `role`
 * on save, so "Root" and "ROOT" are stored as `root` — every authorization
 * decision has to compare names the same way, BEFORE that happens.
 */
export function canonicalRoleName(name: unknown): string {
  return String(name ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

export function isReservedRoleName(name: unknown): boolean {
  return RESERVED_ROLE_LABELS.has(canonicalRoleName(name));
}

export function isRoot(user?: Pick<IUser, 'role'> | null): boolean {
  if (!user) return false;
  return user.role === ROOT_ROLE;
}

/** Effective permission set held by a user (root → wildcard "*"). */
export function effectivePermissions(user: IUser | any): Set<string> {
  if (isRoot(user)) return new Set(['*']);
  const perms = new Set<string>();
  if (Array.isArray(user?.permissions)) {
    for (const p of user.permissions) perms.add(p);
  }
  if (Array.isArray(user?.customPermissions)) {
    for (const p of user.customPermissions) perms.add(p);
  }
  return perms;
}

/**
 * Does the caller hold every permission in `required`? Root always passes.
 * Typed to the catalog so a misspelt or retired permission fails to compile
 * instead of quietly locking everyone but root out.
 */
export function holdsAllPermissions(caller: IUser | any, required: Iterable<PermissionName>): boolean {
  return holdsPermissionSet(caller, required);
}

/**
 * The same check over permission names read from stored data (a role's
 * permission list, another user's effective set) — for the superset rule.
 */
export function holdsPermissionSet(caller: IUser | any, required: Iterable<string>): boolean {
  const have = effectivePermissions(caller);
  if (have.has('*')) return true;
  for (const p of required) {
    if (!have.has(p)) return false;
  }
  return true;
}

/** True if `targetId` is the same user as the caller. */
export function isSelf(caller: IUser | any, targetId: string): boolean {
  const callerId = (caller as any)?._id?.toString();
  return !!callerId && callerId === targetId;
}

/**
 * Decide whether `caller` may assign `roleName` to another user.
 *
 *   - Root may assign any role (including `root`).
 *   - Anyone else may assign a role ONLY if every permission inside that role
 *     is already held by the caller, AND the role isn't `root`.
 *   - The system roles `super_admin` and `admin` carry no built-in privilege
 *     anymore — they're just labels; the superset check is on the actual
 *     permission list of the Role document.
 */
export async function canAssignRole(caller: IUser | any, roleName: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!roleName || typeof roleName !== 'string') return { ok: false, reason: 'role is required' };
  // Compare in canonical form: "Root" would pass an exact-match check here and
  // then be lowercased to `root` by the User pre-save hook (IAM-01).
  if (isReservedRoleName(roleName)) {
    if (!isRoot(caller)) return { ok: false, reason: `Only root can assign the '${canonicalRoleName(roleName)}' role` };
    return { ok: true };
  }
  if (isRoot(caller)) return { ok: true };

  // Resolve the role document and confirm caller holds all permissions in it.
  const role: IRole | null = await Role.findOne({ name: roleName, isActive: true }).lean<IRole>();
  if (!role) {
    // Unknown / system role assigned by string: refuse unless caller is root.
    return { ok: false, reason: `Role '${roleName}' not found or inactive` };
  }
  if (!holdsPermissionSet(caller, role.permissions || [])) {
    return { ok: false, reason: 'You cannot grant a role with permissions you do not hold' };
  }
  return { ok: true };
}

/**
 * Decide whether `caller` may grant the specified ad-hoc permission list to another user.
 * Same superset rule as roles.
 */
export function canGrantPermissions(caller: IUser | any, permissions: string[]): { ok: true } | { ok: false; reason: string } {
  if (isRoot(caller)) return { ok: true };
  if (!Array.isArray(permissions)) return { ok: false, reason: 'permissions must be an array' };
  if (!holdsPermissionSet(caller, permissions)) {
    return { ok: false, reason: 'You cannot grant permissions you do not hold' };
  }
  return { ok: true };
}

/**
 * Target-privilege rule: a non-root caller may act on another account (change
 * its roles, status, password or sessions; delete it) only when that account's
 * effective permissions are a subset of the caller's. Otherwise anyone holding
 * `update_user` could lock out, demote or take over a superior.
 *
 * Returns a refusal message, or null when the action may proceed.
 */
export async function refuseSuperiorTarget(caller: IUser | any, targetUserId: unknown): Promise<string | null> {
  if (isRoot(caller)) return null;
  const id = String((targetUserId as { _id?: unknown })?._id ?? targetUserId ?? '');
  if (!id) return null;
  const { resolveAuthUser } = await import('../middleware/auth.middleware');
  const target = await resolveAuthUser(id);
  if (!target) return null;
  if (target.role === ROOT_ROLE) return 'You cannot act on this account';
  if (!holdsPermissionSet(caller, target.permissions)) {
    return 'You cannot act on an account that holds permissions you do not hold';
  }
  return null;
}

/**
 * Root invisibility helpers.
 *
 * Root is a system account: its actions are never logged, and any legacy
 * ActivityLog entries that reference it must never be shown — to anyone,
 * including root itself. Legacy logs stored `user` as an ObjectId, a name,
 * or an email, so all three identifier kinds are needed to exclude reliably.
 */
export async function rootUserIdentifiers(): Promise<{ ids: any[]; names: string[]; emails: string[] }> {
  const rootUsers = await User.find({ role: { $in: ['root', 'ROOT'] } }).select('_id name email').lean();
  return {
    ids: rootUsers.map(u => u._id),
    names: rootUsers.map(u => u.name).filter(Boolean) as string[],
    emails: rootUsers.map(u => u.email).filter(Boolean) as string[],
  };
}

/**
 * Mongo `$and` clauses excluding ActivityLog entries whose `user` references a root user.
 * `ActivityLog.user` is an ObjectId ref, so only the id-based `$nin` is a valid query clause —
 * matching name/email strings against an ObjectId path throws a Mongoose CastError. Name/email
 * screening is handled post-`populate()` in the callers as a defensive net.
 */
export function rootActivityExclusions(identifiers: { ids: any[]; names: string[]; emails: string[] }): any[] {
  const exclusions: any[] = [];
  if (identifiers.ids.length > 0) exclusions.push({ user: { $nin: identifiers.ids } });
  return exclusions;
}

/**
 * Self-decision guard (gap audit theme 3).
 *
 * Whoever a request, claim or record is ABOUT may never be the one who decides
 * it — approve, reject, resolve, confirm, release or pay. Pass whichever ids the
 * record carries; a TeamMember id is resolved to its login. Root is exempt: it
 * is the one account above the approval structure.
 *
 *   const refusal = await refuseSelfDecision(req.user, { teamMemberId: leave.teamMember });
 *   if (refusal) return res.status(403).json({ message: refusal });
 */
export async function refuseSelfDecision(
  caller: IUser | any,
  subject: { userId?: unknown; teamMemberId?: unknown },
): Promise<string | null> {
  if (!caller || isRoot(caller)) return null;
  const callerId = String(caller._id ?? caller.id ?? '');
  if (!callerId) return null;
  const idOf = (v: unknown): string | null =>
    v ? String((v as { _id?: unknown })?._id ?? v) : null;

  if (idOf(subject.userId) === callerId) return 'You cannot decide your own request';

  const teamMemberId = idOf(subject.teamMemberId);
  if (teamMemberId) {
    // Lazy import keeps models/TeamMember out of this module's load graph.
    const { default: TeamMember } = await import('../models/TeamMember');
    const member = await TeamMember.findById(teamMemberId).select('userId').lean<{ userId?: unknown }>();
    if (member?.userId && String(member.userId) === callerId) return 'You cannot decide your own request';
  }
  return null;
}
