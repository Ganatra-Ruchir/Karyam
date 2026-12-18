/**
 * What of a TeamMember record a given viewer may see.
 *
 * `view_team_members` is a broad permission — managers, analysts and finance
 * hold it to see who works here. It is not a licence to read everyone's pay or
 * home address, so those tiers are cut from every response here rather than at
 * each call site:
 *
 *   salary, salaryType          → only `view_salaries`
 *   date of birth, address,
 *   emergency contact           → the member themself, `update_team_member`
 *                                 (HR maintaining the record), or
 *                                 `approve_personal_info_update` (HR approving
 *                                 changes to exactly these fields)
 *   legacy document links       → the member themself, `view_documents`,
 *                                 or `update_team_member`
 *
 * Stripping happens after any cache read and after `?fields=` selection, so
 * neither can be used to ask for a field the viewer may not have.
 */
import { holdsAllPermissions, isRoot } from './authorization';
import type { PermissionName } from '../constants/permissions';

export const SALARY_FIELDS = ['salary', 'salaryType'] as const;
export const PERSONAL_FIELDS = ['dateOfBirth', 'address', 'emergencyContact'] as const;
export const DOCUMENT_LINK_FIELDS = ['documents'] as const;

type Viewer = { _id?: unknown; role?: string; permissions?: string[]; customPermissions?: string[] } | null | undefined;

const idOf = (v: unknown): string | null => (v ? String((v as { _id?: unknown })?._id ?? v) : null);

export const canViewSalaries = (viewer: Viewer): boolean =>
  !!viewer && holdsAllPermissions(viewer, ['view_salaries']);

const isOwnRecord = (viewer: Viewer, member: Record<string, unknown>): boolean => {
  const viewerId = idOf(viewer?._id);
  const memberUserId = idOf(member.userId);
  return !!viewerId && !!memberUserId && viewerId === memberUserId;
};

const holdsAny = (viewer: Viewer, permissions: PermissionName[]): boolean =>
  !!viewer && (isRoot(viewer as any) || permissions.some((p) => holdsAllPermissions(viewer, [p])));

export const canViewPersonalDetails = (viewer: Viewer, member: Record<string, unknown>): boolean =>
  isOwnRecord(viewer, member) || holdsAny(viewer, ['update_team_member', 'approve_personal_info_update']);

export const canViewDocumentLinks = (viewer: Viewer, member: Record<string, unknown>): boolean =>
  isOwnRecord(viewer, member) || holdsAny(viewer, ['view_documents', 'update_team_member']);

/** A plain copy of `member` with the tiers this viewer may not see removed. */
export function serializeTeamMember<T>(member: T, viewer: Viewer): T {
  if (!member || typeof member !== 'object') return member;
  const source = member as unknown as { toObject?: () => Record<string, unknown> };
  const out: Record<string, unknown> =
    typeof source.toObject === 'function' ? source.toObject() : { ...(member as unknown as Record<string, unknown>) };
  if (!canViewSalaries(viewer)) for (const f of SALARY_FIELDS) delete out[f];
  if (!canViewPersonalDetails(viewer, out)) for (const f of PERSONAL_FIELDS) delete out[f];
  if (!canViewDocumentLinks(viewer, out)) for (const f of DOCUMENT_LINK_FIELDS) delete out[f];
  return out as T;
}

export const serializeTeamMembers = <T>(members: T[], viewer: Viewer): T[] =>
  members.map((m) => serializeTeamMember(m, viewer));
