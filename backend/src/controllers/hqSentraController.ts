import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Task from '../models/Task';
import ActivityLog from '../models/ActivityLog';
import Attendance from '../models/Attendance';
import Leave from '../models/Leave';
import Project from '../models/Project';
import TeamMember from '../models/TeamMember';
import User from '../models/User';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart } from '../constants/workingHours';
import { holdsAllPermissions, isRoot, rootActivityExclusions, rootUserIdentifiers } from '../utils/authorization';
import { getPaginationOptions } from '../utils/pagination';
import { searchRegex } from '../utils/textSafety';
import { DateRangeError, dayKeyFilter, instantFilter, parseDayRange } from '../utils/reportDateRange';
import { logger } from '../utils/logger';

/**
 * What HQ-Sentra may show about a team member: who they are and where they sit.
 * Salary, date of birth, address, phone, emergency contact, bank and identity
 * details are HR records with their own permissions, not monitoring data.
 */
const MEMBER_DIRECTORY_FIELDS = 'teamMemberId firstName lastName email department position status hireDate avatarUrl manager userId';

/** Finance fields a project carries; shown only with view_project_finance. */
const PROJECT_FINANCE_FIELDS = '-budget -spentBudget -budgetUnit -assignedBudget -financials';

/** A query value as a plain string, or undefined — never an operator object. */
const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const isId = (value: string | undefined): value is string =>
  !!value && mongoose.Types.ObjectId.isValid(value);

const sendFailure = (res: Response, error: unknown, message: string) => {
  if (error instanceof DateRangeError) {
    return res.status(400).json({ success: false, message: error.message });
  }
  logger.error(message, { error: (error as Error)?.message });
  return res.status(500).json({ success: false, message });
};

const paginationBody = (total: number, page: number, limit: number) => ({
  total,
  page,
  limit,
  pages: Math.max(1, Math.ceil(total / limit)),
});

/** Resolve `?teamMemberId=` to a TeamMember id, or a 400 already sent. */
const memberIdParam = (req: Request, res: Response): string | null | undefined => {
  const raw = str(req.query.teamMemberId);
  if (!raw) return undefined;
  if (!isId(raw)) {
    res.status(400).json({ success: false, message: 'teamMemberId is not a valid id' });
    return null;
  }
  return raw;
};

/** Team-member ids linked to root, which never appear in any HQ-Sentra listing. */
const rootLinkedUserIds = async () =>
  (await User.find({ role: 'root' }).select('_id').lean()).map(u => u._id);

export const getTeamMemberOverview = async (req: Request, res: Response) => {
  try {
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) filter._id = teamMemberId;
    const created = instantFilter(range);
    if (created) filter.createdAt = created;

    const rootUserIds = await rootLinkedUserIds();
    if (rootUserIds.length > 0) filter.userId = { $nin: rootUserIds };

    const teamMembers = await TeamMember.find(filter)
      .select(MEMBER_DIRECTORY_FIELDS)
      .populate('userId', 'name email status lastLogin')
      .populate('manager', 'firstName lastName email')
      .sort({ firstName: 1, lastName: 1 })
      .lean();

    res.status(200).json({
      success: true,
      data: teamMembers,
      count: teamMembers.length
    });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member overview');
  }
};

export const getAllTeamMemberTasks = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationOptions(req);
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) {
      const teamMember = await TeamMember.findById(teamMemberId).select('userId').lean();
      // A member with no login has no tasks; match nothing rather than everything.
      filter.assignedTo = teamMember?.userId ?? new mongoose.Types.ObjectId();
    }
    const status = str(req.query.status);
    const priority = str(req.query.priority);
    const project = str(req.query.project);
    if (status) filter.status = status;
    if (priority) filter.priority = priority;
    if (project) {
      if (!isId(project)) return res.status(400).json({ success: false, message: 'project is not a valid id' });
      filter.project = project;
    }
    const created = instantFilter(range);
    if (created) filter.createdAt = created;

    const [tasks, total] = await Promise.all([
      Task.find(filter)
        .select('title description status priority dueDate assignedTo assignedBy project createdAt completedAt')
        .populate('assignedTo', 'name email')
        .populate('assignedBy', 'name email')
        .populate('project', 'name status')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Task.countDocuments(filter)
    ]);

    res.status(200).json({ success: true, data: tasks, pagination: paginationBody(total, page, limit) });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member tasks');
  }
};

