import { Request, Response } from 'express';
import mongoose from 'mongoose';
import LeaveEncashment from '../models/LeaveEncashment';
import LeaveBalance from '../models/LeaveBalance';
import FullFinalSettlement from '../models/FullFinalSettlement';
import { resolveOrLinkTeamMember } from '../utils/teamMemberResolver';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { logger } from '../utils/logger';
import {
  encashablePolicyTypes, leaveTypeBalance, monthlyBasicPaise, pendingEncashedDays,
} from '../services/finance/leaveEncashment';
import { teamMemberIdOfUser, userIdOfTeamMember } from '../services/finance/reportingLine';
import { announceStage } from '../services/finance/approvalNotifications';
import { getPayrollSettings } from '../services/payroll/settingsService';
import { formatINRFromPaise } from '../services/finance/money';

const MEMBER_SUMMARY = 'firstName lastName teamMemberId department';
const canProcess = (user: any) => isRoot(user) || holdsAllPermissions(user, ['process_leave_encashment']);

/** Days are whole or half days. */
const validDays = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0.5 && Math.round(v * 2) === v * 2;

export const createEncashmentRequest = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const leaveType = typeof req.body?.leaveType === 'string' ? req.body.leaveType.trim() : '';
    const days = Number(req.body?.days);
    const year = Number(req.body?.year);

    if (!leaveType) return res.status(400).json({ message: 'Leave type is required' });
    if (!validDays(days)) return res.status(400).json({ message: 'Days must be at least 0.5, in steps of half a day' });
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: 'A valid year is required' });

    // Your own record; someone who administers balances may file for another member.
    let teamMember: string;
    if (req.body?.teamMember && holdsAllPermissions(user, ['adjust_leave_balance']) && mongoose.Types.ObjectId.isValid(String(req.body.teamMember))) {
      teamMember = String(req.body.teamMember);
    } else {
      try {
        teamMember = String(await resolveOrLinkTeamMember(user));
      } catch {
        return res.status(400).json({ message: 'Your account could not be linked to a team member profile. Please contact HR.' });
      }
    }

    // Leave left at separation is paid in the full and final settlement; a
    // separate encashment on top of it would pay the same days twice.
    if (await FullFinalSettlement.exists({ teamMember, status: { $in: ['calculated', 'approved', 'processed'] } })) {
      return res.status(409).json({ message: 'Remaining leave is being paid in the full and final settlement' });
    }

    const policyTypes = await encashablePolicyTypes(teamMember);
    const policyType = policyTypes.find((t) => t.type === leaveType);
    if (!policyType) return res.status(400).json({ message: `${leaveType} cannot be encashed under your leave policy` });
    if (policyType.maxEncashmentDays > 0 && days > policyType.maxEncashmentDays) {
      return res.status(400).json({ message: `At most ${policyType.maxEncashmentDays} day(s) of ${leaveType} can be encashed` });
    }

    const balance = await leaveTypeBalance(teamMember, year, leaveType);
    if (balance === null) return res.status(400).json({ message: `No ${leaveType} balance on record for ${year}` });
    const available = balance - (await pendingEncashedDays(teamMember, year, leaveType));
    if (days > available) {
      return res.status(400).json({ message: `Insufficient balance. Available after pending requests: ${available} day(s), requested: ${days}` });
    }

    const basicPaise = await monthlyBasicPaise(teamMember);
    if (!basicPaise) return res.status(400).json({ message: 'No salary structure on record. Please contact HR.' });
    const { settlement } = await getPayrollSettings();
    const amountPaise = Math.round((basicPaise * days) / settlement.dayDivisor);

    const encashment = await LeaveEncashment.create({
      teamMember, leaveType, days, year,
      amountPaise,
      amount: amountPaise / 100,
      history: [{ action: 'requested', by: user._id, at: new Date() }],
    });
    await encashment.populate('teamMember', MEMBER_SUMMARY);

    announceStage({
      event: 'leaveEncashment:created',
      payload: { _id: String(encashment._id), status: encashment.status },
      nextApprovers: { permissions: ['process_leave_encashment'] },
      approverTitle: 'Leave encashment awaiting approval',
      approverMessage: `${days} day(s) of ${leaveType} (${formatINRFromPaise(amountPaise)}) are waiting for a decision.`,
    });
    res.status(201).json(encashment);
  } catch (error: any) {
    logger.error(`createEncashmentRequest failed: ${error?.message || error}`);
    res.status(400).json({ message: 'Error creating encashment request' });
  }
};

