import { Request, Response } from 'express';
import mongoose from 'mongoose';
import FinancialDocumentRelease, {
  FINANCIAL_RELEASE_STAGES,
  FinancialReleaseStage,
  IFinancialDocumentRelease,
} from '../models/FinancialDocumentRelease';
import TeamMember from '../models/TeamMember';
import Salary from '../models/Salary';
import Payslip from '../models/payroll/Payslip';
import PayrollRun from '../models/payroll/PayrollRun';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { PermissionName } from '../constants/permissions';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';
import { managerOf, isManagerOf, userIdOfTeamMember } from '../services/finance/reportingLine';
import { announceStage } from '../services/finance/approvalNotifications';
import { monthName } from '../services/finance/money';

const DOCUMENT_TYPES = ['payslip', 'payslip_batch', 'salary_receipt', 'financial_document'];
const FROZEN_RUN = ['approved', 'paid', 'locked'];
const MIN_REASON_LENGTH = 10;

/** The permission that satisfies each approval stage. */
const STAGE_PERMISSION: Record<FinancialReleaseStage, PermissionName> = {
  manager: 'approve_financial_release_manager',
  admin: 'approve_financial_release_admin',
  finance_hr: 'approve_financial_release_finance',
};

const STAGE_LABEL: Record<FinancialReleaseStage, string> = {
  manager: 'manager',
  admin: 'admin',
  finance_hr: 'finance/HR',
};

const userOf = (req: Request): any => (req as any).user;
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

/** Payslips a release covers. */
const coveredPayslips = (release: Pick<IFinancialDocumentRelease, 'documentType' | 'payslip' | 'payrollRun'>) => {
  if (release.documentType === 'payslip' && release.payslip) return { _id: release.payslip };
  if (release.documentType === 'payslip_batch' && release.payrollRun) return { run: release.payrollRun };
  return null;
};

const setPayslipRelease = async (release: IFinancialDocumentRelease, releaseStatus: string, extra: Record<string, unknown> = {}) => {
  const filter = coveredPayslips(release);
  if (!filter) return;
  await Payslip.updateMany(filter, { $set: { releaseStatus, release: release._id, ...extra } });
};

const describe = async (release: IFinancialDocumentRelease): Promise<string> => {
  if (release.documentType === 'payslip_batch' && release.payrollRun) {
    const run = await PayrollRun.findById(release.payrollRun).select('year month').lean();
    return run ? `payslips for ${monthName(run.month)} ${run.year}` : 'a payslip batch';
  }
  const member = release.teamMember ? await TeamMember.findById(release.teamMember).select('firstName lastName').lean() : null;
  const who = member ? `${member.firstName ?? ''} ${member.lastName ?? ''}`.trim() : 'a team member';
  return `${release.documentType === 'payslip' ? 'a payslip' : release.documentType.replace('_', ' ')} for ${who}`;
};

/** The stage due next, or null when none is pending. */
const dueStage = (release: Pick<IFinancialDocumentRelease, 'approvalChain'>) =>
  release.approvalChain.find((s) => s.status === 'pending') ?? null;

/** May `user` clear `stage` for this release? Manager stage is tied to the subject's manager on record. */
async function canClearStage(user: any, release: IFinancialDocumentRelease, stage: FinancialReleaseStage): Promise<boolean> {
  if (isRoot(user)) return true;
  if (!holdsAllPermissions(user, [STAGE_PERMISSION[stage]])) return false;
  if (stage !== 'manager' || !release.teamMember) return true;
  const manager = await managerOf(release.teamMember);
  return manager ? isManagerOf(user, release.teamMember) : true;
}

