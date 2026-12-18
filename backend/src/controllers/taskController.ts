//path: backend/src/controllers/taskController.ts

import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import Task from '../models/Task';
import TaskFeedback from '../models/TaskFeedback';
import Project from '../models/Project';
import User from '../models/User';
import TeamMember from '../models/TeamMember';
import { createTimelineEvent, getEntityTimeline } from '../utils/timelineHelper';
import { AnalyticsService } from '../services/analyticsService';
import { parseDate } from '../utils/parseDate';
import { logger } from '../utils/logger';
import { holdsAllPermissions, isRoot as isRootUser, refuseSelfDecision } from '../utils/authorization';
import { notify, RealtimePayload } from '../utils/realtime';
import { transition, TRANSITION_CONFLICT } from '../utils/transition';
import { searchRegex } from '../utils/textSafety';
import type { PermissionName } from '../constants/permissions';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import {
  dailyHourCap,
  FULLY_LOADED_MESSAGE,
  dailyShareFor,
  scheduledDaysFor,
  reviewDeadlineFrom,
  isSubmissionLate,
  dayBounds,
  isToday,
  scheduledDayFor,
} from '../constants/taskRules';
import {
  isTaskSubmissionLocked,
  taskSubmissionReopensAt
} from '../middleware/taskSubmissionWindow.middleware';
import { pickFields } from '../utils/pickFields';

/** What a creator may set on a new task; everything else is server-owned. */
const TASK_CREATE_FIELDS = [
  'title', 'description', 'priority', 'category', 'taskType', 'project',
  'dueDate', 'estimatedHours', 'tags', 'checklist', 'parentTask',
] as const;

/** What a general edit may touch. Review, completion and archive state go through their own endpoints. */
const TASK_UPDATE_FIELDS = [
  'title', 'description', 'priority', 'category', 'taskType', 'project',
  'dueDate', 'assignDate', 'estimatedHours', 'actualHours', 'tags',
  'assignedTo', 'reviewer', 'status',
] as const;

/**
 * The subset an assignee may change on work given to them. Scope, schedule,
 * ownership and the reviewer are the assigner's to set; an assignee moving their
 * own due date or handing the task on would defeat both.
 */
const ASSIGNEE_EDITABLE_FIELDS = new Set<string>([
  'title', 'description', 'actualHours', 'tags', 'category', 'status',
]);

/** Statuses a general edit or a status change may move a task to directly. */
const WORKING_STATUSES = new Set(['todo', 'in-progress']);

const idOf = (value: unknown): string | undefined => {
  if (!value) return undefined;
  const nested = (value as { _id?: unknown })._id;
  return String(nested ?? value);
};

const can = (user: unknown, permission: PermissionName): boolean =>
  holdsAllPermissions(user, [permission]);

interface TaskParties {
  root: boolean;
  assignee: boolean;
  assigner: boolean;
  reviewer: boolean;
}

const partiesOf = (user: any, task: any): TaskParties => {
  const me = idOf(user?._id);
  return {
    root: isRootUser(user),
    assignee: !!me && idOf(task?.assignedTo) === me,
    assigner: !!me && idOf(task?.assignedBy) === me,
    reviewer: !!me && idOf(task?.reviewer) === me,
  };
};

/** Whether the caller may see this task at all — the floor under every other check. */
const canViewTask = (user: any, task: any): boolean => {
  const p = partiesOf(user, task);
  return p.root || p.assignee || p.assigner || p.reviewer || can(user, 'view_all_tasks');
};

/**
 * Tell the people a task concerns that it changed. The payload is the id and
 * status only; screens refetch through the permission-checked REST routes.
 */
const announceTask = (event: string, task: any, extra: RealtimePayload = {}): void => {
  notify(
    event,
    { taskId: idOf(task?._id), status: task?.status, ...extra },
    {
      users: [idOf(task?.assignedTo), idOf(task?.assignedBy), idOf(task?.reviewer)],
      permissions: ['view_all_tasks'],
    },
  );
};

// ── Task attachment file upload (multer + GridFS) ─────────────────────────────
// Storage approach mirrors avatars: in-memory buffer, then pipe into a GridFS
// bucket. We use a separate bucket `taskAttachments` to keep avatar/document
// concerns isolated.
const ATTACHMENT_BUCKET = 'taskAttachments';
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB per file

// Allowlist of MIME types. SVG and executable types are intentionally excluded.
const ALLOWED_ATTACHMENT_MIME = new Set<string>([
  'image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'application/zip',
  'application/x-zip-compressed',
]);

const attachmentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_ATTACHMENT_BYTES },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_ATTACHMENT_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported file type: ${file.mimetype}`));
    }
  },
});

/**
 * Accepts the `file` field, and answers multer's own failures itself.
 *
 * An oversized file, an unsupported type or a rejected write reaches the shared
 * error middleware carrying no status, and is answered there as a bare 500 —
 * so the submitter is told the server broke rather than that their file is
 * 30MB. Each case now says what is actually wrong.
 */
export const taskAttachmentUploadMiddleware = (req: Request, res: Response, next: NextFunction) => {
  attachmentUpload.single('file')(req, res, (err: any) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          message: `The file must be ${MAX_ATTACHMENT_BYTES / (1024 * 1024)}MB or smaller`,
        });
      }
      return res.status(400).json({ message: err.message });
    }

    // The fileFilter's rejection — an unsupported type, named in the message.
    return res.status(415).json({ message: err?.message || 'Unsupported file type' });
  });
};

// Helper: persist notification to DB and emit via socket to the target user.
// Gated by the recipient's per-category preference (see notificationPreferenceService).
const sendTaskNotification = async (
  recipientId: string,
  type: 'TASK_ASSIGNED' | 'TASK_COMMENT' | 'TASK_STATUS_CHANGED' | 'TASK_UPDATED'
    | 'TASK_SUBMITTED' | 'TASK_REWORK_REQUESTED' | 'TASK_FEEDBACK',
  title: string,
  message: string,
  taskId: string
): Promise<void> => {
  try {
    const { notifyUser } = await import('../services/notificationService');
    await notifyUser({ userId: recipientId, type, title, message, taskId, category: 'tasks' });
  } catch (err) {
    console.error('sendTaskNotification failed (non-critical):', err);
  }
};

/**
 * The instant before which a due date counts as missed.
 *
 * Due dates are calendar days stored at UTC midnight, and a day is not missed
 * until it is over. A task is therefore overdue exactly when its due day is
 * earlier than today's organisation-local day — which is what this returns, and
 * which is comparable directly against the stored value.
 */
const overdueCutoff = async (): Promise<Date> =>
  zonedDayStart(new Date(), await resolveOrgTimeZone());

const emitProjectStats = async () => {
  try {
    const dueBefore = await overdueCutoff();
    const [projectStats, taskStats] = await Promise.all([
      Project.aggregate([
        {
          $group: {
            _id: null,
            totalProjects: { $sum: 1 },
            activeProjects: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
            completedProjects: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } }
          }
        }
      ]),
      Task.aggregate([
        {
          $group: {
            _id: null,
            totalTasks: { $sum: 1 },
            completedTasks: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
            overdueTasks: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      // `$type` guards the comparison. Aggregation `$lt` is not
                      // type-bracketed the way a query filter is, so `null < date`
                      // is true in BSON order — every task with NO due date was
                      // being counted as overdue.
                      { $eq: [{ $type: '$dueDate' }, 'date'] },
                      { $lt: ['$dueDate', dueBefore] },
                      { $ne: ['$status', 'completed'] }
                    ]
                  },
                  1,
                  0
                ]
              }
            }
          }
        }
      ])
    ]);

    const stats = {
      totalProjects: projectStats[0]?.totalProjects || 0,
      activeProjects: projectStats[0]?.activeProjects || 0,
      completedProjects: projectStats[0]?.completedProjects || 0,
      overdueTasks: taskStats[0]?.overdueTasks || 0,
      totalTasks: taskStats[0]?.totalTasks || 0,
      completedTasks: taskStats[0]?.completedTasks || 0
    };

    // Organisation-wide counts, so only for those who may see work org-wide.
    notify('project:stats', stats, { permissions: ['view_all_tasks', 'view_all_team_member_projects'] });
  } catch (error) {
    console.error('Error emitting project stats:', error);
  }
};

export const getAllTasks = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const { isArchived, sortOrder = 'desc' } = req.query;
    // Query values arrive as whatever qs parsed; only plain strings reach Mongo,
    // so `?status[$ne]=x` cannot become an operator.
    const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const status = str(req.query.status);
    const priority = str(req.query.priority);
    const taskType = str(req.query.taskType);
    const project = str(req.query.project);
    const search = str(req.query.search);
    const assignedTo = str(req.query.assignedTo);
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '50'), 10) || 50));
    const SORTABLE = new Set(['createdAt', 'updatedAt', 'dueDate', 'priority', 'status', 'title', 'assignDate']);
    const sortBy = SORTABLE.has(String(req.query.sortBy)) ? String(req.query.sortBy) : 'createdAt';

    let query: any = {};

    // Default: only show non-archived tasks unless specified. `$ne: true` rather
    // than `false` for that side — tasks written before the field existed carry
    // no `isArchived` key, and an equality test drops them from the list.
    query.isArchived = isArchived === 'true' ? true : { $ne: true };
    // Permission-based filtering
    const canViewAllTasks = can(req.user, 'view_all_tasks');

    // `assignedTo=me` is the caller's own queue, counted and paged by the server
    // rather than filtered out of whatever page the client happened to load.
    if (assignedTo === 'me') query.assignedTo = userId;

    if (!canViewAllTasks) {
      // Tasks assigned to you, assigned by you, or waiting on your review.
      // `reviewer` was absent from this filter, so a task whose reviewer had
      // been reassigned to someone else was invisible to that reviewer — the
      // reason an external reviewer's granted permission appeared to do nothing.
      query.$or = [
        { assignedTo: userId },
        { assignedBy: userId },
        { reviewer: userId }
      ];
    }

    // Apply filters
    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (taskType) query.taskType = taskType;
    if (project) {
      if (!mongoose.Types.ObjectId.isValid(project)) {
        return res.status(400).json({ message: 'Invalid project id' });
      }
      query.project = project;
    }
    const pattern = searchRegex(search);
    if (pattern) {
      // Combined with $and so a search never widens visibility: assigning to
      // query.$or directly used to overwrite the scope filter set above and
      // expose every matching task in the system.
      const searchClause = {
        $or: [
          { title: pattern },
          { description: pattern },
          { tags: pattern }
        ]
      };
      if (query.$or) {
        query.$and = [{ $or: query.$or }, searchClause];
        delete query.$or;
      } else {
        Object.assign(query, searchClause);
      }
    }

    const skip = (page - 1) * limit;
    const sort: any = {};
    sort[sortBy] = sortOrder === 'asc' ? 1 : -1;

    const [tasks, total] = await Promise.all([
      Task.find(query)
        .populate('project', 'name status')
        .populate('assignedTo', 'name email')
        .populate('assignedBy', 'name email')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Task.countDocuments(query)
    ]);

    // Batch-fetch team member records for all unique user IDs in one query
    const userIds = new Set<string>();
    tasks.forEach(task => {
      if (task.assignedTo?._id) userIds.add(task.assignedTo._id.toString());
      if (task.assignedBy?._id) userIds.add(task.assignedBy._id.toString());
    });
    const teamMembers = await TeamMember.find(
      { userId: { $in: Array.from(userIds) } },
      'userId teamMemberId'
    ).lean();
    const teamMemberMap = new Map(teamMembers.map(emp => [emp.userId?.toString(), emp.teamMemberId]));

    const transformedTasks = tasks.map(task => ({
      ...task,
      assignedTo: task.assignedTo ? { ...task.assignedTo, userId: teamMemberMap.get(task.assignedTo._id.toString()) } : null,
      assignedBy: task.assignedBy ? { ...task.assignedBy, userId: teamMemberMap.get(task.assignedBy._id.toString()) } : null
    }));

    res.json({
      tasks: transformedTasks,
      pagination: {
        total,
        page,
        limit,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching tasks', error });
  }
};

export const getTaskById = async (req: Request, res: Response) => {
  try {
    const task = await Task.findById(req.params.id)
      .populate('project', 'name status')
      .populate('assignedTo', 'name email')
      .populate('assignedBy', 'name email')
      .populate('reviewer', 'name email')
      .populate('comments.user', 'name email')
      .populate('attachments.uploadedBy', 'name email');

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    // The assigner always sees their own task, and the designated reviewer sees
    // it too; they cannot review what they cannot open.
    if (!canViewTask(req.user, task)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const teamMember = await TeamMember.findOne({ userId: task.assignedTo?._id });
    const transformedTask = {
      ...task.toObject(),
      assignedTo: task.assignedTo ? { ...(task.assignedTo as any).toObject(), userId: teamMember?.teamMemberId } : null
    };

    res.json(transformedTask);
  } catch (error) {
    console.error('Error fetching task:', error);
    res.status(500).json({ message: 'Error fetching task', error });
  }
};


/**
 * What is already booked on each of `days`, excluding one task when re-checking
 * an edit. Only tasks still to be done count — finished work no longer occupies
 * a day, and archived work never did.
 *
 * A task that spans several days contributes only its share of each day rather
 * than its whole estimate. Counting the full estimate on every day it touched
 * would make one twenty-hour task look like twenty hours of work on each of five
 * days and block the week; counting it only on its first day left the rest of
 * the span looking empty. Both sides of the comparison spread the same way, so
 * a day's load means the same thing whoever asks.
 *
 * One query for the whole span, then the arithmetic in memory: a task may span
 * up to MAX_SPAN_DAYS days, and a query each would be that many round trips to
 * answer one question.
 */
async function bookedHoursAcross(
  userId: any,
  days: Date[],
  timeZone: string,
  excludeTaskId?: string,
): Promise<Map<number, number>> {
  const loads = new Map<number, number>();
  if (days.length === 0) return loads;

  const spanStart = days[0];
  const spanEnd = new Date(days[days.length - 1]);
  spanEnd.setUTCDate(spanEnd.getUTCDate() + 1);

  const filter: any = {
    assignedTo: userId,
    isArchived: { $ne: true },
    status: { $nin: ['completed'] },
    // Anything whose own span could reach into this one. A task with neither
    // date matches none of these and so loads no day, exactly as before.
    $or: [
      { assignDate: { $lt: spanEnd }, dueDate: { $gte: spanStart } },
      { assignDate: { $gte: spanStart, $lt: spanEnd }, dueDate: { $exists: false } },
      { assignDate: { $exists: false }, dueDate: { $gte: spanStart, $lt: spanEnd } },
    ],
  };
  if (excludeTaskId) filter._id = { $ne: excludeTaskId };

  const tasks = await Task.find(filter).select('estimatedHours assignDate dueDate').lean();
  const wanted = new Set(days.map(d => d.getTime()));

  for (const task of tasks as any[]) {
    const span = scheduledDaysFor(task.assignDate ?? null, task.dueDate ?? null, timeZone);
    const share = dailyShareFor(task.estimatedHours || 0, span.length);
    for (const day of span) {
      const key = day.getTime();
      // The query is a coarse overlap test; the span decides, so a weekend
      // inside one contributes nothing.
      if (!wanted.has(key)) continue;
      loads.set(key, (loads.get(key) ?? 0) + share);
    }
  }

  return loads;
}

/** One decimal, and no trailing '.0' — these are hours read by people. */
const formatHours = (hours: number): string =>
  (Math.round(hours * 10) / 10).toString();

/**
 * Whether an assignment fits, and if not, why.
 *
 * The cap is a limit on one day's work, so a task spanning several days is
 * checked against each of them, carrying its daily share rather than its whole
 * estimate. The first overloaded day is the one reported: naming all of them
 * would be a wall of text when the fix is usually to move the start.
 *
 * Scheduling ahead stays possible — a future day is judged on its own load, as
 * the requirement asks, and today's queue has no bearing on it.
 */
async function capacityRefusal(
  userId: any,
  assignDate: Date | null,
  dueDate: Date | null,
  incomingHours: number,
  timeZone: string,
  excludeTaskId?: string,
): Promise<string | null> {
  const cap = dailyHourCap();
  const span = scheduledDaysFor(assignDate, dueDate, timeZone);
  const share = dailyShareFor(incomingHours, span.length);
  const loads = await bookedHoursAcross(userId, span, timeZone, excludeTaskId);

  for (const day of span) {
    const booked = loads.get(day.getTime()) ?? 0;
    if (booked + share <= cap) continue;

    if (isToday(day, timeZone)) return FULLY_LOADED_MESSAGE;

    const spread = span.length > 1
      ? ` This task spreads ${formatHours(share)}h across each of its ${span.length} working days.`
      : '';
    return `This team member already has ${formatHours(booked)}h booked on `
      + `${day.toDateString()}; ${cap}h is the daily limit.${spread}`;
  }

  return null;
}

export const createTask = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const { assignedTo } = req.body;
    let { project, taskType } = req.body;

    if (!assignedTo || !mongoose.Types.ObjectId.isValid(String(assignedTo))) {
      return res.status(400).json({ message: 'A valid assignee is required' });
    }

    // A sub-task belongs to its parent: it must be one the caller can see, and it
    // inherits the parent's type and project rather than taking them from the body.
    let parentTaskId: string | undefined;
    if (req.body.parentTask) {
      if (!mongoose.Types.ObjectId.isValid(String(req.body.parentTask))) {
        return res.status(400).json({ message: 'Invalid parent task' });
      }
      const parent = await Task.findById(req.body.parentTask).select('assignedTo assignedBy reviewer taskType project').lean();
      if (!parent || !canViewTask(req.user, parent)) {
        return res.status(404).json({ message: 'Parent task not found' });
      }
      parentTaskId = String(parent._id);
      taskType = parent.taskType;
      project = parent.project ? String(parent.project) : undefined;
    }

    // Resolve Team Member ID → User ID early so all downstream checks are correct
    let assignedUserId = String(assignedTo);
    const resolvedEmp = await TeamMember.findById(assignedTo);
    if (resolvedEmp && resolvedEmp.userId) {
      assignedUserId = resolvedEmp.userId.toString();
    }

    // Permission check (use resolved User ID for self-assignment detection)
    const isSelfAssignment = assignedUserId === userId?.toString();
    const canAssignTasks = can(req.user, 'assign_tasks');
    const isRoot = isRootUser(req.user);

    // Handing work to yourself is not an assignment — it is a way to award
    // yourself a rating, since the assigner is also the default reviewer.
    // Personal to-dos belong in the Planner, which is unaffected by this.
    if (isSelfAssignment) {
      return res.status(403).json({
        message: 'You cannot assign a task to yourself. Use the Planner for your own to-dos.',
        code: 'SELF_ASSIGNMENT_NOT_ALLOWED',
      });
    }

    // Only holders of `assign_tasks` may give work to someone else. `create_task`
    // used to be accepted here as well, and since it is granted broadly that made
    // task assignment effectively open to everyone.
    if (!isRoot && !canAssignTasks) {
      return res.status(403).json({ message: 'You do not have permission to assign tasks to others' });
    }

    // Validate assigned user exists
    const assignedUser = await User.findById(assignedUserId);
    if (!assignedUser) {
      return res.status(400).json({ message: 'Assigned user not found' });
    }

    // Validate project if it's a project task
    if (taskType === 'project') {
      if (!project) {
        return res.status(400).json({ message: 'Project is required for project tasks' });
      }

      const projectDoc = await Project.findById(project);
      if (!projectDoc) {
        return res.status(400).json({ message: 'Project not found' });
      }

      // Check if assigned user is part of the project team
      // Project.team / manager reference TeamMember records, while assignedUserId is
      // the User behind them; compare against both so the check can actually match.
      const assigneeIds = new Set([assignedUserId, resolvedEmp?._id?.toString()].filter(Boolean) as string[]);
      const isInTeam = projectDoc.team.some(member => assigneeIds.has(member.toString()));
      const isManager = assigneeIds.has(projectDoc.manager.toString());

      if (!isRoot && !isInTeam && !isManager && !can(req.user, 'assign_tasks_any_project')) {
        return res.status(400).json({ message: 'User is not part of the project team' });
      }
    }

    // The day this work is for — see scheduledDayFor. Stored as `assignDate`,
    // which is the scheduling field; `assignedAt` below is the handover
    // timestamp, and the two are deliberately different things.
    const assignDate = scheduledDayFor(
      parseDate(req.body.assignDate),
      parseDate(req.body.dueDate),
    );

    // Capacity. Each day the work spans is judged on its own load, so scheduling
    // ahead is always possible and a multi-day task is not charged in full to
    // whichever day it happens to start on.
    if (!isSelfAssignment) {
      const timeZone = await resolveOrgTimeZone();
      const refusal = await capacityRefusal(
        assignedUserId,
        parseDate(req.body.assignDate) ?? assignDate,
        parseDate(req.body.dueDate),
        Number(req.body.estimatedHours) || 0,
        timeZone,
      );
      if (refusal) {
        return res.status(409).json({ message: refusal });
      }
    }

    // Every task has a reviewer. Absent an explicit choice it is whoever assigned
    // the work — they are the one who knows what "done" looked like.
    let reviewerId = req.body.reviewer;
    if (reviewerId && !mongoose.Types.ObjectId.isValid(reviewerId)) {
      return res.status(400).json({ message: 'Invalid reviewer' });
    }
    if (reviewerId && !(await User.exists({ _id: reviewerId }))) {
      return res.status(400).json({ message: 'Reviewer not found' });
    }
    if (!reviewerId) reviewerId = userId;
    if (String(reviewerId) === assignedUserId) {
      return res.status(400).json({ message: 'A task cannot be reviewed by the person doing it' });
    }

    // Only the fields a creator chooses. Review, completion, timers, feedback and
    // archive state belong to the task's later life; accepting them here let an
    // assigner create work that was already completed and approved.
    const createStatus = req.body.status === 'in-progress' ? 'in-progress' : 'todo';
    const task = new Task({
      ...pickFields(req.body, TASK_CREATE_FIELDS),
      taskType: taskType === 'project' ? 'project' : 'general',
      project: taskType === 'project' ? project : undefined,
      parentTask: parentTaskId,
      status: createStatus,
      assignedTo: assignedUserId,
      assignedBy: userId,
      reviewer: reviewerId,
      assignedAt: new Date(),
      assignDate
    });

    await task.save();
    await task.populate('project', 'name status');
    await task.populate('assignedTo', 'name email');
    await task.populate('assignedBy', 'name email');

    try {
      await createTimelineEvent(
        'task',
        task._id.toString(),
        'created',
        'Task Created',
        `Task "${task.title}" was created`,
        userId?.toString() || ''
      );
    } catch (timelineError) {
      console.error('Timeline event failed (non-critical):', timelineError);
    }

    if (parentTaskId) {
      await Task.updateOne(
        { _id: parentTaskId },
        {
          $push: {
            activityLog: {
              action: 'subtask_created',
              description: `Sub-task "${task.title}" created`,
              user: userId,
              timestamp: new Date(),
              meta: { subTaskId: task._id },
            },
          },
        },
      );
      const parentForAudience = await Task.findById(parentTaskId).select('assignedTo assignedBy reviewer status').lean();
      if (parentForAudience) {
        announceTask('task:subtask:created', parentForAudience, { parentId: parentTaskId, subTaskId: String(task._id) });
      }
    }

    announceTask('task:created', task);

    // Tell the assignee a task has arrived, and say who gave it to them. The
    // message used to name neither party, so the recipient had to open the task
    // to find out where it came from.
    const assignerName = (task.assignedBy as any)?.name || req.user?.name || 'A colleague';
    const assigneeName = (task.assignedTo as any)?.name || 'you';
    const dueSuffix = task.dueDate
      ? ` Due ${new Date(task.dueDate).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}.`
      : '';

    notify('task:assigned', { taskId: String(task._id) }, { users: [assignedUserId] });
    await sendTaskNotification(
      assignedUserId,
      'TASK_ASSIGNED',
      'New Task Assigned',
      `${assignerName} assigned "${task.title}" to you.${dueSuffix}`,
      task._id.toString()
    );

    // A reviewer other than the assigner is an outsider to the pair — without
    // this they were never told a submission was heading their way.
    const reviewerIdStr = reviewerId?.toString();
    if (reviewerIdStr && reviewerIdStr !== userId?.toString() && reviewerIdStr !== assignedUserId?.toString()) {
      await sendTaskNotification(
        reviewerIdStr,
        'TASK_ASSIGNED',
        'You were named as reviewer',
        `${assignerName} assigned "${task.title}" to ${assigneeName} and named you as its reviewer.`,
        task._id.toString()
      );
    }

    emitProjectStats();
    AnalyticsService.notifyChange('tasks');
    const teamMember = await TeamMember.findOne({ userId: task.assignedTo?._id });
    const transformedTask = {
      ...task.toObject(),
      assignedTo: task.assignedTo ? { ...(task.assignedTo as any).toObject(), userId: teamMember?.teamMemberId } : null
    };
    res.status(201).json(transformedTask);
  } catch (error: any) {
    res.status(400).json({
      message: 'Error creating task',
      error: error.message || 'Unknown error'
    });
  }
};

export const updateTask = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const oldTask = await Task.findById(req.params.id);
    if (!oldTask) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const parties = partiesOf(req.user, oldTask);
    const canUpdateAnyTask = can(req.user, 'update_any_task');
    const canUpdateOwnTask = can(req.user, 'update_task');
    // Full edit: root, an org-wide editor, or the person who gave the work out.
    const fullEditor = parties.root || canUpdateAnyTask || parties.assigner;

    if (!fullEditor && !(canUpdateOwnTask && parties.assignee)) {
      return res.status(403).json({ message: 'You do not have permission to update this task' });
    }

    const changes = pickFields(req.body, TASK_UPDATE_FIELDS);

    // An assignee may only touch their own working fields. Unchanged values are
    // tolerated so a form that posts every field back still saves.
    if (!fullEditor) {
      const sameValue = (field: string): boolean => {
        const before = (oldTask as any)[field];
        const after = changes[field];
        if (before instanceof Date || field === 'dueDate' || field === 'assignDate') {
          const b = before ? new Date(before).getTime() : null;
          const a = after ? new Date(after).getTime() : null;
          return a === b;
        }
        return idOf(before) === idOf(after) || String(before ?? '') === String(after ?? '');
      };
      for (const field of Object.keys(changes)) {
        if (ASSIGNEE_EDITABLE_FIELDS.has(field)) continue;
        if (sameValue(field)) {
          delete changes[field];
          continue;
        }
        return res.status(403).json({
          message: `Only the person who assigned this task can change its ${field === 'assignedTo' ? 'assignee' : field}`,
        });
      }
    }

    // Status moves to review or completion are submissions and decisions, with
    // their own rules (late reason, reviewer, rating). A general edit only moves
    // work between the working states.
    if (changes.status !== undefined && changes.status !== oldTask.status) {
      if (!WORKING_STATUSES.has(String(changes.status))) {
        return res.status(400).json({
          message: 'Submit work for review from the task itself; the reviewer decides completion',
          code: 'USE_STATUS_ENDPOINT',
        });
      }
      if (oldTask.status === 'completed' && !(parties.root || canUpdateAnyTask)) {
        return res.status(409).json({ message: 'An accepted task can only be reopened by its reviewer through rework' });
      }
    } else {
      delete changes.status;
    }

    // Reassignment hands the work to someone else: it takes `assign_tasks` (as
    // creating did), never to yourself, and never to the task's own reviewer.
    let resolvedAssignee: string | undefined;
    if (changes.assignedTo !== undefined) {
      if (!changes.assignedTo || !mongoose.Types.ObjectId.isValid(String(changes.assignedTo))) {
        return res.status(400).json({ message: 'Invalid assignee' });
      }
      resolvedAssignee = String(changes.assignedTo);
      const resolved = await TeamMember.findById(resolvedAssignee).select('userId').lean();
      if (resolved?.userId) resolvedAssignee = String(resolved.userId);
      if (resolvedAssignee === oldTask.assignedTo.toString()) {
        delete changes.assignedTo;
        resolvedAssignee = undefined;
      } else {
        if (!parties.root && !can(req.user, 'assign_tasks')) {
          return res.status(403).json({ message: 'You do not have permission to reassign tasks' });
        }
        if (resolvedAssignee === userId?.toString() && !parties.root) {
          return res.status(403).json({
            message: 'You cannot assign a task to yourself. Use the Planner for your own to-dos.',
            code: 'SELF_ASSIGNMENT_NOT_ALLOWED',
          });
        }
        if (!(await User.exists({ _id: resolvedAssignee }))) {
          return res.status(400).json({ message: 'Assigned user not found' });
        }
        changes.assignedTo = resolvedAssignee;
      }
    }

    if (changes.reviewer !== undefined) {
      if (!changes.reviewer || !mongoose.Types.ObjectId.isValid(String(changes.reviewer))) {
        return res.status(400).json({ message: 'Invalid reviewer' });
      }
      if (String(changes.reviewer) === idOf(oldTask.reviewer)) {
        delete changes.reviewer;
      } else if (!(await User.exists({ _id: changes.reviewer }))) {
        return res.status(400).json({ message: 'Reviewer not found' });
      }
    }

    const nextAssignee = resolvedAssignee ?? oldTask.assignedTo.toString();
    const nextReviewer = changes.reviewer !== undefined ? String(changes.reviewer) : idOf(oldTask.reviewer);
    if (nextReviewer && nextReviewer === nextAssignee) {
      return res.status(400).json({ message: 'A task cannot be reviewed by the person doing it' });
    }

    // Validate project if changing to project task
    if (changes.taskType === 'project' && changes.project) {
      const projectDoc = await Project.findById(changes.project);
      if (!projectDoc) {
        return res.status(400).json({ message: 'Project not found' });
      }
    }

    // Capacity, when an edit moves the work or changes what it costs. Creating a
    // task was capped but editing one was not, so the cap could be walked past
    // by booking an hour and then raising it.
    const movesSchedule = changes.assignDate !== undefined || changes.dueDate !== undefined;
    const changesCost = changes.estimatedHours !== undefined;
    const reassigns = resolvedAssignee !== undefined;

    if (movesSchedule || changesCost || reassigns) {
      const assignee = nextAssignee;
      const isSelfAssignment = assignee === userId?.toString();

      if (!isSelfAssignment) {
        const nextAssignDate = changes.assignDate !== undefined
          ? parseDate(changes.assignDate)
          : (oldTask.assignDate ?? null);
        const nextDueDate = changes.dueDate !== undefined
          ? parseDate(changes.dueDate)
          : (oldTask.dueDate ?? null);
        const hours = changesCost
          ? Number(changes.estimatedHours) || 0
          : oldTask.estimatedHours || 0;

        const timeZone = await resolveOrgTimeZone();
        const refusal = await capacityRefusal(
          assignee,
          nextAssignDate,
          nextDueDate,
          hours,
          timeZone,
          // The task's own hours must not be counted against itself.
          req.params.id,
        );
        if (refusal) {
          return res.status(409).json({ message: refusal });
        }
      }
    }

    const task = await Task.findByIdAndUpdate(
      req.params.id,
      { $set: { ...changes, updatedBy: userId } },
      { new: true, runValidators: true }
    ).populate('project', 'name status')
      .populate('assignedTo', 'name email')
      .populate('assignedBy', 'name email');

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    try {
      if (oldTask.status !== task.status) {
        await createTimelineEvent(
          'task',
          task._id.toString(),
          'status_changed',
          'Status Updated',
          `Task status changed from "${oldTask.status}" to "${task.status}"`,
          userId?.toString() || '',
          {
            field: 'status',
            oldValue: oldTask.status,
            newValue: task.status
          }
        );
      } else {
        await createTimelineEvent(
          'task',
          task._id.toString(),
          'updated',
          'Task Updated',
          `Task "${task.title}" was updated`,
          userId?.toString() || ''
        );
      }
    } catch (timelineError) {
      console.error('Timeline event failed (non-critical):', timelineError);
    }

    const teamMember = await TeamMember.findOne({ userId: task.assignedTo?._id });
    const transformedTask = {
      ...task.toObject(),
      assignedTo: task.assignedTo ? { ...(task.assignedTo as any).toObject(), userId: teamMember?.teamMemberId } : null
    };

    announceTask('task:updated', task);
    // Someone who just lost the task still has it on screen.
    if (reassigns && oldTask.assignedTo.toString() !== idOf(task.assignedTo)) {
      notify('task:updated', { taskId: String(task._id), status: task.status }, { users: [oldTask.assignedTo.toString()] });
    }

    // The broadcast above refreshes open screens; the person whose work it is
    // also needs a notification they will see later.
    const editorStr = userId?.toString();
    const newAssigneeStr = (task.assignedTo as any)?._id?.toString() || task.assignedTo?.toString();
    const previousAssigneeStr = oldTask.assignedTo?.toString();

    if (newAssigneeStr && newAssigneeStr !== previousAssigneeStr) {
      // Handed to someone else — for them this is a new piece of work, and the
      // person who lost it should know it is no longer theirs.
      if (newAssigneeStr !== editorStr) {
        await sendTaskNotification(
          newAssigneeStr,
          'TASK_ASSIGNED',
          'A task was reassigned to you',
          `"${task.title}" is now assigned to you.`,
          task._id.toString()
        );
      }
      if (previousAssigneeStr && previousAssigneeStr !== editorStr) {
        await sendTaskNotification(
          previousAssigneeStr,
          'TASK_UPDATED',
          'A task was reassigned away from you',
          `"${task.title}" is no longer assigned to you.`,
          task._id.toString()
        );
      }
    } else if (newAssigneeStr && newAssigneeStr !== editorStr) {
      // Only the changes that alter what the assignee has to do, or by when.
      // Everything else would be noise in their bell.
      const materialFields = ['title', 'description', 'dueDate', 'assignDate', 'priority', 'estimatedHours'] as const;
      const changed = materialFields.filter(field => {
        if (changes[field] === undefined) return false;
        const before = (oldTask as any)[field];
        const after = (task as any)[field];
        if (before instanceof Date || after instanceof Date) {
          return new Date(before ?? 0).getTime() !== new Date(after ?? 0).getTime();
        }
        return before !== after;
      });

      if (changed.length > 0) {
        await sendTaskNotification(
          newAssigneeStr,
          'TASK_UPDATED',
          'A task of yours was changed',
          `"${task.title}" was updated (${changed.join(', ')}).`,
          task._id.toString()
        );
      }
    }

    emitProjectStats();
    AnalyticsService.notifyChange('tasks');
    res.json(transformedTask);
  } catch (error: any) {
    res.status(400).json({
      message: 'Error updating task',
      error: error.message || 'Unknown error'
    });
  }
};

export const deleteTask = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const task = await Task.findById(req.params.id);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const parties = partiesOf(req.user, task);
    if (!parties.root && !can(req.user, 'delete_any_task') && !(can(req.user, 'delete_task') && parties.assigner)) {
      return res.status(403).json({ message: 'You do not have permission to delete this task' });
    }

    await Task.findByIdAndDelete(req.params.id);

    try {
      await createTimelineEvent(
        'task',
        req.params.id,
        'deleted',
        'Task Deleted',
        `Task "${task.title}" was deleted`,
        userId?.toString() || ''
      );
    } catch (timelineError) {
      console.error('Timeline event failed (non-critical):', timelineError);
    }

    announceTask('task:deleted', task, { id: req.params.id });
    emitProjectStats();
    AnalyticsService.notifyChange('tasks');
    res.json({ message: 'Task deleted successfully' });
  } catch (error: any) {
    res.status(500).json({
      message: 'Error deleting task',
      error: error.message || 'Unknown error'
    });
  }
};

export const addTaskComment = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { comment, mentionedUserIds = [] } = req.body;

    if (typeof comment !== 'string' || !comment.trim()) {
      return res.status(400).json({ message: 'Comment is required' });
    }

    const task = await Task.findById(req.params.id);

    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    // The people on the task may always comment; `comment_on_tasks` extends that
    // only to tasks the holder can actually see.
    const parties = partiesOf(req.user, task);
    const isParty = parties.root || parties.assignee || parties.assigner || parties.reviewer;
    if (!isParty && !(can(req.user, 'comment_on_tasks') && canViewTask(req.user, task))) {
      return res.status(403).json({ message: 'You do not have permission to comment on this task' });
    }

    // Validate mentioned user IDs exist
    const validMentionIds: string[] = [];
    if (Array.isArray(mentionedUserIds) && mentionedUserIds.length > 0) {
      const mentionedUsers = await User.find({ _id: { $in: mentionedUserIds } }, '_id').lean();
      mentionedUsers.forEach(u => validMentionIds.push(u._id.toString()));
    }

    task.comments.push({
      user: userId,
      comment: comment.trim(),
      mentions: validMentionIds as any,
      createdAt: new Date()
    });
    await task.save();
    await task.populate('comments.user', 'name email');

    try {
      await createTimelineEvent(
        'task',
        req.params.id,
        'comment_added',
        'Comment Added',
        comment.trim(),
        userId?.toString() || ''
      );
    } catch (timelineError) {
      console.error('Timeline event failed (non-critical):', timelineError);
    }

    const newComment = task.comments[task.comments.length - 1];
    announceTask('task:comment:added', task, { commentId: idOf(newComment?._id) });

    const commenterStr = userId?.toString();
    const assignedToStr = task.assignedTo.toString();
    const assignedByStr = task.assignedBy.toString();

    if (commenterStr !== assignedToStr) {
      await sendTaskNotification(
        assignedToStr,
        'TASK_COMMENT',
        'New Comment on Your Task',
        `A comment was added to task "${task.title}"`,
        req.params.id
      );
    }
    if (commenterStr !== assignedByStr && commenterStr === assignedToStr) {
      await sendTaskNotification(
        assignedByStr,
        'TASK_COMMENT',
        'Comment on Assigned Task',
        `Assignee commented on task "${task.title}"`,
        req.params.id
      );
    }

    // Notify mentioned users (skip those already notified above)
    const alreadyNotified = new Set([commenterStr, assignedToStr, assignedByStr]);
    for (const mentionedId of validMentionIds) {
      if (!alreadyNotified.has(mentionedId)) {
        await sendTaskNotification(
          mentionedId,
          'TASK_COMMENT',
          'You were mentioned in a task comment',
          `You were mentioned in a comment on task "${task.title}"`,
          req.params.id
        );
        alreadyNotified.add(mentionedId);
      }
    }

    res.json(newComment);
  } catch (error: any) {
    res.status(400).json({
      message: 'Error adding comment',
      error: error.message || 'Unknown error'
    });
  }
};

export const updateTaskStatus = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const requested = typeof req.body.status === 'string' ? req.body.status : '';

    if (!requested) {
      return res.status(400).json({ message: 'Status is required' });
    }

    const current = await Task.findById(req.params.id);

    if (!current) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const parties = partiesOf(req.user, current);
    const canUpdateAny = can(req.user, 'update_any_task');

    if (!parties.root && !canUpdateAny && !parties.assignee && !parties.assigner) {
      return res.status(403).json({ message: 'You do not have permission to update this task status' });
    }

    const oldStatus = current.status;
    const { delayReason, completedFromMySide } = req.body;
    const now = new Date();
    const $set: Record<string, unknown> = { updatedBy: userId };

    // "Completed from my side" is the assignee's own attestation, so only they
    // may set it — a reviewer marking it would misattribute the claim.
    if (completedFromMySide !== undefined) {
      if (!parties.assignee) {
        return res.status(403).json({
          message: 'Only the assigned team member can mark a task completed from their side'
        });
      }
      const claimed = completedFromMySide === true || completedFromMySide === 'true';
      $set.completedFromMySide = claimed;
      $set.completedFromMySideAt = claimed ? now : null;
    }

    // Asking for review or completion is a submission, whichever route the
    // client takes (button, drag onto the review column, legacy `feedback`).
    // Completion itself is the reviewer's to grant through the review endpoints,
    // which record who decided and their rating.
    const asksForReview = requested === 'review' || requested === 'completed' || requested === 'feedback';
    const restoresAcceptance = requested === 'completed'
      && current.review?.decision === 'approved'
      && (parties.root || canUpdateAny);

    let nextStatus: string;
    let fromStates: string[];

    if (asksForReview && !restoresAcceptance) {
      if (!parties.assignee && !parties.root) {
        return res.status(403).json({ message: 'Only the person doing this task can submit it for review' });
      }
      if (oldStatus === 'review' || oldStatus === 'feedback') {
        return res.status(409).json({ message: 'This task is already waiting for review' });
      }
      if (oldStatus === 'completed') {
        return res.status(409).json({ message: 'This task has already been accepted' });
      }

      nextStatus = 'review';
      fromStates = ['todo', 'in-progress'];
      $set.reviewRequestedAt = now;
      $set.reviewDueAt = reviewDeadlineFrom(now);

      // A submission past its due date (plus any configured grace) owes an
      // explanation, and the assignee is the one who has to give it.
      if (isSubmissionLate(current.dueDate, now, await resolveOrgTimeZone())) {
        const reason = req.body.lateSubmissionReason;
        if (typeof reason !== 'string' || !reason.trim()) {
          return res.status(400).json({
            message: 'This task is past its due date — a reason for the late submission is required',
            code: 'LATE_SUBMISSION_REASON_REQUIRED',
          });
        }
        $set.lateSubmissionReason = reason.trim().slice(0, 2000);
      }

      // Time actually spent, captured at the moment of submission.
      const actual = Number(req.body.actualHours);
      if (req.body.actualHours !== undefined && Number.isFinite(actual) && actual >= 0) $set.actualHours = actual;
    } else if (restoresAcceptance) {
      nextStatus = 'completed';
      fromStates = [oldStatus];
      $set.completedAt = current.completedAt ?? now;
    } else {
      if (!WORKING_STATUSES.has(requested)) {
        return res.status(400).json({ message: 'Invalid status' });
      }
      if (oldStatus === 'completed' && !(parties.root || canUpdateAny)) {
        return res.status(409).json({ message: 'An accepted task can only be reopened by its reviewer through rework' });
      }
      nextStatus = requested;
      fromStates = [oldStatus];
    }

    $set.status = nextStatus;

    const STATUS_ORDER: Record<string, number> = { 'todo': 0, 'in-progress': 1, 'review': 2, 'feedback': 2, 'completed': 3 };
    const isRegression = STATUS_ORDER[nextStatus] < STATUS_ORDER[oldStatus];
    const update: Record<string, unknown> = { $set };
    const delayText = typeof delayReason === 'string' ? delayReason.trim().slice(0, 1000) : '';
    if (delayText || isRegression) {
      update.$push = {
        delays: {
          status: nextStatus,
          reason: delayText || `Status regressed from ${oldStatus} to ${nextStatus}`,
          timestamp: now,
        },
      };
    }

    // Conditional on the status the decision was made against, so a concurrent
    // submission or review cannot be silently overwritten.
    const task = await transition(Task, current._id, fromStates, update);
    if (!task) {
      return res.status(409).json(TRANSITION_CONFLICT);
    }

    await task.populate('project', 'name status');
    await task.populate('assignedTo', 'name email');
    await task.populate('assignedBy', 'name email');

    const resultingStatus = task.status;

    if (oldStatus !== resultingStatus) {
      await createTimelineEvent(
        'task',
        task._id.toString(),
        'status_changed',
        'Status Updated',
        `Task status changed from "${oldStatus}" to "${resultingStatus}"`,
        userId?.toString() || '',
        {
          field: 'status',
          oldValue: oldStatus,
          newValue: resultingStatus
        }
      );
    }

    announceTask('task:status:updated', task);

    const updaterStr = userId?.toString();
    const assignedToStr2 = (task.assignedTo as any)?._id?.toString() || task.assignedTo.toString();
    const assignedByStr2 = (task.assignedBy as any)?._id?.toString() || task.assignedBy.toString();
    const reviewerStr = task.reviewer?.toString();

    // Work entering review lands on the reviewer, and until now nobody told
    // them: the two notifications below go to the assignee and the assigner, so
    // a reviewer named at assignment learned nothing and had to think to go
    // looking. TASK_SUBMITTED has been on the notification model, unused, for
    // exactly this.
    const enteredReview = oldStatus !== 'review' && resultingStatus === 'review';
    if (enteredReview && reviewerStr && reviewerStr !== updaterStr) {
      const submitterName = (task.assignedTo as any)?.name || 'Someone';
      const expectedBy = task.reviewDueAt
        ? new Date(task.reviewDueAt).toLocaleString('en-IN', {
          timeZone: await resolveOrgTimeZone(), dateStyle: 'medium', timeStyle: 'short',
        })
        : null;
      await sendTaskNotification(
        reviewerStr,
        'TASK_SUBMITTED',
        'Work submitted for your review',
        `${submitterName} submitted "${task.title}" for review.`
          + (expectedBy ? ` Feedback is expected by ${expectedBy}.` : ''),
        task._id.toString()
      );
    }

    // Notify assignedBy when assignedTo updates the status (and vice versa).
    // The reviewer is skipped here when they have just had the more specific
    // notice above. A call that only toggled the assignee's own attestation
    // changes nothing anyone needs telling about.
    const alreadyToldReviewer = enteredReview && !!reviewerStr;
    const statusChanged = oldStatus !== resultingStatus;

    if (statusChanged && updaterStr !== assignedToStr2 && !(alreadyToldReviewer && reviewerStr === assignedToStr2)) {
      await sendTaskNotification(
        assignedToStr2,
        'TASK_STATUS_CHANGED',
        'Task Status Updated',
        `Task "${task.title}" status changed to "${resultingStatus}"`,
        task._id.toString()
      );
    }
    if (
      statusChanged
      && updaterStr !== assignedByStr2
      && assignedByStr2 !== assignedToStr2
      && !(alreadyToldReviewer && reviewerStr === assignedByStr2)
    ) {
      await sendTaskNotification(
        assignedByStr2,
        'TASK_STATUS_CHANGED',
        'Task Status Updated',
        `Task "${task.title}" status changed to "${resultingStatus}"`,
        task._id.toString()
      );
    }

    emitProjectStats();
    AnalyticsService.notifyChange('tasks');
    res.json(task);
  } catch (error: any) {
    res.status(400).json({
      message: 'Error updating task status',
      error: error.message || 'Unknown error'
    });
  }
};

export const getTaskTimeline = async (req: Request, res: Response) => {
  try {
    const task = await Task.findById(req.params.id).select('assignedTo assignedBy reviewer').lean();
    if (!task || !canViewTask(req.user, task)) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const timeline = await getEntityTimeline('task', req.params.id);
    res.json(timeline);
  } catch (error: any) {
    res.status(500).json({
      message: 'Error fetching task timeline',
      error: error.message || 'Unknown error'
    });
  }
};

export const addTimelineEntry = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { type, description } = req.body;

    // A manual note, never a forged lifecycle event (created / completed / …),
    // which the server records itself.
    const MANUAL_TYPES = new Set(['comment_added', 'updated']);
    if (typeof type !== 'string' || !MANUAL_TYPES.has(type) || typeof description !== 'string' || !description.trim()) {
      return res.status(400).json({ message: 'A note type (comment_added or updated) and a description are required' });
    }

    const task = await Task.findById(req.params.id).select('assignedTo assignedBy reviewer status').lean();
    if (!task || !canViewTask(req.user, task)) {
      return res.status(404).json({ message: 'Task not found' });
    }
    const parties = partiesOf(req.user, task);
    if (!parties.root && !parties.assignee && !parties.assigner && !parties.reviewer && !can(req.user, 'update_any_task')) {
      return res.status(403).json({ message: 'You do not have permission to add to this task timeline' });
    }

    await createTimelineEvent(
      'task',
      req.params.id,
      type as 'comment_added' | 'updated',
      'Manual Entry',
      description.trim().slice(0, 2000),
      userId?.toString() || ''
    );

    announceTask('task:timeline:added', task);

    res.json({ message: 'Timeline entry added successfully' });
  } catch (error: any) {
    res.status(400).json({
      message: 'Error adding timeline entry',
      error: error.message || 'Unknown error'
    });
  }
};

/**
 * Counts for the task board's tiles.
 *
 * Deliberately server-side and deliberately NOT filtered by `isArchived`.
 * Accepting a task archives it, and every counter in the UI was derived from
 * `GET /tasks`, which hides archived work by default — so the Completed tile
 * could only ever read zero, however many tasks had been completed and
 * accepted. Counting here is the only way to include work the list is designed
 * to leave out.
 *
 * Scoped the same way `getAllTasks` scopes its list, so the tiles and the board
 * are talking about the same set of tasks.
 */
export const getTaskStats = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const me = new mongoose.Types.ObjectId(String(userId));
    const canViewAllTasks = can(req.user, 'view_all_tasks');

    // The task board's scope tabs, counted the way the board filters them:
    // `mine` assigned to the caller, `by-me` assigned by the caller, `review`
    // submissions waiting on the caller (the reviewer, or the assigner when no
    // reviewer was named). Anything else: every task the caller may see.
    const scope = String(req.query.scope ?? '');
    const matchQuery: any = scope === 'mine'
      ? { assignedTo: me }
      : scope === 'by-me'
        ? { assignedBy: me }
        : scope === 'review'
          ? { status: 'review', $or: [{ reviewer: me }, { reviewer: null, assignedBy: me }] }
          : canViewAllTasks
            ? {}
            : { $or: [{ assignedTo: me }, { assignedBy: me }, { reviewer: me }] };

    // `isArchived=false|true` limits the counts to the active board or the
    // archive. `completedOverall` always spans both, since accepting a task
    // archives it.
    const archivedParam = String(req.query.isArchived ?? '');
    const archiveMatch = archivedParam === 'true'
      ? { isArchived: true }
      : archivedParam === 'false'
        ? { isArchived: { $ne: true } }
        : null;
    const within = (stages: any[]) => (archiveMatch ? [{ $match: archiveMatch }, ...stages] : stages);

    const overdueBefore = await overdueCutoff();

    const [result] = await Task.aggregate([
      { $match: matchQuery },
      {
        $facet: {
          byStatus: within([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
          byPriority: within([{ $group: { _id: '$priority', count: { $sum: 1 } } }]),
          byType: within([{ $group: { _id: '$taskType', count: { $sum: 1 } } }]),
          completedOverall: [{ $match: { status: 'completed' } }, { $count: 'count' }],
          overdue: within([
            {
              $match: {
                // A query filter IS type-bracketed, so a missing due date does
                // not match here — unlike the aggregation form used elsewhere.
                dueDate: { $lt: overdueBefore },
                status: { $ne: 'completed' },
              },
            },
            { $count: 'count' },
          ]),
          total: within([{ $count: 'count' }]),
        },
      },
    ]);

    const byStatus: Record<string, number> = {};
    for (const row of result?.byStatus ?? []) {
      if (row?._id) byStatus[row._id] = row.count;
    }

    const total = result?.total?.[0]?.count ?? 0;
    const completed = byStatus['completed'] ?? 0;

    res.json({
      success: true,
      data: {
        total,
        todo: byStatus['todo'] ?? 0,
        inProgress: byStatus['in-progress'] ?? 0,
        review: byStatus['review'] ?? 0,
        feedback: byStatus['feedback'] ?? 0,
        completed,
        completedOverall: result?.completedOverall?.[0]?.count ?? 0,
        overdue: result?.overdue?.[0]?.count ?? 0,
        completionRate: total > 0 ? Math.round((completed / total) * 100) : 100,
        byStatus: result?.byStatus ?? [],
        byPriority: result?.byPriority ?? [],
        byType: result?.byType ?? [],
      },
    });
  } catch (error: any) {
    logger.error('Error fetching task stats', { error: error?.message });
    res.status(500).json({ message: 'Error fetching task stats' });
  }
};

/**
 * Whether the caller may currently submit or edit tasks. The route guards are
 * authoritative; this exists so the UI can disable the controls up front rather
 * than let someone fill in a form that is going to 403.
 */
export const getTaskSubmissionWindow = async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const timeZone = await resolveOrgTimeZone();
    const locked = isTaskSubmissionLocked(now, timeZone);
    const canOverride = holdsAllPermissions(req.user, ['override_task_submission_deadline']);

    res.json({
      success: true,
      data: {
        locked,
        canOverride,
        canSubmit: !locked || canOverride,
        reopensAt: locked ? taskSubmissionReopensAt(now, timeZone).toISOString() : null
      }
    });
  } catch (error: any) {
    logger.error('Error resolving task submission window', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error resolving task submission window' });
  }
};

/**
 * Whether a submitted link is one we are willing to store and render.
 *
 * Only http(s). An attachment's URL is put straight into an `href`, so a
 * `javascript:` or `data:` URL here would be a stored cross-site scripting hole
 * in every task detail view that shows it.
 */
const isSubmittableLink = (value: string): boolean => {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Who may add output to a task: the people on it, or a holder of
 * `upload_task_attachments` on a task they can see.
 */
const mayAttach = (user: any, task: any): boolean => {
  const p = partiesOf(user, task);
  if (p.root || p.assignee || p.assigner) return true;
  return can(user, 'upload_task_attachments') && canViewTask(user, task);
};

/**
 * Attach a link to a task — a shared drive, a repository, a deployed page.
 *
 * The counterpart to `uploadTaskAttachmentFile`, and a task may carry any mix of
 * the two: a file, a link, or both. This used to demand `size` alongside the
 * name and URL, which a link does not have and cannot invent, so every
 * link-only submission was refused with "Name, URL, and size are required".
 */
export const addTaskAttachment = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { name, url } = req.body;

    if (typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ message: 'A link is required' });
    }
    const link = url.trim();
    if (!isSubmittableLink(link)) {
      return res.status(400).json({ message: 'Only http and https links can be attached' });
    }

    const task = await Task.findById(req.params.id);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!mayAttach(req.user, task)) {
      return res.status(403).json({ message: 'You do not have permission to add attachments to this task' });
    }

    // An unnamed link is labelled with its host, which is more use in a list
    // than a bare URL and saves the submitter a field.
    const label = typeof name === 'string' && name.trim()
      ? name.trim()
      : new URL(link).hostname;

    task.attachments.push({
      name: label,
      url: link,
      kind: 'link',
      uploadedBy: userId,
      uploadedAt: new Date()
    } as any);

    await task.save();
    await task.populate('attachments.uploadedBy', 'name email');

    await createTimelineEvent(
      'task',
      req.params.id,
      'attachment_added',
      'Link Added',
      `Link "${label}" was attached`,
      userId?.toString() || ''
    );

    const newAttachment = task.attachments[task.attachments.length - 1];
    announceTask('task:attachment:added', task, { attachmentId: idOf(newAttachment?._id) });

    res.json(newAttachment);
  } catch (error: any) {
    logger.error('Error adding task link', { error: error?.message });
    res.status(400).json({ message: 'Error adding link' });
  }
};

/**
 * Real file upload for task attachments. Accepts `multipart/form-data` with a
 * single `file` field. Stores the file in GridFS and pushes attachment metadata
 * (including the GridFS file id, used by `downloadTaskAttachment`) onto the task.
 *
 * Permission model matches `addTaskAttachment`: root, anyone holding
 * `upload_task_attachments`, the task assignee, or the task creator.
 */
export const uploadTaskAttachmentFile = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded (expected field "file")' });
    }

    const userId = req.user?._id;

    const task = await Task.findById(req.params.id);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    if (!mayAttach(req.user, task)) {
      return res.status(403).json({ message: 'You do not have permission to add attachments to this task' });
    }

    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, { bucketName: ATTACHMENT_BUCKET });
    const safeName = req.file.originalname.replace(/[^\w.\-]/g, '_');
    const uploadStream = bucket.openUploadStream(`task_${req.params.id}_${Date.now()}_${safeName}`, {
      contentType: req.file.mimetype,
      metadata: { taskId: req.params.id, uploadedBy: userId?.toString(), originalName: req.file.originalname },
    });

    let responded = false;
    const safeSend = (status: number, body: any) => {
      if (responded || res.headersSent) return;
      responded = true;
      res.status(status).json(body);
    };

    uploadStream.end(req.file.buffer);

    uploadStream.on('finish', async () => {
      try {
        const fileId = uploadStream.id;
        const url = `/api/tasks/attachments/${fileId.toString()}/download`;

        task.attachments.push({
          name: req.file!.originalname,
          url,
          size: req.file!.size,
          kind: 'file',
          uploadedBy: userId,
          uploadedAt: new Date(),
        } as any);

        await task.save();
        await task.populate('attachments.uploadedBy', 'name email');

        try {
          await createTimelineEvent(
            'task', req.params.id, 'attachment_added',
            'Attachment Added', `File "${req.file!.originalname}" was attached`,
            userId?.toString() || '',
          );
        } catch (timelineError) {
          console.error('Timeline event failed (non-critical):', timelineError);
        }

        const newAttachment = task.attachments[task.attachments.length - 1];
        announceTask('task:attachment:added', task, { attachmentId: idOf(newAttachment?._id) });

        safeSend(201, newAttachment);
      } catch (err: any) {
        // Clean up the orphaned GridFS file if persisting metadata failed.
        try { await bucket.delete(uploadStream.id); } catch { /* tolerate */ }
        safeSend(500, { message: 'Failed to save attachment metadata', error: err.message });
      }
    });

    uploadStream.on('error', (err) => {
      safeSend(500, { message: 'Upload failed', error: err.message });
    });
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(400).json({ message: 'Error uploading attachment', error: error.message || 'Unknown error' });
    }
  }
};

/**
 * Streams a task attachment file from GridFS. Auth-gated: only users who can
 * see the parent task can download its files. Always sent as `Content-Disposition: attachment`
 * to prevent browser-side execution of any file slipped past the MIME allowlist.
 */
export const downloadTaskAttachment = async (req: Request, res: Response) => {
  try {
    const { fileId } = req.params;
    if (!mongoose.isValidObjectId(fileId)) {
      return res.status(400).json({ message: 'Invalid file id' });
    }

    const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, { bucketName: ATTACHMENT_BUCKET });
    const files = await bucket.find({ _id: new mongoose.Types.ObjectId(fileId) }).toArray();
    if (!files || files.length === 0) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const file = files[0];
    const taskId = (file.metadata as any)?.taskId;
    const originalName = (file.metadata as any)?.originalName || file.filename;

    // Ownership check — anyone who can see the task (assignee, assigner,
    // reviewer, an org-wide task viewer) can download its files. A file that
    // names no task belongs to nobody the check could vouch for.
    if (!taskId) {
      if (!isRootUser(req.user)) return res.status(404).json({ message: 'Attachment not found' });
    } else {
      const task = await Task.findById(taskId).select('assignedTo assignedBy reviewer').lean();
      if (!task || !canViewTask(req.user, task)) {
        return res.status(404).json({ message: 'Attachment not found' });
      }
    }

    res.set('Content-Type', file.contentType || 'application/octet-stream');
    res.set('Content-Length', String(file.length));
    // Force attachment download — never inline-render in the browser.
    const asciiName = String(originalName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
    res.set(
      'Content-Disposition',
      `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(String(originalName))}`,
    );
    res.set('X-Content-Type-Options', 'nosniff');

    const stream = bucket.openDownloadStream(file._id as mongoose.Types.ObjectId);
    stream.on('error', () => { if (!res.headersSent) res.status(404).end(); });
    stream.pipe(res);
  } catch (error: any) {
    if (!res.headersSent) {
      res.status(500).json({ message: 'Error downloading attachment', error: error.message });
    }
  }
};

export const deleteTaskAttachment = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { attachmentId } = req.params;

    const task = await Task.findById(req.params.id);
    if (!task || !canViewTask(req.user, task)) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const attachment = task.attachments.find(a => a._id?.toString() === attachmentId);
    if (!attachment) {
      return res.status(404).json({ message: 'Attachment not found' });
    }

    const isRoot = isRootUser(req.user);
    const isUploader = attachment.uploadedBy.toString() === userId?.toString();
    const canDelete = can(req.user, 'delete_task_attachments');

    if (!isRoot && !canDelete && !isUploader) {
      return res.status(403).json({ message: 'You do not have permission to delete this attachment' });
    }

    task.attachments = task.attachments.filter(a => a._id?.toString() !== attachmentId);

    task.activityLog.push({
      action: 'attachment_deleted',
      description: `File "${attachment.name}" was removed`,
      user: userId,
      timestamp: new Date()
    } as any);

    await task.save();

    // If this attachment is backed by a GridFS file (URL of the form
    // `/api/tasks/attachments/<fileId>/download`), best-effort delete the blob too
    // so we don't leak storage. External URLs are left alone.
    try {
      const match = attachment.url?.match(/\/api\/tasks\/attachments\/([a-f0-9]{24})\/download/i);
      if (match && match[1]) {
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db as any, { bucketName: ATTACHMENT_BUCKET });
        await bucket.delete(new mongoose.Types.ObjectId(match[1]));
      }
    } catch (gridErr) {
      console.warn('[deleteTaskAttachment] GridFS cleanup skipped:', (gridErr as any)?.message);
    }

    try {
      await createTimelineEvent(
        'task',
        req.params.id,
        'attachment_deleted',
        'Attachment Deleted',
        `File "${attachment.name}" was removed`,
        userId?.toString() || ''
      );
    } catch (timelineError) {
      console.error('Timeline event failed (non-critical):', timelineError);
    }

    announceTask('task:attachment:deleted', task, { attachmentId });

    res.json({ message: 'Attachment deleted successfully' });
  } catch (error: any) {
    res.status(500).json({
      message: 'Error deleting attachment',
      error: error.message || 'Unknown error'
    });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// CHECKLIST
// ────────────────────────────────────────────────────────────────────────────

/**
 * Hands-on work on a task (checklist, timer): the people on it, or a holder of
 * the specific permission on a task they can see.
 */
const mayWorkOn = (user: any, task: any, permission: PermissionName): boolean => {
  const p = partiesOf(user, task);
  if (p.root || p.assignee || p.assigner) return true;
  return can(user, permission) && canViewTask(user, task);
};

export const addChecklistItem = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { title, order } = req.body;

    if (typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ message: 'Title is required' });
    }

    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (!mayWorkOn(req.user, task, 'manage_task_checklist')) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const cleanTitle = title.trim().slice(0, 500);
    const position = Number.isFinite(Number(order)) ? Number(order) : task.checklist.length;

    task.checklist.push({
      title: cleanTitle,
      completed: false,
      order: position,
    } as any);

    task.activityLog.push({
      action: 'checklist_item_added',
      description: `Checklist item "${cleanTitle}" added`,
      user: userId,
      timestamp: new Date()
    } as any);

    await task.save();
    const newItem = task.checklist[task.checklist.length - 1];
    res.json(newItem);
  } catch (error: any) {
    res.status(400).json({ message: 'Error adding checklist item', error: error.message });
  }
};

export const updateChecklistItem = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { itemId } = req.params;
    const { completed, title } = req.body;

    if (title !== undefined && (typeof title !== 'string' || !title.trim())) {
      return res.status(400).json({ message: 'Title cannot be empty' });
    }

    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (!mayWorkOn(req.user, task, 'manage_task_checklist')) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const item = task.checklist.find(i => i._id?.toString() === itemId);
    if (!item) return res.status(404).json({ message: 'Checklist item not found' });

    if (title !== undefined) item.title = title.trim().slice(0, 500);
    if (completed !== undefined) {
      const done = completed === true || completed === 'true';
      item.completed = done;
      item.completedAt = done ? new Date() : undefined;
      item.completedBy = done ? userId : undefined;
    }

    const completedCount = task.checklist.filter(i => i.completed).length;
    task.activityLog.push({
      action: 'checklist_item_updated',
      description: `Checklist item "${item.title}" marked ${item.completed ? 'complete' : 'incomplete'} (${completedCount}/${task.checklist.length})`,
      user: userId,
      timestamp: new Date()
    } as any);

    await task.save();
    await task.populate('checklist.completedBy', 'name');
    const updatedItem = task.checklist.find(i => i._id?.toString() === itemId);
    res.json(updatedItem);
  } catch (error: any) {
    res.status(400).json({ message: 'Error updating checklist item', error: error.message });
  }
};

export const deleteChecklistItem = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { itemId } = req.params;

    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (!mayWorkOn(req.user, task, 'manage_task_checklist')) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const itemIndex = task.checklist.findIndex(i => i._id?.toString() === itemId);
    if (itemIndex === -1) return res.status(404).json({ message: 'Checklist item not found' });

    const itemTitle = task.checklist[itemIndex].title;
    task.checklist.splice(itemIndex, 1);

    task.activityLog.push({
      action: 'checklist_item_deleted',
      description: `Checklist item "${itemTitle}" deleted`,
      user: userId,
      timestamp: new Date()
    } as any);

    await task.save();
    res.json({ message: 'Checklist item deleted' });
  } catch (error: any) {
    res.status(400).json({ message: 'Error deleting checklist item', error: error.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// TIMER
// ────────────────────────────────────────────────────────────────────────────

export const startTimer = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (!mayWorkOn(req.user, task, 'manage_task_timer')) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (task.activeTimerSession && task.activeTimerSession.startedAt) {
      return res.status(400).json({ message: 'A timer session is already active' });
    }

    task.activeTimerSession = { startedAt: new Date(), user: userId } as any;

    task.activityLog.push({
      action: 'timer_started',
      description: 'Timer started',
      user: userId,
      timestamp: new Date()
    } as any);

    await task.save();
    res.json({ activeTimerSession: task.activeTimerSession });
  } catch (error: any) {
    res.status(400).json({ message: 'Error starting timer', error: error.message });
  }
};

export const stopTimer = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;

    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    if (!mayWorkOn(req.user, task, 'manage_task_timer')) {
      return res.status(403).json({ message: 'Access denied' });
    }

    if (!task.activeTimerSession || !task.activeTimerSession.startedAt) {
      return res.status(400).json({ message: 'No active timer session' });
    }

    const endedAt = new Date();
    const durationSeconds = Math.round(
      (endedAt.getTime() - task.activeTimerSession.startedAt.getTime()) / 1000
    );

    task.timerSessions.push({
      startedAt: task.activeTimerSession.startedAt,
      endedAt,
      durationSeconds,
      user: task.activeTimerSession.user
    } as any);

    task.totalTimerSeconds = (task.totalTimerSeconds || 0) + durationSeconds;
    task.activeTimerSession = undefined;

    const minutes = Math.floor(durationSeconds / 60);
    const seconds = durationSeconds % 60;
    task.activityLog.push({
      action: 'timer_stopped',
      description: `Timer stopped — session logged: ${minutes}m ${seconds}s`,
      user: userId,
      timestamp: new Date(),
      meta: { durationSeconds }
    } as any);

    await task.save();
    const session = task.timerSessions[task.timerSessions.length - 1];
    res.json({ session, totalTimerSeconds: task.totalTimerSeconds });
  } catch (error: any) {
    res.status(400).json({ message: 'Error stopping timer', error: error.message });
  }
};

// ────────────────────────────────────────────────────────────────────────────
// SUB-TASKS
// ────────────────────────────────────────────────────────────────────────────

export const getSubTasks = async (req: Request, res: Response) => {
  try {
    const parent = await Task.findById(req.params.id).select('assignedTo assignedBy reviewer').lean();
    if (!parent || !canViewTask(req.user, parent)) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const subTasks = await Task.find({ parentTask: req.params.id })
      .populate('assignedTo', 'name email')
      .populate('assignedBy', 'name email')
      .sort({ createdAt: 1 })
      .lean();

    res.json(subTasks);
  } catch (error: any) {
    res.status(500).json({ message: 'Error fetching sub-tasks', error: error.message });
  }
};

/**
 * A sub-task is a task: the same allow-list, assignment, self-assignment,
 * capacity and reviewer rules apply. createTask checks the caller can see the
 * parent and inherits its type and project.
 */
export const createSubTask = async (req: Request, res: Response) => {
  req.body = { ...(req.body ?? {}), parentTask: req.params.id };
  return createTask(req, res);
};

// ────────────────────────────────────────────────────────────────────────────
// FEEDBACK
// ────────────────────────────────────────────────────────────────────────────

export const getTaskFeedback = async (req: Request, res: Response) => {
  try {
    const { taskId } = req.params;

    const task = await Task.findById(taskId).select('assignedTo assignedBy reviewer').lean();
    if (!task) return res.status(404).json({ message: 'Task not found' });

    // The designated reviewer must be able to open the thread they were given.
    if (!canViewTask(req.user, task)) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const feedback = await TaskFeedback.find({ taskId })
      .populate('userId', 'name email')
      .sort({ createdAt: -1 });

    res.json(feedback);
  } catch (error: any) {
    console.error('Error fetching task feedback:', error);
    res.status(500).json({ message: 'Error fetching task feedback', error: error.message });
  }
};


/**
 * May this caller decide the outcome of a submission?
 *
 * The designated reviewer, the person who assigned the work (the default
 * reviewer, and still able to act if the reviewer was reassigned away), or a
 * holder of `review_task_submissions` — which is how an admin steps in. Never
 * the person who did the work, whatever else they hold; root is the one
 * exception, as everywhere else decisions are made.
 */
function canReviewTask(user: any, task: any): boolean {
  const userId = user?._id?.toString();
  if (!userId) return false;
  if (idOf(task.assignedTo) === userId && !isRootUser(user)) return false;
  if (idOf(task.reviewer) === userId) return true;
  if (idOf(task.assignedBy) === userId) return true;
  return holdsAllPermissions(user, ['review_task_submissions']);
}

const newFeedbackId = (): string =>
  `FB-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

