import { Request, Response } from 'express';
import mongoose from 'mongoose';
import {
  PersonalInfoUpdate, Reimbursement, CertificateRequest, Asset,
  ReimbursementApprovalStage, ReimbursementRouting,
} from '../models/SelfService';
import { holdsAllPermissions, refuseSelfDecision, isRoot } from '../utils/authorization';
import { PermissionName } from '../constants/permissions';
import { parseDate } from '../utils/parseDate';
import { resolveOrLinkTeamMember } from '../utils/teamMemberResolver';
import { pickFields } from '../utils/pickFields';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';
import { toPaise, formatINRFromPaise } from '../services/finance/money';
import {
  directReportIds, hasReports, isManagerOf, managerOf, teamMemberIdOfUser, userIdOfTeamMember,
} from '../services/finance/reportingLine';
import { announceStage } from '../services/finance/approvalNotifications';
import Payslip from '../models/payroll/Payslip';
import PayrollRun from '../models/payroll/PayrollRun';
import { streamPayslipPdf } from '../services/payroll/payslipPdf';

/** Fields of a team member a self-service list may show. Never salary or personal data. */
const MEMBER_SUMMARY = 'firstName lastName teamMemberId department position';

const holdsAny = (user: any, permissions: PermissionName[]): boolean =>
  permissions.some((p) => holdsAllPermissions(user, [p]));

/**
 * The caller's own team member id for a request they are FILING, linking or
 * creating their record if they have none yet — the same thing check-in does.
 * Always the caller's own: a `teamMember` in the body is ignored, so nobody files
 * a request in someone else's name.
 */
const ownTeamMemberIdForFiling = async (user: any): Promise<string | null> => {
  try {
    return String(await resolveOrLinkTeamMember(user));
  } catch (err) {
    logger.warn('Could not resolve team member for self-service filing', { error: (err as Error)?.message });
    return null;
  }
};

/**
 * Resolve the `teamMember` filter for a self-service list endpoint.
 *
 * A caller holding `broadPermission` may read any team member's records and may
 * narrow the set with `?teamMember=<id>`. Everyone else is pinned to their own
 * linked record no matter what they pass. `null` means "no linked record":
 * answer with an empty list rather than an unscoped query.
 */
const resolveTeamMemberScope = async (
  user: any,
  broadPermission: PermissionName,
  requestedTeamMember?: unknown,
): Promise<{ teamMember?: string } | null> => {
  if (holdsAllPermissions(user, [broadPermission])) {
    return typeof requestedTeamMember === 'string' && mongoose.Types.ObjectId.isValid(requestedTeamMember)
      ? { teamMember: requestedTeamMember }
      : {};
  }
  const teamMemberId = await teamMemberIdOfUser(user);
  if (!teamMemberId) return null;
  return { teamMember: teamMemberId };
};

const reasonText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

// ─── Personal info updates ──────────────────────────────────────────────────

export const getPersonalInfoUpdates = async (req: Request, res: Response) => {
  try {
    const { teamMember, status } = req.query;
    const user = (req as any).user;

    const scope = await resolveTeamMemberScope(user, 'approve_personal_info_update', teamMember);
    if (!scope) return res.json([]);

    const filter: any = { ...scope };
    if (typeof status === 'string' && status) filter.status = status;
    const updates = await PersonalInfoUpdate.find(filter)
      .populate('teamMember', MEMBER_SUMMARY)
      .populate('approvedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(updates);
  } catch (error: any) {
    logger.error('Error fetching personal info updates', { error: error?.message });
    res.status(500).json({ message: 'Error fetching personal info updates' });
  }
};

export const createPersonalInfoUpdate = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;

    const ownTeamMemberId = await ownTeamMemberIdForFiling(user);
    if (!ownTeamMemberId) {
      return res.status(400).json({ message: 'Your account could not be linked to a team member profile. Please contact HR.' });
    }

    const update = new PersonalInfoUpdate({
      ...pickFields(req.body, ['updateType', 'currentData', 'proposedData', 'reason']),
      teamMember: ownTeamMemberId,
    });
    await update.save();
    await update.populate('teamMember', MEMBER_SUMMARY);

    // Ids only: a bank-detail change must never cross a broadcast channel.
    notify('personalInfoUpdate:created', { _id: String(update._id), status: update.status }, {
      users: [user._id],
      permissions: ['approve_personal_info_update'],
    });

    res.status(201).json(update);
  } catch (error: any) {
    logger.error('Error creating personal info update', { error: error?.message });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating update request' });
  }
};

