//path: backend/src/controllers/plannerController.ts

import { Request, Response } from 'express';
import mongoose from 'mongoose';
import MonthlyPlan from '../models/MonthlyPlan';
import PlannerTask from '../models/PlannerTask';
import User from '../models/User';
import { holdsAllPermissions } from '../utils/authorization';
import { parseDate } from '../utils/parseDate';
import { notify } from '../utils/realtime';
import { notifyUser } from '../services/notificationService';
import { logger } from '../utils/logger';

/**
 * Admin calendar and monthly planner.
 *
 * All state is server-side, which is what makes the planner the same on mobile,
 * laptop and desktop — there is no local store to reconcile. Mutations signal the
 * people involved (owner and assignee) over their own socket rooms; the payload is
 * ids only and the client refetches, so a second open device updates without a
 * refresh and nobody else learns what was scheduled.
 */

/**
 * A scheduled item's `date` is a calendar day, not an instant, so it is stored at
 * UTC midnight — the same convention holidayController documents and every
 * existing holiday record follows.
 *
 * Server-local midnight is what this used to do, and it moved the day: the client
 * sends 'YYYY-MM-DD', which parses to UTC midnight, and shifting that to local
 * midnight lands on the previous day on any server west of Greenwich. On a
 * US-hosted server, scheduling something for the 29th filed it under the 28th.
 */
const startOfDay = (date: Date): Date =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** Half-open range [start, end) covering the given month, in UTC to match storage. */
const monthRange = (year: number, month: number) => ({
  start: new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0)),
  end: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)),
});

/**
 * Matches every item overlapping [start, end), not only those starting inside it.
 *
 * A run from the 28th of one month to the 3rd of the next belongs to both
 * months' calendars. Filtering on `date` alone would show it in the first and
 * lose it from the second, which is the whole point of storing an end date.
 *
 * An item with no `endDate` occupies `date` alone, so the second arm matches the
 * single-day items written before multi-day support and needs no backfill.
 */
export const overlapsRange = (start: Date, end: Date): Record<string, unknown> => ({
  $or: [
    { endDate: { $gte: start }, date: { $lt: end } },
    { endDate: null, date: { $gte: start, $lt: end } },
  ],
});

const parseMonthYear = (query: any): { year: number; month: number } | null => {
  const now = new Date();
  const year = query.year === undefined ? now.getFullYear() : Number(query.year);
  const month = query.month === undefined ? now.getMonth() + 1 : Number(query.month);
  if (!Number.isInteger(year) || year < 2000 || year > 2200) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return { year, month };
};

const canManage = (user: any): boolean => holdsAllPermissions(user, ['manage_planner']);

const idString = (value: unknown): string | null =>
  value ? String((value as { _id?: unknown })?._id ?? value) : null;

/** Signal a planner change to the owner and every assignee it touched. */
const signalPlannerChange = (event: string, payload: Record<string, string | null>, people: unknown[]) => {
  const users = [...new Set(people.map(idString).filter((id): id is string => !!id))];
  notify(event, payload, { users });
};

/** A stored date-only value (UTC midnight) as a readable day, independent of server zone. */
const formatStoredDay = (value: Date): string =>
  new Date(value).toLocaleDateString('en-IN', {
    timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric',
  });

/**
 * Parse an optional end date for an item starting on `start`. Absent, empty or
 * equal to the start all mean a single-day item (no endDate stored).
 */
const parseEndDate = (
  raw: unknown,
  start: Date,
): { endDate: Date | undefined } | { error: string } => {
  if (raw === undefined || raw === null || raw === '') return { endDate: undefined };
  const parsed = parseDate(raw);
  if (!parsed) return { error: 'Invalid end date' };
  const end = startOfDay(parsed);
  if (end < startOfDay(start)) return { error: 'The end date cannot be before the start date' };
  return { endDate: end.getTime() === startOfDay(start).getTime() ? undefined : end };
};

/**
 * Whose planner is being read. Defaults to the caller's own. Reading someone
 * else's requires `view_planner` — which is what lets an team member see the admin's
 * schedule and availability.
 */
