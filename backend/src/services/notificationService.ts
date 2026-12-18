import mongoose from 'mongoose';
import nodemailer from 'nodemailer';
import TeamMember from '../models/TeamMember';
import Notification, { INotification } from '../models/Notification';
import User from '../models/User';
import { emitToUser } from '../utils/socketManager';
import { logger } from '../utils/logger';
import { shouldNotify, NotificationCategory } from './notificationPreferenceService';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

const emailConfigured = (): boolean => !!process.env.SMTP_USER;

/** Text going into an HTML email body: names, titles and reasons are user input. */
export const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const appLink = (path: string): string | null => {
  const base = process.env.FRONTEND_URL?.replace(/\/+$/, '');
  return base ? `${base}${path}` : null;
};

/**
 * Send one email if SMTP is configured. Never throws — an undeliverable email
 * must not fail the action that triggered it.
 */
const deliverEmail = async (to: string | undefined | null, subject: string, html: string): Promise<boolean> => {
  if (!to || !emailConfigured()) return false;
  try {
    await transporter.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      html,
    });
    return true;
  } catch (error) {
    logger.warn(`Email to ${to} failed: ${(error as Error)?.message}`);
    return false;
  }
};

/** A plain notification email: escaped title and message plus an optional link. */
const defaultEmailHtml = (title: string, message: string, link?: string | null): string => `
  <h2>${escapeHtml(title)}</h2>
  <p>${escapeHtml(message)}</p>
  ${link ? `<p><a href="${escapeHtml(link)}">Open in Karyam</a></p>` : ''}
`;

export interface NotifyEmailOptions {
  subject?: string;
  /** Pre-built HTML. Callers must escape any user text they put in it. */
  html?: string;
  /** Path inside the frontend (e.g. `/dashboard/meetings`) for the default body. */
  linkPath?: string;
}

/**
 * The one way a notification reaches a person, on every channel.
 *
 * In-app: the row is persisted so the bell has something to show on the next
 * page load, and pushed down the recipient's own socket room so it also arrives
 * live. Email: sent only when the caller asks for it (`email`) and SMTP is
 * configured. Each channel honours the recipient's preference for `category`
 * independently — switching in-app off does not stop the email, and vice versa.
 * Omit `category` only for notifications nobody may opt out of.
 *
 * Returns the in-app notification, or null when none was created. Never throws:
 * a notification that cannot be delivered must not take down the action that
 * triggered it.
 */
export const notifyUser = async (params: {
  userId: mongoose.Types.ObjectId | string | undefined | null;
  type: INotification['type'];
  title: string;
  message: string;
  /** Preference category to honour. Omit for notifications the user cannot opt out of. */
  category?: NotificationCategory;
  /** Also email the recipient (subject to their email preference for `category`). */
  email?: boolean | NotifyEmailOptions;
  taskId?: mongoose.Types.ObjectId | string;
  policyId?: mongoose.Types.ObjectId | string;
  meetingId?: mongoose.Types.ObjectId | string;
  productId?: mongoose.Types.ObjectId | string;
}): Promise<INotification | null> => {
  const { userId, type, title, message, category, email, ...refs } = params;
  if (!userId) return null;

  const recipientId = userId.toString();
  let notification: INotification | null = null;

  try {
    const wantsInApp = !category || (await shouldNotify(recipientId, category, 'inApp'));
    if (wantsInApp) {
      notification = await Notification.create({
        type,
        title,
        message,
        userId: recipientId,
        isRead: false,
        ...refs,
      });

      // `notification:new` is the single event the client listens on.
      emitToUser(recipientId, 'notification:new', notification.toObject());
    }
  } catch (error) {
    logger.error(
      `Failed to deliver ${type} notification to user ${recipientId}: ${(error as Error)?.message}`
    );
  }

  if (email && emailConfigured()) {
    try {
      const wantsEmail = !category || (await shouldNotify(recipientId, category, 'email'));
      if (wantsEmail) {
        const user = await User.findById(recipientId).select('email status').lean<{ email?: string; status?: string }>();
        if (user?.email && user.status !== 'inactive' && user.status !== 'rejected') {
          const options: NotifyEmailOptions = typeof email === 'object' ? email : {};
          const html = options.html
            ?? defaultEmailHtml(title, message, options.linkPath ? appLink(options.linkPath) : null);
          await deliverEmail(user.email, options.subject ?? title, html);
        }
      }
    } catch (error) {
      logger.warn(`Email for ${type} to user ${recipientId} failed: ${(error as Error)?.message}`);
    }
  }

  return notification;
};

