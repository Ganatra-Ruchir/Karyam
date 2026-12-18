/**
 * In-app notifications and socket signals for Time & Attendance requests.
 *
 * Every request someone else has to decide tells the deciders, and every
 * decision tells the person it is about. Socket events are signals only — ids
 * and a status — delivered to the people involved and to org-wide viewers;
 * clients refetch over REST.
 */
import TeamMember from '../models/TeamMember';
import type { INotification } from '../models/Notification';
import type { PermissionName } from '../constants/permissions';
import { notify, RealtimePayload } from '../utils/realtime';
import { logger } from '../utils/logger';

type Category = 'leave' | 'attendance';

const ORG_VIEWERS: Record<Category, PermissionName[]> = {
  leave: ['view_all_team_member_leaves', 'adjust_leave_balance'],
  attendance: ['view_all_team_member_attendance', 'update_attendance'],
};

export async function userIdOfMember(memberId: unknown): Promise<string | null> {
  if (!memberId) return null;
  const member = await TeamMember.findById((memberId as any)?._id ?? memberId).select('userId').lean<{ userId?: unknown }>();
  return member?.userId ? String(member.userId) : null;
}

export async function memberName(memberId: unknown): Promise<string> {
  const member = await TeamMember.findById((memberId as any)?._id ?? memberId)
    .select('firstName lastName')
    .lean<{ firstName?: string; lastName?: string }>();
  return member ? `${member.firstName ?? ''} ${member.lastName ?? ''}`.trim() || 'A team member' : 'A team member';
}

export async function tellUsers(
  userIds: Array<string | null | undefined>,
  message: { type: INotification['type']; title: string; message: string; category: Category },
): Promise<void> {
  const { notifyUser } = await import('./notificationService');
  const unique = [...new Set(userIds.filter((u): u is string => !!u))];
  for (const userId of unique) {
    try {
      await notifyUser({ userId, type: message.type, title: message.title, message: message.message, category: message.category });
    } catch (error) {
      logger.warn(`Time notification ${message.type} to ${userId} failed: ${(error as Error).message}`);
    }
  }
}

export async function tellMember(
  memberId: unknown,
  message: { type: INotification['type']; title: string; message: string; category: Category },
): Promise<void> {
  await tellUsers([await userIdOfMember(memberId)], message);
}

/** Signal a change to the member, the extra users named, and org-wide viewers of the category. */
export async function signal(
  event: string,
  payload: RealtimePayload,
  params: { category: Category; memberId?: unknown; users?: Array<string | null | undefined> },
): Promise<void> {
  const users = [...(params.users ?? [])];
  if (params.memberId) {
    users.push(await userIdOfMember(params.memberId));
    const member = await TeamMember.findById((params.memberId as any)?._id ?? params.memberId).select('manager').lean<{ manager?: unknown }>();
    if (member?.manager) users.push(await userIdOfMember(member.manager));
  }
  notify(event, payload, { users: users.filter(Boolean) as string[], permissions: ORG_VIEWERS[params.category] });
}

/** dd Mon yyyy for a date-only value, as people read dates in messages. */
export const formatDay = (d: Date | string): string =>
  new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