const resolveOwner = (req: Request): { ownerId: string } | { error: string } => {
  const user = (req as any).user;
  const requested = (req.query.owner as string) || undefined;
  if (!requested || requested === user._id.toString()) {
    return { ownerId: user._id.toString() };
  }
  if (!mongoose.isValidObjectId(requested)) return { error: 'Invalid owner id' };
  if (!holdsAllPermissions(user, ['view_planner'])) {
    return { error: "You do not have permission to view another user's planner" };
  }
  return { ownerId: requested };
};

/**
 * Tell an assignee that planned work has landed on their calendar.
 *
 * Fire-and-forget: a notification failure must not fail the scheduling request
 * that triggered it.
 */
async function notifyPlannerAssignment(task: any): Promise<void> {
  try {
    await notifyUser({
      userId: task.assignedTo,
      type: 'PLANNER_TASK_ASSIGNED',
      title: 'Task scheduled for you',
      message: `"${task.title}" is scheduled for ${formatStoredDay(task.date)}`,
      category: 'tasks',
    });
  } catch (error: any) {
    logger.warn('Planner assignment notification failed', { error: error?.message });
  }
}

// ── Monthly plans ────────────────────────────────────────────────────────────

export const getMonthlyPlans = async (req: Request, res: Response) => {
  try {
    const owner = resolveOwner(req);
    if ('error' in owner) return res.status(403).json({ success: false, message: owner.error });

    const filter: any = { owner: owner.ownerId };
    if (req.query.year !== undefined || req.query.month !== undefined) {
      const period = parseMonthYear(req.query);
      if (!period) return res.status(400).json({ success: false, message: 'Invalid month or year' });
      filter.year = period.year;
      filter.month = period.month;
    }

    const plans = await MonthlyPlan.find(filter)
      .sort({ year: -1, month: -1 })
      .limit(60)
      .lean();

    res.json({ success: true, data: plans });
  } catch (error: any) {
    logger.error('Error fetching monthly plans', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching monthly plans' });
  }
};

export const createMonthlyPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { title, description } = req.body;

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }
    const period = parseMonthYear(req.body);
    if (!period) {
      return res.status(400).json({ success: false, message: 'A valid month (1-12) and year are required' });
    }

    const plan = await MonthlyPlan.create({
      title: title.trim(),
      description: typeof description === 'string' ? description.trim() : undefined,
      month: period.month,
      year: period.year,
      // A plan is always created on the creator's own calendar; assigning items
      // out of it is how other people get involved.
      owner: user._id,
      createdBy: user._id,
    });

    signalPlannerChange('planner:planCreated', { _id: String(plan._id) }, [plan.owner]);
    res.status(201).json({ success: true, data: plan });
  } catch (error: any) {
    logger.error('Error creating monthly plan', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error creating monthly plan' });
  }
};

export const updateMonthlyPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const plan = await MonthlyPlan.findById(req.params.id);
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    if (plan.owner.toString() !== user._id.toString() && !canManage(user)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this plan' });
    }

    if (typeof req.body.title === 'string' && req.body.title.trim()) {
      plan.title = req.body.title.trim();
    }
    if (typeof req.body.description === 'string') {
      plan.description = req.body.description.trim();
    }

    await plan.save();
    signalPlannerChange('planner:planUpdated', { _id: String(plan._id) }, [plan.owner]);
    res.json({ success: true, data: plan });
  } catch (error: any) {
    logger.error('Error updating monthly plan', { error: error?.message });
    res.status(400).json({ success: false, message: 'Error updating monthly plan' });
  }
};

export const deleteMonthlyPlan = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const plan = await MonthlyPlan.findById(req.params.id);
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    if (plan.owner.toString() !== user._id.toString() && !canManage(user)) {
      return res.status(403).json({ success: false, message: 'You cannot delete this plan' });
    }

    // Detach rather than cascade-delete: the dated items are assigned work and
    // may already be done. Losing them to a tidy-up of the parent plan would
    // erase people's completed records.
    await PlannerTask.updateMany({ plan: plan._id }, { $unset: { plan: 1 } });
    await plan.deleteOne();

    signalPlannerChange('planner:planDeleted', { _id: req.params.id }, [plan.owner]);
    res.json({ success: true, message: 'Plan deleted; its scheduled items were kept' });
  } catch (error: any) {
    logger.error('Error deleting monthly plan', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error deleting monthly plan' });
  }
};

