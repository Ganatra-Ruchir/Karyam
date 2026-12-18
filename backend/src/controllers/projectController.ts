//path: backend/src/controllers/projectController.ts
import { Request, Response, NextFunction } from 'express';
import Project from '../models/Project';
import TeamMember from '../models/TeamMember';
import ProjectFeedback from '../models/ProjectFeedback';
import Task from '../models/Task';
import { createTimelineEvent, getEntityTimeline } from '../utils/timelineHelper';
import { getPaginationOptions, createPaginatedResponse, getFieldSelection } from '../utils/pagination';
import { getCachedResult, invalidateCache } from '../utils/cache';
import { parseDate } from '../utils/parseDate';
import mongoose from 'mongoose';
import { findLinkedTeamMemberId } from '../utils/teamMemberResolver';
import { logger } from '../utils/logger';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { AnalyticsService } from '../services/analyticsService';
import { notify, type RealtimePayload } from '../utils/realtime';
import { pickFields } from '../utils/pickFields';
import { holdsAllPermissions } from '../utils/authorization';
import { resolveUploadPath, UPLOADS_ROOT } from '../utils/safeUploadPath';
import type { PermissionName } from '../constants/permissions';

// Extend Express Request type for multer
interface MulterRequest extends Request {
  file?: Express.Multer.File;
}

const PROJECT_UPLOAD_DIR = path.join(UPLOADS_ROOT, 'projects');

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(PROJECT_UPLOAD_DIR)) {
      fs.mkdirSync(PROJECT_UPLOAD_DIR, { recursive: true });
    }
    cb(null, PROJECT_UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname).toLowerCase());
  }
});

// Exact extension allowlist: what is accepted decides what a browser may later be handed.
const PROJECT_FILE_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.csv', '.txt',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.zip',
]);

export const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
  fileFilter: (_req, file, cb) => {
    if (PROJECT_FILE_EXTENSIONS.has(path.extname(file.originalname).toLowerCase())) return cb(null, true);
    cb(new Error('This file type is not allowed'));
  },
});

/**
 * Accept the single `file` field, turning multer's rejections (type, size) into
 * a 400 instead of letting them fall through to the generic 500 handler.
 */
export const acceptProjectFile = (req: Request, res: Response, next: NextFunction) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) return next();
    const code = (err as { code?: string })?.code;
    const message = code === 'LIMIT_FILE_SIZE'
      ? 'The file is larger than 10 MB'
      : (err as Error)?.message || 'The file could not be accepted';
    return res.status(400).json({ success: false, message });
  });
};

/**
 * The on-disk path of a stored project file, or null when the stored url does not
 * resolve inside the project uploads folder. `files[].url` is data in the database,
 * so it is never trusted as a path: resolveUploadPath confines it to the uploads
 * root (rejecting encoded traversal and NUL bytes), and it must then also sit in
 * the projects folder.
 */
const resolveProjectFilePath = (url: unknown): string | null => {
  const resolved = resolveUploadPath(url);
  return resolved && resolved.startsWith(PROJECT_UPLOAD_DIR + path.sep) ? resolved : null;
};

/** Remove a stored project file from disk, if it is one and it is still there. */
const removeStoredFile = (url: unknown): void => {
  const filePath = resolveProjectFilePath(url);
  if (!filePath) {
    if (url) logger.warn('Refusing to unlink a project file outside the uploads folder', { url });
    return;
  }
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch (error) {
    logger.warn('Could not remove project file', { error: (error as Error)?.message });
  }
};

/** Does the caller hold `permission`? Root and custom grants included. */
const can = (req: Request, permission: PermissionName): boolean =>
  holdsAllPermissions(req.user, [permission]);

/** Permissions that let a caller see every project, not just their own. */
const PROJECT_WIDE_VIEW: PermissionName[] = ['view_projects', 'view_all_team_member_projects'];
const canViewAllProjects = (req: Request): boolean => PROJECT_WIDE_VIEW.some(p => can(req, p));

/** Fields a creator or editor may set. Everything else is server-owned. */
const PROJECT_FIELDS = [
  'name', 'description', 'status', 'priority', 'startDate', 'endDate', 'isOngoing',
  'progress', 'manager', 'team', 'partner', 'collaboratingPartners', 'tags',
] as const;
/**
 * Money a caller may set only if they can see it. A caller without
 * view_project_finance receives projects with these stripped, so an edit form
 * submitting them back would otherwise zero out the real budget.
 */
const PROJECT_FINANCE_FIELDS = ['budget', 'budgetUnit'] as const;

const projectInput = (req: Request): Record<string, any> => ({
  ...pickFields(req.body, PROJECT_FIELDS),
  ...(can(req, 'view_project_finance') ? pickFields(req.body, PROJECT_FINANCE_FIELDS) : {}),
});

const FINANCE_KEYS = ['finance', 'budget', 'spentBudget', 'assignedBudget'] as const;

