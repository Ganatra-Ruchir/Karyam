/**
 * Who may see and decide Time & Attendance records.
 *
 * Every member's baseline role carries `view_leaves` and `view_attendance` (they
 * read their own), and the Manager template carries `approve_leave` /
 * `approve_attendance` (they decide for their team). Neither permission can
 * therefore mean "the whole organisation". Org-wide reach comes from the HQ
 * permissions (`view_all_team_member_*`) or from the administrative ones HR
 * holds (`adjust_leave_balance`, `update_attendance`); everyone else sees
 * themselves and their direct reports.
 *
 * Deciding follows the same split: the designated approver (the member's
 * manager, or whoever the workflow names) decides without needing a further
 * grant — they were told to — and an org-wide approver decides for anyone. The
 * subject never decides their own request.
 */
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import type { PermissionName } from '../constants/permissions';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';

export type TimeDomain = 'leave' | 'attendance';

/** Any ONE of these grants org-wide reach in the domain. */
const ORG_WIDE_READ: Record<TimeDomain, PermissionName[]> = {
  leave: ['view_all_team_member_leaves', 'adjust_leave_balance'],
  attendance: ['view_all_team_member_attendance', 'update_attendance'],
};

export function hasOrgWideScope(user: unknown, domain: TimeDomain): boolean {
  if (!user) return false;
  if (isRoot(user as any)) return true;
  return ORG_WIDE_READ[domain].some(p => holdsAllPermissions(user, [p]));
}

type ApprovePermission = PermissionName | PermissionName[];
const anyOf = (p: ApprovePermission): PermissionName[] => (Array.isArray(p) ? p : [p]);

/** Org-wide approver: holds (any of) the approve permission(s) AND org-wide reach. */
export function isOrgWideApprover(user: unknown, domain: TimeDomain, approvePermission: ApprovePermission): boolean {
  if (!user) return false;
  if (isRoot(user as any)) return true;
  return anyOf(approvePermission).some(p => holdsAllPermissions(user, [p])) && hasOrgWideScope(user, domain);
}

export async function callerMemberId(user: unknown): Promise<string | null> {
  try {
    const id = await findLinkedTeamMemberId(user as any);
    return id ? String(id) : null;
  } catch {
    return null;
  }
}

export async function directReportIds(managerMemberId: string | null): Promise<string[]> {
  if (!managerMemberId || !mongoose.Types.ObjectId.isValid(managerMemberId)) return [];
  const reports = await TeamMember.find({ manager: managerMemberId }).select('_id').lean();
  return reports.map(r => String(r._id));
}

/**
 * The members whose records the caller may read: null for everyone, otherwise
 * their own record plus their direct reports.
 */
export async function visibleMemberIds(user: unknown, domain: TimeDomain): Promise<string[] | null> {
  if (hasOrgWideScope(user, domain)) return null;
  const own = await callerMemberId(user);
  if (!own) return [];
  return [own, ...(await directReportIds(own))];
}

/**
 * The members whose requests the caller may decide: null for everyone (org-wide
 * approver), otherwise their direct reports.
 */
export async function decidableMemberIds(
  user: unknown,
  domain: TimeDomain,
  approvePermission: ApprovePermission,
): Promise<string[] | null> {
  if (isOrgWideApprover(user, domain, approvePermission)) return null;
  return directReportIds(await callerMemberId(user));
}

export async function canViewMember(user: unknown, domain: TimeDomain, memberId: unknown): Promise<boolean> {
  const scope = await visibleMemberIds(user, domain);
  return scope === null || scope.includes(String(memberId));
}

// A flat shape: the backend compiles with strict off, where a boolean discriminant does not narrow.
export interface DecisionCheck { ok: boolean; status?: number; message?: string }

/**
 * May the caller decide a request about `subjectMemberId`?
 *
 * `designatedApprovers` are TeamMember ids the workflow names for the current
 * step (the member's manager is always treated as designated unless the step
 * explicitly requires an org-wide approver).
 */
