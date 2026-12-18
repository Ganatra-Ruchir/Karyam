import { Request, Response } from 'express';
import mongoose from 'mongoose';
import User, { UserRole } from '../models/User';
import { Role } from '../models/Role';
import { logger } from '../utils/logger';
import { isRoot, canGrantPermissions, isReservedRoleName, canonicalRoleName } from '../utils/authorization';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { revokeUserAccess } from '../utils/accessRevocation';
import {
  notifyApplicantOfDecision,
  createTeamMemberStubFor,
} from '../services/signupApprovalService';

const REVIEWABLE_STATUSES = ['pending', 'rejected'] as const;

/** Shape returned to the queue UI. Never includes anything password-adjacent. */
const toQueueRow = (user: any) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  status: user.status,
  role: user.role,
  signupRequestedAt: user.signupRequestedAt ?? user.createdAt,
  reviewedAt: user.reviewedAt,
  rejectionReason: user.rejectionReason,
  reviewedBy: user.reviewedBy && user.reviewedBy.name
    ? { _id: user.reviewedBy._id, name: user.reviewedBy.name, email: user.reviewedBy.email }
    : undefined,
});

/**
 * The approval queue.
 *
 * Scoped to accounts that actually came through self-service signup
 * (`signupRequestedAt` is set) — an admin-created account that happens to be
 * `pending` for another reason is not a signup request and does not belong here.
 */