const stripFinance = <T extends Record<string, any>>(req: Request, project: T): T => {
  if (can(req, 'view_project_finance')) return project;
  const rest: Record<string, any> = { ...project };
  for (const key of FINANCE_KEYS) delete rest[key];
  return rest as T;
};

const idOf = (value: unknown): string | null => {
  if (!value) return null;
  const nested = (value as { _id?: unknown })._id;
  return String(nested ?? value);
};

/**
 * getAllProjects caches list pages for 5 minutes under the `projects:` prefix.
 * Every write path has to drop it, otherwise a freshly created project is
 * invisible on the list page until the TTL lapses — which reads to the user as
 * "the project was never added".
 *
 * Must be awaited before responding. invalidateCache is async — against Redis it
 * is a SCAN loop of network round-trips — so firing it and returning immediately
 * let the client's refetch land on the still-cached page. The write succeeded and
 * the list came back unchanged, which reads as "the delete did nothing".
 */
const invalidateProjectCaches = async (projectId?: string): Promise<void> => {
  await invalidateCache('projects:');
  if (projectId) await invalidateCache(`project:${projectId}`);
};

/**
 * Money is quantised through integer paise (×100) before it is stored, so a
 * float artefact such as 1999.9999999 can never be persisted.
 *
 * The stored value stays denominated in RUPEES rather than paise on purpose:
 * `budget` is an existing, populated field that projectBudgetAssignmentController
 * and every frontend read site already treat as rupees, and silently
 * re-denominating it would misread every existing record by a factor of 100.
 *
 * Returns null when the input is not a usable amount, and undefined when the
 * caller did not supply one at all.
 */
const parseBudgetToRupees = (value: unknown): number | null | undefined => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const rupees = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(rupees) || rupees < 0) return null;
  return Math.round(rupees * 100) / 100;
};

const isOngoingFlag = (value: unknown): boolean => value === true || value === 'true';

/**
 * The Team Member record id for the calling user, or null if they have none.
 *
 * `Project.manager` and `Project.team` store TEAM_MEMBER ids, but `req.user._id` is
 * a USER id. Comparing the two directly can never match, so scoping a query on
 * `req.user._id` silently returns nothing and access checks always fail.
 */
const callerTeamMemberId = async (user: any): Promise<string | null> => {
  const id = await findLinkedTeamMemberId(user);
  return id ? id.toString() : null;
};

type ProjectRefs = { manager?: unknown; team?: unknown[]; createdBy?: unknown };

/** Manager, team member (TEAM_MEMBER ids) or creator (USER id) of the project. */
const isProjectMember = (project: ProjectRefs, teamMemberId: string | null, userId: string | null): boolean =>
  (!!teamMemberId && (
    idOf(project.manager) === teamMemberId ||
    (project.team || []).some(m => idOf(m) === teamMemberId)
  )) ||
  (!!userId && idOf(project.createdBy) === userId);

/** May the caller see this project (and so its tasks, files and timeline)? */
const canViewProject = async (req: Request, project: ProjectRefs): Promise<boolean> => {
  if (canViewAllProjects(req)) return true;
  const teamMemberId = await callerTeamMemberId(req.user);
  return isProjectMember(project, teamMemberId, req.user?._id ? String(req.user._id) : null);
};

/** Login ids of everyone on the project: manager, team and creator. */
const projectMemberUserIds = async (project: ProjectRefs): Promise<string[]> => {
  const teamMemberIds = [project.manager, ...(project.team || [])]
    .map(idOf)
    .filter((v): v is string => !!v && mongoose.Types.ObjectId.isValid(v));
  const members = teamMemberIds.length
    ? await TeamMember.find({ _id: { $in: teamMemberIds } }).select('userId').lean()
    : [];
  const ids = members.map(m => (m.userId ? String(m.userId) : null)).filter((v): v is string => !!v);
  const creator = idOf(project.createdBy);
  if (creator) ids.push(creator);
  return ids;
};

/**
 * Tell the project's members and project-wide viewers that something changed.
 * The payload is ids only; listeners refetch through the access-checked routes.
 */
const announceProject = async (
  event: string,
  project: ProjectRefs & { _id: unknown },
  extra: RealtimePayload = {},
  alsoNotify: string[] = [],
): Promise<void> => {
  try {
    const users = await projectMemberUserIds(project);
    const projectId = String(project._id);
    notify(event, { projectId, id: projectId, ...extra }, {
      users: [...users, ...alsoNotify],
      permissions: PROJECT_WIDE_VIEW,
    });
  } catch (error) {
    logger.warn(`Project realtime announce failed [${event}]`, { error: (error as Error)?.message });
  }
};

/**
 * Write a project timeline entry attributed to the caller. The actor is always
 * the authenticated user's team member record, never an id from the body; a
 * caller with no team member record (root) is not recorded.
 */
