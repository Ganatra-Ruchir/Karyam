/**
 * Leave donation: a member gives some of their own unused allowance to a
 * colleague. The donor is always the caller; an organisation-wide leave
 * approver (never the donor or the recipient) decides, and only then do the
 * days move — out of the donor's `donated`, into the recipient's `received`,
 * both of which the available formula counts.
 */
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import LeaveTransfer from '../models/LeaveTransfer';
import LeaveBalance from '../models/LeaveBalance';
import TeamMember from '../models/TeamMember';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { logger } from '../utils/logger';
import { isRoot, refuseSelfDecision } from '../utils/authorization';
import { approverUserIds, callerMemberId, hasOrgWideScope, isOrgWideApprover } from '../services/timeAccessService';
import { availableOf, ensureLeaveBalance, incEntry, policyCategory, policyForMember, recalculateAvailable } from '../services/leaveBalanceService';
import { orgClock } from '../services/orgClock';
import { memberName, signal, tellMember, tellUsers } from '../services/timeNotifications';

const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);
const MAX_DONATION_DAYS = 10;

export const createLeaveTransfer = async (req: Request, res: Response) => {
  try {
    const donor = await callerMemberId(req.user);
    if (!donor) return res.status(403).json({ message: 'No team member record is linked to your account' });
    const { recipient, leaveType } = req.body ?? {};
    const days = Number(req.body?.days);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
    if (!isId(recipient) || recipient === donor) return res.status(400).json({ message: 'Choose a colleague to donate to' });
    if (!Number.isFinite(days) || days <= 0 || days > MAX_DONATION_DAYS || (days * 2) % 1 !== 0) {
      return res.status(400).json({ message: `Donate between 0.5 and ${MAX_DONATION_DAYS} days, in half days` });
    }
    if (!reason) return res.status(400).json({ message: 'A reason is required' });
    if (!(await TeamMember.exists({ _id: recipient, status: 'active' }))) return res.status(404).json({ message: 'Recipient not found' });

    const policy = await policyForMember(donor);
    const category = typeof leaveType === 'string' ? policyCategory(policy, leaveType) : null;
    if (!category || category.unlimited) return res.status(400).json({ message: 'Only a leave type with an annual allowance can be donated' });

    const { year } = await orgClock();
    const balance = await ensureLeaveBalance(donor, year);
    const entry = balance?.balances.find(b => b.leaveType === leaveType);
    const pending = await LeaveTransfer.aggregate([
      { $match: { donor: new mongoose.Types.ObjectId(donor), leaveType, status: 'pending' } },
      { $group: { _id: null, days: { $sum: '$days' } } },
    ]);
    const free = availableOf(entry) - (pending[0]?.days ?? 0);
    if (days > free) return res.status(400).json({ message: `You have ${Math.max(free, 0)} day(s) of ${leaveType} free to donate` });

    const transfer = await LeaveTransfer.create({
      donor,
      recipient,
      leaveType,
      days,
      reason,
      isEmergency: req.body?.isEmergency === true,
      expiryDate: new Date(Date.UTC(year, 11, 31)),
      status: 'pending',
    });
    await tellUsers(await approverUserIds(recipient, 'leave', 'approve_leave', { orgWideOnly: true }), {
      type: 'LEAVE_REQUEST_PENDING',
      title: 'Leave donation awaiting approval',
      message: `${await memberName(donor)} wants to donate ${days} day(s) of ${leaveType} to ${await memberName(recipient)}.`,
      category: 'leave',
    });
    await signal('leaveTransfer:created', { transferId: String(transfer._id), status: 'pending' }, { category: 'leave', memberId: donor });
    await transfer.populate('donor recipient', 'firstName lastName');
    res.status(201).json(transfer);
  } catch (error: any) {
    logger.error('Error creating leave transfer', { error: error?.message });
    res.status(500).json({ message: 'Error creating leave transfer' });
  }
};

