import { Request, Response } from 'express';
import Promotion from '../models/Promotion';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { notifyPeople } from '../services/peopleNotifications';
import { resolveDepartmentInput } from '../services/orgStructureService';
import { applyPromotion, orgToday, readDay, signalLifecycleChange } from '../services/lifecycleService';
import {
  DECIDER_SELECT, MEMBER_SELECT, activeMember, fail, isId, ok, reasonFrom, text, withoutSalary,
} from './lifecycleHelpers';

const SALARY_FIELDS = ['previousSalary', 'newSalary'];

const populate = (q: any) =>
  q.populate('teamMember', MEMBER_SELECT).populate('requestedBy', DECIDER_SELECT).populate('approvedBy', DECIDER_SELECT);

export const getAllPromotions = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (isId(req.query.teamMember)) filter.teamMember = req.query.teamMember;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const rows = await populate(Promotion.find(filter)).sort({ createdAt: -1 }).limit(500).lean();
    ok(res, rows.map((r: any) => withoutSalary(r, req, SALARY_FIELDS)));
  } catch (error) {
    fail(res, error, 'promotion');
  }
};

/**
 * Propose a promotion. Nothing about the member changes yet: the "from" values
 * are copied from their record, and the change waits for someone else's
 * approval and the effective date.
 */
export const createPromotion = async (req: Request, res: Response) => {
  try {
    const member = await activeMember(req.body?.teamMember);
    if (!member) return res.status(400).json({ message: 'Choose an active team member' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: member._id });
    if (refusal) return res.status(403).json({ message: 'You cannot propose your own promotion' });

    const toPosition = text(req.body?.toPosition, 120);
    if (!toPosition) return res.status(400).json({ message: 'Enter the new position' });
    const reason = reasonFrom(req.body?.reason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for the promotion (at least 5 characters)' });
    const effectiveDate = await readDay(req.body?.effectiveDate);
    if (!effectiveDate) return res.status(400).json({ message: 'Choose the effective date' });

    const dept = await resolveDepartmentInput(
      req.body?.toDepartmentId ? { departmentId: req.body.toDepartmentId } : {},
    );
    if (!dept.ok) return res.status(dept.status).json({ message: dept.message });

    let newSalary: number | undefined;
    if (req.body?.newSalary !== undefined && req.body?.newSalary !== null && req.body?.newSalary !== '') {
      if (!holdsAllPermissions(req.user, ['update_salary'])) {
        return res.status(403).json({ message: 'Proposing a salary change needs the update_salary permission' });
      }
      newSalary = Number(req.body.newSalary);
      if (!Number.isFinite(newSalary) || newSalary < 0) return res.status(400).json({ message: 'Enter a valid new salary' });
      newSalary = Math.round(newSalary * 100) / 100;
    }

    const rating = req.body?.performanceRating === undefined || req.body?.performanceRating === null || req.body?.performanceRating === '' ? undefined : Number(req.body.performanceRating);
    if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
      return res.status(400).json({ message: 'Rating must be a whole number from 1 to 5' });
    }

    const promotion = await Promotion.create({
      teamMember: member._id,
      fromPosition: member.position || '—',
      toPosition,
      fromDepartment: member.department,
      toDepartment: dept.value?.department ?? member.department,
      toDepartmentId: dept.value?.departmentId ?? undefined,
      previousSalary: newSalary !== undefined ? member.salary : undefined,
      newSalary,
      effectiveDate,
      reason,
      performanceRating: rating,
      status: 'pending',
      requestedBy: (req.user as any)?._id,
    });

    await recordHRAudit(req, {
      action: 'promotion_proposed',
      entityType: 'promotion',
      entityId: promotion._id,
      changes: { teamMember: String(member._id), salaryChange: newSalary !== undefined },
    });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Promotion awaiting approval',
      message: `A promotion to ${toPosition} has been proposed and needs a decision.`,
      permissions: ['approve_promotion'],
      exclude: [(req.user as any)?._id, member.userId],
    });
    await signalLifecycleChange('promotion', promotion._id, member._id);
    const created = await populate(Promotion.findById(promotion._id)).lean();
    ok(res, withoutSalary(created, req, SALARY_FIELDS), 201);
  } catch (error) {
    fail(res, error, 'promotion');
  }
};

