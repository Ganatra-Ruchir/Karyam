import { Request, Response } from 'express';
import mongoose from 'mongoose';
import FullFinalSettlement from '../models/FullFinalSettlement';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { logger } from '../utils/logger';
import { computeSettlement, SettlementError, SettlementInputs } from '../services/finance/settlement';
import { announceStage } from '../services/finance/approvalNotifications';
import { toPaise, formatINRFromPaise } from '../services/finance/money';
import { userIdOfTeamMember } from '../services/finance/reportingLine';

const MEMBER_SUMMARY = 'firstName lastName teamMemberId department position';
const PAYMENT_MODES = ['bank_transfer', 'cheque', 'cash', 'other'];

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function readInputs(body: any): SettlementInputs | { error: string } {
  const amount = (v: unknown, name: string) => {
    if (v === undefined || v === null || v === '') return 0;
    const p = toPaise(v);
    if (p === null) throw new Error(`${name} must be a non-negative amount`);
    return p;
  };
  try {
    return {
      bonusPaise: amount(body?.bonus, 'Bonus'),
      otherPaymentsPaise: amount(body?.otherPayments, 'Other payments'),
      deductionsPaise: amount(body?.deductions, 'Deductions'),
      waiveNoticeRecovery: body?.waiveNoticeRecovery === true,
    };
  } catch (error: any) {
    return { error: error.message };
  }
}

const rupees = (paise: number) => Math.round(paise) / 100;

export const previewSettlement = async (req: Request, res: Response) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(String(req.body?.separation))) {
      return res.status(400).json({ message: 'Choose the separation to settle' });
    }
    const inputs = readInputs(req.body);
    if ('error' in inputs) return res.status(400).json({ message: inputs.error });
    res.json(await computeSettlement(String(req.body.separation), inputs));
  } catch (error: any) {
    if (error instanceof SettlementError) return res.status(error.status).json({ message: error.message });
    logger.error('Error previewing settlement', { error: error?.message });
    res.status(500).json({ message: 'Error computing settlement' });
  }
};

export const createSettlement = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    if (!mongoose.Types.ObjectId.isValid(String(req.body?.separation))) {
      return res.status(400).json({ message: 'Choose the separation to settle' });
    }
    const inputs = readInputs(req.body);
    if ('error' in inputs) return res.status(400).json({ message: inputs.error });

    const result = await computeSettlement(String(req.body.separation), inputs);
    const refusal = await refuseSelfDecision(user, { teamMemberId: result.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot prepare your own settlement' });

    const a = result.amounts;
    const settlement = await FullFinalSettlement.create({
      teamMember: result.teamMember,
      separation: result.separation,
      activeKey: result.separation,
      lastWorkingDate: result.lastWorkingDate,
      amounts: a,
      breakdown: { ...result.breakdown, warnings: result.warnings },
      components: {
        outstandingSalary: rupees(a.outstandingSalaryPaise),
        leaveEncashment: rupees(a.leaveEncashmentPaise),
        bonus: rupees(a.bonusPaise),
        gratuity: rupees(a.gratuityPaise),
        otherPayments: rupees(a.otherPaymentsPaise),
        noticeRecovery: rupees(a.noticeRecoveryPaise),
        deductions: rupees(a.deductionsPaise),
      },
      totalAmount: rupees(a.totalPaise),
      notes: text(req.body?.notes).slice(0, 2000) || undefined,
      status: 'calculated',
      createdBy: user._id,
      history: [{ action: 'calculated', by: user._id, at: new Date() }],
    });
    await settlement.populate('teamMember', MEMBER_SUMMARY);

    announceStage({
      event: 'settlement:updated',
      payload: { _id: String(settlement._id), status: settlement.status },
      nextApprovers: { permissions: ['approve_settlement'] },
      approverTitle: 'Settlement awaiting approval',
      approverMessage: `A full and final settlement of ${formatINRFromPaise(a.totalPaise)} is waiting for approval.`,
    });
    res.status(201).json(settlement);
  } catch (error: any) {
    if (error instanceof SettlementError) return res.status(error.status).json({ message: error.message });
    if (error?.code === 11000) return res.status(409).json({ message: 'A settlement for this separation already exists' });
    logger.error('Error creating settlement', { error: error?.message });
    res.status(400).json({ message: 'Error creating settlement' });
  }
};