const recordProjectEvent = async (
  req: Request,
  projectId: string,
  eventType: Parameters<typeof createTimelineEvent>[2],
  title: string,
  description: string,
  metadata?: Parameters<typeof createTimelineEvent>[6],
): Promise<void> => {
  try {
    const actor = await callerTeamMemberId(req.user);
    if (!actor) return;
    await createTimelineEvent('project', projectId, eventType, title, description, actor, metadata);
  } catch (error) {
    logger.warn('Could not record project timeline event', { error: (error as Error)?.message });
  }
};

/**
 * Manager and team must be real Team Member records. Returns an error message,
 * or null when the input is acceptable (the team list is normalised in place).
 */
const validateProjectPeople = async (input: Record<string, any>): Promise<string | null> => {
  if (input.manager !== undefined && input.manager !== null && input.manager !== '') {
    if (!mongoose.Types.ObjectId.isValid(String(input.manager)) || !(await TeamMember.exists({ _id: input.manager }))) {
      return 'Manager not found';
    }
  }
  if (input.team !== undefined) {
    if (!Array.isArray(input.team)) return 'Team must be a list of team members';
    const ids = [...new Set(input.team.map((m: unknown) => idOf(m)).filter(Boolean) as string[])];
    if (ids.some(id => !mongoose.Types.ObjectId.isValid(id))) return 'Team contains an invalid team member';
    if (ids.length && (await TeamMember.countDocuments({ _id: { $in: ids } })) !== ids.length) {
      return 'Team contains a team member that does not exist';
    }
    input.team = ids;
  }
  return null;
};

const withUserIds = (obj: any) => ({
  ...obj,
  manager: obj.manager ? { ...obj.manager, userId: obj.manager.teamMemberId } : null,
  team: (obj.team || []).map((m: any) => ({ ...m, userId: m.teamMemberId })),
});

/** A populated project document shaped for the client, finance stripped per caller. */
const toProjectResponse = (req: Request, project: any) => {
  const obj = typeof project.toObject === 'function' ? project.toObject() : project;
  return stripFinance(req, withUserIds(obj));
};

/** Largest set `?mine=true` returns in one response (it is not paginated). */
const MINE_LIMIT = 500;

/**
 * Helper to build project query based on permissions, membership and archive status.
 * `?mine=true` narrows any caller to projects they manage, belong to or created.
 */
const buildProjectQuery = async (req: Request) => {
  const { isArchived } = req.query;
  const mineOnly = String(req.query.mine ?? '').toLowerCase() === 'true';

  const query: any = {};

  // Archive filter. `$ne: true` rather than `false` for the "not archived" side:
  // projects written before the field existed carry no `isArchived` key, and an
  // equality test drops them from the list entirely.
  query.isArchived = isArchived === 'true' ? true : { $ne: true };

  // Access control filter. Scoped by the caller's TEAM_MEMBER id, which is what
  // `manager`/`team` reference, plus projects they created; an account with
  // neither matches nothing rather than falling through to an unscoped query.
  if (mineOnly || !canViewAllProjects(req)) {
    const teamMemberId = await callerTeamMemberId(req.user);
    const clauses: any[] = [];
    if (teamMemberId) clauses.push({ manager: teamMemberId }, { team: teamMemberId });
    if (req.user?._id) clauses.push({ createdBy: req.user._id });
    query.$or = clauses.length ? clauses : [{ _id: null }];
  }

  return query;
};

export const getAllProjects = async (req: Request, res: Response) => {
  try {
    const mineOnly = String(req.query.mine ?? '').toLowerCase() === 'true';
    const paging = mineOnly ? { page: 1, limit: MINE_LIMIT, skip: 0 } : getPaginationOptions(req);
    const { page, limit, skip } = paging;
    const fields = getFieldSelection(req);

    const query = await buildProjectQuery(req);

    const cacheKey = `projects:${JSON.stringify(query)}:${page}:${limit}:${fields || 'all'}`;

    const result = await getCachedResult(cacheKey, async () => {
      const [projects, total] = await Promise.all([
        Project.find(query)
          .populate('manager', 'firstName lastName teamMemberId')
          .populate('team', 'firstName lastName teamMemberId')
          .populate('partner', 'name email address')
          .populate('collaboratingPartners', 'name email address')
          .select(fields)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        Project.countDocuments(query)
      ]);

      return createPaginatedResponse(projects.map(withUserIds), total, paging);
    }, 300);

    // Finance is stripped per-caller, after the cache read: the cached page is
    // shared across callers, so filtering inside the loader would leak whichever
    // caller warmed it. Mirrors the same check in getProjectById.
    res.json({ ...result, data: result.data.map((p: any) => stripFinance(req, p)) });
  } catch (error) {
    logger.error('Error fetching projects', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching projects' });
  }
};

export const getProjectById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid project ID' });
    }

    const project = await getCachedResult(`project:${id}`, () =>
      Project.findById(id)
        .populate('manager', 'firstName lastName teamMemberId')
        .populate('team', 'firstName lastName teamMemberId')
        .populate('partner', 'name email address')
        .populate('collaboratingPartners', 'name email address')
        .lean()
    , 300);

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!(await canViewProject(req, project as ProjectRefs))) {
      return res.status(403).json({ message: 'Access denied' });
    }

    res.json(toProjectResponse(req, project));
  } catch (error) {
    logger.error('Error fetching project', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching project' });
  }
};

