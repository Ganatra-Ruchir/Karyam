/**
 * Telling people a money request moved.
 *
 * Every stage transition does two things: a live socket signal (ids and status
 * only — clients refetch) to the people concerned, and a durable in-app
 * notification for whoever has to act next and for the requester, who is rarely
 * online at the moment their request is decided.
 */
import mongoose from 'mongoose';
import User from '../../models/User';
import { Role } from '../../models/Role';
import type { INotification } from '../../models/Notification';
import type { PermissionName } from '../../constants/permissions';
import { notify, type RealtimePayload } from '../../utils/realtime';
import { logger } from '../../utils/logger';

/**
 * Notification types the finance flows emit. APPROVAL_REQUIRED, APPROVAL_DECIDED
 * and PAYSLIP_RELEASED have to exist in the Notification model's enum for the
 * durable copy to be stored; until then the socket signal still goes out and the
 * failed write is logged by notifyUser.
 */
export type FinanceNotificationType =
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_DECIDED'
  | 'PAYSLIP_RELEASED'
  | 'REIMBURSEMENT_APPROVED'
  | 'REIMBURSEMENT_REJECTED';

/** Active, non-root accounts holding any of `permissions` directly or through a role. */
export async function usersHoldingAny(permissions: PermissionName[]): Promise<string[]> {
  if (!permissions.length) return [];
  const roles = await Role.find({ permissions: { $in: permissions }, isActive: { $ne: false } })
    .select('_id')
    .lean<{ _id: mongoose.Types.ObjectId }[]>();
  const users = await User.find({
    status: 'active',
    role: { $ne: 'root' },
    $or: [
      { roles: { $in: roles.map((r) => r._id) } },
      { customPermissions: { $in: permissions } },
    ],
  })
    .select('_id')
    .limit(200)
    .lean<{ _id: mongoose.Types.ObjectId }[]>();
  return users.map((u) => String(u._id));
}

const uniqueIds = (ids: Array<unknown>): string[] =>
  [...new Set(ids.filter(Boolean).map((v) => String((v as { _id?: unknown })?._id ?? v)))];

async function inform(userIds: string[], type: FinanceNotificationType, title: string, message: string): Promise<void> {
  if (!userIds.length) return;
  const { notifyUser } = await import('../notificationService');
  await Promise.all(
    userIds.map((userId) =>
      notifyUser({ userId, type: type as INotification['type'], title, message }),
    ),
  );
}

export interface StageAnnouncement {
  /** Socket event name, e.g. `reimbursement:updated`. */
  event: string;
  payload: RealtimePayload;
  /** Who must act next: specific users (an actual manager) and/or permission holders. */
  nextApprovers?: { users?: unknown[]; permissions?: PermissionName[] };
  approverTitle?: string;
  approverMessage?: string;
  /** The requester / subject, told about every decision on their request. */
  requesterUserIds?: unknown[];
  requesterType?: FinanceNotificationType;
  requesterTitle?: string;
  requesterMessage?: string;
  /** Anyone else who should see the list refresh (e.g. holders of the view permission). */
  watchers?: PermissionName[];
}

/**
 * Fire-and-forget: a notification that cannot be delivered must never undo or
 * fail the decision that triggered it, which is already persisted.
 */
export function announceStage(a: StageAnnouncement): void {
  void (async () => {
    try {
      const approverUsers = uniqueIds(a.nextApprovers?.users ?? []);
      const requesterUsers = uniqueIds(a.requesterUserIds ?? []);
      notify(a.event, a.payload, {
        users: [...approverUsers, ...requesterUsers],
        permissions: [...(a.nextApprovers?.permissions ?? []), ...(a.watchers ?? [])],
      });

      if (a.approverTitle && a.approverMessage) {
        const holders = a.nextApprovers?.permissions?.length
          ? await usersHoldingAny(a.nextApprovers.permissions)
          : [];
        const recipients = uniqueIds([...approverUsers, ...holders]).filter((id) => !requesterUsers.includes(id));
        await inform(recipients, 'APPROVAL_REQUIRED', a.approverTitle, a.approverMessage);
      }
      if (a.requesterTitle && a.requesterMessage && requesterUsers.length) {
        await inform(requesterUsers, a.requesterType ?? 'APPROVAL_DECIDED', a.requesterTitle, a.requesterMessage);
      }
    } catch (error: any) {
      logger.warn('Approval notification failed', { event: a.event, error: error?.message });
    }
  })();
}