async function loadForDecision(req: Request, res: Response) {
  if (!isId(req.params.id)) {
    res.status(400).json({ message: 'Invalid promotion id' });
    return null;
  }
  const promotion = await Promotion.findById(req.params.id).lean();
  if (!promotion) {
    res.status(404).json({ message: 'Promotion not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(req.user, { teamMemberId: promotion.teamMember });
  if (refusal) {
    res.status(403).json({ message: 'You cannot decide your own promotion' });
    return null;
  }
  if (!isRoot(req.user as any) && String(promotion.requestedBy) === String((req.user as any)?._id)) {
    res.status(403).json({ message: 'A promotion must be decided by someone other than the person who proposed it' });
    return null;
  }
  return promotion;
}

export const approvePromotion = async (req: Request, res: Response) => {
  try {
    const promotion = await loadForDecision(req, res);
    if (!promotion) return;
    if (typeof promotion.newSalary === 'number' && !holdsAllPermissions(req.user, ['update_salary'])) {
      return res.status(403).json({ message: 'This promotion changes salary; approving it needs the update_salary permission' });
    }
    const updated = await transition(Promotion, promotion._id, 'pending', {
      $set: { status: 'approved', approvedBy: (req.user as any)?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'promotion_approved', entityType: 'promotion', entityId: promotion._id });

    // Effective today or earlier: apply now; otherwise the daily job applies it.
    if (new Date(promotion.effectiveDate) <= (await orgToday())) {
      await applyPromotion(promotion._id, req);
    } else {
      await notifyPeople({
        type: 'HR_LIFECYCLE',
        title: 'Promotion approved',
        message: `Your promotion to ${promotion.toPosition} has been approved and takes effect on ${new Date(promotion.effectiveDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.`,
        teamMembers: [promotion.teamMember],
      });
      await signalLifecycleChange('promotion', promotion._id, promotion.teamMember);
    }
    const row = await populate(Promotion.findById(promotion._id)).lean();
    ok(res, withoutSalary(row, req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'promotion');
  }
};

export const rejectPromotion = async (req: Request, res: Response) => {
  try {
    const promotion = await loadForDecision(req, res);
    if (!promotion) return;
    const reason = reasonFrom(req.body?.reason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for rejecting (at least 5 characters)' });
    const updated = await transition(Promotion, promotion._id, 'pending', {
      $set: { status: 'rejected', rejectionReason: reason, approvedBy: (req.user as any)?._id, decidedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'promotion_rejected', entityType: 'promotion', entityId: promotion._id });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Promotion proposal rejected',
      message: `The promotion you proposed was rejected: ${reason}`,
      users: [promotion.requestedBy],
    });
    await signalLifecycleChange('promotion', promotion._id, promotion.teamMember);
    const row = await populate(Promotion.findById(promotion._id)).lean();
    ok(res, withoutSalary(row, req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'promotion');
  }
};

/** The proposer (or an approver) withdraws a pending proposal. */
export const cancelPromotion = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid promotion id' });
    const promotion = await Promotion.findById(req.params.id).lean();
    if (!promotion) return res.status(404).json({ message: 'Promotion not found' });
    const isProposer = String(promotion.requestedBy) === String((req.user as any)?._id);
    if (!isProposer && !holdsAllPermissions(req.user, ['approve_promotion'])) {
      return res.status(403).json({ message: 'Only the proposer or an approver can cancel this promotion' });
    }
    const updated = await transition(Promotion, promotion._id, 'pending', { $set: { status: 'cancelled', decidedAt: new Date() } });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'promotion_cancelled', entityType: 'promotion', entityId: promotion._id });
    await signalLifecycleChange('promotion', promotion._id, promotion.teamMember);
    ok(res, withoutSalary(await populate(Promotion.findById(promotion._id)).lean(), req, SALARY_FIELDS));
  } catch (error) {
    fail(res, error, 'promotion');
  }
};