export const getAllTeamMemberActivities = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationOptions(req);
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) {
      const teamMember = await TeamMember.findById(teamMemberId).select('userId').lean();
      filter.user = teamMember?.userId ?? new mongoose.Types.ObjectId();
    }
    const action = str(req.query.action);
    const status = str(req.query.status);
    const resource = searchRegex(req.query.resource);
    if (action) filter.action = action;
    if (status) filter.status = status;
    if (resource) filter.resource = resource;
    const timestamp = instantFilter(range);
    if (timestamp) filter.timestamp = timestamp;

    // Root activity is never visible — to anyone. If teamMemberId resolves to a
    // root-linked user, the $and exclusion contradicts filter.user and the
    // query correctly returns nothing.
    const exclusions = rootActivityExclusions(await rootUserIdentifiers());
    if (exclusions.length > 0) filter.$and = exclusions;

    const [activities, total] = await Promise.all([
      ActivityLog.find(filter)
        .populate('user', 'name email')
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      ActivityLog.countDocuments(filter)
    ]);

    res.status(200).json({ success: true, data: activities, pagination: paginationBody(total, page, limit) });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member activities');
  }
};

export const getAllTeamMemberAttendance = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationOptions(req);
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) filter.teamMember = teamMemberId;
    const status = str(req.query.status);
    const workLocation = str(req.query.workLocation);
    if (status) filter.status = status;
    if (workLocation) filter.workLocation = workLocation;
    // Attendance rows are keyed by the UTC midnight of their local day.
    const date = dayKeyFilter(range);
    if (date) filter.date = date;

    const [attendance, total] = await Promise.all([
      Attendance.find(filter)
        .select('teamMember date status workLocation checkIn checkOut totalHours shift')
        .populate('teamMember', 'firstName lastName email department position')
        .populate('shift', 'name startTime endTime')
        .sort({ date: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Attendance.countDocuments(filter)
    ]);

    res.status(200).json({ success: true, data: attendance, pagination: paginationBody(total, page, limit) });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member attendance');
  }
};

export const getAllTeamMemberLeaves = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationOptions(req);
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) filter.teamMember = teamMemberId;
    const status = str(req.query.status);
    const leaveType = str(req.query.leaveType);
    const priority = str(req.query.priority);
    if (status) filter.status = status;
    if (leaveType) filter.leaveType = leaveType;
    if (priority) filter.priority = priority;
    const startDate = dayKeyFilter(range);
    if (startDate) filter.startDate = startDate;

    const [leaves, total] = await Promise.all([
      Leave.find(filter)
        .populate('teamMember', 'firstName lastName email department position')
        .populate('finalApprovedBy', 'firstName lastName')
        .sort({ appliedDate: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Leave.countDocuments(filter)
    ]);

    res.status(200).json({ success: true, data: leaves, pagination: paginationBody(total, page, limit) });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member leaves');
  }
};

export const getAllTeamMemberProjects = async (req: Request, res: Response) => {
  try {
    const { page, limit, skip } = getPaginationOptions(req);
    const teamMemberId = memberIdParam(req, res);
    if (teamMemberId === null) return;
    const range = await parseDayRange(req.query.startDate, req.query.endDate);

    const filter: Record<string, unknown> = {};
    if (teamMemberId) {
      filter.$or = [
        { manager: teamMemberId },
        { team: teamMemberId }
      ];
    }
    const status = str(req.query.status);
    const priority = str(req.query.priority);
    if (status) filter.status = status;
    if (priority) filter.priority = priority;
    // Project dates come from date inputs and are stored as UTC-midnight days.
    const startDate = dayKeyFilter(range);
    if (startDate) filter.startDate = startDate;

    const finance = holdsAllPermissions(req.user, ['view_project_finance']);
    let query = Project.find(filter);
    if (!finance) query = query.select(PROJECT_FINANCE_FIELDS);

    const [projects, total] = await Promise.all([
      query
        .populate('manager', 'firstName lastName email')
        .populate('team', 'firstName lastName email')
        .populate('partner', 'name email')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Project.countDocuments(filter)
    ]);

    res.status(200).json({
      success: true,
      data: projects,
      financeVisible: finance,
      pagination: paginationBody(total, page, limit),
    });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member projects');
  }
};