export const updatePersonalInfoStatus = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status, rejectionReason } = req.body;

    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({ success: false, message: "status must be 'approved' or 'rejected'" });
    }

    const existing = await PersonalInfoUpdate.findById(req.params.id).select('teamMember status').lean();
    if (!existing) return res.status(404).json({ message: 'Update request not found' });

    const refusal = await refuseSelfDecision(user, { teamMemberId: existing.teamMember });
    if (refusal) return res.status(403).json({ success: false, message: refusal });

    const reason = reasonText(rejectionReason);
    if (status === 'rejected' && reason.length < 10) {
      return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required to reject a request' });
    }

    const update = await transition(PersonalInfoUpdate, req.params.id, 'pending', {
      $set: {
        status,
        approvedBy: user._id,
        approvedAt: new Date(),
        ...(status === 'rejected' ? { rejectionReason: reason } : {}),
      },
    });
    if (!update) return res.status(409).json(TRANSITION_CONFLICT);
    await update.populate('teamMember', MEMBER_SUMMARY);

    const subjectUserId = await userIdOfTeamMember(existing.teamMember);
    notify('personalInfoUpdate:statusChanged', { _id: String(update._id), status }, {
      users: [subjectUserId],
      permissions: ['approve_personal_info_update'],
    });

    res.json(update);
  } catch (error: any) {
    logger.error('Error deciding personal info update', { error: error?.message });
    res.status(400).json({ message: 'Error updating request' });
  }
};

// ─── Reimbursements ─────────────────────────────────────────────────────────
//
// Sequential two-stage chain:
//   member-submitted:  management (the member's manager, or an admin) → finance
//   manager-submitted: management (an admin only)                      → finance
// Each stage gates the next, a rejection ends the claim, and a rejection always
// carries a reason. Payment is a separate finance duty after full approval.

/** Holders of any of these see every claim; everyone else sees their own and their reports'. */
const REIMBURSEMENT_ORG_WIDE: PermissionName[] = [
  'approve_reimbursement_admin',
  'approve_reimbursement_finance',
  'process_reimbursement',
];

const seedChain = () => [
  { stage: 'management' as const, status: 'pending' as const },
  { stage: 'finance' as const, status: 'pending' as const },
];

/** Who may clear `stage` for a claim with this routing. */
export const reimbursementStagePermissions = (
  stage: ReimbursementApprovalStage,
  routing: ReimbursementRouting,
): { orgWide: PermissionName[]; managerOnly: PermissionName[] } => {
  if (stage === 'finance') return { orgWide: ['approve_reimbursement_finance'], managerOnly: [] };
  return routing === 'manager'
    ? { orgWide: ['approve_reimbursement_admin'], managerOnly: [] }
    : { orgWide: ['approve_reimbursement_admin'], managerOnly: ['approve_reimbursement'] };
};

/** May `user` clear `stage` on a claim filed by `subjectTeamMemberId`? */
export const canClearReimbursementStage = async (
  user: any,
  stage: ReimbursementApprovalStage,
  routing: ReimbursementRouting,
  subjectTeamMemberId: unknown,
): Promise<boolean> => {
  if (isRoot(user)) return true;
  const { orgWide, managerOnly } = reimbursementStagePermissions(stage, routing);
  if (holdsAny(user, orgWide)) return true;
  return managerOnly.length > 0 && holdsAny(user, managerOnly) && (await isManagerOf(user, subjectTeamMemberId));
};

const routingOf = async (claim: any): Promise<ReimbursementRouting> =>
  claim.routing ?? ((await hasReports(claim.teamMember?._id ?? claim.teamMember)) ? 'manager' : 'member');