export const getAllSettlements = async (req: Request, res: Response) => {
  try {
    const { status, teamMember } = req.query;
    const filter: Record<string, unknown> = {};
    if (typeof status === 'string' && status) filter.status = status;
    if (typeof teamMember === 'string' && mongoose.Types.ObjectId.isValid(teamMember)) filter.teamMember = teamMember;

    const settlements = await FullFinalSettlement.find(filter)
      .populate('teamMember', MEMBER_SUMMARY)
      .populate('createdBy approvedBy processedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(500);
    res.json(settlements);
  } catch (error: any) {
    logger.error('Error fetching settlements', { error: error?.message });
    res.status(500).json({ message: 'Error fetching settlements' });
  }
};

/**
 * calculated → approved | rejected (approve_settlement), approved → processed
 * (process_settlement). Whoever prepared a settlement cannot approve it, and
 * whoever approved it cannot pay it.
 */
export const updateSettlementStatus = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { status } = req.body ?? {};
    const reason = text(req.body?.reason ?? req.body?.rejectionReason);

    const existing = await FullFinalSettlement.findById(req.params.id).select('teamMember createdBy approvedBy status').lean();
    if (!existing) return res.status(404).json({ message: 'Settlement not found' });
    const refusal = await refuseSelfDecision(user, { teamMemberId: existing.teamMember });
    if (refusal) return res.status(403).json({ message: 'You cannot decide your own settlement' });

    const me = String(user._id);
    const now = new Date();
    let update: Record<string, unknown>;
    let from: string;

    if (status === 'approved' || status === 'rejected') {
      from = 'calculated';
      if (!holdsAllPermissions(user, ['approve_settlement'])) {
        return res.status(403).json({ message: 'You do not have permission to approve or reject settlements' });
      }
      if (!isRoot(user) && String(existing.createdBy ?? '') === me) {
        return res.status(403).json({ message: 'A settlement must be approved by someone other than the person who prepared it' });
      }
      if (status === 'rejected' && reason.length < 10) {
        return res.status(400).json({ message: 'A reason of at least 10 characters is required to reject' });
      }
      update = status === 'approved'
        ? { $set: { status, approvedBy: user._id, approvedAt: now } }
        : { $set: { status, approvedBy: user._id, approvedAt: now, rejectionReason: reason }, $unset: { activeKey: 1 } };
    } else if (status === 'processed') {
      from = 'approved';
      if (!holdsAllPermissions(user, ['process_settlement'])) {
        return res.status(403).json({ message: 'You do not have permission to record settlement payments' });
      }
      if (!isRoot(user) && String(existing.approvedBy ?? '') === me) {
        return res.status(403).json({ message: 'The approver of a settlement cannot also record its payment' });
      }
      const paymentMode = text(req.body?.paymentMode);
      if (!PAYMENT_MODES.includes(paymentMode)) {
        return res.status(400).json({ message: `paymentMode must be one of ${PAYMENT_MODES.join(', ')}` });
      }
      const paymentReference = text(req.body?.paymentReference).slice(0, 200);
      update = { $set: { status, processedBy: user._id, processedDate: now, paymentMode, ...(paymentReference ? { paymentReference } : {}) } };
    } else {
      return res.status(400).json({ message: "status must be 'approved', 'rejected' or 'processed'" });
    }

    (update as any).$push = { history: { action: status, by: user._id, at: now, ...(reason ? { reason } : {}) } };
    const settlement = await transition(FullFinalSettlement, req.params.id, from, update);
    if (!settlement) return res.status(409).json(TRANSITION_CONFLICT);
    await settlement.populate('teamMember', MEMBER_SUMMARY);

    const memberUser = await userIdOfTeamMember(existing.teamMember);
    announceStage({
      event: 'settlement:updated',
      payload: { _id: String(settlement._id), status: settlement.status },
      watchers: ['view_settlements'],
      ...(status === 'approved'
        ? {
            nextApprovers: { permissions: ['process_settlement'] },
            approverTitle: 'Settlement ready for payment',
            approverMessage: `An approved settlement of ${formatINRFromPaise(settlement.amounts?.totalPaise ?? 0)} is waiting to be paid.`,
          }
        : {}),
      ...(status === 'processed'
        ? { requesterUserIds: [memberUser], requesterTitle: 'Full and final settlement paid', requesterMessage: 'Your full and final settlement has been paid.' }
        : {}),
    });
    res.json(settlement);
  } catch (error: any) {
    logger.error('Error updating settlement', { error: error?.message });
    res.status(400).json({ message: 'Error updating settlement' });
  }
};