export const listSignupRequests = async (req: Request, res: Response) => {
  try {
    const requested = String(req.query.status ?? 'pending');
    if (!(REVIEWABLE_STATUSES as readonly string[]).includes(requested) && requested !== 'all') {
      return res.status(400).json({
        success: false,
        message: `status must be one of: ${REVIEWABLE_STATUSES.join(', ')}, all`,
      });
    }

    const filter: any = { signupRequestedAt: { $exists: true } };
    if (requested !== 'all') filter.status = requested;

    const { page, limit, skip } = getPaginationOptions(req);
    const [requests, total] = await Promise.all([
      User.find(filter)
        .select('name email status role signupRequestedAt reviewedAt reviewedBy rejectionReason createdAt')
        .populate('reviewedBy', 'name email')
        .sort({ signupRequestedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    res.json(createPaginatedResponse(requests.map(toQueueRow), total, { page, limit, skip }));
  } catch (error: any) {
    logger.error('Error listing signup requests', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error listing signup requests' });
  }
};

/** Badge count for the nav. Cheap enough to poll. */
export const countPendingSignups = async (_req: Request, res: Response) => {
  try {
    const count = await User.countDocuments({
      status: 'pending',
      signupRequestedAt: { $exists: true },
    });
    res.json({ success: true, count });
  } catch (error: any) {
    logger.error('Error counting pending signups', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error counting pending signups' });
  }
};

/**
 * Approve a signup by giving it a role.
 *
 * The role assignment IS the approval — an account is live because it holds a
 * role, not because a flag says so. The role must be an active Role document
 * (by id, or by exact name): its permissions are what the account receives, so
 * a bare label such as "admin" — which carries no permissions at all — is
 * refused rather than producing a live account that can do nothing. The same
 * superset rule as every other grant applies: an approver cannot hand out
 * permissions they do not themselves hold.
 */
export const approveSignup = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const body = req.body ?? {};
    const requested = typeof body.roleId === 'string' ? body.roleId : body.role;
    const createTeamMember = body.createTeamMember !== false;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid request id' });
    }
    if (!requested || typeof requested !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'A role is required — assigning it is what grants access',
      });
    }
    if (String(id) === String(req.user?._id)) {
      return res.status(403).json({ success: false, message: 'You cannot decide your own request' });
    }

    const applicant = await User.findById(id);
    if (!applicant || !applicant.signupRequestedAt) {
      return res.status(404).json({ success: false, message: 'Signup request not found' });
    }
    if (applicant.status !== 'pending') {
      return res.status(409).json({
        success: false,
        message: 'This request has already been reviewed',
      });
    }

    const grantsRoot = isReservedRoleName(requested) && canonicalRoleName(requested) === UserRole.ROOT;
    let roleDoc: any = null;
    if (grantsRoot) {
      if (!isRoot(req.user)) {
        return res.status(403).json({ success: false, message: 'Only root can assign the root role' });
      }
    } else {
      roleDoc = mongoose.isValidObjectId(requested)
        ? await Role.findOne({ _id: requested, isActive: true })
        : await Role.findOne({ name: requested, isActive: true });
      if (!roleDoc) {
        return res.status(400).json({ success: false, message: 'Choose an active role to assign' });
      }
      const decision = canGrantPermissions(req.user, roleDoc.permissions || []);
      if (decision.ok !== true) {
        return res.status(403).json({ success: false, message: decision.reason });
      }
    }

    // Claim the request atomically so two approvers cannot both decide it.
    const approved = await User.findOneAndUpdate(
      { _id: applicant._id, status: 'pending', signupRequestedAt: { $exists: true } },
      {
        $set: {
          role: grantsRoot ? UserRole.ROOT : UserRole.CUSTOM,
          roles: roleDoc ? [roleDoc._id] : [],
          status: 'active',
          reviewedBy: req.user?._id,
          reviewedAt: new Date(),
          // Same first-login path as an HR-created joiner: acknowledge the
          // mandatory policies before anything else opens up.
          onboardingCompleted: false,
        },
        $unset: { rejectionReason: 1 },
      },
      { new: true },
    );
    if (!approved) {
      return res.status(409).json({ success: false, code: 'TRANSITION_CONFLICT', message: 'This request has already been reviewed' });
    }
    const roleName = grantsRoot ? UserRole.ROOT : roleDoc.name;

    let teamMemberId: mongoose.Types.ObjectId | null = null;
    if (createTeamMember) {
      teamMemberId = await createTeamMemberStubFor(approved);
    }

    await notifyApplicantOfDecision(approved, 'approved');

    // Anything opened while the account was pending ends now; the holder signs
    // in again and starts with the role's permissions.
    await revokeUserAccess(approved._id, { reason: 'Your account was approved. Sign in again to continue.' });

    logger.info('Signup approved', {
      userId: String(applicant._id),
      role: roleName,
      by: String(req.user?._id),
    });

    res.json({
      success: true,
      message: `${approved.name} has been approved`,
      user: toQueueRow(approved.toObject()),
      teamMemberId,
      // Surfaced so the UI can tell the approver the HR record still needs
      // completing rather than leaving them to discover the placeholders.
      teamMemberStubCreated: !!teamMemberId,
    });
  } catch (error: any) {
    logger.error('Error approving signup', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error approving signup' });
  }
};

/**
 * Decline a signup.
 *
 * The record is kept rather than deleted: the address stays claimed so the queue
 * cannot be re-spammed with it, and there is a trail of who decided what.
 */
export const rejectSignup = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid request id' });
    }
    // A rejection always says why — the applicant is told the reason.
    if (reason.length < 5) {
      return res.status(400).json({ success: false, message: 'Give a reason for declining (at least 5 characters)' });
    }
    if (reason.length > 500) {
      return res.status(400).json({ success: false, message: 'Reason must be 500 characters or fewer' });
    }

    const applicant = await User.findById(id);
    if (!applicant || !applicant.signupRequestedAt) {
      return res.status(404).json({ success: false, message: 'Signup request not found' });
    }
    if (applicant.status !== 'pending') {
      return res.status(409).json({
        success: false,
        message: 'This request has already been reviewed',
      });
    }

    const rejected = await User.findOneAndUpdate(
      { _id: applicant._id, status: 'pending', signupRequestedAt: { $exists: true } },
      {
        $set: {
          status: 'rejected',
          reviewedBy: req.user?._id,
          reviewedAt: new Date(),
          rejectionReason: reason,
        },
      },
      { new: true },
    );
    if (!rejected) {
      return res.status(409).json({ success: false, code: 'TRANSITION_CONFLICT', message: 'This request has already been reviewed' });
    }

    await notifyApplicantOfDecision(rejected, 'rejected', reason);
    await revokeUserAccess(rejected._id, { reason: 'Your account request was declined' });

    logger.info('Signup rejected', { userId: String(rejected._id), by: String(req.user?._id) });

    res.json({
      success: true,
      message: 'The request was declined',
      user: toQueueRow(rejected.toObject()),
    });
  } catch (error: any) {
    logger.error('Error rejecting signup', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error rejecting signup' });
  }
};