export const getTeamMemberPerformanceMetrics = async (req: Request, res: Response) => {
  try {
    const teamMemberId = str(req.query.teamMemberId) ?? str(req.params.teamMemberId);

    if (!teamMemberId) {
      return res.status(400).json({
        success: false,
        message: 'Team Member ID is required'
      });
    }
    if (!isId(teamMemberId)) {
      return res.status(400).json({ success: false, message: 'teamMemberId is not a valid id' });
    }

    const teamMember = await TeamMember.findById(teamMemberId).select(MEMBER_DIRECTORY_FIELDS).lean();
    if (!teamMember) {
      return res.status(404).json({
        success: false,
        message: 'Team Member not found'
      });
    }

    // Hide root user's team member performance from non-root users
    if (!isRoot(req.user as any) && teamMember.userId) {
      const linkedUser = await User.findById(teamMember.userId).select('role').lean();
      if (linkedUser && linkedUser.role === 'root') {
        return res.status(404).json({
          success: false,
          message: 'Team Member not found'
        });
      }
    }

    const range = await parseDayRange(req.query.startDate, req.query.endDate);
    const instants = instantFilter(range);
    const days = dayKeyFilter(range);
    const userId = teamMember.userId ?? new mongoose.Types.ObjectId();

    const [taskStats, attendanceStats, leaveStats, activityStats] = await Promise.all([
      Task.aggregate([
        { $match: { assignedTo: userId, ...(instants ? { createdAt: instants } : {}) } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalHours: { $sum: '$actualHours' }
          }
        }
      ]),
      Attendance.aggregate([
        { $match: { teamMember: teamMember._id, ...(days ? { date: days } : {}) } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalHours: { $sum: '$totalHours' }
          }
        }
      ]),
      Leave.aggregate([
        { $match: { teamMember: teamMember._id, ...(days ? { startDate: days } : {}) } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalDays: { $sum: '$totalDays' }
          }
        }
      ]),
      ActivityLog.aggregate([
        { $match: { user: userId, ...(instants ? { timestamp: instants } : {}) } },
        {
          $group: {
            _id: '$action',
            count: { $sum: 1 }
          }
        }
      ])
    ]);

    res.status(200).json({
      success: true,
      data: {
        teamMember: {
          id: teamMember._id,
          name: `${teamMember.firstName} ${teamMember.lastName}`,
          email: teamMember.email,
          department: teamMember.department,
          position: teamMember.position
        },
        tasks: taskStats,
        attendance: attendanceStats,
        leaves: leaveStats,
        activities: activityStats
      }
    });
  } catch (error) {
    sendFailure(res, error, 'Error fetching team member performance metrics');
  }
};

/** Recent activities shown on the HQ-Sentra overview. */
const OVERVIEW_ACTIVITY_LIMIT = 10;

export const getHQSentraDashboard = async (req: Request, res: Response) => {
  try {
    const range = await parseDayRange(req.query.startDate, req.query.endDate);
    const created = instantFilter(range);
    const timeZone = await resolveOrgTimeZone();
    const today = zonedDayStart(new Date(), timeZone);

    const rootUserIds = await rootLinkedUserIds();
    const notRootLinked = rootUserIds.length ? { userId: { $nin: rootUserIds } } : {};

    // The activity feed is other people's activity log; it belongs to holders
    // of the activities grant, never includes root, and never carries IPs here.
    const seesActivities = holdsAllPermissions(req.user, ['view_all_team_member_activities']);
    const activityFilter: Record<string, unknown> = created ? { timestamp: created } : {};
    if (seesActivities) {
      const exclusions = rootActivityExclusions(await rootUserIdentifiers());
      if (exclusions.length > 0) activityFilter.$and = exclusions;
    }

    const [
      totalTeamMembers,
      activeTeamMembers,
      totalTasks,
      totalProjects,
      todayAttendance,
      pendingLeaves,
      recentActivities
    ] = await Promise.all([
      TeamMember.countDocuments(notRootLinked),
      TeamMember.countDocuments({ ...notRootLinked, status: 'active' }),
      Task.countDocuments(created ? { createdAt: created } : {}),
      Project.countDocuments(created ? { createdAt: created } : {}),
      // Attendance rows are keyed by the UTC midnight of the organisation's day.
      Attendance.countDocuments({ date: today }),
      Leave.countDocuments({ status: 'pending' }),
      seesActivities
        ? ActivityLog.find(activityFilter)
            .select('action resource status details timestamp user')
            .populate('user', 'name email')
            .sort({ timestamp: -1 })
            .limit(OVERVIEW_ACTIVITY_LIMIT)
            .lean()
        : Promise.resolve(null),
    ]);

    res.status(200).json({
      success: true,
      data: {
        summary: {
          totalTeamMembers,
          activeTeamMembers,
          totalTasks,
          totalProjects,
          todayAttendance,
          pendingLeaves
        },
        // null (not []) when the caller may not see activities, so the page can
        // say so instead of claiming there were none.
        recentActivities
      }
    });
  } catch (error) {
    sendFailure(res, error, 'Error fetching HQ-Sentra dashboard');
  }
};