/** Statuses a submission waits in. `feedback` is the legacy name for review. */
const AWAITING_DECISION = ['review', 'feedback'] as const;

export const addTaskFeedback = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { taskId } = req.params;
    const type = req.body.type === undefined ? 'completion' : req.body.type;

    if (type !== 'completion' && type !== 'periodic') {
      return res.status(400).json({ message: 'Feedback type must be completion or periodic' });
    }

    const parsedRating = Number(req.body.rating);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return res.status(400).json({ message: 'Rating must be a whole number between 1 and 5' });
    }
    const text = typeof req.body.comment === 'string' ? req.body.comment.trim().slice(0, 2000) : '';

    const task = await Task.findById(taskId);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    // Both sides of a task may rate it, and each side is recorded separately.
    //   - reviewer side: the designated reviewer, the assigner, or a holder of
    //     `review_task_submissions`. This is the decision that closes the task.
    //   - assignee side: the person who did the work, rating how it was given
    //     to them. It never changes the task's status.
    const isAssignee = idOf(task.assignedTo) === userId?.toString();
    const mayReview = canReviewTask(req.user, task);

    if (!mayReview && !isAssignee) {
      return res.status(403).json({
        message: 'Only the task reviewer or the person the task was assigned to can leave feedback',
      });
    }

    const authorRole: 'reviewer' | 'assignee' = mayReview ? 'reviewer' : 'assignee';

    // A periodic rating is the reviewer's running assessment of the work. From
    // the assignee it would be a self-rating feeding their own score.
    if (type === 'periodic' && authorRole === 'assignee') {
      return res.status(403).json({ message: 'Only the reviewer can leave periodic feedback on a task' });
    }

    const counterpartId = authorRole === 'reviewer'
      ? idOf(task.assignedTo)
      : (idOf(task.reviewer) || idOf(task.assignedBy));

    // The reviewer's completion rating is the approval: it needs a submission
    // waiting for a decision, and it is written against that state so a
    // concurrent rework or second approval cannot interleave.
    if (type === 'completion' && authorRole === 'reviewer') {
      const now = new Date();
      const approved = await transition(Task, task._id, AWAITING_DECISION, {
        $set: {
          status: 'completed',
          isArchived: true,
          completedAt: task.completedAt ?? now,
          review: { decision: 'approved', rating: parsedRating, reviewedBy: userId, reviewedAt: now },
          updatedBy: userId,
        },
        $push: {
          activityLog: {
            action: 'feedback_added',
            description: `Review provided: ${parsedRating}/5 stars.${text ? ` "${text}"` : ''}`,
            user: userId,
            timestamp: now,
            meta: { rating: parsedRating, authorRole },
          },
        },
      });

      if (!approved) {
        const message = task.status === 'completed'
          ? 'This task has already been accepted'
          : 'Only work submitted for review can be approved';
        return res.status(409).json({ ...TRANSITION_CONFLICT, message });
      }

      // Work can come back after rework and be approved again; the new verdict
      // replaces this reviewer's earlier one instead of colliding with it.
      const feedback = await TaskFeedback.findOneAndUpdate(
        { taskId: task._id, userId, type: 'completion', authorRole: 'reviewer' },
        { $set: { rating: parsedRating, comment: text }, $setOnInsert: { feedbackId: newFeedbackId() } },
        { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
      );
      await Task.updateOne({ _id: task._id }, { $set: { feedback: feedback._id } });
      await feedback.populate('userId', 'name email');

      try {
        await createTimelineEvent(
          'task',
          task._id.toString(),
          'status_changed',
          'Approved',
          `Task approved with ${parsedRating}/5`,
          userId?.toString() || '',
          { field: 'status', oldValue: task.status, newValue: 'completed' }
        );
      } catch (timelineError) {
        console.error('Timeline event failed (non-critical):', timelineError);
      }

      if (counterpartId && counterpartId !== userId?.toString()) {
        await sendTaskNotification(
          counterpartId,
          'TASK_FEEDBACK',
          'Your task was reviewed',
          `"${task.title}" was approved with ${parsedRating}/5.${text ? ` "${text}"` : ''}`,
          task._id.toString()
        );
      }

      announceTask('task:feedback:added', approved, { feedbackId: String(feedback._id) });
      announceTask('task:status:updated', approved);
      emitProjectStats();
      AnalyticsService.notifyChange('tasks');
      return res.status(201).json(feedback);
    }

    // One rating per person per side per type (the unique index enforces it);
    // a second attempt is pointed at the existing one to edit.
    const existing = await TaskFeedback.findOne({ taskId: task._id, userId, type, authorRole }).select('_id').lean();
    if (existing) {
      return res.status(409).json({
        message: 'You have already left this feedback — edit it instead',
        existingFeedbackId: existing._id,
      });
    }

    const feedback = await TaskFeedback.create({
      taskId: task._id,
      userId,
      rating: parsedRating,
      comment: text,
      feedbackId: newFeedbackId(),
      type,
      authorRole,
    });
    await feedback.populate('userId', 'name email');

    await Task.updateOne(
      { _id: task._id },
      {
        $push: {
          activityLog: {
            action: 'feedback_added',
            description: `${authorRole === 'reviewer' ? 'Periodic review' : 'Assignee feedback'} provided: ${parsedRating}/5 stars.${text ? ` "${text}"` : ''}`,
            user: userId,
            timestamp: new Date(),
            meta: { feedbackId: feedback._id, rating: parsedRating, authorRole },
          },
        },
      },
    );

    if (counterpartId && counterpartId !== userId?.toString()) {
      await sendTaskNotification(
        counterpartId,
        'TASK_FEEDBACK',
        authorRole === 'reviewer' ? 'Feedback on your task' : 'Feedback on a task you assigned',
        `"${task.title}" received ${parsedRating}/5.${text ? ` "${text}"` : ''}`,
        task._id.toString()
      );
    }

    announceTask('task:feedback:added', task, { feedbackId: String(feedback._id) });
    AnalyticsService.notifyChange('tasks');

    res.status(201).json(feedback);
  } catch (error: any) {
    logger.error('Error adding task feedback', { error: error?.message });
    if (error.code === 11000) {
      return res.status(409).json({ message: 'Feedback already submitted for this task by this user' });
    }
    res.status(400).json({ message: 'Error adding task feedback' });
  }
};