/** Notify whoever clears the next stage, and the claimant. */
async function announceReimbursement(claim: any, outcome: 'submitted' | 'approved' | 'rejected' | 'paid'): Promise<void> {
  const subjectId = claim.teamMember?._id ?? claim.teamMember;
  const requester = await userIdOfTeamMember(subjectId);
  const label = `"${claim.title ?? claim.category}" (${formatINRFromPaise(claim.amountPaise ?? Math.round((claim.amount ?? 0) * 100))})`;
  const payload = { _id: String(claim._id), status: claim.status };
  const next = (claim.approvalChain ?? []).find((s: any) => s.status === 'pending');

  if (outcome === 'rejected') {
    announceStage({
      event: 'reimbursement:statusChanged',
      payload,
      requesterUserIds: [requester],
      requesterType: 'REIMBURSEMENT_REJECTED',
      requesterTitle: 'Reimbursement rejected',
      requesterMessage: `Your claim ${label} was rejected: ${claim.rejectionReason ?? ''}`.trim(),
    });
    return;
  }
  if (outcome === 'paid') {
    announceStage({
      event: 'reimbursement:statusChanged',
      payload,
      requesterUserIds: [requester],
      requesterTitle: 'Reimbursement paid',
      requesterMessage: `Your claim ${label} has been paid.`,
    });
    return;
  }

  if (claim.status === 'approved') {
    announceStage({
      event: 'reimbursement:statusChanged',
      payload,
      nextApprovers: { permissions: ['process_reimbursement'] },
      approverTitle: 'Reimbursement ready for payment',
      approverMessage: `A claim ${label} is fully approved and awaiting payment.`,
      requesterUserIds: [requester],
      requesterType: 'REIMBURSEMENT_APPROVED',
      requesterTitle: 'Reimbursement approved',
      requesterMessage: `Your claim ${label} was approved and will be paid by finance.`,
    });
    return;
  }

  if (!next) return;
  const routing = await routingOf(claim);
  const { orgWide, managerOnly } = reimbursementStagePermissions(next.stage, routing);
  const manager = managerOnly.length ? await managerOf(subjectId) : null;
  announceStage({
    event: outcome === 'submitted' ? 'reimbursement:created' : 'reimbursement:statusChanged',
    payload,
    nextApprovers: { users: manager?.userId ? [manager.userId] : [], permissions: orgWide },
    approverTitle: 'Reimbursement awaiting your approval',
    approverMessage: `A claim ${label} is waiting at the ${next.stage} stage.`,
    ...(outcome === 'approved'
      ? {
          requesterUserIds: [requester],
          requesterTitle: 'Reimbursement moved to finance',
          requesterMessage: `Your claim ${label} cleared the management stage.`,
        }
      : {}),
  });
}