export const createProject = async (req: Request, res: Response) => {
  try {
    const input = projectInput(req);

    const startDate = parseDate(input.startDate);
    if (!startDate) {
      return res.status(400).json({ success: false, message: 'A valid start date is required' });
    }

    const wantsOngoing = isOngoingFlag(input.isOngoing);
    const endDate = parseDate(input.endDate);
    if (input.endDate && !endDate) {
      return res.status(400).json({ success: false, message: 'Invalid end date' });
    }
    if (!endDate && !wantsOngoing) {
      return res.status(400).json({
        success: false,
        message: 'An end date is required unless the project is marked as ongoing'
      });
    }
    if (endDate && endDate < startDate) {
      return res.status(400).json({ success: false, message: 'Start date cannot be after end date' });
    }

    const budget = parseBudgetToRupees(input.budget);
    if (budget === null) {
      return res.status(400).json({ success: false, message: 'Budget must be a non-negative amount' });
    }

    const peopleError = await validateProjectPeople(input);
    if (peopleError) {
      return res.status(400).json({ success: false, message: peopleError });
    }

    delete input.budget;
    const project = new Project({
      ...input,
      startDate,
      endDate: endDate ?? undefined,
      // An end date and "ongoing" are mutually exclusive; the pre-save hook
      // reasserts this, it is set here so the intent is explicit at the boundary.
      isOngoing: !endDate,
      ...(budget === undefined ? {} : { budget }),
      createdBy: req.user?._id,
    });
    await project.save();
    await project.populate('manager', 'firstName lastName teamMemberId');
    await project.populate('team', 'firstName lastName teamMemberId');

    await recordProjectEvent(
      req,
      project._id.toString(),
      'created',
      'Project Created',
      `Project "${project.name}" was created`
    );

    await invalidateProjectCaches();
    await announceProject('project:created', project);
    AnalyticsService.notifyChange('projects');
    res.status(201).json(toProjectResponse(req, project));
  } catch (error) {
    res.status(400).json({ message: 'Error creating project', error: error instanceof Error ? error.message : 'Unknown error' });
  }
};