// ── Scheduled items ──────────────────────────────────────────────────────────

/**
 * A month of scheduled items on someone's planner: what they own AND what has
 * been scheduled for them by somebody else. Matching on `owner` alone left work
 * an admin scheduled for a member off that member's own planner entirely.
 *
 * `status=completed|pending` filters; `assignedTo=me` narrows to the caller's own
 * assigned work.
 */
export const getPlannerTasks = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const owner = resolveOwner(req);
    if ('error' in owner) return res.status(403).json({ success: false, message: owner.error });

    const period = parseMonthYear(req.query);
    if (!period) return res.status(400).json({ success: false, message: 'Invalid month or year' });
    const { start, end } = monthRange(period.year, period.month);

    const filter: any = {
      $and: [
        { $or: [{ owner: owner.ownerId }, { assignedTo: owner.ownerId }] },
        overlapsRange(start, end),
      ],
    };

    const { status, assignedTo } = req.query;
    if (status === 'completed' || status === 'pending') filter.status = status;
    if (assignedTo === 'me') filter.assignedTo = user._id;
    else if (typeof assignedTo === 'string' && mongoose.isValidObjectId(assignedTo)) {
      filter.assignedTo = assignedTo;
    }

    const tasks = await PlannerTask.find(filter)
      .populate('assignedTo', 'name email')
      .sort({ date: 1, startTime: 1 })
      .lean();

    res.json({ success: true, data: tasks });
  } catch (error: any) {
    logger.error('Error fetching planner tasks', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching planner tasks' });
  }
};

export const createPlannerTask = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const { title, description, plan, assignedTo, startTime, endTime, blocksAvailability } = req.body;

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ success: false, message: 'Title is required' });
    }

    const date = parseDate(req.body.date);
    if (!date) {
      return res.status(400).json({ success: false, message: 'A valid date is required' });
    }

    const end = parseEndDate(req.body.endDate, date);
    if ('error' in end) return res.status(400).json({ success: false, message: end.error });
    const { endDate } = end;

    if (assignedTo !== undefined && assignedTo !== null && assignedTo !== '') {
      if (!mongoose.isValidObjectId(assignedTo)) {
        return res.status(400).json({ success: false, message: 'Invalid assignee' });
      }
      // Assigning to a user who does not exist would produce an item that shows
      // in nobody's queue and counts against nobody's progress.
      if (!(await User.exists({ _id: assignedTo }))) {
        return res.status(404).json({ success: false, message: 'Assignee not found' });
      }
      // Creating an item for yourself is ordinary planner use; putting one on
      // someone else's day is the admin act, and that is what `manage_planner`
      // guards now that the route itself is open to every user.
      if (assignedTo.toString() !== user._id.toString() && !canManage(user)) {
        return res.status(403).json({
          success: false,
          message: 'You can only schedule planner items for yourself',
        });
      }
    }

    if (plan) {
      if (!mongoose.isValidObjectId(plan)) {
        return res.status(400).json({ success: false, message: 'Invalid plan' });
      }
      const parent = await MonthlyPlan.findById(plan).select('owner').lean();
      if (!parent) return res.status(404).json({ success: false, message: 'Plan not found' });
      if (parent.owner?.toString() !== user._id.toString() && !canManage(user)) {
        return res.status(403).json({ success: false, message: 'You cannot add items to this plan' });
      }
    }

    const task = await PlannerTask.create({
      plan: plan || undefined,
      title: title.trim(),
      description: typeof description === 'string' ? description.trim() : undefined,
      date: startOfDay(date),
      endDate,
      startTime: startTime || undefined,
      endTime: endTime || undefined,
      assignedTo: assignedTo || undefined,
      owner: user._id,
      createdBy: user._id,
      status: 'pending',
      blocksAvailability: blocksAvailability === true || blocksAvailability === 'true',
    });

    // Ids only over the socket; the people involved refetch the detail.
    if (task.assignedTo) {
      signalPlannerChange('planner:taskAssigned', { _id: String(task._id) }, [task.assignedTo]);
      // A durable notification as well as the live event — the assignee may not
      // have been connected when the item was scheduled.
      await notifyPlannerAssignment(task);
    }
    signalPlannerChange('planner:taskCreated', { _id: String(task._id) }, [task.owner, task.assignedTo]);

    res.status(201).json({ success: true, data: task });
  } catch (error: any) {
    logger.error('Error creating planner task', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error creating planner task' });
  }
};