async function announceNext(release: IFinancialDocumentRelease, outcome: 'requested' | 'approved' | 'rejected' | 'sent') {
  const what = await describe(release);
  const payload = { _id: String(release._id), status: release.status };
  const event = outcome === 'requested' ? 'financialDocumentRelease:created' : 'financialDocumentRelease:actioned';
  const requester = [release.requestedBy];
  const next = dueStage(release);

  if (outcome === 'rejected') {
    announceStage({
      event, payload, watchers: ['view_financial_document_releases'], requesterUserIds: requester,
      requesterTitle: 'Release request rejected',
      requesterMessage: `Your request to release ${what} was rejected: ${release.rejectionReason ?? ''}`.trim(),
    });
    return;
  }
  if (outcome === 'sent') {
    announceStage({
      event: 'financialDocumentRelease:sent', payload, watchers: ['view_financial_document_releases'], requesterUserIds: requester,
      requesterTitle: 'Documents released', requesterMessage: `${what[0].toUpperCase()}${what.slice(1)} has been released to the team member(s).`,
    });
    return;
  }
  if (release.status === 'approved') {
    announceStage({
      event, payload, watchers: ['view_financial_document_releases'],
      nextApprovers: { permissions: ['send_financial_documents'] },
      approverTitle: 'Documents ready to send',
      approverMessage: `The release of ${what} is fully approved and can be sent.`,
      requesterUserIds: requester, requesterTitle: 'Release approved',
      requesterMessage: `The release of ${what} has cleared every approval stage.`,
    });
    return;
  }
  if (!next) return;
  const users: unknown[] = [];
  if (next.stage === 'manager' && release.teamMember) {
    const manager = await managerOf(release.teamMember);
    if (manager?.userId) users.push(manager.userId);
  }
  announceStage({
    event, payload, watchers: ['view_financial_document_releases'],
    nextApprovers: { users, permissions: users.length ? [] : [STAGE_PERMISSION[next.stage]] },
    approverTitle: 'Release awaiting your approval',
    approverMessage: `The release of ${what} is waiting at the ${STAGE_LABEL[next.stage]} stage.`,
    ...(outcome === 'approved' ? {
      requesterUserIds: requester, requesterTitle: 'Release moved forward',
      requesterMessage: `The release of ${what} moved to the ${STAGE_LABEL[next.stage]} stage.`,
    } : {}),
  });
}

export const createFinancialDocumentRelease = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const { documentType, teamMember, payslip, payrollRun, salary, documentLabel } = req.body ?? {};
    if (!DOCUMENT_TYPES.includes(documentType)) {
      return res.status(400).json({ success: false, message: `documentType must be one of: ${DOCUMENT_TYPES.join(', ')}` });
    }
    const reason = text(req.body?.reason);
    if (reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ success: false, message: `A reason of at least ${MIN_REASON_LENGTH} characters is required` });
    }

    const doc: Record<string, unknown> = { documentType };
    let duplicateFilter: Record<string, unknown>;

    if (documentType === 'payslip_batch') {
      if (!isId(payrollRun)) return res.status(400).json({ success: false, message: 'Choose the payroll run to release' });
      const run = await PayrollRun.findById(payrollRun).select('status memberCount').lean();
      if (!run) return res.status(404).json({ success: false, message: 'Payroll run not found' });
      if (!FROZEN_RUN.includes(run.status)) return res.status(409).json({ success: false, message: 'Only an approved payroll run can be released' });
      doc.payrollRun = run._id;
      duplicateFilter = { payrollRun: run._id };
    } else {
      if (!isId(teamMember)) return res.status(400).json({ success: false, message: 'Choose the team member' });
      const member = await TeamMember.findById(teamMember).select('_id').lean();
      if (!member) return res.status(404).json({ success: false, message: 'Team member not found' });
      doc.teamMember = member._id;

      if (documentType === 'payslip') {
        if (!isId(payslip)) return res.status(400).json({ success: false, message: 'Choose the payslip to release' });
        const slip = await Payslip.findById(payslip).select('teamMember run').lean();
        if (!slip) return res.status(404).json({ success: false, message: 'Payslip not found' });
        if (String(slip.teamMember) !== String(member._id)) {
          return res.status(400).json({ success: false, message: 'That payslip does not belong to the named team member' });
        }
        const run = await PayrollRun.findById(slip.run).select('status').lean();
        if (!run || !FROZEN_RUN.includes(run.status)) {
          return res.status(409).json({ success: false, message: 'Only a payslip from an approved payroll run can be released' });
        }
        doc.payslip = slip._id;
        duplicateFilter = { $or: [{ payslip: slip._id }, { payrollRun: slip.run }] };
      } else {
        if (salary !== undefined && salary !== null && salary !== '') {
          if (!isId(salary)) return res.status(400).json({ success: false, message: 'Invalid salary record' });
          const record = await Salary.findById(salary).select('teamMember').lean();
          if (!record || String(record.teamMember) !== String(member._id)) {
            return res.status(400).json({ success: false, message: 'That salary record does not belong to the named team member' });
          }
          doc.salary = record._id;
        }
        const labelText = text(documentLabel).slice(0, 200);
        if (labelText) doc.documentLabel = labelText;
        duplicateFilter = { teamMember: member._id, documentType, ...(doc.salary ? { salary: doc.salary } : {}) };
      }
    }

    // One outstanding request per document: a second would let the same
    // dispatch be approved twice by different sets of approvers.
    const duplicate = await FinancialDocumentRelease.findOne({ ...duplicateFilter, status: { $in: ['pending', 'approved'] } })
      .select('status').lean();
    if (duplicate) {
      return res.status(409).json({ success: false, message: `There is already a ${duplicate.status} release request for this document` });
    }

    const release = await FinancialDocumentRelease.create({
      ...doc,
      requestedBy: user._id,
      reason,
      status: 'pending',
      approvalChain: FINANCIAL_RELEASE_STAGES.map((stage) => ({ stage, status: 'pending' as const })),
      history: [{ action: 'requested', by: user._id, at: new Date(), reason }],
    });
    await setPayslipRelease(release, 'pending');
    void announceNext(release, 'requested');

    res.status(201).json({ success: true, data: release });
  } catch (error: any) {
    logger.error('Error creating financial document release', { error: error?.message });
    res.status(400).json({ success: false, message: 'Error creating release request' });
  }
};

