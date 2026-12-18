/**
 * Overtime claims. A member files their own (filing for someone else is an
 * explicit administrative act); the member's manager or an org-wide approver
 * decides, never the member; approved hours feed the monthly attendance
 * summary payroll reads.
 */
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Overtime from '../models/Overtime';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { resolveOrLinkTeamMember, TeamMemberLinkError } from '../utils/teamMemberResolver';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';
import { orgClock } from '../services/orgClock';
import { approverUserIds, callerMemberId, canDecideFor, decidableMemberIds, visibleMemberIds } from '../services/timeAccessService';
import { formatDay, memberName, signal, tellMember, tellUsers } from '../services/timeNotifications';

const APPROVE = 'approve_overtime' as const;
const MAX_CLAIM_AGE_DAYS = 30;
const isId = (v: unknown): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v);

function parseDay(input: unknown): Date | null {
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-').map(Number);
    const day = new Date(Date.UTC(y, m - 1, d));
    return day.toISOString().slice(0, 10) === input ? day : null;
  }
  const parsed = parseDate(input);
  return parsed ? new Date(Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())) : null;
}

export const getAllOvertimes = async (req: Request, res: Response) => {
  try {
    const scopeParam = req.query.scope === 'team' ? 'team' : req.query.scope === 'mine' ? 'mine' : 'all';
    const filter: Record<string, any> = {};
    if (scopeParam === 'mine') {
      const own = await callerMemberId(req.user);
      if (!own) return res.json([]);
      filter.teamMember = own;
    } else {
      const scope = scopeParam === 'team' ? await decidableMemberIds(req.user, 'attendance', APPROVE) : await visibleMemberIds(req.user, 'attendance');
      if (isId(req.query.teamMember)) {
        if (scope && !scope.includes(req.query.teamMember)) return res.status(403).json({ message: 'You may not view this team member\'s overtime' });
        filter.teamMember = req.query.teamMember;
      } else if (scope) {
        filter.teamMember = { $in: scope };
      }
    }
    if (['pending', 'approved', 'rejected'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const from = req.query.startDate ? parseDay(req.query.startDate) : null;
    const to = req.query.endDate ? parseDay(req.query.endDate) : null;
    if (from || to) filter.date = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };

    const overtimes = await Overtime.find(filter)
      .populate('teamMember', 'firstName lastName teamMemberId')
      .populate('approvedBy', 'name')
      .sort({ date: -1 })
      .limit(1000);
    res.json(overtimes);
  } catch (error: any) {
    logger.error('Error fetching overtime', { error: error?.message });
    res.status(500).json({ message: 'Error fetching overtime' });
  }
};

export const createOvertime = async (req: Request, res: Response) => {
  try {
    const own = String(await resolveOrLinkTeamMember(req.user as any));
    let memberId = own;
    const requested = req.body?.teamMember;
    const admin = isRoot(req.user) || holdsAllPermissions(req.user, ['create_overtime']);
    if (requested && String(requested) !== own) {
      if (!admin) return res.status(403).json({ message: 'You can only claim overtime for yourself' });
      if (!isId(String(requested))) return res.status(400).json({ message: 'Invalid team member' });
      memberId = String(requested);
    }

    const date = parseDay(req.body?.date);
    const clock = await orgClock();
    if (!date) return res.status(400).json({ message: 'A valid date is required' });
    if (date > clock.today) return res.status(400).json({ message: 'Overtime can only be claimed for a day already worked' });
    if (date < new Date(clock.today.getTime() - MAX_CLAIM_AGE_DAYS * 86_400_000) && !admin) {
      return res.status(400).json({ message: `Overtime must be claimed within ${MAX_CLAIM_AGE_DAYS} days` });
    }
    const hours = Number(req.body?.hours);
    if (!Number.isFinite(hours) || hours < 0.5 || hours > 16 || (hours * 4) % 1 !== 0) {
      return res.status(400).json({ message: 'Hours must be between 0.5 and 16, in quarter hours' });
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
    if (!reason) return res.status(400).json({ message: 'A reason is required' });
    if (await Overtime.exists({ teamMember: memberId, date, status: { $in: ['pending', 'approved'] } })) {
      return res.status(409).json({ message: 'Overtime for this day has already been claimed' });
    }

    const overtime = await Overtime.create({ teamMember: memberId, date, hours, reason, status: 'pending' });
    await tellUsers(await approverUserIds(memberId, 'attendance', APPROVE), {
      type: 'WORK_HOURS_ALERT',
      title: 'Overtime claim awaiting your approval',
      message: `${await memberName(memberId)} claimed ${hours} hour(s) of overtime for ${formatDay(date)}.`,
      category: 'attendance',
    });
    await signal('overtime:created', { overtimeId: String(overtime._id), status: 'pending' }, { category: 'attendance', memberId });
    await overtime.populate('teamMember', 'firstName lastName teamMemberId');
    res.status(201).json(overtime);
  } catch (error: any) {
    if (error instanceof TeamMemberLinkError) return res.status((error as any).statusCode ?? 403).json({ message: error.message });
    logger.error('Error creating overtime', { error: error?.message });
    res.status(500).json({ message: 'Error creating overtime' });
  }
};

async function decide(req: Request, res: Response, decision: 'approved' | 'rejected') {
  try {
    const { id } = req.params;
    if (!isId(id)) return res.status(400).json({ message: 'Invalid id' });
    const reason = typeof req.body?.rejectionReason === 'string' ? req.body.rejectionReason.trim() : '';
    if (decision === 'rejected' && !reason) return res.status(400).json({ message: 'A reason is required to reject overtime' });
    const existing = await Overtime.findById(id).select('teamMember').lean<{ teamMember: unknown }>();
    if (!existing) return res.status(404).json({ message: 'Overtime not found' });
    const check = await canDecideFor(req.user, { domain: 'attendance', approvePermission: APPROVE, subjectMemberId: existing.teamMember });
    if (!check.ok) return res.status(check.status ?? 403).json({ message: check.message });

    const updated: any = await transition(Overtime, id, 'pending', {
      $set: { status: decision, approvedBy: req.user._id, approvedAt: new Date(), ...(decision === 'rejected' ? { rejectionReason: reason } : {}) },
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    await tellMember(updated.teamMember, {
      type: 'WORK_HOURS_ALERT',
      title: decision === 'approved' ? 'Overtime approved' : 'Overtime rejected',
      message: decision === 'approved'
        ? `Your ${updated.hours} hour(s) of overtime on ${formatDay(updated.date)} were approved.`
        : `Your overtime claim for ${formatDay(updated.date)} was rejected: ${reason}`,
      category: 'attendance',
    });
    await signal('overtime:updated', { overtimeId: id, status: decision }, { category: 'attendance', memberId: updated.teamMember });
    await updated.populate([{ path: 'teamMember', select: 'firstName lastName teamMemberId' }, { path: 'approvedBy', select: 'name' }]);
    res.json(updated);
  } catch (error: any) {
    logger.error('Error deciding overtime', { error: error?.message });
    res.status(500).json({ message: 'Error deciding overtime' });
  }
}

export const approveOvertime = (req: Request, res: Response) => decide(req, res, 'approved');
export const rejectOvertime = (req: Request, res: Response) => decide(req, res, 'rejected');

/** The member withdraws a pending claim; an overtime administrator may remove any undecided one. */
export const deleteOvertime = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!isId(id)) return res.status(400).json({ message: 'Invalid id' });
    const existing = await Overtime.findById(id).select('teamMember status').lean<{ teamMember: unknown; status: string }>();
    if (!existing) return res.status(404).json({ message: 'Overtime not found' });
    const own = await callerMemberId(req.user);
    const admin = isRoot(req.user) || holdsAllPermissions(req.user, ['create_overtime']);
    if (String(existing.teamMember) !== own && !admin) return res.status(403).json({ message: 'You can only withdraw your own claim' });
    if (existing.status !== 'pending') return res.status(409).json({ message: 'Only a pending claim can be withdrawn' });
    const removed = await Overtime.findOneAndDelete({ _id: id, status: 'pending' });
    if (!removed) return res.status(409).json(TRANSITION_CONFLICT);
    await signal('overtime:updated', { overtimeId: id, status: 'withdrawn' }, { category: 'attendance', memberId: existing.teamMember });
    res.json({ message: 'Overtime claim withdrawn' });
  } catch (error: any) {
    logger.error('Error deleting overtime', { error: error?.message });
    res.status(500).json({ message: 'Error deleting overtime' });
  }
};
