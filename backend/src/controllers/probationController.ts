import { Request, Response } from 'express';
import Probation, { OPEN_PROBATION_STATUSES } from '../models/Probation';
import Separation from '../models/Separation';
import { refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { notifyPeople } from '../services/peopleNotifications';
import {
  addMonths, endEmployment, orgToday, readDay, signalLifecycleChange,
} from '../services/lifecycleService';
import {
  DECIDER_SELECT, MEMBER_SELECT, activeMember, fail, isId, ok, reasonFrom, text,
} from './lifecycleHelpers';

const populate = (q: any) => q.populate('teamMember', MEMBER_SELECT).populate('reviewedBy', DECIDER_SELECT);

export const getAllProbations = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (isId(req.query.teamMember)) filter.teamMember = req.query.teamMember;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const rows = await populate(Probation.find(filter)).sort({ endDate: 1 }).limit(500).lean();
    ok(res, rows);
  } catch (error) {
    fail(res, error, 'probation');
  }
};

export const createProbation = async (req: Request, res: Response) => {
  try {
    const member = await activeMember(req.body?.teamMember);
    if (!member) return res.status(400).json({ message: 'Choose an active team member' });
    const refusal = await refuseSelfDecision(req.user, { teamMemberId: member._id });
    if (refusal) return res.status(403).json({ message: 'You cannot set your own probation' });

    const months = Number(req.body?.durationMonths ?? req.body?.duration);
    if (!Number.isInteger(months) || months < 1 || months > 24) {
      return res.status(400).json({ message: 'Probation length must be 1 to 24 months' });
    }
    const start = (await readDay(req.body?.startDate)) ?? (member.hireDate ? await readDay(member.hireDate) : null) ?? (await orgToday());

    const probation = await Probation.create({
      teamMember: member._id,
      startDate: start,
      endDate: addMonths(start, months),
      duration: months,
      status: 'ongoing',
      createdBy: (req.user as any)?._id,
    });
    await recordHRAudit(req, { action: 'probation_started', entityType: 'probation', entityId: probation._id, changes: { months } });
    await signalLifecycleChange('probation', probation._id, member._id);
    ok(res, await populate(Probation.findById(probation._id)).lean(), 201);
  } catch (error) {
    fail(res, error, 'probation');
  }
};

async function loadOpen(req: Request, res: Response) {
  if (!isId(req.params.id)) {
    res.status(400).json({ message: 'Invalid probation id' });
    return null;
  }
  const probation = await Probation.findById(req.params.id).lean();
  if (!probation) {
    res.status(404).json({ message: 'Probation not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(req.user, { teamMemberId: probation.teamMember });
  if (refusal) {
    res.status(403).json({ message: 'You cannot decide your own probation' });
    return null;
  }
  return probation;
}

async function confirm(req: Request, res: Response) {
  const probation = await loadOpen(req, res);
  if (!probation) return;
  const reviewComments = text(req.body?.reviewComments);
  if (reviewComments.length < 5) return res.status(400).json({ message: 'Add review comments (at least 5 characters)' });
  const rating = req.body?.performanceRating === undefined || req.body?.performanceRating === null || req.body?.performanceRating === '' ? undefined : Number(req.body.performanceRating);
  if (rating !== undefined && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
    return res.status(400).json({ message: 'Rating must be a whole number from 1 to 5' });
  }
  const updated = await transition(Probation, probation._id, OPEN_PROBATION_STATUSES, {
    $set: {
      status: 'confirmed', reviewComments, reviewDate: new Date(), reviewedBy: (req.user as any)?._id,
      ...(rating !== undefined ? { performanceRating: rating } : {}),
    },
  });
  if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
  await recordHRAudit(req, { action: 'probation_confirmed', entityType: 'probation', entityId: probation._id });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: 'Probation confirmed',
    message: 'Your probation has been completed and your employment is confirmed. Congratulations!',
    teamMembers: [probation.teamMember],
    exclude: [(req.user as any)?._id],
  });
  await signalLifecycleChange('probation', probation._id, probation.teamMember);
  ok(res, await populate(Probation.findById(probation._id)).lean());
}

async function extend(req: Request, res: Response) {
  const probation = await loadOpen(req, res);
  if (!probation) return;
  const extensionReason = reasonFrom(req.body?.extensionReason ?? req.body?.reason);
  if (!extensionReason) return res.status(400).json({ message: 'Give a reason for the extension (at least 5 characters)' });
  const newEndDate = await readDay(req.body?.newEndDate);
  if (!newEndDate) return res.status(400).json({ message: 'Choose the new end date' });
  if (newEndDate <= new Date(probation.endDate)) {
    return res.status(400).json({ message: 'The new end date must be after the current one' });
  }
  const updated = await transition(Probation, probation._id, OPEN_PROBATION_STATUSES, {
    $set: { status: 'extended', endDate: newEndDate, extensionReason, reviewedBy: (req.user as any)?._id, reviewDate: new Date() },
    $push: {
      extensions: {
        previousEndDate: probation.endDate, newEndDate, reason: extensionReason,
        extendedBy: (req.user as any)?._id, extendedAt: new Date(),
      },
    },
  }, { where: { endDate: probation.endDate } as any });
  if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
  await recordHRAudit(req, { action: 'probation_extended', entityType: 'probation', entityId: probation._id, changes: { endDate: true } });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: 'Probation extended',
    message: `Your probation has been extended to ${newEndDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.`,
    teamMembers: [probation.teamMember],
    exclude: [(req.user as any)?._id],
  });
  await signalLifecycleChange('probation', probation._id, probation.teamMember);
  ok(res, await populate(Probation.findById(probation._id)).lean());
}