/** The login behind a team-member record: its link first, then a matching email. */
const userIdForTeamMember = async (teamMemberId: string): Promise<{ userId: string; firstName?: string } | null> => {
  if (!mongoose.isValidObjectId(teamMemberId)) return null;
  const member = await TeamMember.findById(teamMemberId)
    .select('userId email firstName status')
    .lean<{ userId?: unknown; email?: string; firstName?: string; status?: string }>();
  if (!member || member.status === 'inactive' || member.status === 'terminated') return null;
  if (member.userId) return { userId: String(member.userId), firstName: member.firstName };
  if (!member.email) return null;
  const user = await User.findOne({ email: member.email }).select('_id').lean<{ _id: unknown }>();
  return user ? { userId: String(user._id), firstName: member.firstName } : null;
};

/** Tell a team member their allocations add up to more than 100%. Honours their `allocations` preferences. */
export const sendOverloadAlert = async (teamMemberId: string, utilization: number) => {
  try {
    const target = await userIdForTeamMember(teamMemberId);
    if (!target) return;
    const percent = Math.round(utilization);
    await notifyUser({
      userId: target.userId,
      type: 'ALLOCATION_OVERLOAD',
      category: 'allocations',
      title: 'You are over-allocated',
      message: `Your project allocations add up to ${percent}%. Please review them with your manager.`,
      email: {
        subject: 'Resource overload alert',
        linkPath: '/dashboard/allocations',
      },
    });
  } catch (error) {
    logger.warn(`Overload alert failed for team member ${teamMemberId}: ${(error as Error)?.message}`);
  }
};

/** Tell a team member two of their project allocations clash. Honours their `allocations` preferences. */
export const sendConflictAlert = async (teamMemberId: string, projects: string[]) => {
  try {
    const target = await userIdForTeamMember(teamMemberId);
    if (!target) return;
    const names = projects.filter(Boolean).slice(0, 5);
    await notifyUser({
      userId: target.userId,
      type: 'ALLOCATION_OVERLOAD',
      category: 'allocations',
      title: 'Allocation conflict',
      message: names.length
        ? `Your allocations on ${names.join(', ')} overlap. Please coordinate with the project managers.`
        : 'Two of your project allocations overlap. Please coordinate with the project managers.',
      email: {
        subject: 'Schedule conflict detected',
        linkPath: '/dashboard/allocations',
      },
    });
  } catch (error) {
    logger.warn(`Conflict alert failed for team member ${teamMemberId}: ${(error as Error)?.message}`);
  }
};

/** Post to the configured Slack webhook. Never include personal data — the channel is shared. */
export const sendSlackNotification = async (message: string, channel?: string) => {
  try {
    if (!process.env.SLACK_WEBHOOK_URL) return;

    await fetch(process.env.SLACK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: message,
        channel: channel || '#resource-alerts'
      })
    });
  } catch (error) {
    logger.warn(`Slack notification failed: ${(error as Error)?.message}`);
  }
};

/** Post to the configured Teams webhook. Never include personal data — the channel is shared. */
export const sendTeamsNotification = async (message: string) => {
  try {
    if (!process.env.TEAMS_WEBHOOK_URL) return;

    await fetch(process.env.TEAMS_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        '@type': 'MessageCard',
        '@context': 'http://schema.org/extensions',
        text: message
      })
    });
  } catch (error) {
    logger.warn(`Teams notification failed: ${(error as Error)?.message}`);
  }
};

/**
 * Kept so existing schedulers still compile. Overload alerts are now raised by
 * the daily allocation job (jobs/workJobs.ts), which sends at most one per
 * member per day; running this hourly alerted the same people every hour.
 */
export const checkAndNotifyOverloads = async (): Promise<void> => {
  // Intentionally empty.
};