export const updateTaskFeedback = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { taskId, feedbackId } = req.params;
    const { rating, comment } = req.body;

    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    const existing = await TaskFeedback.findById(feedbackId);
    if (!existing || existing.taskId.toString() !== String(task._id)) {
      return res.status(404).json({ message: 'Feedback not found' });
    }

    if (!isRootUser(req.user) && existing.userId.toString() !== userId?.toString()) {
      return res.status(403).json({ message: 'Only the feedback author can edit their feedback' });
    }

    if (rating !== undefined) {
      const parsedRating = Number(rating);
      if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
        return res.status(400).json({ message: 'Rating must be a whole number between 1 and 5' });
      }
      existing.rating = parsedRating;
    }
    if (comment !== undefined) {
      if (typeof comment !== 'string') return res.status(400).json({ message: 'Comment must be text' });
      existing.comment = comment.trim().slice(0, 2000);
    }

    await existing.save();
    await existing.populate('userId', 'name email');

    // The approval's rating lives on the task as well; keep the two in step.
    const isVerdict = existing.type === 'completion' && existing.authorRole === 'reviewer'
      && task.review?.decision === 'approved';
    await Task.updateOne(
      { _id: task._id },
      {
        ...(isVerdict ? { $set: { 'review.rating': existing.rating } } : {}),
        $push: {
          activityLog: {
            action: 'feedback_updated',
            description: `Feedback updated: ${existing.rating}/5 stars`,
            user: userId,
            timestamp: new Date(),
          },
        },
      },
    );

    announceTask('task:feedback:updated', task, { feedbackId: String(existing._id) });
    AnalyticsService.notifyChange('tasks');

    res.json(existing);
  } catch (error: any) {
    console.error('Error updating task feedback:', error);
    res.status(400).json({ message: 'Error updating task feedback' });
  }
};