export const getFinancialDocumentReleases = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const { status, teamMember, documentType } = req.query;
    const pagination = getPaginationOptions(req);

    const filter: Record<string, unknown> = {};
    if (typeof status === 'string' && status) filter.status = { $in: status.split(',') };
    if (isId(teamMember)) filter.teamMember = teamMember;
    if (typeof documentType === 'string' && DOCUMENT_TYPES.includes(documentType)) filter.documentType = documentType;

    const [releases, total] = await Promise.all([
      FinancialDocumentRelease.find(filter)
        .populate('teamMember', 'firstName lastName teamMemberId')
        .populate('requestedBy', 'name email')
        .populate('approvalChain.approver', 'name')
        .populate('payrollRun', 'year month type status memberCount')
        .populate('payslip', 'year month runType')
        .sort({ createdAt: -1 })
        .skip(pagination.skip)
        .limit(pagination.limit),
      FinancialDocumentRelease.countDocuments(filter),
    ]);

    const me = String(user._id);
    const rows = await Promise.all(releases.map(async (release) => {
      const due = release.status === 'pending' ? dueStage(release) : null;
      const actedBefore = release.approvalChain.some((s) => String((s.approver as any)?._id ?? s.approver ?? '') === me);
      const canAct = !!due
        && String(release.requestedBy?._id ?? release.requestedBy) !== me
        && !actedBefore
        && await canClearStage(user, release, due.stage);
      const canSend = release.status === 'approved'
        && (isRoot(user) || holdsAllPermissions(user, ['send_financial_documents']))
        && String(release.requestedBy?._id ?? release.requestedBy) !== me
        && !actedBefore;
      return { ...release.toObject(), dueStage: due?.stage ?? null, canAct, canSend };
    }));

    res.json(createPaginatedResponse(rows, total, pagination));
  } catch (error: any) {
    logger.error('Error fetching financial document releases', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching release requests' });
  }
};

/**
 * Decide the stage that is due. Stages are strictly sequential, each needs a
 * different person, and the decision is one conditional update so a concurrent
 * decision on the same stage loses with a 409.
 */