export const getReimbursements = async (req: Request, res: Response) => {
  try {
    const { teamMember, status } = req.query;
    const user = (req as any).user;
    const filter: any = {};

    if (isRoot(user) || holdsAny(user, REIMBURSEMENT_ORG_WIDE)) {
      if (typeof teamMember === 'string' && mongoose.Types.ObjectId.isValid(teamMember)) filter.teamMember = teamMember;
    } else {
      const own = await teamMemberIdOfUser(user);
      const visible: string[] = own ? [own] : [];
      if (holdsAny(user, ['view_reimbursements', 'approve_reimbursement'])) {
        visible.push(...(await directReportIds(user)).map(String));
      }
      if (!visible.length) return res.json([]);
      const requested = typeof teamMember === 'string' ? teamMember : '';
      filter.teamMember = requested && visible.includes(requested) ? requested : { $in: visible };
    }

    if (typeof status === 'string' && status) filter.status = status;
    const reimbursements = await Reimbursement.find(filter)
      .populate('teamMember', MEMBER_SUMMARY)
      .populate('approvedBy', 'name email')
      .populate('paidBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(reimbursements);
  } catch (error: any) {
    logger.error('Error fetching reimbursements', { error: error?.message });
    res.status(500).json({ message: 'Error fetching reimbursements' });
  }
};

const REQUIRED_REIMBURSEMENT_TEXT_FIELDS = [
  ['title', 'Title'],
  ['role', 'Role'],
  ['purpose', 'Purpose'],
  ['projectName', 'Project name'],
  ['paidTo', 'Paid to'],
] as const;

export const createReimbursement = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;

    const ownTeamMemberId = await ownTeamMemberIdForFiling(user);
    if (!ownTeamMemberId) {
      return res.status(400).json({ message: 'Your account could not be linked to a team member profile. Please contact HR.' });
    }

    for (const [field, label] of REQUIRED_REIMBURSEMENT_TEXT_FIELDS) {
      const value = req.body[field];
      if (typeof value !== 'string' || !value.trim()) {
        return res.status(400).json({ success: false, message: `${label} is required` });
      }
    }

    // `totalAmount` is what the form sends; `amount` is accepted so existing clients keep working.
    const amountPaise = toPaise(req.body.totalAmount ?? req.body.amount);
    if (amountPaise === null || amountPaise === 0) {
      return res.status(400).json({ success: false, message: 'Total amount must be a positive value' });
    }

    const date = parseDate(req.body.dateOfReimbursement ?? req.body.date);
    if (!date) {
      return res.status(400).json({ success: false, message: 'Date of reimbursement must be a valid date' });
    }

    const billAvailable = req.body.billAvailable === true || req.body.billAvailable === 'true';
    const files = ((req as any).files as Express.Multer.File[] | undefined) ?? [];
    const receipts = files.map((file) => `/uploads/receipts/${file.filename}`);
    // "Bill available: yes" makes the upload mandatory — otherwise the claim
    // asserts evidence exists while carrying none.
    if (billAvailable && receipts.length === 0) {
      return res.status(400).json({ success: false, message: 'A bill must be uploaded when a bill is marked available' });
    }

    const routing: ReimbursementRouting = (await hasReports(ownTeamMemberId)) ? 'manager' : 'member';

    const reimbursement = new Reimbursement({
      teamMember: ownTeamMemberId,
      category: req.body.category,
      amountPaise,
      // Rupee mirror for existing readers; amountPaise stays authoritative.
      amount: amountPaise / 100,
      date,
      description: req.body.description,
      receipts,
      title: req.body.title.trim(),
      role: req.body.role.trim(),
      purpose: req.body.purpose.trim(),
      projectName: req.body.projectName.trim(),
      paidTo: req.body.paidTo.trim(),
      billAvailable,
      status: 'pending',
      routing,
      approvalChain: seedChain(),
      history: [{ action: 'submitted', by: user._id, at: new Date() }],
    });
    await reimbursement.save();
    await reimbursement.populate('teamMember', MEMBER_SUMMARY);

    void announceReimbursement(reimbursement, 'submitted');

    res.status(201).json(reimbursement);
  } catch (error: any) {
    logger.error('Error creating reimbursement', { error: error?.message });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating reimbursement' });
  }
};