export const updatePlannerTask = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const task = await PlannerTask.findById(req.params.id);
    if (!task) return res.status(404).json({ success: false, message: 'Planner task not found' });

    const isOwner = task.owner.toString() === user._id.toString();
    const isAssignee = task.assignedTo?.toString() === user._id.toString();

    // The assignee may report their own progress but not rewrite the item; only
    // the owner (or a planner manager) changes what was scheduled.
    if (!isOwner && !isAssignee && !canManage(user)) {
      return res.status(403).json({ success: false, message: 'You cannot modify this item' });
    }

    const { status } = req.body;
    if (status !== undefined) {
      if (status !== 'pending' && status !== 'completed') {
        return res.status(400).json({ success: false, message: "status must be 'pending' or 'completed'" });
      }
      task.status = status;
      if (status === 'completed') {
        task.completedAt = new Date();
        task.completedBy = user._id;
      } else {
        task.completedAt = undefined;
        task.completedBy = undefined;
      }
    }

    const previousAssignee = idString(task.assignedTo);

    if (isOwner || canManage(user)) {
      if (typeof req.body.title === 'string' && req.body.title.trim()) task.title = req.body.title.trim();
      if (typeof req.body.description === 'string') task.description = req.body.description.trim();
      if (req.body.date !== undefined) {
        const date = parseDate(req.body.date);
        if (!date) return res.status(400).json({ success: false, message: 'Invalid date' });
        task.date = startOfDay(date);
      }
      // The run's end is re-validated against the (possibly moved) start, so a
      // date edit can never leave an item ending before it begins.
      const endInput = req.body.endDate !== undefined ? req.body.endDate : task.endDate;
      const end = parseEndDate(endInput ?? undefined, task.date);
      if ('error' in end) return res.status(400).json({ success: false, message: end.error });
      task.endDate = end.endDate;
      if (req.body.startTime !== undefined) task.startTime = req.body.startTime || undefined;
      if (req.body.endTime !== undefined) task.endTime = req.body.endTime || undefined;
      if (req.body.blocksAvailability !== undefined) {
        task.blocksAvailability =
          req.body.blocksAvailability === true || req.body.blocksAvailability === 'true';
      }
      if (req.body.assignedTo !== undefined) {
        if (req.body.assignedTo === null || req.body.assignedTo === '') {
          task.assignedTo = undefined;
        } else {
          if (!mongoose.isValidObjectId(req.body.assignedTo)) {
            return res.status(400).json({ success: false, message: 'Invalid assignee' });
          }
          if (!(await User.exists({ _id: req.body.assignedTo }))) {
            return res.status(404).json({ success: false, message: 'Assignee not found' });
          }
          // Same rule as creation: putting an item on somebody else's day is
          // the planner-manager act, whoever owns the item.
          if (req.body.assignedTo.toString() !== user._id.toString() && !canManage(user)) {
            return res.status(403).json({
              success: false,
              message: 'You can only schedule planner items for yourself',
            });
          }
          task.assignedTo = req.body.assignedTo;
        }
      }
    }

    await task.save();
    const currentAssignee = idString(task.assignedTo);
    signalPlannerChange(
      'planner:taskUpdated',
      { _id: String(task._id), status: task.status },
      [task.owner, currentAssignee, previousAssignee],
    );
    if (currentAssignee && currentAssignee !== previousAssignee) {
      await notifyPlannerAssignment(task);
    }

    res.json({ success: true, data: task });
  } catch (error: any) {
    logger.error('Error updating planner task', { error: error?.message });
    res.status(400).json({ success: false, message: error?.message || 'Error updating planner task' });
  }
};

