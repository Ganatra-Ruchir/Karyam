/**
 * In-app notifications for the people modules (lifecycle, training,
 * performance, onboarding).
 *
 * Recipients are named three ways: User ids, TeamMember ids (resolved to their
 * login), or a permission (every active holder — e.g. whoever processes
 * settlements). Each recipient gets a persisted notification through
 * `notifyUser`, which also pushes it down their own socket room.
 */
import mongoose from 'mongoose';
import User from '../models/User';
import TeamMember from '../models/TeamMember';
import { Role } from '../models/Role';
import type { INotification } from '../models/Notification';
import type { PermissionName } from '../constants/permissions';
import { notifyUser } from './notificationService';
import { logger } from '../utils/logger';

/**
 * Notification types for these modules. They must also be present in the
 * Notification model's `type` enum, or the write is rejected (and logged).
 */
export type PeopleNotificationType = Extract<INotification['type'], 'HR_LIFECYCLE' | 'TRAINING' | 'PERFORMANCE'>;

/** Upper bound on a permission fan-out, so a mis-granted permission cannot flood the bell. */
const MAX_PERMISSION_RECIPIENTS = 200;

const idOf = (value: unknown): string | null => {
  if (!value) return null;
  const raw = String((value as { _id?: unknown })?._id ?? value);
  return mongoose.isValidObjectId(raw) ? raw : null;
};

/** Active, non-root users holding `permission` through a role or a direct grant. */
export async function userIdsHoldingPermission(permission: PermissionName): Promise<string[]> {
  const roles = await Role.find({ permissions: permission, isActive: { $ne: false } }).select('_id').lean();
  const roleIds = roles.map((r) => String(r._id));
  const users = await User.find({
    status: 'active',
    role: { $ne: 'root' },
    $or: [{ roles: { $in: roleIds } }, { customPermissions: permission }],
  })
    .select('_id')
    .limit(MAX_PERMISSION_RECIPIENTS)
    .lean();
  return users.map((u) => String(u._id));
}

/** User ids linked to these TeamMember ids (members without a login are skipped). */
export async function userIdsForTeamMembers(teamMemberIds: unknown[]): Promise<string[]> {
  const ids = teamMemberIds.map(idOf).filter((v): v is string => !!v);
  if (ids.length === 0) return [];
  const members = await TeamMember.find({ _id: { $in: ids }, userId: { $ne: null } }).select('userId').lean();
  return members.map((m) => String(m.userId));
}

export interface PeopleNotification {
  type: PeopleNotificationType;
  title: string;
  message: string;
  users?: unknown[];
  teamMembers?: unknown[];
  permissions?: PermissionName[];
  /** Never notify these users — typically the person who just acted. */
  exclude?: unknown[];
}

/** Never throws; a notification that cannot be delivered must not undo the action. */
export async function notifyPeople(notice: PeopleNotification): Promise<void> {
  try {
    const recipients = new Set<string>();
    for (const u of notice.users ?? []) {
      const id = idOf(u);
      if (id) recipients.add(id);
    }
    for (const id of await userIdsForTeamMembers(notice.teamMembers ?? [])) recipients.add(id);
    for (const permission of notice.permissions ?? []) {
      for (const id of await userIdsHoldingPermission(permission)) recipients.add(id);
    }
    for (const u of notice.exclude ?? []) {
      const id = idOf(u);
      if (id) recipients.delete(id);
    }
    await Promise.all(
      [...recipients].map((userId) =>
        notifyUser({
          userId,
          type: notice.type,
          title: notice.title,
          message: notice.message,
        }),
      ),
    );
  } catch (error) {
    logger.error(`People notification "${notice.title}" failed: ${(error as Error)?.message}`);
  }
}