export const updateReimbursement = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status, rejectionReason, stage, paymentReference } = req.body;

    const existing = await Reimbursement.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Reimbursement not found' });

    const refusal = await refuseSelfDecision(user, { teamMemberId: existing.teamMember });
    if (refusal) return res.status(403).json({ success: false, message: refusal });

    if (existing.status === 'paid' || existing.status === 'rejected') {
      return res.status(409).json({ success: false, message: `Reimbursement is already ${existing.status} and cannot be changed` });
    }

    // ── Payment ──────────────────────────────────────────────────────────────
    if (status === 'paid') {
      if (!holdsAllPermissions(user, ['process_reimbursement'])) {
        return res.status(403).json({ success: false, message: 'Insufficient permissions', required: 'process_reimbursement' });
      }
      const now = new Date();
      const paid = await transition(Reimbursement, req.params.id, 'approved', {
        $set: {
          status: 'paid',
          paidAt: now,
          paidBy: user._id,
          ...(reasonText(paymentReference) ? { paymentReference: reasonText(paymentReference).slice(0, 200) } : {}),
        },
        $push: { history: { action: 'paid', by: user._id, at: now } },
      });
      if (!paid) {
        return res.status(409).json(
          existing.status === 'approved' ? TRANSITION_CONFLICT : { success: false, message: 'Only an approved reimbursement can be marked paid' },
        );
      }
      await paid.populate('teamMember', MEMBER_SUMMARY);
      void announceReimbursement(paid, 'paid');
      return res.json(paid);
    }

    if (status !== 'approved' && status !== 'rejected') {
      return res.status(400).json({ success: false, message: "status must be 'approved', 'rejected' or 'paid'" });
    }

    // ── Sequential approval ──────────────────────────────────────────────────
    const legacy = !existing.approvalChain?.length;
    const chain = legacy ? seedChain() : existing.approvalChain.map((s: any) => (s.toObject ? s.toObject() : s));
    const index = chain.findIndex((s: any) => s.status === 'pending');
    if (index < 0) {
      return res.status(409).json({ success: false, message: 'There is no outstanding approval stage on this reimbursement' });
    }
    const target = chain[index];
    if (stage && stage !== target.stage) {
      return res.status(409).json({ success: false, message: `The ${target.stage} stage has to be decided first` });
    }

    const routing = await routingOf(existing);
    if (!(await canClearReimbursementStage(user, target.stage, routing, existing.teamMember))) {
      const { orgWide, managerOnly } = reimbursementStagePermissions(target.stage, routing);
      return res.status(403).json({
        success: false,
        message: managerOnly.length
          ? `The ${target.stage} stage is cleared by the claimant's own manager or an admin-level approver`
          : `Insufficient permissions for the ${target.stage} approval stage`,
        required: [...orgWide, ...managerOnly],
      });
    }

    // Two different people must clear the two stages.
    const clearedEarlier = chain.find((s: any, i: number) => i !== index && s.approver && String(s.approver) === String(user._id));
    if (clearedEarlier) {
      return res.status(403).json({
        success: false,
        message: `You already actioned the ${clearedEarlier.stage} stage; a second approver is required`,
      });
    }

    const reason = reasonText(rejectionReason);
    if (status === 'rejected' && reason.length < 10) {
      return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required to reject a reimbursement' });
    }

    const now = new Date();
    const isLast = index === chain.length - 1;
    const set: Record<string, unknown> = { routing };
    if (legacy) {
      chain[index] = { ...target, status, approver: user._id, actedAt: now, ...(reason ? { reason } : {}) };
      set.approvalChain = chain;
    } else {
      set[`approvalChain.${index}.status`] = status;
      set[`approvalChain.${index}.approver`] = user._id;
      set[`approvalChain.${index}.actedAt`] = now;
      if (reason) set[`approvalChain.${index}.reason`] = reason;
    }
    if (status === 'rejected') {
      set.status = 'rejected';
      set.rejectionReason = reason;
    } else if (isLast) {
      set.status = 'approved';
      set.approvedBy = user._id;
      set.approvedAt = now;
    }

    // The stage's own pending state is part of the filter, so a concurrent
    // decision (or a rejection landing first) makes this one a no-op → 409.
    const where = legacy
      ? { $or: [{ approvalChain: { $size: 0 } }, { approvalChain: { $exists: false } }] }
      : { [`approvalChain.${index}.status`]: 'pending' };
    const updated = await transition(Reimbursement, req.params.id, 'pending', {
      $set: set,
      $push: { history: { action: status, stage: target.stage, by: user._id, at: now, ...(reason ? { reason } : {}) } },
    }, { where: where as any });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await updated.populate('teamMember', MEMBER_SUMMARY);
    await updated.populate('approvedBy', 'name email');
    void announceReimbursement(updated, status);

    res.json(updated);
  } catch (error: any) {
    logger.error('Error deciding reimbursement', { error: error?.message });
    res.status(400).json({ message: 'Error updating reimbursement' });
  }
};

// ─── Certificate requests ───────────────────────────────────────────────────

export const getCertificateRequests = async (req: Request, res: Response) => {
  try {
    const { teamMember, status } = req.query;
    const user = (req as any).user;

    const scope = await resolveTeamMemberScope(user, 'view_certificates', teamMember);
    if (!scope) return res.json([]);

    const filter: any = { ...scope };
    if (typeof status === 'string' && status) filter.status = status;
    const requests = await CertificateRequest.find(filter)
      .populate('teamMember', MEMBER_SUMMARY)
      .populate('issuedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(requests);
  } catch (error: any) {
    logger.error('Error fetching certificate requests', { error: error?.message });
    res.status(500).json({ message: 'Error fetching certificate requests' });
  }
};

export const createCertificateRequest = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;

    const ownTeamMemberId = await ownTeamMemberIdForFiling(user);
    if (!ownTeamMemberId) {
      return res.status(400).json({ message: 'Your account could not be linked to a team member profile. Please contact HR.' });
    }

    const request = new CertificateRequest({
      ...pickFields(req.body, ['type', 'purpose', 'addressedTo']),
      teamMember: ownTeamMemberId,
    });
    await request.save();
    await request.populate('teamMember', MEMBER_SUMMARY);

    notify('certificateRequest:created', { _id: String(request._id), status: request.status }, {
      users: [user._id],
      permissions: ['approve_certificate'],
    });

    res.status(201).json(request);
  } catch (error: any) {
    logger.error('Error creating certificate request', { error: error?.message });
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating certificate request' });
  }
};