export const updateProject = async (req: Request, res: Response) => {
  try {
    const oldProject = await Project.findById(req.params.id);
    if (!oldProject) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const update: Record<string, any> = projectInput(req);
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    if ('startDate' in update) {
      const startDate = parseDate(update.startDate);
      if (!startDate) {
        return res.status(400).json({ success: false, message: 'Invalid start date' });
      }
      update.startDate = startDate;
    }

    if ('budget' in update) {
      const budget = parseBudgetToRupees(update.budget);
      if (budget === null || budget === undefined) {
        return res.status(400).json({ success: false, message: 'Budget must be a non-negative amount' });
      }
      update.budget = budget;
    }

    // `findByIdAndUpdate` bypasses the document pre-save hook, so the
    // ongoing/end-date invariant has to be reasserted on the update itself.
    // Supplying an end date ends the ongoing state; clearing it (or asking for
    // ongoing) removes the end date so the project reads as Ongoing again.
    const hasEndDateKey = Object.prototype.hasOwnProperty.call(update, 'endDate');
    let resolvedEndDate: Date | null = null;
    if (hasEndDateKey && update.endDate !== null && update.endDate !== '') {
      resolvedEndDate = parseDate(update.endDate);
      if (!resolvedEndDate) {
        return res.status(400).json({ success: false, message: 'Invalid end date' });
      }
    }

    const unset: Record<string, 1> = {};
    if (resolvedEndDate) {
      const effectiveStart = update.startDate ?? oldProject.startDate;
      if (effectiveStart && resolvedEndDate < effectiveStart) {
        return res.status(400).json({ success: false, message: 'Start date cannot be after end date' });
      }
      update.endDate = resolvedEndDate;
      update.isOngoing = false;
    } else if (hasEndDateKey || isOngoingFlag(update.isOngoing)) {
      delete update.endDate;
      update.isOngoing = true;
      unset.endDate = 1;
    } else if ('isOngoing' in update) {
      // Turning ongoing off without supplying an end date would leave the
      // project in neither state.
      if (!oldProject.endDate) {
        return res.status(400).json({
          success: false,
          message: 'Provide an end date before clearing the ongoing status'
        });
      }
      update.isOngoing = false;
    }

    const peopleError = await validateProjectPeople(update);
    if (peopleError) {
      return res.status(400).json({ success: false, message: peopleError });
    }

    // Completing a project archives it, but only for someone allowed to archive.
    if (update.status === 'completed' && oldProject.status !== 'completed') {
      update.actualEndDate = new Date();
      if (can(req, 'archive_project')) update.isArchived = true;
    }

    const project = await Project.findByIdAndUpdate(
      req.params.id,
      { $set: update, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { new: true, runValidators: true }
    ).populate('manager', 'firstName lastName teamMemberId')
     .populate('team', 'firstName lastName teamMemberId');

    if (!project) {
      return res.status(404).json({ message: 'Project not found after update' });
    }

    if (oldProject.status !== project.status) {
      await recordProjectEvent(
        req,
        project._id.toString(),
        'status_changed',
        'Status Updated',
        `Project status changed from "${oldProject.status}" to "${project.status}"`,
        { field: 'status', oldValue: oldProject.status, newValue: project.status }
      );
    } else {
      await recordProjectEvent(
        req,
        project._id.toString(),
        'updated',
        'Project Updated',
        `Project "${project.name}" was updated`
      );
    }

    await invalidateProjectCaches(req.params.id);
    // People taken off the project must hear about it too, so their lists drop it.
    const formerMembers = await projectMemberUserIds(oldProject);
    await announceProject('project:updated', project, { status: project.status }, formerMembers);
    AnalyticsService.notifyChange('projects');
    res.json(toProjectResponse(req, project));
  } catch (error) {
    res.status(400).json({ message: 'Error updating project', error: error instanceof Error ? error.message : 'Unknown error' });
  }
};

export const updateProjectStatus = async (req: Request, res: Response) => {
  try {
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({ message: 'Status is required' });
    }

    const project = await Project.findById(req.params.id);

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const oldStatus = project.status;
    project.status = status;

    if (status === 'completed' && oldStatus !== 'completed') {
      project.actualEndDate = new Date();
      if (can(req, 'archive_project')) project.isArchived = true;
    }

    await project.save();
    await project.populate('manager', 'firstName lastName teamMemberId');
    await project.populate('team', 'firstName lastName teamMemberId');

    await recordProjectEvent(
      req,
      project._id.toString(),
      'status_changed',
      'Status Updated',
      `Project status changed from "${oldStatus}" to "${status}"`,
      { field: 'status', oldValue: oldStatus, newValue: status }
    );

    await invalidateProjectCaches(req.params.id);
    await announceProject('project:status:updated', project, { status: project.status });
    await announceProject('project:updated', project, { status: project.status });
    AnalyticsService.notifyChange('projects');
    res.json(toProjectResponse(req, project));
  } catch (error) {
    res.status(400).json({ message: 'Error updating project status', error: error instanceof Error ? error.message : 'Unknown error' });
  }
};

/**
 * Projects that have tasks are archived, never deleted: tasks carry the review
 * history that performance and champion scores are computed from, and deleting
 * the project used to delete every one of them with it.
 */
export const deleteProject = async (req: Request, res: Response) => {
  try {
    const project = await Project.findById(req.params.id);
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const taskCount = await Task.countDocuments({ project: project._id });
    if (taskCount > 0) {
      return res.status(409).json({
        code: 'PROJECT_HAS_TASKS',
        taskCount,
        message: `This project has ${taskCount} task${taskCount === 1 ? '' : 's'}, which hold review and performance history. Archive the project instead of deleting it.`,
      });
    }

    const members = await projectMemberUserIds(project);
    const deleted = await Project.findByIdAndDelete(project._id);
    if (!deleted) {
      return res.status(404).json({ message: 'Project not found' });
    }

    for (const file of deleted.files || []) removeStoredFile(file.url);
    await ProjectFeedback.deleteMany({ project: deleted._id });

    await recordProjectEvent(
      req,
      req.params.id,
      'deleted',
      'Project Deleted',
      `Project "${deleted.name}" was deleted`
    );

    await invalidateProjectCaches(req.params.id);
    notify('project:deleted', { projectId: req.params.id, id: req.params.id }, {
      users: members,
      permissions: PROJECT_WIDE_VIEW,
    });
    AnalyticsService.notifyChange('projects');
    res.json({ message: 'Project deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting project', error: error instanceof Error ? error.message : 'Unknown error' });
  }
};

const setArchived = (archived: boolean) => async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const project = await Project.findById(id);

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    if (!!project.isArchived === archived) {
      return res.status(409).json({ message: archived ? 'Project is already archived' : 'Project is not archived' });
    }

    // Unarchiving keeps the status as it is; it only returns the project to the
    // active list.
    project.isArchived = archived;
    await project.save();
    await project.populate('manager', 'firstName lastName teamMemberId');
    await project.populate('team', 'firstName lastName teamMemberId');

    await recordProjectEvent(
      req,
      id,
      'updated',
      archived ? 'Project Archived' : 'Project Unarchived',
      `Project "${project.name}" was ${archived ? 'archived' : 'unarchived'}`
    );

    await invalidateProjectCaches(id);
    await announceProject('project:updated', project, { isArchived: archived });
    AnalyticsService.notifyChange('projects');
    res.json(toProjectResponse(req, project));
  } catch (error) {
    res.status(500).json({
      message: archived ? 'Error archiving project' : 'Error unarchiving project',
      error: error instanceof Error ? error.message : 'Unknown error'
    });
  }
};

