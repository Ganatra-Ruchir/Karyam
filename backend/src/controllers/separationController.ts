import { Request, Response } from 'express';
import Separation, {
  CLEARANCE_KEYS, ClearanceKey, OPEN_SEPARATION_STATUSES, SEPARATION_TYPES, SeparationType,
} from '../models/Separation';
import TeamMember from '../models/TeamMember';
import { holdsAllPermissions, isRoot, refuseSelfDecision } from '../utils/authorization';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { recordHRAudit } from '../utils/hrAudit';
import { notifyPeople } from '../services/peopleNotifications';
import {
  DEFAULT_NOTICE_DAYS, addDays, clearanceComplete, completeSeparation, orgToday, readDay,
  signalLifecycleChange,
} from '../services/lifecycleService';
import {
  DECIDER_SELECT, MEMBER_SELECT, activeMember, fail, isId, ok, ownTeamMemberId, reasonFrom,
} from './lifecycleHelpers';

const DAY_MS = 86400000;

const populate = (q: any) =>
  q.populate('teamMember', MEMBER_SELECT)
    .populate('requestedBy', DECIDER_SELECT)
    .populate('approvedBy', DECIDER_SELECT)
    .populate('withdrawnBy', DECIDER_SELECT)
    .populate('clearanceLog.by', DECIDER_SELECT);

const dayLabel = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

const memberName = (m: { firstName?: string; lastName?: string } | null | undefined) =>
  `${m?.firstName ?? ''} ${m?.lastName ?? ''}`.trim() || 'A team member';

export const getAllSeparations = async (req: Request, res: Response) => {
  try {
    const filter: Record<string, unknown> = {};
    if (isId(req.query.teamMember)) filter.teamMember = req.query.teamMember;
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const rows = await populate(Separation.find(filter)).sort({ submittedDate: -1 }).limit(500).lean();
    ok(res, rows);
  } catch (error) {
    fail(res, error, 'separation');
  }
};

export const getMySeparations = async (req: Request, res: Response) => {
  try {
    const own = await ownTeamMemberId(req);
    if (!own) return ok(res, []);
    const rows = await populate(Separation.find({ teamMember: own })).sort({ submittedDate: -1 }).limit(20).lean();
    ok(res, rows);
  } catch (error) {
    fail(res, error, 'separation');
  }
};

async function create(
  req: Request,
  res: Response,
  memberId: unknown,
  type: SeparationType,
  self: boolean,
) {
  const member = await activeMember(memberId);
  if (!member) return res.status(400).json({ message: 'Choose an active team member' });
  const reason = reasonFrom(req.body?.reason);
  if (!reason) return res.status(400).json({ message: 'Give the reason (at least 5 characters)' });

  const today = await orgToday();
  const noticeIn = req.body?.noticePeriod;
  let noticePeriod = noticeIn === undefined || noticeIn === '' ? DEFAULT_NOTICE_DAYS : Number(noticeIn);
  if (!Number.isInteger(noticePeriod) || noticePeriod < 0 || noticePeriod > 365) {
    return res.status(400).json({ message: 'Notice period must be 0 to 365 days' });
  }
  let lastWorkingDate = await readDay(req.body?.lastWorkingDate);
  if (lastWorkingDate) {
    if (lastWorkingDate < today) return res.status(400).json({ message: 'The last working day cannot be in the past' });
    noticePeriod = Math.round((lastWorkingDate.getTime() - today.getTime()) / DAY_MS);
  } else {
    lastWorkingDate = addDays(today, noticePeriod);
  }

  const separation = await Separation.create({
    teamMember: member._id,
    type,
    submittedDate: new Date(),
    lastWorkingDate,
    noticePeriod,
    reason,
    status: 'submitted',
    requestedBy: (req.user as any)?._id,
  });
  await recordHRAudit(req, {
    action: self ? 'resignation_submitted' : 'separation_submitted',
    entityType: 'separation',
    entityId: separation._id,
    changes: { type, noticePeriod },
  });
  await notifyPeople({
    type: 'HR_LIFECYCLE',
    title: self ? 'Resignation submitted' : 'Separation awaiting approval',
    message: `${memberName(member)} — ${type.replace(/_/g, ' ')}, last working day ${dayLabel(lastWorkingDate)}. It needs a decision.`,
    permissions: ['process_separation'],
    exclude: [(req.user as any)?._id, member.userId],
  });
  if (!self) {
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Separation recorded',
      message: `A ${type.replace(/_/g, ' ')} has been recorded for you with last working day ${dayLabel(lastWorkingDate)}.`,
      teamMembers: [member._id],
    });
  }
  await signalLifecycleChange('separation', separation._id, member._id);
  ok(res, await populate(Separation.findById(separation._id)).lean(), 201);
}