export const actionFinancialDocumentRelease = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const { decision, stage } = req.body ?? {};
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ success: false, message: "decision must be either 'approved' or 'rejected'" });
    }

    const release = await FinancialDocumentRelease.findById(req.params.id);
    if (!release) return res.status(404).json({ success: false, message: 'Release request not found' });
    if (release.status !== 'pending') {
      return res.status(409).json({ success: false, message: `This request is already ${release.status}` });
    }
    if (String(release.requestedBy) === String(user._id) && !isRoot(user)) {
      return res.status(403).json({ success: false, message: 'You cannot approve a release you requested yourself' });
    }
    if (release.teamMember) {
      const refusal = await refuseSelfDecision(user, { teamMemberId: release.teamMember });
      if (refusal) return res.status(403).json({ success: false, message: 'You cannot decide the release of your own documents' });
    }

    const index = release.approvalChain.findIndex((s) => s.status === 'pending');
    if (index < 0) return res.status(409).json({ success: false, message: 'There is no outstanding approval stage' });
    const target = release.approvalChain[index];
    if (stage && stage !== target.stage) {
      return res.status(409).json({ success: false, message: `The ${STAGE_LABEL[target.stage]} stage has to be decided first` });
    }
    if (!(await canClearStage(user, release, target.stage))) {
      return res.status(403).json({
        success: false,
        message: target.stage === 'manager' && release.teamMember
          ? "The manager stage is cleared by the team member's own manager"
          : `Insufficient permissions for the ${STAGE_LABEL[target.stage]} stage`,
        required: STAGE_PERMISSION[target.stage],
      });
    }

    const reason = text(req.body?.reason);
    if (decision === 'rejected' && reason.length < MIN_REASON_LENGTH) {
      return res.status(400).json({ success: false, message: `A reason of at least ${MIN_REASON_LENGTH} characters is required to reject` });
    }

    const now = new Date();
    const isLast = index === release.approvalChain.length - 1;
    const set: Record<string, unknown> = {
      [`approvalChain.${index}.status`]: decision,
      [`approvalChain.${index}.approver`]: user._id,
      [`approvalChain.${index}.actedAt`]: now,
    };
    if (reason) set[`approvalChain.${index}.reason`] = reason;
    if (decision === 'rejected') {
      set.status = 'rejected';
      set.rejectionReason = reason;
    } else if (isLast) {
      set.status = 'approved';
    }

    const updated = await transition(FinancialDocumentRelease, release._id, 'pending', {
      $set: set,
      $push: { history: { action: decision, stage: target.stage, by: user._id, at: now, ...(reason ? { reason } : {}) } },
    }, {
      where: {
        [`approvalChain.${index}.status`]: 'pending',
        // Three separate approvers is the control: nobody may clear two stages.
        ...(isRoot(user) ? {} : { 'approvalChain.approver': { $ne: user._id } }),
      } as any,
    });
    if (!updated) {
      const fresh = await FinancialDocumentRelease.findById(release._id).select('approvalChain status').lean();
      const actedBefore = fresh?.approvalChain?.some((s) => String(s.approver ?? '') === String(user._id));
      return res.status(actedBefore ? 403 : 409).json(actedBefore
        ? { success: false, message: 'You already cleared another stage of this request; a different approver is required' }
        : TRANSITION_CONFLICT);
    }

    if (updated.status === 'rejected') await setPayslipRelease(updated, 'rejected');
    if (updated.status === 'approved') await setPayslipRelease(updated, 'approved');
    void announceNext(updated, decision);

    res.json({ success: true, data: updated });
  } catch (error: any) {
    logger.error('Error actioning financial document release', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error actioning release request' });
  }
};

