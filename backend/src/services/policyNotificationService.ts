/**
 * Policy notifications: published, reminder and overdue — in-app and email.
 *
 * Recipients come only from policyAudienceService (active, targeted members),
 * every value interpolated into email HTML is escaped, and links point at the
 * page that actually acknowledges the policy.
 */
import mongoose from 'mongoose';
import Policy, { IPolicy } from '../models/Policy';
import User from '../models/User';
import { notifyUser } from './notificationService';
import { shouldNotify } from './notificationPreferenceService';
import { sendEmail } from '../utils/emailService';
import { logger } from '../utils/logger';
import {
  acknowledgedMemberIds,
  acknowledgmentDeadline,
  findTargetedMembers,
  inEffectPolicyFilter,
} from './policyAudienceService';

export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const frontendBase = (): string => (process.env.FRONTEND_URL || '').replace(/\/+$/, '');
const acknowledgeUrl = (policyId: unknown): string => `${frontendBase()}/dashboard/policies/acknowledge/${String(policyId)}`;

const formatDate = (date: Date): string =>
  date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: process.env.ORG_TIME_ZONE || 'Asia/Kolkata' });

type Recipient = { _id: unknown; firstName?: string; email?: string; userId?: unknown };
type Kind = 'published' | 'reminder' | 'overdue';

/** The login behind a team member: the linked user, else the account with the same email. */
const recipientUserId = async (member: Recipient): Promise<string | null> => {
  if (member.userId) return String(member.userId);
  if (!member.email) return null;
  const user = await User.findOne({ email: member.email }).select('_id').lean();
  return user ? String(user._id) : null;
};

const COPY: Record<Kind, { type: 'POLICY_PUBLISHED' | 'POLICY_REMINDER' | 'POLICY_OVERDUE'; title: string; subject: (t: string) => string }> = {
  published: { type: 'POLICY_PUBLISHED', title: 'New policy to acknowledge', subject: (t) => `New policy: ${t}` },
  reminder: { type: 'POLICY_REMINDER', title: 'Policy acknowledgment reminder', subject: (t) => `Reminder: please acknowledge ${t}` },
  overdue: { type: 'POLICY_OVERDUE', title: 'Policy acknowledgment overdue', subject: (t) => `Overdue: ${t} needs your acknowledgment` },
};

const emailBody = (kind: Kind, policy: IPolicy, member: Recipient): string => {
  const deadline = acknowledgmentDeadline(policy);
  const urgency = policy.acknowledgmentType === 'mandatory_immediate'
    ? '<strong>Please acknowledge it now — access is limited until you do.</strong>'
    : deadline
      ? `<strong>Please acknowledge by ${escapeHtml(formatDate(deadline))}.</strong>`
      : 'Acknowledgment is optional.';
  const lead = kind === 'published'
    ? 'A policy that applies to you has been published:'
    : kind === 'reminder'
      ? 'This policy still needs your acknowledgment:'
      : 'The deadline to acknowledge this policy has passed:';
  return `
    <p>Hi ${escapeHtml(member.firstName || 'there')},</p>
    <p>${lead}</p>
    <h3>${escapeHtml(policy.title)}</h3>
    <p>${escapeHtml(policy.description)}</p>
    <p>${urgency}</p>
    <p>Category: ${escapeHtml(policy.category)} &middot; Version: ${escapeHtml(policy.version)}</p>
    <p><a href="${escapeHtml(acknowledgeUrl(policy._id))}">Review and acknowledge the policy</a></p>
    <p>Regards,<br/>HR Team</p>
  `;
};

const deliver = async (kind: Kind, policy: IPolicy, member: Recipient): Promise<void> => {
  const userId = await recipientUserId(member);
  if (!userId) return;
  const copy = COPY[kind];
  await notifyUser({
    userId,
    type: copy.type,
    title: copy.title,
    message: `"${policy.title}" ${kind === 'overdue' ? 'is overdue for your acknowledgment.' : 'needs your acknowledgment.'}`,
    category: 'policies',
    policyId: policy._id as mongoose.Types.ObjectId,
  });
  if (!member.email || !(await shouldNotify(userId, 'policies', 'email'))) return;
  try {
    await sendEmail({ to: member.email, subject: copy.subject(policy.title), html: emailBody(kind, policy, member) });
  } catch (error) {
    logger.warn('Policy email failed', { policyId: String(policy._id), error: (error as Error)?.message });
  }
};

/**
 * Tell every targeted member about a newly published version. Idempotent per
 * version: re-publishing an archived policy at the same version stays quiet.
 */
export const notifyPolicyPublished = async (policyId: unknown): Promise<number> => {
  const policy = await Policy.findById(policyId);
  if (!policy || policy.status !== 'published') return 0;
  if (policy.lastNotifiedVersion === policy.version) return 0;

  const claimed = await Policy.findOneAndUpdate(
    { _id: policy._id, lastNotifiedVersion: { $ne: policy.version } },
    { $set: { lastNotifiedVersion: policy.version } },
  );
  if (!claimed) return 0;

  const members = await findTargetedMembers(policy, '_id firstName email userId');
  for (const member of members) await deliver('published', policy, member);
  return members.length;
};

/** Tell targeted members about a new version that requires everyone to sign again. */
export const notifyReacknowledgmentRequired = async (policyId: unknown): Promise<void> => {
  const policy = await Policy.findById(policyId);
  if (!policy || policy.status !== 'published') return;
  await Policy.updateOne({ _id: policy._id }, { $set: { lastNotifiedVersion: policy.version } });
  const members = await findTargetedMembers(policy, '_id firstName email userId');
  for (const member of members) await deliver('published', policy, member);
};

const REMINDER_LEAD_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Daily: remind members with outstanding mandatory policies, and flag overdue ones. */
export const sendPolicyReminders = async (): Promise<void> => {
  const now = new Date();
  const policies = await Policy.find({
    ...inEffectPolicyFilter(now),
    acknowledgmentType: { $in: ['mandatory_immediate', 'mandatory_grace'] },
  });

  for (const policy of policies) {
    const deadline = acknowledgmentDeadline(policy);
    let kind: Kind | null = null;
    if (policy.acknowledgmentType === 'mandatory_immediate') kind = 'reminder';
    else if (deadline && now > deadline) kind = 'overdue';
    else if (deadline && deadline.getTime() - now.getTime() <= REMINDER_LEAD_DAYS * DAY_MS) kind = 'reminder';
    if (!kind) continue;

    const [members, acknowledged] = await Promise.all([
      findTargetedMembers(policy, '_id firstName email userId'),
      acknowledgedMemberIds(policy),
    ]);
    for (const member of members) {
      if (acknowledged.has(String(member._id))) continue;
      await deliver(kind, policy, member);
    }
  }
  logger.info(`[PolicyReminders] checked ${policies.length} mandatory policies`);
};