const CERTIFICATE_FROM: Record<string, string[]> = {
  approved: ['pending'],
  rejected: ['pending', 'approved'],
  issued: ['pending', 'approved'],
};

export const updateCertificateRequest = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status, rejectionReason, certificateUrl } = req.body;

    if (!CERTIFICATE_FROM[status]) {
      return res.status(400).json({ success: false, message: "status must be 'approved', 'rejected' or 'issued'" });
    }

    // Issuing the document is a separate duty from approving the request.
    const required: PermissionName = status === 'issued' ? 'generate_certificate' : 'approve_certificate';
    if (!holdsAllPermissions(user, [required])) {
      return res.status(403).json({ success: false, message: 'Insufficient permissions', required });
    }

    const existing = await CertificateRequest.findById(req.params.id).select('teamMember').lean();
    if (!existing) return res.status(404).json({ message: 'Certificate request not found' });

    const refusal = await refuseSelfDecision(user, { teamMemberId: existing.teamMember });
    if (refusal) return res.status(403).json({ success: false, message: refusal });

    const reason = reasonText(rejectionReason);
    if (status === 'rejected' && reason.length < 10) {
      return res.status(400).json({ success: false, message: 'A reason of at least 10 characters is required to reject a request' });
    }

    const set: Record<string, unknown> = { status };
    if (status === 'issued') {
      set.issuedBy = user._id;
      set.issuedAt = new Date();
      if (typeof certificateUrl === 'string' && /^https?:\/\//i.test(certificateUrl)) set.certificateUrl = certificateUrl;
    } else if (status === 'rejected') {
      set.rejectionReason = reason;
    }

    const request = await transition(CertificateRequest, req.params.id, CERTIFICATE_FROM[status], { $set: set });
    if (!request) return res.status(409).json(TRANSITION_CONFLICT);
    await request.populate('teamMember', MEMBER_SUMMARY);

    notify('certificateRequest:statusChanged', { _id: String(request._id), status }, {
      users: [await userIdOfTeamMember(existing.teamMember)],
      permissions: ['approve_certificate'],
    });

    res.json(request);
  } catch (error: any) {
    logger.error('Error deciding certificate request', { error: error?.message });
    res.status(400).json({ message: 'Error updating certificate request' });
  }
};

// ─── Assets ─────────────────────────────────────────────────────────────────

const ASSET_FIELDS = ['teamMember', 'assetType', 'assetName', 'serialNumber', 'assignedDate', 'returnDate', 'status', 'condition', 'notes'] as const;

export const getAssets = async (req: Request, res: Response) => {
  try {
    const { teamMember, status } = req.query;
    const user = (req as any).user;

    const scope = await resolveTeamMemberScope(user, 'view_assets', teamMember);
    if (!scope) return res.json([]);

    const filter: any = { ...scope };
    if (typeof status === 'string' && status) filter.status = status;
    const assets = await Asset.find(filter).populate('teamMember', MEMBER_SUMMARY).sort({ assignedDate: -1 }).limit(1000);
    res.json(assets);
  } catch (error: any) {
    logger.error('Error fetching assets', { error: error?.message });
    res.status(500).json({ message: 'Error fetching assets' });
  }
};

export const createAsset = async (req: Request, res: Response) => {
  try {
    const asset = new Asset(pickFields(req.body, ASSET_FIELDS));
    await asset.save();
    await asset.populate('teamMember', MEMBER_SUMMARY);
    res.status(201).json(asset);
  } catch (error: any) {
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error creating asset' });
  }
};

export const updateAsset = async (req: Request, res: Response) => {
  try {
    const asset = await Asset.findByIdAndUpdate(
      req.params.id,
      { $set: pickFields(req.body, ASSET_FIELDS) },
      { new: true, runValidators: true },
    ).populate('teamMember', MEMBER_SUMMARY);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    res.json(asset);
  } catch (error: any) {
    res.status(400).json({ message: error?.name === 'ValidationError' ? error.message : 'Error updating asset' });
  }
};

