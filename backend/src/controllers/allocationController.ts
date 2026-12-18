import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Allocation, { ALLOCATION_STATUSES, IAllocation } from '../models/Allocation';
import TeamMember from '../models/TeamMember';
import Project from '../models/Project';
import { pickFields } from '../utils/pickFields';
import { searchRegex } from '../utils/textSafety';
import User from '../models/User';
import { parseDate } from '../utils/parseDate';
import { notify } from '../utils/realtime';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { notifyUser } from '../services/notificationService';
import {
  COMMITTED_STATUSES,
  MAX_WINDOW_DAYS,
  checkCapacity,
  describeRefusal,
  formatStoredDay,
  memberUtilisation,
  orgToday,
  overloadAfterWrite,
  toStoredDay,
  utilisationPeriods,
  CapacityRefusal,
} from '../services/allocationService';
import { logger } from '../utils/logger';

const DAY_MS = 86_400_000;
const CREATE_FIELDS = ['teamMember', 'project', 'percentage', 'startDate', 'endDate', 'role', 'notes', 'status'] as const;
const UPDATE_FIELDS = ['project', 'percentage', 'startDate', 'endDate', 'role', 'notes', 'status'] as const;
/** Statuses a write may set directly. Cancelling goes through DELETE, which records who and when. */
const WRITABLE_STATUSES = new Set(['active', 'pending', 'completed']);

const isCommitted = (status: string): boolean => (COMMITTED_STATUSES as readonly string[]).includes(status);

const capacityResponse = (res: Response, refusal: CapacityRefusal) =>
  res.status(409).json({
    success: false,
    code: 'ALLOCATION_OVER_CAPACITY',
    message: describeRefusal(refusal),
    peak: refusal.peak,
    from: refusal.from,
    to: refusal.to,
    conflicts: refusal.conflicts,
  });

/** Plain-string query value, or undefined — never an operator object. */
const queryString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

const queryId = (value: unknown): string | null | undefined => {
  const raw = queryString(value);
  if (raw === undefined) return undefined;
  return mongoose.Types.ObjectId.isValid(raw) ? raw : null;
};

/**
 * The [from, to] window of a utilisation or conflict request: both inclusive
 * calendar days, defaulting to today (organisation time) and the next 90 days.
 */
const windowFrom = async (req: Request): Promise<{ from: Date; to: Date } | { error: string }> => {
  const { day: today } = await orgToday();
  const rawFrom = req.query.from === undefined ? today : parseDate(req.query.from);
  const rawTo = req.query.to === undefined ? null : parseDate(req.query.to);
  if (!rawFrom) return { error: 'Invalid from date' };
  if (req.query.to !== undefined && !rawTo) return { error: 'Invalid to date' };
  const from = toStoredDay(rawFrom);
  const to = rawTo ? toStoredDay(rawTo) : new Date(from.getTime() + 89 * DAY_MS);
  if (to < from) return { error: 'The end of the range cannot be before its start' };
  if ((to.getTime() - from.getTime()) / DAY_MS + 1 > MAX_WINDOW_DAYS) {
    return { error: `A range can cover at most ${MAX_WINDOW_DAYS} days` };
  }
  return { from, to };
};

/** The login behind a team member, for notifications and realtime signals. */
const memberUserId = async (teamMemberId: unknown): Promise<string | null> => {
  const member = await TeamMember.findById(teamMemberId).select('userId').lean<{ userId?: unknown }>();
  return member?.userId ? String(member.userId) : null;
};

const signal = (allocation: Pick<IAllocation, '_id' | 'teamMember' | 'status'>, userId: string | null): void => {
  notify(
    'allocation:changed',
    {
      allocationId: String(allocation._id),
      teamMemberId: String((allocation.teamMember as any)?._id ?? allocation.teamMember),
      status: allocation.status,
    },
    { users: userId ? [userId] : [], permissions: ['view_allocations'] },
  );
};

const tellMember = async (userId: string | null, actorId: string, title: string, message: string): Promise<void> => {
  if (!userId || userId === actorId) return;
  await notifyUser({
    userId,
    type: 'ALLOCATION_ASSIGNED',
    title,
    message,
    category: 'allocations',
    email: { linkPath: '/dashboard/allocations' },
  });
};