export const deleteTaskFeedback = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { taskId, feedbackId } = req.params;

    const task = await Task.findById(taskId);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    const existing = await TaskFeedback.findById(feedbackId);
    if (!existing || existing.taskId.toString() !== String(task._id)) {
      return res.status(404).json({ message: 'Feedback not found' });
    }

    if (!isRootUser(req.user) && existing.userId.toString() !== userId?.toString()) {
      return res.status(403).json({ message: 'Only the feedback author can delete their feedback' });
    }

    // The verdict on accepted work is withdrawn by sending it back for rework,
    // which reopens the task; deleting it alone would leave work accepted with
    // no record of who accepted it.
    if (existing.type === 'completion' && existing.authorRole === 'reviewer' && task.status === 'completed') {
      return res.status(409).json({ message: 'To withdraw an approval, send the task back for rework' });
    }

    await TaskFeedback.findByIdAndDelete(feedbackId);

    await Task.updateOne(
      { _id: task._id },
      {
        ...(task.feedback?.toString() === feedbackId ? { $unset: { feedback: 1 } } : {}),
        $push: {
          activityLog: {
            action: 'feedback_deleted',
            description: 'Feedback removed',
            user: userId,
            timestamp: new Date(),
          },
        },
      },
    );

    announceTask('task:feedback:deleted', task, { feedbackId });
    AnalyticsService.notifyChange('tasks');

    res.json({ message: 'Feedback deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting task feedback:', error);
    res.status(500).json({ message: 'Error deleting task feedback' });
  }
};