/** HR records a separation for someone else (any type). */
export const submitSeparation = async (req: Request, res: Response) => {
  try {
    const type = (req.body?.type ?? 'resignation') as SeparationType;
    if (!(SEPARATION_TYPES as readonly string[]).includes(type)) {
      return res.status(400).json({ message: 'Unknown separation type' });
    }
    if (isId(req.body?.teamMember)) {
      const refusal = await refuseSelfDecision(req.user, { teamMemberId: req.body.teamMember });
      if (refusal) return res.status(403).json({ message: 'Use the resignation form for your own separation' });
    }
    await create(req, res, req.body?.teamMember, type, false);
  } catch (error) {
    fail(res, error, 'separation');
  }
};

/** A member resigns. */
export const submitMyResignation = async (req: Request, res: Response) => {
  try {
    const own = await ownTeamMemberId(req);
    if (!own) return res.status(404).json({ message: 'No team member record is linked to your account' });
    await create(req, res, own, 'resignation', true);
  } catch (error) {
    fail(res, error, 'separation');
  }
};

async function loadForDecision(req: Request, res: Response) {
  if (!isId(req.params.id)) {
    res.status(400).json({ message: 'Invalid separation id' });
    return null;
  }
  const separation = await Separation.findById(req.params.id).lean();
  if (!separation) {
    res.status(404).json({ message: 'Separation not found' });
    return null;
  }
  const refusal = await refuseSelfDecision(req.user, { teamMemberId: separation.teamMember });
  if (refusal) {
    res.status(403).json({ message: 'You cannot decide your own separation' });
    return null;
  }
  return separation;
}

export const approveSeparation = async (req: Request, res: Response) => {
  try {
    const separation = await loadForDecision(req, res);
    if (!separation) return;
    const today = await orgToday();
    const set: Record<string, unknown> = { status: 'approved', approvedBy: (req.user as any)?._id, approvedAt: new Date() };
    const lwd = await readDay(req.body?.lastWorkingDate);
    if (lwd) {
      if (lwd < today) return res.status(400).json({ message: 'The last working day cannot be in the past' });
      set.lastWorkingDate = lwd;
      set.noticePeriod = Math.max(0, Math.round((lwd.getTime() - new Date(separation.submittedDate).getTime()) / DAY_MS));
    }
    const updated = await transition(Separation, separation._id, 'submitted', { $set: set });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    const finalLwd = (lwd ?? separation.lastWorkingDate) as Date;

    await recordHRAudit(req, { action: 'separation_approved', entityType: 'separation', entityId: separation._id, changes: { lastWorkingDateChanged: !!lwd } });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Separation approved',
      message: `Your separation has been approved. Your last working day is ${dayLabel(finalLwd)}.`,
      teamMembers: [separation.teamMember],
    });
    const member = await TeamMember.findById(separation.teamMember).select('firstName lastName').lean();
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Exit interview to schedule',
      message: `${memberName(member)} leaves on ${dayLabel(finalLwd)}. Schedule the exit interview.`,
      permissions: ['conduct_exit_interview'],
      exclude: [(req.user as any)?._id],
    });
    await signalLifecycleChange('separation', separation._id, separation.teamMember);
    ok(res, await populate(Separation.findById(separation._id)).lean());
  } catch (error) {
    fail(res, error, 'separation');
  }
};

export const rejectSeparation = async (req: Request, res: Response) => {
  try {
    const separation = await loadForDecision(req, res);
    if (!separation) return;
    const reason = reasonFrom(req.body?.reason ?? req.body?.rejectionReason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for rejecting (at least 5 characters)' });
    const updated = await transition(Separation, separation._id, 'submitted', {
      $set: { status: 'rejected', rejectionReason: reason, approvedBy: (req.user as any)?._id, approvedAt: new Date() },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'separation_rejected', entityType: 'separation', entityId: separation._id });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Separation not approved',
      message: `Your separation request was not approved: ${reason}`,
      teamMembers: [separation.teamMember],
    });
    await signalLifecycleChange('separation', separation._id, separation.teamMember);
    ok(res, await populate(Separation.findById(separation._id)).lean());
  } catch (error) {
    fail(res, error, 'separation');
  }
};