export const getAllEncashments = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { teamMember, status, year } = req.query;
    const filter: Record<string, unknown> = {};

    if (!canProcess(user)) {
      const own = await teamMemberIdOfUser(user);
      if (!own) return res.json([]);
      filter.teamMember = own;
    } else if (typeof teamMember === 'string' && mongoose.Types.ObjectId.isValid(teamMember)) {
      filter.teamMember = teamMember;
    }
    if (typeof status === 'string' && status) filter.status = status;
    if (year && Number.isInteger(Number(year))) filter.year = Number(year);

    const encashments = await LeaveEncashment.find(filter)
      .populate('teamMember', MEMBER_SUMMARY)
      .populate('approvedBy processedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(500)
      .lean();
    res.json(encashments);
  } catch (error: any) {
    logger.error(`getAllEncashments failed: ${error?.message || error}`);
    res.status(500).json({ message: 'Error fetching encashments' });
  }
};

/** What an encashment balance check needs to re-run inside the approval transaction. */
async function availableForApproval(encashment: any, session: mongoose.ClientSession): Promise<number | null> {
  return leaveTypeBalance(encashment.teamMember, encashment.year, encashment.leaveType, session);
}

export const updateEncashmentStatus = async (req: Request, res: Response) => {
  const user = (req as any).user;
  const { status } = req.body ?? {};
  const reason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';

  // pending → approved | rejected, approved → processed. Anything else is refused.
  const allowedFrom: Record<string, string> = { approved: 'pending', rejected: 'pending', processed: 'approved' };
  if (typeof status !== 'string' || !allowedFrom[status]) {
    return res.status(400).json({ message: "status must be 'approved', 'rejected' or 'processed'" });
  }
  if (status === 'rejected' && reason.length < 10) {
    return res.status(400).json({ message: 'A reason of at least 10 characters is required to reject' });
  }

  const existing = await LeaveEncashment.findById(req.params.id).select('teamMember status').lean().catch(() => null);
  if (!existing) return res.status(404).json({ message: 'Encashment not found' });
  const refusal = await refuseSelfDecision(user, { teamMemberId: existing.teamMember });
  if (refusal) return res.status(403).json({ message: 'You cannot decide your own encashment request' });

  const session = await mongoose.startSession();
  let updated: any = null;
  let failure: { code: number; body: unknown } | null = null;
  try {
    const now = new Date();
    await session.withTransaction(async () => {
      updated = null;
      failure = null;
      const set: Record<string, unknown> = { status };
      if (status === 'processed') {
        set.processedBy = user._id;
        set.processedDate = now;
      } else {
        set.approvedBy = user._id;
        set.approvedAt = now;
        if (status === 'rejected') set.rejectionReason = reason;
      }
      const encashment = await transition(LeaveEncashment, req.params.id, allowedFrom[status], {
        $set: set,
        $push: { history: { action: status, by: user._id, at: now, ...(reason ? { reason } : {}) } },
      }, { session });
      if (!encashment) {
        failure = { code: 409, body: TRANSITION_CONFLICT };
        return;
      }

      if (status === 'approved') {
        const balance = await availableForApproval(encashment, session);
        if (balance === null || balance < encashment.days) {
          failure = { code: 409, body: { message: `Insufficient ${encashment.leaveType} balance to approve (${balance ?? 0} day(s) left)` } };
          // Throwing rolls the status change back with the rest of the transaction.
          throw new Error('encashment balance check failed');
        }
        await LeaveBalance.updateOne(
          { teamMember: encashment.teamMember, year: encashment.year },
          { $inc: { 'balances.$[elem].encashed': encashment.days, 'balances.$[elem].available': -encashment.days } },
          { arrayFilters: [{ 'elem.leaveType': encashment.leaveType }], session },
        );
      }
      updated = encashment;
    });
  } catch (error: any) {
    if (!failure) {
      logger.error(`updateEncashmentStatus failed: ${error?.message || error}`);
      return res.status(400).json({ message: 'Error updating encashment' });
    }
  } finally {
    await session.endSession();
  }

  const failed = failure as { code: number; body: unknown } | null;
  if (failed) return res.status(failed.code).json(failed.body);
  if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

  await updated.populate('teamMember', MEMBER_SUMMARY);
  const memberUser = await userIdOfTeamMember(existing.teamMember);
  announceStage({
    event: 'leaveEncashment:updated',
    payload: { _id: String(updated._id), status: updated.status },
    watchers: ['process_leave_encashment'],
    ...(status === 'approved'
      ? {
          nextApprovers: { permissions: ['process_leave_encashment'] },
          approverTitle: 'Leave encashment ready for payment',
          approverMessage: `An approved encashment of ${updated.days} day(s) is waiting to be processed.`,
        }
      : {}),
    requesterUserIds: [memberUser],
    requesterTitle: `Leave encashment ${status}`,
    requesterMessage: status === 'rejected'
      ? `Your encashment of ${updated.days} day(s) of ${updated.leaveType} was rejected: ${reason}`
      : `Your encashment of ${updated.days} day(s) of ${updated.leaveType} was ${status}.`,
  });
  res.json(updated);
};