/**
 * Send a submitted task back to its assignee for rework.
 *
 * The approval half of the review lives in `addTaskFeedback`, which requires a
 * 1-5 rating and finalises the task; this is the reject path, and it can also
 * withdraw an approval already given. A reason is mandatory — "rejected" with
 * no explanation gives the assignee nothing to act on — and the assignee is
 * always notified.
 */
export const requestTaskRework = async (req: Request, res: Response) => {
  try {
    const userId = req.user?._id;
    const { taskId } = req.params;
    const { reason } = req.body;

    const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
    if (!trimmedReason) {
      return res.status(400).json({
        success: false,
        message: 'A reason is required when sending a task back for rework'
      });
    }
    if (trimmedReason.length > 2000) {
      return res.status(400).json({ success: false, message: 'Reason must be 2000 characters or fewer' });
    }

    const current = await Task.findById(taskId);
    if (!current) {
      return res.status(404).json({ success: false, message: 'Task not found' });
    }

    if (!canReviewTask(req.user, current)) {
      return res.status(403).json({
        success: false,
        message: 'Only the task assigner or a reviewer can request rework'
      });
    }

    // Back into the assignee's active queue, and the completion claim is
    // withdrawn so they have to re-submit rather than the old attestation
    // standing against reworked output.
    const now = new Date();
    const task = await transition(Task, current._id, [...AWAITING_DECISION, 'completed'], {
      $set: {
        status: 'in-progress',
        completedFromMySide: false,
        isArchived: false,
        review: { decision: 'rework', reason: trimmedReason, reviewedBy: userId, reviewedAt: now },
        updatedBy: userId,
      },
      $unset: { completedFromMySideAt: 1, completedAt: 1, feedback: 1 },
      $push: {
        activityLog: {
          action: 'rework_requested',
          description: `Rework requested: "${trimmedReason}"`,
          user: userId,
          timestamp: now,
        },
      },
    });
    if (!task) {
      return res.status(409).json({
        ...TRANSITION_CONFLICT,
        success: false,
        message: 'Only work submitted for review, or already accepted, can be sent back for rework',
      });
    }

    // An approval that has been withdrawn must not keep counting towards the
    // assignee's ratings; the activity log keeps the history.
    if (current.status === 'completed') {
      await TaskFeedback.deleteMany({ taskId: current._id, type: 'completion', authorRole: 'reviewer' });
    }

    await createTimelineEvent(
      'task',
      task._id.toString(),
      'status_changed',
      'Rework Requested',
      `Task sent back for rework: ${trimmedReason}`,
      userId?.toString() || '',
      { field: 'status', oldValue: current.status, newValue: 'in-progress' }
    );

    const assigneeId = idOf(task.assignedTo);
    if (assigneeId) {
      await sendTaskNotification(
        assigneeId,
        'TASK_REWORK_REQUESTED',
        'Rework requested',
        `Task "${task.title}" was sent back for rework: ${trimmedReason}`,
        task._id.toString()
      );
    }

    announceTask('task:status:updated', task);
    emitProjectStats();
    AnalyticsService.notifyChange('tasks');

    res.json({ success: true, data: task });
  } catch (error: any) {
    logger.error('Error requesting task rework', { error: error?.message });
    res.status(500).json({ success: false, message: 'Error requesting task rework' });
  }
};