const POPULATE_MEMBER = { path: 'teamMember', select: 'firstName lastName email position department' };
const POPULATE_PROJECT = { path: 'project', select: 'name status startDate endDate' };

interface ValidatedWrite {
  teamMember?: string;
  project?: string;
  percentage?: number;
  startDate?: Date;
  endDate?: Date;
  role?: string;
  notes?: string;
  status?: string;
}

/** Type and range checks shared by create and update. Existence checks follow. */
const validateWrite = (body: Record<string, any>): { value: ValidatedWrite } | { error: string } => {
  const value: ValidatedWrite = {};
  if (body.teamMember !== undefined) {
    if (!mongoose.Types.ObjectId.isValid(String(body.teamMember))) return { error: 'Invalid team member' };
    value.teamMember = String(body.teamMember);
  }
  if (body.project !== undefined) {
    if (!mongoose.Types.ObjectId.isValid(String(body.project))) return { error: 'Invalid project' };
    value.project = String(body.project);
  }
  if (body.percentage !== undefined) {
    const pct = Number(body.percentage);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) {
      return { error: 'Percentage must be a whole number from 1 to 100' };
    }
    value.percentage = pct;
  }
  for (const key of ['startDate', 'endDate'] as const) {
    if (body[key] === undefined) continue;
    const parsed = parseDate(body[key]);
    if (!parsed) return { error: `Invalid ${key === 'startDate' ? 'start' : 'end'} date` };
    value[key] = toStoredDay(parsed);
  }
  if (body.role !== undefined) {
    if (body.role !== null && typeof body.role !== 'string') return { error: 'Role must be text' };
    value.role = (body.role ?? '').trim().slice(0, 100);
  }
  if (body.notes !== undefined) {
    if (body.notes !== null && typeof body.notes !== 'string') return { error: 'Notes must be text' };
    value.notes = (body.notes ?? '').trim().slice(0, 1000);
  }
  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !WRITABLE_STATUSES.has(body.status)) {
      return { error: 'Status must be active, pending or completed' };
    }
    value.status = body.status;
  }
  return { value };
};

const projectRefusal = async (projectId: string): Promise<string | null> => {
  const project = await Project.findById(projectId).select('isArchived status').lean<{ isArchived?: boolean; status?: string }>();
  if (!project) return 'Project not found';
  if (project.isArchived) return 'This project is archived';
  return null;
};

export const createAllocation = async (req: Request, res: Response) => {
  try {
    const actorId = String((req.user as any)?._id);
    const checked = validateWrite(pickFields(req.body, CREATE_FIELDS));
    if ('error' in checked) return res.status(400).json({ success: false, message: checked.error });
    const input = checked.value;

    if (!input.teamMember || !input.project || !input.startDate || !input.endDate) {
      return res.status(400).json({ success: false, message: 'Team member, project, start date and end date are required' });
    }
    if (input.endDate < input.startDate) {
      return res.status(400).json({ success: false, message: 'The end date cannot be before the start date' });
    }

    const member = await TeamMember.findById(input.teamMember).select('status userId firstName lastName').lean<{ status?: string; userId?: unknown }>();
    if (!member) return res.status(404).json({ success: false, message: 'Team member not found' });
    if (member.status !== 'active') {
      return res.status(400).json({ success: false, message: 'Only active team members can be allocated' });
    }
    const projectProblem = await projectRefusal(input.project);
    if (projectProblem) return res.status(400).json({ success: false, message: projectProblem });

    const status = input.status ?? 'active';
    const percentage = input.percentage ?? 100;

    if (isCommitted(status)) {
      const refusal = await checkCapacity({
        teamMemberId: input.teamMember,
        startDate: input.startDate,
        endDate: input.endDate,
        percentage,
      });
      if (refusal) return capacityResponse(res, refusal);
    }

    const allocation = await Allocation.create({
      teamMember: input.teamMember,
      project: input.project,
      percentage,
      startDate: input.startDate,
      endDate: input.endDate,
      role: input.role || undefined,
      notes: input.notes || undefined,
      status,
      approvedBy: actorId,
      createdBy: actorId,
    });

    // Two writes for the same member can both pass the check before either
    // lands; whichever sees the overload afterwards withdraws.
    const race = await overloadAfterWrite(allocation);
    if (race) {
      await Allocation.deleteOne({ _id: allocation._id });
      return capacityResponse(res, race);
    }

    await allocation.populate([POPULATE_MEMBER, POPULATE_PROJECT]);
    const userId = member.userId ? String(member.userId) : null;
    const projectName = (allocation.project as any)?.name ?? 'a project';
    await tellMember(
      userId,
      actorId,
      'New project allocation',
      `You are allocated ${percentage}% to ${projectName} from ${formatStoredDay(allocation.startDate)} to ${formatStoredDay(allocation.endDate)}.`,
    );
    signal(allocation, userId);

    res.status(201).json({ success: true, data: allocation });
  } catch (error: any) {
    logger.error('Error creating allocation', { error: error?.message });
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: 'Error creating allocation' });
  }
};