export const deleteAsset = async (req: Request, res: Response) => {
  try {
    const asset = await Asset.findByIdAndDelete(req.params.id);
    if (!asset) return res.status(404).json({ message: 'Asset not found' });
    res.json({ message: 'Asset deleted' });
  } catch (error: any) {
    res.status(400).json({ message: 'Error deleting asset' });
  }
};

// ─── Payslips ───────────────────────────────────────────────────────────────
// A payslip is the output of an approved payroll run, and reaches its member
// only once its release has been approved. `view_payslips` reads anyone's
// released payslips.

const RELEASED = ['approved', 'sent'];
const FROZEN_RUN = ['approved', 'paid', 'locked'];

export const getPayslips = async (req: Request, res: Response) => {
  try {
    const { teamMember } = req.query;
    const user = (req as any).user;
    const scope = await resolveTeamMemberScope(user, 'view_payslips', teamMember);
    if (!scope) return res.json([]);
    const teamMemberId = scope.teamMember ?? (await teamMemberIdOfUser(user));
    if (!teamMemberId) return res.json([]);

    const frozenRuns = await PayrollRun.find({ status: { $in: FROZEN_RUN } }).select('_id').lean();
    const payslips = await Payslip.find({
      teamMember: teamMemberId,
      releaseStatus: { $in: RELEASED },
      run: { $in: frozenRuns.map((r) => r._id) },
    })
      .select('year month runType grossPaise totalDeductionsPaise netPaise releaseStatus attendance.payableDays attendance.calendarDays createdAt')
      .sort({ year: -1, month: -1, createdAt: -1 })
      .limit(Math.min(Math.max(Number(req.query.limit) || 60, 1), 60))
      .lean();
    // netSalary mirrors netPaise in rupees for older readers.
    res.json(payslips.map((p: any) => ({ ...p, netSalary: (p.netPaise ?? 0) / 100 })));
  } catch (error: any) {
    logger.error('Error fetching payslips', { error: error?.message });
    res.status(500).json({ message: 'Error fetching payslips' });
  }
};

export const downloadPayslip = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const payslip = await Payslip.findById(req.params.id);
    if (!payslip) return res.status(404).json({ message: 'Payslip not found' });

    const run = await PayrollRun.findById(payslip.run).select('status').lean();
    const released = RELEASED.includes(payslip.releaseStatus) && !!run && FROZEN_RUN.includes(run.status);
    const own = String(payslip.teamMember) === (await teamMemberIdOfUser(user));
    const broad = holdsAllPermissions(user, ['view_payslips']);
    if (!own && !broad) return res.status(403).json({ success: false, message: 'Access denied' });
    if (!released) return res.status(409).json({ success: false, message: 'This payslip has not been released yet' });
    await streamPayslipPdf(res, payslip);
  } catch (error: any) {
    logger.error('Error generating payslip', { error: error?.message });
    if (!res.headersSent) res.status(500).json({ message: 'Error generating payslip' });
  }
};

// ─── Dashboard ──────────────────────────────────────────────────────────────

export const getDashboardStats = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const teamMemberId = await teamMemberIdOfUser(user);

    if (!teamMemberId) {
      return res.json({ pendingInfoUpdates: 0, pendingReimbursements: 0, pendingCertificates: 0, assignedAssets: 0 });
    }

    const [personalInfoUpdates, reimbursements, certificates, assets] = await Promise.all([
      PersonalInfoUpdate.countDocuments({ teamMember: teamMemberId, status: 'pending' }),
      Reimbursement.countDocuments({ teamMember: teamMemberId, status: { $in: ['pending', 'approved'] } }),
      CertificateRequest.countDocuments({ teamMember: teamMemberId, status: { $in: ['pending', 'approved'] } }),
      Asset.countDocuments({ teamMember: teamMemberId, status: 'assigned' }),
    ]);

    res.json({
      pendingInfoUpdates: personalInfoUpdates,
      pendingReimbursements: reimbursements,
      pendingCertificates: certificates,
      assignedAssets: assets,
    });
  } catch (error: any) {
    logger.error('Error fetching self-service stats', { error: error?.message });
    res.status(500).json({ message: 'Error fetching dashboard stats' });
  }
};