/**
 * Not confirming a probation ends the employment. It is recorded as an
 * approved separation, so clearance and the final settlement follow, and
 * access ends on the last working day (today unless another date is given).
 */
async function terminate(req: Request, res: Response) {
  const probation = await loadOpen(req, res);
  if (!probation) return;
  const reason = reasonFrom(req.body?.reason ?? req.body?.reviewComments);
  if (!reason) return res.status(400).json({ message: 'Give the reason (at least 5 characters)' });
  const today = await orgToday();
  const lastWorkingDate = (await readDay(req.body?.lastWorkingDate)) ?? today;
  if (lastWorkingDate < today) return res.status(400).json({ message: 'The last working day cannot be in the past' });

  const updated = await transition(Probation, probation._id, OPEN_PROBATION_STATUSES, {
    $set: { status: 'terminated', reviewComments: reason, reviewDate: new Date(), reviewedBy: (req.user as any)?._id },
  });
  if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

  let separationId: unknown = null;
  try {
    const separation = await Separation.create({
      teamMember: probation.teamMember,
      type: 'probation_termination',
      lastWorkingDate,
      noticePeriod: Math.round((lastWorkingDate.getTime() - today.getTime()) / 86400000),
      reason,
      status: 'approved',
      requestedBy: (req.user as any)?._id,
      approvedBy: (req.user as any)?._id,
      approvedAt: new Date(),
    });
    separationId = separation._id;
    await Probation.updateOne({ _id: probation._id }, { $set: { separation: separation._id } });
  } catch (error) {
    // An open separation already exists; the probation outcome still stands.
    if ((error as { code?: number })?.code !== 11000) throw error;
  }
  if (lastWorkingDate.getTime() === today.getTime()) {
    await endEmployment(probation.teamMember, req, 'Your employment has ended.');
    if (separationId) await Separation.updateOne({ _id: separationId }, { $set: { accessEndedAt: new Date() } });
  }

  await recordHRAudit(req, {
    action: 'probation_terminated',
    entityType: 'probation',
    entityId: probation._id,
    changes: { separation: separationId ? String(separationId) : null },
  });
  await signalLifecycleChange('probation', probation._id, probation.teamMember);
  if (separationId) await signalLifecycleChange('separation', separationId, probation.teamMember);
  ok(res, await populate(Probation.findById(probation._id)).lean());
}

export const confirmProbation = (req: Request, res: Response) => confirm(req, res).catch((e) => fail(res, e, 'probation'));
export const extendProbation = (req: Request, res: Response) => extend(req, res).catch((e) => fail(res, e, 'probation'));
export const terminateProbation = (req: Request, res: Response) => terminate(req, res).catch((e) => fail(res, e, 'probation'));

/** PUT /:id/status — the Approvals screen's single endpoint, dispatched by status. */
export const updateProbationStatus = (req: Request, res: Response) => {
  switch (req.body?.status) {
    case 'confirmed': return confirmProbation(req, res);
    case 'extended': return extendProbation(req, res);
    case 'terminated': return terminateProbation(req, res);
    default: return res.status(400).json({ message: 'Status must be confirmed, extended or terminated' });
  }
};