export const archiveProject = setArchived(true);
export const unarchiveProject = setArchived(false);

export const getProjectTasks = async (req: Request, res: Response) => {
  try {
    const project = await Project.findById(req.params.id).select('manager team createdBy').lean();
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }
    if (!(await canViewProject(req, project as ProjectRefs))) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const tasks = await Task.find({ project: req.params.id })
      .populate('assignedTo', 'firstName lastName teamMemberId')
      .populate('assignedBy', 'firstName lastName teamMemberId');

    // Transform tasks to include projectId for frontend compatibility and map teamMemberId to userId
    const transformedTasks = tasks.map(task => {
      const taskObj = task.toObject();
      return {
        ...taskObj,
        projectId: task.project.toString(),
        assignedTo: taskObj.assignedTo ? { ...taskObj.assignedTo, userId: (taskObj.assignedTo as any).teamMemberId } : null,
        assignedBy: taskObj.assignedBy ? { ...taskObj.assignedBy, userId: (taskObj.assignedBy as any).teamMemberId } : null
      };
    });

    res.json(transformedTasks);
  } catch (error) {
    logger.error('Error fetching project tasks', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching project tasks' });
  }
};

export const getProjectStats = async (req: Request, res: Response) => {
  try {
    const query = await buildProjectQuery(req);

    // Get visible project IDs for task filtering
    const visibleProjects = await Project.find(query).select('_id').lean();
    const visibleProjectIds = visibleProjects.map(p => p._id);
    const now = new Date();

    const [projectStats, taskStats] = await Promise.all([
      Project.aggregate([
        { $match: query },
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
        { $match: { project: { $in: visibleProjectIds }, isArchived: { $ne: true } } },
        {
          $group: {
            _id: null,
            totalTasks: { $sum: 1 },
            completedTasks: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
            // A task without a due date cannot be late. In aggregation a missing
            // or null date sorts below every real date, so `$lt` alone counted
            // every undated task as overdue.
            overdueTasks: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: [{ $type: '$dueDate' }, 'date'] },
                      { $lt: ['$dueDate', now] },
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

    res.json(stats);
  } catch (error) {
    logger.error('Error fetching project stats', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching project stats' });
  }
};

export const getProjectTimeline = async (req: Request, res: Response) => {
  try {
    const project = await Project.findById(req.params.id).select('manager team createdBy').lean();
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }
    if (!(await canViewProject(req, project as ProjectRefs))) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const timeline = await getEntityTimeline('project', req.params.id);
    res.json(timeline);
  } catch (error) {
    logger.error('Error fetching project timeline', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error fetching project timeline' });
  }
};

/**
 * Runs before multer, so nothing is written to disk for a project that does
 * not exist.
 */
export const requireExistingProject = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!(await Project.exists({ _id: req.params.id }))) {
      return res.status(404).json({ message: 'Project not found' });
    }
    next();
  } catch (error) {
    logger.error('Error loading project', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error loading project' });
  }
};

const parseTags = (tags: unknown): string[] | undefined => {
  if (tags === undefined || tags === null || tags === '') return undefined;
  const list = Array.isArray(tags) ? tags : String(tags).split(',');
  return list.map(t => String(t).trim()).filter(Boolean).slice(0, 20);
};

const asText = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' ? value.trim().slice(0, max) : undefined;

export const uploadProjectFile = async (req: Request, res: Response) => {
  const multerReq = req as MulterRequest;
  try {
    if (!multerReq.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const project = await Project.findById(req.params.id);
    if (!project) {
      removeStoredFile(`/uploads/projects/${multerReq.file.filename}`);
      return res.status(404).json({ message: 'Project not found' });
    }

    const fileData = {
      name: path.basename(multerReq.file.originalname).slice(0, 255),
      url: `/uploads/projects/${multerReq.file.filename}`,
      size: multerReq.file.size,
      type: multerReq.file.mimetype,
      uploadedBy: req.user?._id,
      uploadedAt: new Date(),
      category: asText(req.body.category, 60) || 'General',
      description: asText(req.body.description, 1000) || '',
      tags: parseTags(req.body.tags) ?? [],
      uploadBatch: asText(req.body.uploadBatch, 60) || Date.now().toString()
    };

    if (!project.files) {
      project.files = [];
    }
    project.files.push(fileData as any);
    await project.save();
    await invalidateProjectCaches(String(project._id));

    const saved = project.files[project.files.length - 1] as any;
    await announceProject('project:file:uploaded', project, { fileId: String(saved?._id ?? '') });
    res.json(saved ?? fileData);
  } catch (error) {
    if (multerReq.file) removeStoredFile(`/uploads/projects/${multerReq.file.filename}`);
    logger.error('Error uploading project file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error uploading file' });
  }
};

/**
 * Stream a project file to someone who may see the project. Project files are
 * not served statically; this is the only way to read one.
 */
export const downloadProjectFile = async (req: Request, res: Response) => {
  try {
    const { id, fileId } = req.params;
    const project = await Project.findById(id).select('manager team createdBy files').lean();
    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }
    if (!(await canViewProject(req, project as ProjectRefs))) {
      return res.status(403).json({ message: 'Access denied' });
    }

    const file = (project.files || []).find((f: any) => String(f._id) === fileId);
    if (!file) {
      return res.status(404).json({ message: 'File not found' });
    }

    const filePath = resolveProjectFilePath(file.url);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ message: 'The file is no longer available' });
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.download(filePath, path.basename(file.name || path.basename(filePath)), (err) => {
      if (err && !res.headersSent) {
        res.status(500).json({ message: 'Error downloading file' });
      }
    });
  } catch (error) {
    logger.error('Error downloading project file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error downloading file' });
  }
};

