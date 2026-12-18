/**
 * Contract and service-agreement expiry tracking.
 *
 * "Today" is the organisation's calendar day. Date-only end dates are stored
 * as UTC midnight of that day, so a record expires once its end date is
 * strictly before today's UTC-midnight key in the organisation's time zone.
 */
import Contract from '../models/Contract';
import ServiceAgreement from '../models/ServiceAgreement';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';
import type { PermissionName } from '../constants/permissions';

const DAY_MS = 24 * 60 * 60 * 1000;

/** How many days before the end date a renewal is flagged (CRM_RENEWAL_NOTICE_DAYS, default 30). */
export const renewalNoticeDays = (): number => {
  const parsed = parseInt(process.env.CRM_RENEWAL_NOTICE_DAYS ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 365 ? parsed : 30;
};

/** Today's calendar day in the organisation's zone, as the UTC-midnight key end dates are stored under. */
export const orgToday = async (now: Date = new Date()): Promise<Date> =>
  zonedDayStart(now, await resolveOrgTimeZone());

/** [today, today + days] in end-date keys, for "expiring within N days" filters. */
export const expiryWindow = async (days: number, now: Date = new Date()): Promise<{ from: Date; to: Date }> => {
  const from = await orgToday(now);
  return { from, to: new Date(from.getTime() + days * DAY_MS) };
};

/** Parse an `expiringWithinDays` query value: an integer 1-365, or null. */
export const parseWithinDays = (raw: unknown): number | null => {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : null;
};

/** Holders of a permission, including root, as user ids (for persistent notifications). */
const usersHolding = async (permission: PermissionName): Promise<string[]> => {
  const { default: User } = await import('../models/User');
  const { Role } = await import('../models/Role');
  const roles = await Role.find({ permissions: permission, isActive: { $ne: false } }).select('_id').lean();
  const users = await User.find({
    status: 'active',
    $or: [
      { role: 'root' },
      { roles: { $in: roles.map((r) => r._id) } },
      { customPermissions: permission },
    ],
  }).select('_id').lean();
  return users.map((u) => String(u._id));
};

/**
 * The bell notification types for this job are not in the Notification enum
 * yet; until they are, only the realtime signal is sent.
 */
const notificationTypeExists = async (type: string): Promise<boolean> => {
  const { default: Notification } = await import('../models/Notification');
  const values: string[] = (Notification.schema.path('type') as any)?.enumValues ?? [];
  return values.includes(type);
};

const sendBellNotifications = async (type: string, permission: PermissionName, title: string, message: string) => {
  if (!(await notificationTypeExists(type))) return;
  const { notifyUser } = await import('./notificationService');
  const recipients = await usersHolding(permission);
  await Promise.all(recipients.map((userId) => notifyUser({ userId, type: type as any, title, message })));
};

export interface ExpirySweepResult {
  contractsExpired: number;
  contractsRenewalDue: number;
  agreementsExpired: number;
  agreementsRenewalDue: number;
}

/**
 * Mark ended contracts and agreements expired and flag renewals coming due.
 * Idempotent: each record changes state once, and notifications are sent only
 * for records that changed in this run.
 */
export const runCrmExpirySweep = async (now: Date = new Date()): Promise<ExpirySweepResult> => {
  const days = renewalNoticeDays();
  const { from: today, to: windowEnd } = await expiryWindow(days, now);
  const live = { $in: ['active', 'renewed'] };

  const expiredContractIds = (await Contract.find({ status: live, endDate: { $lt: today } }).select('_id').lean()).map((c) => c._id);
  const contractsExpired = expiredContractIds.length
    ? (await Contract.updateMany({ _id: { $in: expiredContractIds }, status: live }, { $set: { status: 'expired', renewalDue: false } })).modifiedCount
    : 0;

  const contractsRenewalDue = (await Contract.updateMany(
    { status: live, renewalDue: { $ne: true }, endDate: { $gte: today, $lte: windowEnd } },
    { $set: { renewalDue: true } },
  )).modifiedCount;

  const agreementsExpired = (await ServiceAgreement.updateMany(
    { status: 'active', endDate: { $lt: today } },
    { $set: { status: 'expired' } },
  )).modifiedCount;

  const agreementsRenewalDue = (await ServiceAgreement.updateMany(
    { status: 'active', renewalStatus: 'not_due', endDate: { $gte: today, $lte: windowEnd } },
    { $set: { renewalStatus: 'due' } },
  )).modifiedCount;

  if (contractsExpired || contractsRenewalDue) {
    notify('contracts:expiry', { expired: contractsExpired, renewalDue: contractsRenewalDue }, { permissions: ['update_salary'] });
    await sendBellNotifications(
      'CONTRACT_EXPIRING',
      'update_salary',
      'Contracts need attention',
      `${contractsRenewalDue} contract(s) end within ${days} days and ${contractsExpired} have expired.`,
    ).catch((error) => logger.warn('[CrmExpiry] Contract notifications failed', { error: (error as Error)?.message }));
  }
  if (agreementsExpired || agreementsRenewalDue) {
    notify('serviceAgreements:expiry', { expired: agreementsExpired, renewalDue: agreementsRenewalDue }, { permissions: ['manage_service_agreements'] });
    await sendBellNotifications(
      'SERVICE_AGREEMENT_EXPIRING',
      'manage_service_agreements',
      'Service agreements need attention',
      `${agreementsRenewalDue} agreement(s) end within ${days} days and ${agreementsExpired} have expired.`,
    ).catch((error) => logger.warn('[CrmExpiry] Agreement notifications failed', { error: (error as Error)?.message }));
  }

  const result = { contractsExpired, contractsRenewalDue, agreementsExpired, agreementsRenewalDue };
  logger.info('[CrmExpiry] Sweep finished', result);
  return result;
};