/** The leaver (their own) or HR withdraws an open separation before the last working day. */
export const withdrawSeparation = async (req: Request, res: Response) => {
  try {
    if (!isId(req.params.id)) return res.status(400).json({ message: 'Invalid separation id' });
    const separation = await Separation.findById(req.params.id).lean();
    if (!separation) return res.status(404).json({ message: 'Separation not found' });
    const own = await ownTeamMemberId(req);
    const isLeaver = !!own && own === String(separation.teamMember);
    if (!isLeaver && !holdsAllPermissions(req.user, ['process_separation'])) {
      return res.status(403).json({ message: 'Only the team member or HR can withdraw this separation' });
    }
    // An approved separation is HR's to withdraw; the leaver may withdraw only what is still pending.
    if (isLeaver && !isRoot(req.user as any) && separation.status === 'approved' && !holdsAllPermissions(req.user, ['process_separation'])) {
      return res.status(403).json({ message: 'Your separation is already approved. Ask HR to withdraw it.' });
    }
    const reason = reasonFrom(req.body?.reason);
    if (!reason) return res.status(400).json({ message: 'Give the reason for withdrawing (at least 5 characters)' });
    const today = await orgToday();
    if (separation.accessEndedAt || new Date(separation.lastWorkingDate) < today) {
      return res.status(409).json({ message: 'The last working day has passed; this separation can no longer be withdrawn' });
    }
    const updated = await transition(Separation, separation._id, OPEN_SEPARATION_STATUSES, {
      $set: { status: 'withdrawn', withdrawnBy: (req.user as any)?._id, withdrawalReason: reason },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);
    await recordHRAudit(req, { action: 'separation_withdrawn', entityType: 'separation', entityId: separation._id, changes: { byLeaver: isLeaver } });
    await notifyPeople({
      type: 'HR_LIFECYCLE',
      title: 'Separation withdrawn',
      message: 'A separation has been withdrawn.',
      permissions: ['process_separation'],
      teamMembers: isLeaver ? [] : [separation.teamMember],
      exclude: [(req.user as any)?._id],
    });
    await signalLifecycleChange('separation', separation._id, separation.teamMember);
    ok(res, await populate(Separation.findById(separation._id)).lean());
  } catch (error) {
    fail(res, error, 'separation');
  }
};

export const updateClearanceStatus = async (req: Request, res: Response) => {
  try {
    const separation = await loadForDecision(req, res);
    if (!separation) return;
    const key = String(req.body?.key ?? req.body?.department ?? '') as ClearanceKey;
    if (!(CLEARANCE_KEYS as readonly string[]).includes(key)) {
      return res.status(400).json({ message: `Clearance must be one of: ${CLEARANCE_KEYS.join(', ')}` });
    }
    const cleared = req.body?.cleared === undefined ? req.body?.status === true : req.body.cleared === true;
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : undefined;
    const updated = await transition(Separation, separation._id, 'approved', {
      $set: { [`clearanceStatus.${key}`]: cleared },
      $push: { clearanceLog: { key, cleared, by: (req.user as any)?._id, at: new Date(), ...(note ? { note } : {}) } },
    });
    if (!updated) return res.status(409).json({ message: 'Clearance can be recorded only on an approved separation' });
    await recordHRAudit(req, { action: 'separation_clearance', entityType: 'separation', entityId: separation._id, changes: { key, cleared } });

    // Last clearance after the last working day closes the separation.
    const fresh = updated as any;
    if (clearanceComplete(fresh) && new Date(fresh.lastWorkingDate) <= (await orgToday())) {
      await completeSeparation(separation._id, req);
    }
    await signalLifecycleChange('separation', separation._id, separation.teamMember);
    ok(res, await populate(Separation.findById(separation._id)).lean());
  } catch (error) {
    fail(res, error, 'separation');
  }
};

export const completeSeparationHandler = async (req: Request, res: Response) => {
  try {
    const separation = await loadForDecision(req, res);
    if (!separation) return;
    if (separation.status !== 'approved') return res.status(409).json(TRANSITION_CONFLICT);
    if (!clearanceComplete(separation)) {
      const pending = CLEARANCE_KEYS.filter((k) => !separation.clearanceStatus?.[k]);
      return res.status(409).json({ message: `Clearance is still pending: ${pending.join(', ')}` });
    }
    if (new Date(separation.lastWorkingDate) > (await orgToday())) {
      return res.status(409).json({ message: `The last working day is ${dayLabel(separation.lastWorkingDate)}` });
    }
    const done = await completeSeparation(separation._id, req);
    if (!done) return res.status(409).json(TRANSITION_CONFLICT);
    ok(res, await populate(Separation.findById(separation._id)).lean());
  } catch (error) {
    fail(res, error, 'separation');
  }
};

/** PUT /:id/status — the Approvals screen's single endpoint, dispatched by status. */
export const updateSeparationStatus = (req: Request, res: Response) => {
  switch (req.body?.status) {
    case 'approved': return approveSeparation(req, res);
    case 'rejected': return rejectSeparation(req, res);
    case 'withdrawn': return withdrawSeparation(req, res);
    case 'completed': return completeSeparationHandler(req, res);
    default: return res.status(400).json({ message: 'Status must be approved, rejected, withdrawn or completed' });
  }
};