export async function canDecideFor(
  user: unknown,
  params: {
    domain: TimeDomain;
    approvePermission: ApprovePermission;
    subjectMemberId: unknown;
    designatedApprovers?: unknown[];
    /** True when this step may only be taken by an org-wide approver (HR / director level). */
    requireOrgWide?: boolean;
  },
): Promise<DecisionCheck> {
  if (!user) return { ok: false, status: 401, message: 'Not authenticated' };
  const refusal = await refuseSelfDecision(user, { teamMemberId: params.subjectMemberId });
  if (refusal) return { ok: false, status: 403, message: refusal };
  if (isRoot(user as any)) return { ok: true };
  if (isOrgWideApprover(user, params.domain, params.approvePermission)) return { ok: true };
  if (params.requireOrgWide) {
    return { ok: false, status: 403, message: 'This step needs an organisation-wide approver' };
  }

  const own = await callerMemberId(user);
  if (!own) return { ok: false, status: 403, message: 'No team member record is linked to your account' };

  const designated = (params.designatedApprovers ?? []).filter(Boolean).map(id => String((id as any)?._id ?? id));
  if (designated.includes(own)) return { ok: true };

  const subject = await TeamMember.findById(params.subjectMemberId).select('manager').lean<{ manager?: unknown }>();
  if (subject?.manager && String(subject.manager) === own) return { ok: true };

  return {
    ok: false,
    status: 403,
    message: "Only the team member's manager or an organisation-wide approver can decide this",
  };
}

/** Users (login ids) of everyone who may decide for this member: their manager plus org-wide approvers. */
export async function approverUserIds(
  subjectMemberId: unknown,
  domain: TimeDomain,
  approvePermission: ApprovePermission,
  options: { includeManager?: boolean; orgWideOnly?: boolean } = {},
): Promise<string[]> {
  const ids = new Set<string>();
  const subject = await TeamMember.findById(subjectMemberId).select('manager userId').lean<{ manager?: unknown; userId?: unknown }>();
  if (options.includeManager !== false && !options.orgWideOnly && subject?.manager) {
    const manager = await TeamMember.findById(subject.manager).select('userId').lean<{ userId?: unknown }>();
    if (manager?.userId) ids.add(String(manager.userId));
  }
  if (options.orgWideOnly || !subject?.manager) {
    for (const p of anyOf(approvePermission)) {
      for (const id of await usersHoldingAll([p], ORG_WIDE_READ[domain])) ids.add(id);
    }
  }
  if (subject?.userId) ids.delete(String(subject.userId));
  return [...ids];
}

/**
 * Active users holding every permission in `all` and at least one in `any`.
 * Resolved through Role documents and custom grants; root is excluded (it is a
 * break-glass account, not somebody's working queue).
 */
export async function usersHoldingAll(all: PermissionName[], any: PermissionName[] = []): Promise<string[]> {
  const { default: User } = await import('../models/User');
  const { Role } = await import('../models/Role');
  const roles = await Role.find({ isActive: { $ne: false } }).select('_id permissions').lean<Array<{ _id: unknown; permissions?: string[] }>>();
  const users = await User.find({ status: 'active', role: { $ne: 'root' } })
    .select('_id roles customPermissions')
    .lean<Array<{ _id: unknown; roles?: unknown[]; customPermissions?: string[] }>>();
  const roleMap = new Map(roles.map(r => [String(r._id), r.permissions ?? []]));
  const out: string[] = [];
  for (const u of users) {
    const perms = new Set<string>(u.customPermissions ?? []);
    for (const r of u.roles ?? []) for (const p of roleMap.get(String(r)) ?? []) perms.add(p);
    if (!all.every(p => perms.has(p))) continue;
    if (any.length && !any.some(p => perms.has(p))) continue;
    out.push(String(u._id));
  }
  return out;
}