export const getAllocations = async (req: Request, res: Response) => {
  try {
    const teamMember = queryId(req.query.teamMember);
    const project = queryId(req.query.project);
    if (teamMember === null || project === null) {
      return res.status(400).json({ success: false, message: 'Invalid team member or project id' });
    }
    const status = queryString(req.query.status);
    if (status && !(ALLOCATION_STATUSES as readonly string[]).includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }

    const filter: Record<string, unknown> = {};
    if (teamMember) filter.teamMember = teamMember;
    if (project) filter.project = project;
    // Cancelled rows are history; they show only when asked for.
    filter.status = status ?? { $ne: 'cancelled' };

    if (req.query.from !== undefined || req.query.to !== undefined) {
      const window = await windowFrom(req);
      if ('error' in window) return res.status(400).json({ success: false, message: window.error });
      filter.startDate = { $lte: window.to };
      filter.endDate = { $gte: window.from };
    }

    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '50'), 10) || 50));

    const [allocations, total] = await Promise.all([
      Allocation.find(filter)
        .populate(POPULATE_MEMBER)
        .populate(POPULATE_PROJECT)
        .sort({ startDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Allocation.countDocuments(filter),
    ]);

    res.json({
      success: true,
      data: allocations,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error: any) {
    logger.error('Error fetching allocations', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching allocations' });
  }
};

/**
 * The caller's own allocations and utilisation. Needs no permission: it is
 * their own workload, and the overload alert links here.
 */
export const getMyAllocations = async (req: Request, res: Response) => {
  try {
    const member = await TeamMember.findOne({ userId: (req.user as any)?._id }).select('_id').lean<{ _id: unknown }>();
    if (!member) return res.json({ success: true, data: { allocations: [], periods: [], peak: 0 } });

    const window = await windowFrom(req);
    if ('error' in window) return res.status(400).json({ success: false, message: window.error });

    const allocations = await Allocation.find({
      teamMember: member._id,
      status: { $ne: 'cancelled' },
      startDate: { $lte: window.to },
      endDate: { $gte: window.from },
    })
      .populate(POPULATE_PROJECT)
      .sort({ startDate: 1 })
      .lean();

    const committed = allocations.filter(a => isCommitted(a.status));
    const periods = utilisationPeriods(committed as any, window.from, window.to);
    const peak = periods.reduce((max, p) => Math.max(max, p.total), 0);

    res.json({ success: true, data: { allocations, periods, peak, from: window.from, to: window.to } });
  } catch (error: any) {
    logger.error('Error fetching own allocations', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching your allocations' });
  }
};

export const updateAllocation = async (req: Request, res: Response) => {
  try {
    const actorId = String((req.user as any)?._id);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid allocation id' });
    }

    const checked = validateWrite(pickFields(req.body, UPDATE_FIELDS));
    if ('error' in checked) return res.status(400).json({ success: false, message: checked.error });
    const changes = checked.value;
    if (Object.keys(changes).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    const current = await Allocation.findById(id).lean();
    if (!current) return res.status(404).json({ success: false, message: 'Allocation not found' });
    if (current.status === 'cancelled') {
      return res.status(409).json({ success: false, message: 'A cancelled allocation cannot be edited; create a new one' });
    }

    if (changes.project && changes.project !== String(current.project)) {
      const projectProblem = await projectRefusal(changes.project);
      if (projectProblem) return res.status(400).json({ success: false, message: projectProblem });
    }

    // The merged result is what has to be valid — an edit to one end of the
    // range can invert it as easily as a create.
    const next = {
      startDate: changes.startDate ?? current.startDate,
      endDate: changes.endDate ?? current.endDate,
      percentage: changes.percentage ?? current.percentage,
      status: changes.status ?? current.status,
    };
    if (next.endDate < next.startDate) {
      return res.status(400).json({ success: false, message: 'The end date cannot be before the start date' });
    }

    if (isCommitted(next.status)) {
      const refusal = await checkCapacity({
        teamMemberId: current.teamMember,
        startDate: next.startDate,
        endDate: next.endDate,
        percentage: next.percentage,
        excludeId: current._id,
      });
      if (refusal) return capacityResponse(res, refusal);
    }

    const $set: Record<string, unknown> = { ...changes, updatedBy: actorId };
    const $unset: Record<string, 1> = {};
    for (const key of ['role', 'notes'] as const) {
      if (changes[key] === '') {
        delete $set[key];
        $unset[key] = 1;
      }
    }

    // Written against the status it was read in, so a concurrent cancel wins
    // cleanly instead of being overwritten.
    const updated = await transition(Allocation, current._id, current.status, {
      $set,
      ...(Object.keys($unset).length ? { $unset } : {}),
    });
    if (!updated) return res.status(409).json(TRANSITION_CONFLICT);

    const race = await overloadAfterWrite(updated as any);
    if (race) {
      await Allocation.updateOne(
        { _id: current._id },
        {
          $set: {
            project: current.project,
            percentage: current.percentage,
            startDate: current.startDate,
            endDate: current.endDate,
            status: current.status,
            role: current.role,
            notes: current.notes,
            updatedBy: current.updatedBy,
          },
        },
      );
      return capacityResponse(res, race);
    }

    const result = await Allocation.findById(current._id).populate(POPULATE_MEMBER).populate(POPULATE_PROJECT);
    if (!result) return res.status(404).json({ success: false, message: 'Allocation not found' });

    const userId = await memberUserId(current.teamMember);
    const material = ['project', 'percentage', 'startDate', 'endDate', 'status'].some(
      key => (changes as Record<string, unknown>)[key] !== undefined,
    );
    if (material) {
      const projectName = (result.project as any)?.name ?? 'a project';
      await tellMember(
        userId,
        actorId,
        'Allocation updated',
        `Your allocation to ${projectName} is now ${result.percentage}% from ${formatStoredDay(result.startDate)} to ${formatStoredDay(result.endDate)} (${result.status}).`,
      );
    }
    signal(result, userId);

    res.json({ success: true, data: result });
  } catch (error: any) {
    logger.error('Error updating allocation', { error: error?.message });
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: 'Error updating allocation' });
  }
};

/** Cancel an allocation. The row stays as history; it stops holding capacity. */
export const deleteAllocation = async (req: Request, res: Response) => {
  try {
    const actorId = String((req.user as any)?._id);
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid allocation id' });
    }

    const existing = await Allocation.findById(id).select('status').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Allocation not found' });

    const cancelled = await transition(Allocation, id, ['active', 'pending', 'completed'], {
      $set: { status: 'cancelled', cancelledBy: actorId, cancelledAt: new Date(), updatedBy: actorId },
    });
    if (!cancelled) {
      return res.status(409).json({ ...TRANSITION_CONFLICT, message: 'This allocation is already cancelled' });
    }

    await cancelled.populate(POPULATE_PROJECT);
    const userId = await memberUserId(cancelled.teamMember);
    if (existing.status !== 'completed') {
      await tellMember(
        userId,
        actorId,
        'Allocation cancelled',
        `Your allocation to ${(cancelled.project as any)?.name ?? 'a project'} from ${formatStoredDay(cancelled.startDate)} to ${formatStoredDay(cancelled.endDate)} was cancelled.`,
      );
    }
    signal(cancelled, userId);

    res.json({ success: true, message: 'Allocation cancelled', data: cancelled });
  } catch (error: any) {
    logger.error('Error cancelling allocation', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error cancelling allocation' });
  }
};

/**
 * Per-member utilisation over a window: for each member, the periods of
 * constant allocation with their total and the allocations behind it.
 */
export const getUtilisation = async (req: Request, res: Response) => {
  try {
    const teamMember = queryId(req.query.teamMember);
    const project = queryId(req.query.project);
    if (teamMember === null || project === null) {
      return res.status(400).json({ success: false, message: 'Invalid team member or project id' });
    }
    const window = await windowFrom(req);
    if ('error' in window) return res.status(400).json({ success: false, message: window.error });

    const members = await memberUtilisation({
      from: window.from,
      to: window.to,
      teamMemberId: teamMember,
      projectId: project,
    });

    res.json({ success: true, data: { from: window.from, to: window.to, members } });
  } catch (error: any) {
    logger.error('Error computing utilisation', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error computing utilisation' });
  }
};

/**
 * Who is over 100% in the window, and when. Only the overloaded periods are
 * returned — the date-aware replacement for summing every allocation a member
 * has ever had.
 */
export const getConflicts = async (req: Request, res: Response) => {
  try {
    const teamMember = queryId(req.query.teamMember);
    const project = queryId(req.query.project);
    if (teamMember === null || project === null) {
      return res.status(400).json({ success: false, message: 'Invalid team member or project id' });
    }
    const window = await windowFrom(req);
    if ('error' in window) return res.status(400).json({ success: false, message: window.error });

    const members = await memberUtilisation({
      from: window.from,
      to: window.to,
      teamMemberId: teamMember,
      projectId: project,
    });

    const conflicts = members
      .filter(m => m.overloaded)
      .map(m => ({
        teamMember: m.teamMember,
        peak: m.peak,
        periods: m.periods.filter(p => p.total > 100),
      }));

    res.json({ success: true, data: { from: window.from, to: window.to, conflicts } });
  } catch (error: any) {
    logger.error('Error computing allocation conflicts', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error computing allocation conflicts' });
  }
};

/**
 * What the allocation form can pick from: active team members and live
 * projects, narrowed by `search`. Allocation managers need this without
 * holding the team directory or project permissions.
 */
export const getAllocationOptions = async (req: Request, res: Response) => {
  try {
    const pattern = searchRegex(req.query.search);
    const kind = queryString(req.query.kind);
    const limit = Math.min(50, Math.max(1, parseInt(String(req.query.limit ?? '30'), 10) || 30));

    const wantMembers = kind !== 'projects';
    const wantProjects = kind !== 'members';

    let members: Array<{ _id: string; name: string; department: string | null }> = [];
    if (wantMembers) {
      const rootIds = await User.find({ role: 'root' }).distinct('_id');
      const memberFilter: Record<string, unknown> = { status: 'active', userId: { $nin: rootIds } };
      if (pattern) memberFilter.$or = [{ firstName: pattern }, { lastName: pattern }, { email: pattern }];
      const rows = await TeamMember.find(memberFilter)
        .select('firstName lastName department')
        .sort({ firstName: 1, lastName: 1 })
        .limit(limit)
        .lean<Array<{ _id: unknown; firstName?: string; lastName?: string; department?: string }>>();
      members = rows.map(m => ({
        _id: String(m._id),
        name: `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() || 'Team member',
        department: m.department ?? null,
      }));
    }

    let projects: Array<{ _id: string; name: string; status: string | null }> = [];
    if (wantProjects) {
      const projectFilter: Record<string, unknown> = { isArchived: { $ne: true } };
      if (pattern) projectFilter.name = pattern;
      const rows = await Project.find(projectFilter)
        .select('name status')
        .sort({ name: 1 })
        .limit(limit)
        .lean<Array<{ _id: unknown; name?: string; status?: string }>>();
      projects = rows.map(p => ({ _id: String(p._id), name: p.name || 'Untitled project', status: p.status ?? null }));
    }

    res.json({ success: true, data: { members, projects } });
  } catch (error: any) {
    logger.error('Error loading allocation options', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error loading team members and projects' });
  }
};