export const deleteProjectFile = async (req: Request, res: Response) => {
  try {
    const { id, fileId } = req.params;
    const project = await Project.findById(id);

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const fileIndex = project.files?.findIndex((f: any) => f._id.toString() === fileId);
    if (fileIndex === -1 || fileIndex === undefined) {
      return res.status(404).json({ message: 'File not found' });
    }

    const file = project.files[fileIndex];
    removeStoredFile(file.url);

    project.files.splice(fileIndex, 1);
    await project.save();
    await invalidateProjectCaches(String(project._id));

    await announceProject('project:file:deleted', project, { fileId });
    res.json({ message: 'File deleted successfully' });
  } catch (error) {
    logger.error('Error deleting project file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error deleting file' });
  }
};

export const updateProjectFile = async (req: Request, res: Response) => {
  try {
    const { id, fileId } = req.params;
    const project = await Project.findById(id);

    if (!project) {
      return res.status(404).json({ message: 'Project not found' });
    }

    const file = project.files?.find((f: any) => f._id.toString() === fileId);
    if (!file) {
      return res.status(404).json({ message: 'File not found' });
    }

    const category = asText(req.body.category, 60);
    const description = asText(req.body.description, 1000);
    const tags = parseTags(req.body.tags);
    if (category) file.category = category;
    if (description !== undefined) file.description = description;
    if (tags) file.tags = tags;

    await project.save();
    await invalidateProjectCaches(String(project._id));

    await announceProject('project:file:updated', project, { fileId });
    res.json(file);
  } catch (error) {
    logger.error('Error updating project file', { error: (error as Error)?.message });
    res.status(500).json({ message: 'Error updating file' });
  }
};
/**
 * Get all feedback for a project
 * GET /api/projects/:id/feedback
 */
export const getProjectFeedback = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const project = await Project.findById(id).select('manager team createdBy').lean();
    if (!project) {
      return res.status(404).json({ status: 'error', message: 'Project not found' });
    }

    // Feedback is between the project's own people: manager, team, creator, or root.
    const teamMemberId = await callerTeamMemberId(req.user);
    const isMember = isProjectMember(project as ProjectRefs, teamMemberId, req.user?._id ? String(req.user._id) : null);
    if (!isMember && req.user?.role !== 'root') {
      return res.status(403).json({ status: 'error', message: 'Access denied' });
    }

    const feedback = await ProjectFeedback.find({ project: id })
      .populate('createdBy', 'name email')
      .sort({ createdAt: -1 });

    res.json({ status: 'success', data: feedback });
  } catch (error) {
    logger.error('Error fetching project feedback', { error: (error as Error)?.message });
    res.status(500).json({ status: 'error', message: 'Internal server error' });
  }
};

/**
 * Add feedback to a project
 * POST /api/projects/:id/feedback
 */
