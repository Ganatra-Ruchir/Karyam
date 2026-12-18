import mongoose from 'mongoose';
import User, { IUser, UserRole } from '../models/User';
import { Role } from '../models/Role';
import { logger } from '../utils/logger';
import { notify } from '../utils/realtime';
import { notifyUser } from './notificationService';
import { sendEmail } from '../utils/emailService';

/**
 * Who is allowed to act on the signup queue: root, plus anyone holding
 * `approve_signups` through an active role or as a direct grant.
 *
 * Resolved by query rather than by role label — `admin` and `super_admin` carry
 * no built-in power in this codebase (see utils/authorization.ts), so a label
 * would find the wrong people.
 */
export const findSignupApprovers = async (): Promise<IUser[]> => {
  const rolesWithPermission = await Role.find({
    permissions: 'approve_signups',
    isActive: { $ne: false },
  }).select('_id').lean();

  return User.find({
    status: 'active',
    $or: [
      { role: UserRole.ROOT },
      { roles: { $in: rolesWithPermission.map(r => r._id) } },
      { customPermissions: 'approve_signups' },
    ],
  }).select('_id name email').lean() as unknown as IUser[];
};

/**
 * Raise the in-app notification (and a socket nudge) that puts a new request in
 * front of an approver. Best-effort by design: the request is already recorded
 * and the queue is visible in the UI whether or not this lands.
 */
export const notifyApproversOfSignup = async (applicant: IUser): Promise<void> => {
  const approvers = await findSignupApprovers();
  if (approvers.length === 0) {
    // Worth shouting about: a deployment with nobody able to approve means every
    // signup sits in the queue forever with no one told.
    logger.warn('A signup request arrived but no user holds approve_signups', {
      applicant: applicant.email,
    });
    return;
  }

  const title = 'New signup awaiting approval';
  const message = `${applicant.name} (${applicant.email}) has requested access.`;

  for (const approver of approvers) {
    await notifyUser({
      userId: approver._id,
      type: 'SIGNUP_PENDING_APPROVAL',
      title,
      message,
    });
  }
  // A signal to refetch the queue — the details are behind approve_signups.
  notify('signupRequest:new', { userId: String(applicant._id) }, {
    users: approvers.map((a) => a._id),
    permissions: ['approve_signups'],
  });
};

/** Tells the applicant the outcome, in-app and by email. Never throws. */
export const notifyApplicantOfDecision = async (
  applicant: IUser,
  decision: 'approved' | 'rejected',
  reason?: string,
): Promise<void> => {
  const approved = decision === 'approved';
  const title = approved ? 'Your account has been approved' : 'Your account request was declined';
  const message = approved
    ? 'You now have access to the portal. Sign in to get started.'
    : reason
      ? `Your request was declined: ${reason}`
      : 'Your request was declined. Contact your administrator for details.';

  // notifyUser persists the notice and pushes it to the bell in one step, and
  // reports its own failures — a decision must still stand if the notice fails.
  await notifyUser({
    userId: applicant._id,
    type: approved ? 'SIGNUP_APPROVED' : 'SIGNUP_REJECTED',
    title,
    message,
  });
  notify(approved ? 'signup:approved' : 'signup:rejected', { userId: String(applicant._id) }, { users: [applicant._id] });

  try {
    await sendEmail({
      to: applicant.email,
      subject: title,
      html: `<p>Hi ${applicant.name},</p><p>${message}</p>`,
    });
  } catch (error: any) {
    // An undelivered email must not fail the decision — it is already recorded.
    logger.warn('Could not email the signup decision', {
      userId: String(applicant._id),
      error: error?.message,
    });
  }
};

/**
 * Creates the TeamMember record that the HR side of the portal keys off.
 *
 * The stub carries placeholders for everything signup does not ask for — phone,
 * salary, field — exactly like the auto-create in `getMyTeamMember`. HR
 * completes it afterwards. Returns null when a record already exists or the
 * create fails; the caller treats that as non-fatal, because an approval that
 * rolls back over a secondary record would be worse than one with a missing one.
 */
export const createTeamMemberStubFor = async (
  user: IUser,
): Promise<mongoose.Types.ObjectId | null> => {
  try {
    const TeamMember = (await import('../models/TeamMember')).default;

    const existing = await TeamMember.findOne({ userId: user._id }).select('_id').lean();
    if (existing) return existing._id as mongoose.Types.ObjectId;

    const nameParts = (user.name || 'User').trim().split(/\s+/);
    const firstName = nameParts[0] || 'User';
    // The schema requires these; the values say plainly that HR has yet to fill
    // them in rather than looking like real data.
    const lastName = nameParts.slice(1).join(' ') || '-';

    const teamMember = await TeamMember.create({
      // Same TM-AUTO- prefix as the getMyTeamMember stub, so the sequence
      // counter's `TM-\d+` bootstrap regex cannot seed itself from a timestamp.
      teamMemberId: `TM-AUTO-${Date.now()}`,
      firstName,
      lastName,
      email: user.email,
      phone: 'Not provided',
      position: 'To be assigned',
      salary: 0,
      salaryType: 'monthly',
      hireDate: new Date(),
      status: 'active',
      userId: user._id,
    });

    logger.info('Created team member stub for approved signup', {
      userId: String(user._id),
      teamMemberId: String(teamMember._id),
    });
    return teamMember._id as mongoose.Types.ObjectId;
  } catch (error: any) {
    logger.warn('Could not create a team member stub for an approved signup', {
      userId: String(user._id),
      error: error?.message,
    });
    return null;
  }
};