/** Tell each covered member their payslip is available (in-app and email, no figures). */
async function deliverPayslips(release: IFinancialDocumentRelease): Promise<void> {
  const filter = coveredPayslips(release);
  if (!filter) return;
  const slips = await Payslip.find(filter).select('teamMember year month member.email').lean();
  const { notifyUser } = await import('../services/notificationService');
  const { sendEmail } = await import('../utils/emailService');
  const portal = `${process.env.FRONTEND_URL?.split(',')[0].trim() || ''}/dashboard/my-activity`;
  for (const slip of slips) {
    const period = `${monthName(slip.month)} ${slip.year}`;
    const userId = await userIdOfTeamMember(slip.teamMember);
    await notifyUser({
      userId,
      type: 'PAYSLIP_RELEASED' as any,
      title: 'Payslip available',
      message: `Your payslip for ${period} is available in self-service.`,
    });
    const to = (slip as any).member?.email;
    if (to) {
      try {
        await sendEmail({
          to,
          subject: `Your payslip for ${period} is available`,
          html: `<p>Your payslip for ${period} has been released.</p><p>Sign in to Karyam and open <a href="${portal}">My Activity</a> to view and download it.</p>`,
        });
      } catch (error: any) {
        logger.warn('Payslip release email failed', { payslip: String(slip._id), error: error?.message });
      }
    }
  }
}

/**
 * Send an approved release. A separate duty from approving it: the sender may
 * not be the requester or anyone who cleared a stage.
 */
export const markFinancialDocumentSent = async (req: Request, res: Response) => {
  try {
    const user = userOf(req);
    const release = await FinancialDocumentRelease.findById(req.params.id).select('requestedBy approvalChain status').lean();
    if (!release) return res.status(404).json({ success: false, message: 'Release request not found' });
    if (!isRoot(user)) {
      const me = String(user._id);
      if (String(release.requestedBy) === me || release.approvalChain.some((s) => String(s.approver ?? '') === me)) {
        return res.status(403).json({ success: false, message: 'Sending must be done by someone who did not request or approve this release' });
      }
    }

    const now = new Date();
    const sent = await transition(FinancialDocumentRelease, req.params.id, 'approved', {
      $set: { status: 'sent', sentAt: now, sentBy: user._id },
      $push: { history: { action: 'sent', by: user._id, at: now } },
    });
    if (!sent) {
      return res.status(409).json({
        success: false,
        message: release.status === 'sent' ? 'This document has already been sent' : 'Only a fully approved release can be sent',
      });
    }

    await setPayslipRelease(sent, 'sent', { emailedAt: now });
    void deliverPayslips(sent).catch((error) => logger.warn('Payslip delivery failed', { error: error?.message }));
    if (sent.teamMember && !coveredPayslips(sent)) {
      notify('financialDocumentRelease:sent', { _id: String(sent._id), status: sent.status }, {
        users: [await userIdOfTeamMember(sent.teamMember)],
      });
    }
    void announceNext(sent, 'sent');

    res.json({ success: true, data: sent });
  } catch (error: any) {
    logger.error('Error marking financial document sent', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error marking document sent' });
  }
};

/**
 * Approved payroll runs and, for each, its payslips as member names with their
 * release state — what a requester picks from. No figures.
 */
export const getReleasableRuns = async (_req: Request, res: Response) => {
  try {
    const runs = await PayrollRun.find({ status: { $in: FROZEN_RUN } })
      .select('year month type status memberCount')
      .sort({ year: -1, month: -1, createdAt: -1 })
      .limit(24)
      .lean();
    const slips = await Payslip.find({ run: { $in: runs.map((r) => r._id) } })
      .select('run teamMember member.name member.teamMemberId releaseStatus')
      .sort({ 'member.name': 1 })
      .lean();
    const byRun = new Map<string, any[]>();
    for (const slip of slips) {
      const key = String(slip.run);
      if (!byRun.has(key)) byRun.set(key, []);
      byRun.get(key)!.push({
        _id: slip._id,
        teamMember: slip.teamMember,
        name: (slip as any).member?.name,
        teamMemberId: (slip as any).member?.teamMemberId,
        releaseStatus: slip.releaseStatus,
      });
    }
    res.json({ success: true, data: runs.map((r) => ({ ...r, payslips: byRun.get(String(r._id)) ?? [] })) });
  } catch (error: any) {
    logger.error('Error listing releasable runs', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error listing payroll runs' });
  }
};