export const addProjectFeedback = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { rating, comment } = req.body;
    const userId = req.user?._id?.toString();

    const project = await Project.findById(id);
    if (!project) {
      return res.status(404).json({ status: 'error', message: 'Project not found' });
    }

    // Validate rating
    const parsedRating = Number(rating);
    if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
      return res.status(400).json({ status: 'error', message: 'Rating must be between 1 and 5' });
    }

    // Only the project's manager, team members or creator (or root) can submit
    // feedback. Membership compares TEAM_MEMBER ids; `createdBy` below is a USER id.
    const teamMemberId = await callerTeamMemberId(req.user);
    const isMember = isProjectMember(project, teamMemberId, userId ?? null);
    if (!isMember && req.user?.role !== 'root') {
      return res.status(403).json({ status: 'error', message: 'Only project members can submit feedback' });
    }

    // Check if this user already submitted feedback
    const existingFeedback = await ProjectFeedback.findOne({ project: id, createdBy: userId });
    if (existingFeedback) {
      return res.status(409).json({
        status: 'error',
        message: 'You have already submitted feedback for this project',
        existingFeedbackId: existingFeedback._id
      });
    }

    const feedbackId = `PFB-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;

    const feedback = await ProjectFeedback.create({
      project: id,
      rating: parsedRating,
      comment: typeof comment === 'string' ? comment.trim() : '',
      feedbackId,
      createdBy: userId
    });

    await feedback.populate('createdBy', 'name email');

    // Store latest feedback reference on project
    project.feedback = feedback._id as any;
    await project.save();

    await recordProjectEvent(
      req, id, 'comment_added',
      'Project Feedback Submitted',
      `Feedback submitted: ${parsedRating}/5 stars.${feedback.comment ? ` "${feedback.comment}"` : ''}`
    );

    await announceProject('project:feedback:added', project, {
      feedbackId: String(feedback._id),
      createdBy: userId ?? null,
    });
    AnalyticsService.notifyChange('projects');

    res.status(201).json({
      status: 'success',
      message: 'Feedback submitted successfully',
      data: feedback
    });
  } catch (error) {
    logger.error('Error adding project feedback', { error: (error as Error)?.message });
    if ((error as any).code === 11000) {
      return res.status(409).json({ status: 'error', message: 'You have already submitted feedback for this project' });
    }
    res.status(500).json({ status: 'error', message: 'Internal server error' });
  }
};

/**
 * Update project feedback
 * PATCH /api/projects/:id/feedback/:feedbackId
 */
export const updateProjectFeedback = async (req: Request, res: Response) => {
  try {
    const { id, feedbackId } = req.params;
    const { rating, comment } = req.body;
    const userId = req.user?._id?.toString();
    const userRole = req.user?.role;

    const existing = await ProjectFeedback.findById(feedbackId);
    if (!existing) {
      return res.status(404).json({ status: 'error', message: 'Feedback not found' });
    }

    if (existing.project.toString() !== id) {
      return res.status(400).json({ status: 'error', message: 'Feedback does not belong to this project' });
    }

    // Only the author or root can update
    const isRootUser = userRole === 'root';
    const isAuthor = existing.createdBy.toString() === userId;
    if (!isRootUser && !isAuthor) {
      return res.status(403).json({ status: 'error', message: 'Only the feedback author can edit their feedback' });
    }

    if (rating !== undefined) {
      const parsedRating = Number(rating);
      if (!Number.isInteger(parsedRating) || parsedRating < 1 || parsedRating > 5) {
        return res.status(400).json({ status: 'error', message: 'Rating must be between 1 and 5' });
      }
      existing.rating = parsedRating;
    }
    if (typeof comment === 'string') existing.comment = comment.trim();

    await existing.save();
    await existing.populate('createdBy', 'name email');

    const project = await Project.findById(id).select('manager team createdBy').lean();
    if (project) {
      await announceProject('project:feedback:updated', { ...project, _id: id }, {
        feedbackId: String(existing._id),
      });
    }
    AnalyticsService.notifyChange('projects');

    res.json({ status: 'success', data: existing });
  } catch (error) {
    logger.error('Error updating project feedback', { error: (error as Error)?.message });
    res.status(500).json({ status: 'error', message: 'Internal server error' });
  }
};

/**
 * Delete project feedback
 * DELETE /api/projects/:id/feedback/:feedbackId
 */
export const deleteProjectFeedback = async (req: Request, res: Response) => {
  try {
    const { id, feedbackId } = req.params;
    const userId = req.user?._id?.toString();
    const userRole = req.user?.role;

    const existing = await ProjectFeedback.findById(feedbackId);
    if (!existing) {
      return res.status(404).json({ status: 'error', message: 'Feedback not found' });
    }

    if (existing.project.toString() !== id) {
      return res.status(400).json({ status: 'error', message: 'Feedback does not belong to this project' });
    }

    // Only the author or root can delete
    const isRootUser = userRole === 'root';
    const isAuthor = existing.createdBy.toString() === userId;
    if (!isRootUser && !isAuthor) {
      return res.status(403).json({ status: 'error', message: 'Only the feedback author can delete their feedback' });
    }

    await ProjectFeedback.findByIdAndDelete(feedbackId);

    const project = await Project.findById(id).select('manager team createdBy').lean();
    if (project) {
      await announceProject('project:feedback:deleted', { ...project, _id: id }, { feedbackId });
    }
    AnalyticsService.notifyChange('projects');

    res.json({ status: 'success', message: 'Feedback deleted successfully' });
  } catch (error) {
    logger.error('Error deleting project feedback', { error: (error as Error)?.message });
    res.status(500).json({ status: 'error', message: 'Internal server error' });
  }
};
