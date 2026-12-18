/**
 * Rules shared by every endpoint that administers another user's account
 * (auth/users, /users, /admin/users), so the three surfaces cannot drift.
 */
import mongoose from 'mongoose';
import User, { UserRole, isAwaitingApproval } from '../models/User';
import { Role } from '../models/Role';
import {
  canGrantPermissions,
  canonicalRoleName,
  isReservedRoleName,
  isRoot,
  isSelf,
  refuseSuperiorTarget,
  ROOT_ROLE,
} from '../utils/authorization';
import { allowedEmailDomainsMessage, isAllowedEmailDomain } from '../utils/emailDomain';
import { revokeUserAccess } from '../utils/accessRevocation';

export type Refusal = { status: number; message: string };

/** Statuses an administrator may set directly. `pending`/`rejected` belong to the signup queue. */
export const ADMIN_SETTABLE_STATUSES = ['active', 'inactive'] as const;

/**
 * Resolve the role an administrator asked to give someone.
 *
 * Access comes from Role documents (their permissions), so a request must name
 * an active Role by id or exact name. The legacy labels (`admin`,
 * `super_admin`, `manager`, …) carry no permissions — assigning one used to
 * report success and grant nothing, so they are refused. `root` is root-only.
 */
export async function resolveRoleGrant(
  caller: unknown,
  requested: unknown,
): Promise<{ ok: true; role: string; roles: mongoose.Types.ObjectId[] } | ({ ok: false } & Refusal)> {
  if (typeof requested !== 'string' || !requested.trim()) {
    return { ok: false, status: 400, message: 'A role is required' };
  }
  const value = requested.trim();

  if (isReservedRoleName(value)) {
    if (canonicalRoleName(value) !== ROOT_ROLE) {
      return { ok: false, status: 400, message: 'This role cannot be assigned' };
    }
    if (!isRoot(caller as any)) return { ok: false, status: 403, message: 'Only root can assign the root role' };
    return { ok: true, role: UserRole.ROOT, roles: [] };
  }

  const roleDoc = mongoose.isValidObjectId(value)
    ? await Role.findOne({ _id: value, isActive: true }).lean()
    : await Role.findOne({ name: value, isActive: true }).lean();
  if (!roleDoc) {
    const legacyLabels = (Object.values(UserRole) as string[]).map(canonicalRoleName);
    return {
      ok: false,
      status: 400,
      message: legacyLabels.includes(canonicalRoleName(value))
        ? `"${value}" is a label without permissions. Choose a role from Access Control.`
        : 'Choose an active role to assign',
    };
  }
  const decision = canGrantPermissions(caller, roleDoc.permissions || []);
  if (decision.ok !== true) return { ok: false, status: 403, message: decision.reason };
  return { ok: true, role: UserRole.CUSTOM, roles: [roleDoc._id as mongoose.Types.ObjectId] };
}

/**
 * Checks before an administrator acts on someone else's account: root stays
 * invisible to non-root callers, and the target's permissions must be a subset
 * of the caller's.
 */
export async function guardAdministeredTarget(
  caller: unknown,
  target: { _id: unknown; role?: unknown },
): Promise<Refusal | null> {
  if (target.role === ROOT_ROLE && !isRoot(caller as any)) return { status: 404, message: 'User not found' };
  if (isSelf(caller, String(target._id))) return null;
  const refusal = await refuseSuperiorTarget(caller, target._id);
  return refusal ? { status: 403, message: refusal } : null;
}

/**
 * A status change made by an administrator. A self-service signup is decided
 * only in the approval queue, and an account cannot deactivate itself.
 */
export function checkStatusChange(
  caller: unknown,
  target: { _id: unknown; role?: unknown; status?: unknown; signupRequestedAt?: unknown },
  next: unknown,
): Refusal | null {
  if (!(ADMIN_SETTABLE_STATUSES as readonly string[]).includes(String(next))) {
    return { status: 400, message: `status must be one of: ${ADMIN_SETTABLE_STATUSES.join(', ')}` };
  }
  if (isSelf(caller, String(target._id))) return { status: 403, message: 'You cannot change your own status' };
  if (isAwaitingApproval(target as any) || (target.status === 'rejected' && target.signupRequestedAt)) {
    return { status: 409, message: 'This is a signup request. Decide it from the signup approval queue.' };
  }
  return null;
}

/** Normalised email, or a refusal when it is malformed, off-domain or taken. */
export async function checkNewEmail(email: unknown, excludeUserId?: unknown): Promise<{ email: string } | Refusal> {
  if (typeof email !== 'string' || !email.trim()) return { status: 400, message: 'A valid email is required' };
  const normalized = email.trim().toLowerCase();
  if (!isAllowedEmailDomain(normalized)) return { status: 400, message: allowedEmailDomainsMessage() };
  const filter: Record<string, unknown> = { email: normalized };
  if (excludeUserId) filter._id = { $ne: excludeUserId };
  if (await User.exists(filter)) return { status: 409, message: 'Email already in use' };
  return { email: normalized };
}

/** Soft-delete: the record (and its team-member link) stays; access ends now. */
export async function deactivateAccount(userId: unknown, reason: string): Promise<void> {
  await User.updateOne({ _id: userId }, { $set: { status: 'inactive' } });
  await revokeUserAccess(userId, { reason });
}