const TASK_STATUSES = new Set(['todo', 'in-progress', 'review', 'feedback', 'completed']);

export const addTaskDelay = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { reason, status } = req.body;
    const userId = req.user?._id;

    if (typeof reason !== 'string' || !reason.trim() || typeof status !== 'string' || !TASK_STATUSES.has(status)) {
      return res.status(400).json({ message: 'A reason and a valid task status are required' });
    }
    const cleanReason = reason.trim().slice(0, 1000);

    const task = await Task.findById(id);
    if (!task) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const parties = partiesOf(req.user, task);
    if (!parties.root && !parties.assignee && !parties.assigner) {
      return res.status(403).json({ message: 'You do not have permission to record a delay for this task' });
    }

    task.delays.push({
      status,
      reason: cleanReason,
      timestamp: new Date()
    });

    task.activityLog.push({
      action: 'delay_recorded',
      description: `Delay recorded in state "${status}": ${cleanReason}`,
      user: userId,
      timestamp: new Date(),
      meta: { status, reason: cleanReason }
    } as any);

    await task.save();

    announceTask('task:delay:added', task);

    res.status(201).json(task);
  } catch (error: any) {
    console.error('Error adding task delay:', error);
    res.status(400).json({ message: 'Error adding task delay' });
  }
};