export const approveLeaveTransfer = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const status = req.body?.status;
    const rejectionReason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (!isId(id)) return res.status(400).json({ message: 'Invalid transfer id' });
    if (status !== 'approved' && status !== 'rejected') return res.status(400).json({ message: "status must be 'approved' or 'rejected'" });
    if (status === 'rejected' && !rejectionReason) return res.status(400).json({ message: 'A reason is required to reject a donation' });
    if (!isOrgWideApprover(req.user, 'leave', 'approve_leave')) {
      return res.status(403).json({ message: 'Leave donations are decided by an organisation-wide leave approver' });
    }

    const existing = await LeaveTransfer.findById(id).lean<any>();
    if (!existing) return res.status(404).json({ message: 'Transfer not found' });
    for (const party of [existing.donor, existing.recipient]) {
      const refusal = await refuseSelfDecision(req.user, { teamMemberId: party });
      if (refusal) return res.status(403).json({ message: 'You cannot decide a donation you are part of' });
    }

    let updated: any = null;
    let shortfall: number | null = null;
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        updated = await transition(LeaveTransfer, id, 'pending', {
          $set: { status, approvedBy: req.user._id, approvedDate: new Date(), ...(status === 'rejected' ? { rejectionReason } : {}) },
        }, { session });
        if (!updated || status !== 'approved') return;
        const { year } = await orgClock();
        const donorBalance = await ensureLeaveBalance(updated.donor, year, session);
        const free = availableOf(donorBalance?.balances.find(b => b.leaveType === updated.leaveType));
        if (free < updated.days) {
          shortfall = free;
          throw new Error('DONOR_SHORT');
        }
        await ensureLeaveBalance(updated.recipient, year, session);
        await incEntry(updated.donor, year, updated.leaveType, 'donated', updated.days, session);
        await incEntry(updated.recipient, year, updated.leaveType, 'received', updated.days, session);
        await recalculateAvailable(updated.donor, year, session);
        await recalculateAvailable(updated.recipient, year, session);
      });
    } catch (error: any) {
      if (error?.message !== 'DONOR_SHORT') throw error;
    } finally {
      await session.endSession();
    }
    if (shortfall !== null) return res.status(409).json({ message: `The donor now has only ${Math.max(shortfall, 0)} day(s) left to give` });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const verdict = status === 'approved' ? 'approved' : `rejected: ${rejectionReason}`;
    await tellMember(updated.donor, { type: status === 'approved' ? 'LEAVE_APPROVED' : 'LEAVE_REJECTED', title: 'Leave donation decided', message: `Your donation of ${updated.days} day(s) of ${updated.leaveType} was ${verdict}`, category: 'leave' });
    if (status === 'approved') {
      await tellMember(updated.recipient, { type: 'LEAVE_APPROVED', title: 'You received donated leave', message: `${await memberName(updated.donor)} donated ${updated.days} day(s) of ${updated.leaveType} to you.`, category: 'leave' });
    }
    await signal('leaveTransfer:updated', { transferId: id, status }, { category: 'leave', users: [] , memberId: updated.donor });
    await updated.populate('donor recipient', 'firstName lastName');
    res.json(updated);
  } catch (error: any) {
    logger.error('Error deciding leave transfer', { error: error?.message });
    res.status(500).json({ message: 'Error deciding leave transfer' });
  }
};

export const getLeaveTransfers = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, any> = {};
    if (!(isRoot(req.user) || hasOrgWideScope(req.user, 'leave'))) {
      const own = await callerMemberId(req.user);
      if (!own) return res.json([]);
      filter.$or = [{ donor: own }, { recipient: own }];
    } else if (isId(req.query.teamMemberId)) {
      filter.$or = [{ donor: req.query.teamMemberId }, { recipient: req.query.teamMemberId }];
    }
    if (['pending', 'approved', 'rejected'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const transfers = await LeaveTransfer.find(filter)
      .populate('donor recipient', 'firstName lastName')
      .populate('approvedBy', 'name')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(transfers);
  } catch (error: any) {
    logger.error('Error fetching leave transfers', { error: error?.message });
    res.status(500).json({ message: 'Error fetching transfers' });
  }
};