export const deletePlannerTask = async (req: Request, res: Response) => {
  try {
    const user = (req as any).user;
    const task = await PlannerTask.findById(req.params.id);
    if (!task) return res.status(404).json({ success: false, message: 'Planner task not found' });

    if (task.owner.toString() !== user._id.toString() && !canManage(user)) {
      return res.status(403).json({ success: false, message: 'You cannot delete this item' });
    }

    await task.deleteOne();
    signalPlannerChange('planner:taskDeleted', { _id: req.params.id }, [task.owner, task.assignedTo]);
    res.json({ success: true, message: 'Planner item deleted' });
  } catch (error: any) {
    logger.error('Error deleting planner task', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error deleting planner task' });
  }
};

/**
 * Completion figures for a month, overall and per assignee.
 *
 * Aggregated in Mongo rather than by loading the month and counting in JS — the
 * per-assignee split is what the progress view needs and it should not be bounded
 * by a page size.
 */
export const getPlannerProgress = async (req: Request, res: Response) => {
  try {
    const owner = resolveOwner(req);
    if ('error' in owner) return res.status(403).json({ success: false, message: owner.error });

    const period = parseMonthYear(req.query);
    if (!period) return res.status(400).json({ success: false, message: 'Invalid month or year' });
    const { start, end } = monthRange(period.year, period.month);

    const match = {
      owner: new mongoose.Types.ObjectId(owner.ownerId),
      ...overlapsRange(start, end),
    };

    const [totals, byAssignee] = await Promise.all([
      PlannerTask.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          },
        },
      ]),
      PlannerTask.aggregate([
        { $match: { ...match, assignedTo: { $ne: null } } },
        {
          $group: {
            _id: '$assignedTo',
            total: { $sum: 1 },
            completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          },
        },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
        { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            total: 1,
            completed: 1,
            name: '$user.name',
            email: '$user.email',
          },
        },
        { $sort: { name: 1 } },
      ]),
    ]);

    const total = totals[0]?.total ?? 0;
    const completed = totals[0]?.completed ?? 0;

    const withRate = (t: number, c: number) => (t > 0 ? Math.round((c / t) * 100) : 0);

    res.json({
      success: true,
      data: {
        month: period.month,
        year: period.year,
        total,
        completed,
        pending: total - completed,
        completionRate: withRate(total, completed),
        byAssignee: byAssignee.map((a: any) => ({
          userId: a._id,
          name: a.name ?? null,
          email: a.email ?? null,
          total: a.total,
          completed: a.completed,
          pending: a.total - a.completed,
          completionRate: withRate(a.total, a.completed),
        })),
      },
    });
  } catch (error: any) {
    logger.error('Error computing planner progress', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error computing planner progress' });
  }
};

/**
 * An owner's availability for a given day, so a meeting can be requested against
 * a free slot rather than blind.
 *
 * Returns the blocking items' times only — titles and descriptions are not
 * disclosed, since "is the admin free at 3pm" does not require knowing what they
 * are doing at 3pm.
 */
export const getPlannerAvailability = async (req: Request, res: Response) => {
  try {
    const owner = resolveOwner(req);
    if ('error' in owner) return res.status(403).json({ success: false, message: owner.error });

    const date = parseDate(req.query.date);
    if (!date) return res.status(400).json({ success: false, message: 'A valid date is required' });

    const day = startOfDay(date);
    const nextDay = new Date(day);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);

    const blocks = await PlannerTask.find({
      owner: owner.ownerId,
      ...overlapsRange(day, nextDay),
      blocksAvailability: true,
    })
      .select('startTime endTime')
      .sort({ startTime: 1 })
      .lean();

    res.json({
      success: true,
      data: {
        date: day.toISOString(),
        busy: blocks.map(b => ({ startTime: b.startTime ?? null, endTime: b.endTime ?? null })),
        // A block with no times is an all-day commitment.
        unavailableAllDay: blocks.some(b => !b.startTime && !b.endTime),
      },
    });
  } catch (error: any) {
    logger.error('Error fetching planner availability', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error fetching planner availability' });
  }
};