/** Move accepted work back onto the active board. It stays completed. */
export const unarchiveTask = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const current = await Task.findById(id).select('assignedTo assignedBy reviewer isArchived').lean();

    if (!current) {
      return res.status(404).json({ message: 'Task not found' });
    }

    const parties = partiesOf(req.user, current);
    if (!parties.root && !parties.assigner && !parties.reviewer && !can(req.user, 'update_any_task')) {
      return res.status(canViewTask(req.user, current) ? 403 : 404).json({
        message: canViewTask(req.user, current) ? 'You do not have permission to unarchive this task' : 'Task not found',
      });
    }

    const task = await Task.findByIdAndUpdate(id, { $set: { isArchived: false, updatedBy: req.user?._id } }, { new: true })
      .populate('project', 'name status')
      .populate('assignedTo', 'name email')
      .populate('assignedBy', 'name email');
    if (!task) return res.status(404).json({ message: 'Task not found' });

    const teamMember = await TeamMember.findOne({ userId: (task.assignedTo as any)?._id || task.assignedTo });
    const transformedTask = {
      ...task.toObject(),
      assignedTo: task.assignedTo ? { ...((task.assignedTo as any).toObject ? (task.assignedTo as any).toObject() : task.assignedTo), userId: teamMember?.teamMemberId } : null
    };

    announceTask('task:updated', task);
    emitProjectStats();
    AnalyticsService.notifyChange('tasks');

    res.json(transformedTask);
  } catch (error: any) {
    res.status(500).json({ message: 'Error unarchiving task' });
  }
};

/**
 * Reassign a task's reviewer.
 *
 * The requirement is that an admin can manage who reviews. Gated on
 * `review_task_submissions` rather than a role label — the person who assigned
 * the work may also hand it on, since it was theirs to begin with.
 */
export const setTaskReviewer = async (req: Request, res: Response) => {
  try {
    const { reviewer } = req.body;
    const task = await Task.findById(req.params.id);
    if (!task) return res.status(404).json({ message: 'Task not found' });

    const isAssigner = idOf(task.assignedBy) === (req.user as any)?._id?.toString();
    if (!isAssigner && !holdsAllPermissions(req.user, ['review_task_submissions'])) {
      return res.status(403).json({ message: 'You cannot change the reviewer for this task' });
    }

    if (!mongoose.Types.ObjectId.isValid(reviewer)) {
      return res.status(400).json({ message: 'Invalid reviewer' });
    }
    if (!(await User.exists({ _id: reviewer }))) {
      return res.status(400).json({ message: 'Reviewer not found' });
    }
    // Reviewing your own work defeats the point of the step.
    if (idOf(task.assignedTo) === String(reviewer)) {
      return res.status(400).json({ message: 'A task cannot be reviewed by the person doing it' });
    }

    const previousReviewer = idOf(task.reviewer);
    task.reviewer = reviewer;
    await task.save();
    await task.populate('reviewer', 'name email');

    announceTask('task:updated', task);
    // The reviewer who was taken off still has the task in their queue.
    if (previousReviewer && previousReviewer !== String(reviewer)) {
      notify('task:updated', { taskId: String(task._id), status: task.status }, { users: [previousReviewer] });
    }
    res.json({ success: true, data: task });
  } catch (error: any) {
    logger.error('Error setting task reviewer', { error: error?.message });
    res.status(500).json({ message: 'Error setting reviewer' });
  }
};

/**
 * This person's own work sitting in review — submitted, decision not yet made.
 *
 * The other side of the pending-review alert. `awaiting-review` answers "what
 * must I decide on"; this answers "what am I waiting on", which is the reading
 * of the requirement where the alert belongs to the person whose review is
 * outstanding rather than to the reviewer.
 *
 * Deliberately scoped to `assignedTo` alone. Work this person assigned to
 * someone else is the reviewer's queue, not their wait, and it is already
 * counted there.
 */
export const getMyWorkAwaitingDecision = async (req: Request, res: Response) => {
  try {
    const userId = (req.user as any)?._id;

    const tasks = await Task.find({
      assignedTo: userId,
      status: 'review',
      isArchived: { $ne: true },
    })
      .populate('reviewer', 'name email')
      .populate('project', 'name')
      .sort({ reviewDueAt: 1 })
      .lean();

    const now = new Date();
    res.json({
      success: true,
      data: tasks.map(t => ({
        ...t,
        // The reviewer is past their SLA. Shown to the person waiting because
        // it is the thing they would otherwise have to guess at.
        reviewOverdue: !!t.reviewDueAt && new Date(t.reviewDueAt) < now,
      })),
    });
  } catch (error: any) {
    logger.error('Error fetching work awaiting a decision', { error: error?.message });
    res.status(500).json({ message: 'Error fetching work awaiting a decision' });
  }
};

/**
 * Submissions waiting on this caller, newest deadline first. Backs the review
 * queue in "Tasks Given" and makes the 24-hour expectation visible: anything
 * whose `reviewDueAt` has passed is flagged rather than silently ageing.
 */
export const getTasksAwaitingMyReview = async (req: Request, res: Response) => {
  try {
    const userId = (req.user as any)?._id;
    const seesAll = holdsAllPermissions(req.user, ['review_task_submissions']);

    // `?mine=true` narrows the queue to submissions this person must decide on,
    // whatever else they are entitled to see.
    //
    // The persistent alert asks for it. A holder of `review_task_submissions`
    // — every Manager — otherwise counts every submission in the organisation,
    // so their badge shows work that is not theirs to action and cannot fall to
    // zero by acting, which is precisely what "visible until it is actioned"
    // rules out. The Feedback page still asks for the full queue.
    const mineOnly = String(req.query.mine ?? '').toLowerCase() === 'true';

    const filter: any = { status: 'review', isArchived: { $ne: true } };
    if (!seesAll || mineOnly) {
      filter.$or = [{ reviewer: userId }, { assignedBy: userId }];
    }

    const tasks = await Task.find(filter)
      .populate('assignedTo', 'name email')
      .populate('reviewer', 'name email')
      .populate('project', 'name')
      .sort({ reviewDueAt: 1 })
      .lean();

    const now = new Date();
    res.json({
      success: true,
      data: tasks.map(t => ({
        ...t,
        reviewOverdue: !!t.reviewDueAt && new Date(t.reviewDueAt) < now,
      })),
    });
  } catch (error: any) {
    logger.error('Error fetching review queue', { error: error?.message });
    res.status(500).json({ message: 'Error fetching tasks awaiting review' });
  }
};
