import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Project from '../models/Project';
import Task from '../models/Task';
import User from '../models/User';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayKey } from '../constants/workingHours';
import { holdsAllPermissions } from '../utils/authorization';
import { DateRangeError, instantFilter, parseDayRange } from '../utils/reportDateRange';
import { toCsv } from '../utils/textSafety';
import { logger } from '../utils/logger';

/**
 * Work reporting.
 *
 * The storefront handlers that lived here — product categories, sales over time,
 * top products, inventory status — have been removed. They belonged to a shop
 * rather than to this system, they were what the Analytics Dashboard rendered,
 * and they aggregated over `Product`/`Inventory` models that are never
 * registered, so calling them threw.
 */

/** Archived work has left the working set, so it leaves the figures too. */
const NOT_ARCHIVED = { isArchived: { $ne: true } };

/** Budget and spend are finance data; the Reports page alone does not grant them. */
const seesProjectFinance = (req: Request): boolean =>
  holdsAllPermissions(req.user, ['view_project_finance']);

/** Inclusive created-at window from `?from=&to=`, or a 400 already sent. */
const createdWithin = async (req: Request, res: Response): Promise<Record<string, unknown> | null> => {
  try {
    const range = await parseDayRange(req.query.from, req.query.to);
    const createdAt = instantFilter(range);
    return createdAt ? { createdAt } : {};
  } catch (error) {
    if (error instanceof DateRangeError) {
      res.status(400).json({ success: false, message: error.message });
      return null;
    }
    throw error;
  }
};

/**
 * @desc    Get project reports
 * @route   GET /api/reports/projects
 * @access  view_reports (budget figures need view_project_finance)
 */
export const getProjectReports = async (req: Request, res: Response) => {
  try {
    const matchFilter = await createdWithin(req, res);
    if (!matchFilter) return;
    const finance = seesProjectFinance(req);

    const projectStats = await Project.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          ...(finance
            ? { totalBudget: { $sum: '$budget' }, spentBudget: { $sum: '$spentBudget' } }
            : {}),
        }
      },
      {
        $project: {
          _id: 0,
          status: '$_id',
          count: 1,
          ...(finance ? { totalBudget: 1, spentBudget: 1 } : {}),
        }
      }
    ]);

    const projectProgress = await Project.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: null,
          avgProgress: { $avg: '$progress' },
          totalProjects: { $sum: 1 },
          completedProjects: {
            $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] }
          }
        }
      }
    ]);

    res.status(200).json({
      success: true,
      data: {
        statusBreakdown: projectStats,
        progress: projectProgress[0] || { avgProgress: 0, totalProjects: 0, completedProjects: 0 },
        financeVisible: finance,
      }
    });
  } catch (error) {
    logger.error('Error fetching project reports', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching project reports' });
  }
};

/**
 * @desc    Get task reports
 * @route   GET /api/reports/tasks
 * @access  view_reports
 */
export const getTaskReports = async (req: Request, res: Response) => {
  try {
    const { projectId } = req.query;
    if (projectId !== undefined && (typeof projectId !== 'string' || !mongoose.Types.ObjectId.isValid(projectId))) {
      return res.status(400).json({ success: false, message: 'projectId is not a valid id' });
    }

    const created = await createdWithin(req, res);
    if (!created) return;
    const matchFilter: Record<string, unknown> = { ...NOT_ARCHIVED, ...created };
    if (projectId) matchFilter.project = new mongoose.Types.ObjectId(projectId as string);

    const taskStats = await Task.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalEstimated: { $sum: '$estimatedHours' },
          totalActual: { $sum: '$actualHours' }
        }
      },
      {
        $project: {
          _id: 0,
          status: '$_id',
          count: 1,
          totalEstimated: 1,
          totalActual: 1
        }
      }
    ]);

    const priorityStats = await Task.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: '$priority',
          count: { $sum: 1 }
        }
      },
      {
        $project: {
          _id: 0,
          priority: '$_id',
          count: 1
        }
      }
    ]);

    const overdueTasks = await Task.countDocuments({
      ...matchFilter,
      dueDate: { $lt: new Date() },
      status: { $ne: 'completed' }
    });

    res.status(200).json({
      success: true,
      data: {
        statusBreakdown: taskStats,
        priorityBreakdown: priorityStats,
        overdueTasks
      }
    });
  } catch (error) {
    logger.error('Error fetching task reports', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching task reports' });
  }
};

/**
 * @desc    Get team productivity report
 * @route   GET /api/reports/team-productivity
 * @access  view_reports
 *
 * `Task.assignedTo` is a User id, so the join is on users (and from there to the
 * linked team member for a display name). Joining it against team member ids
 * matched nothing and the report was always empty.
 */
export const getTeamProductivity = async (req: Request, res: Response) => {
  try {
    const created = await createdWithin(req, res);
    if (!created) return;

    // Root is a system account, not a member of anyone's team.
    const rootIds = (await User.find({ role: 'root' }).select('_id').lean()).map(u => u._id);

    const matchFilter: Record<string, unknown> = {
      ...NOT_ARCHIVED,
      ...created,
      ...(rootIds.length ? { assignedTo: { $nin: rootIds } } : {}),
    };

    const productivity = await Task.aggregate([
      { $match: matchFilter },
      {
        $group: {
          _id: '$assignedTo',
          totalTasks: { $sum: 1 },
          completedTasks: {
            $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] }
          },
          totalEstimated: { $sum: { $ifNull: ['$estimatedHours', 0] } },
          totalActual: { $sum: { $ifNull: ['$actualHours', 0] } }
        }
      },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
      { $unwind: '$user' },
      { $lookup: { from: 'teammembers', localField: '_id', foreignField: 'userId', as: 'teamMember' } },
      {
        $project: {
          _id: 0,
          userId: '$_id',
          teamMemberId: { $arrayElemAt: ['$teamMember._id', 0] },
          name: {
            $let: {
              vars: { tm: { $arrayElemAt: ['$teamMember', 0] } },
              in: {
                $cond: [
                  { $ifNull: ['$$tm.firstName', false] },
                  { $trim: { input: { $concat: ['$$tm.firstName', ' ', { $ifNull: ['$$tm.lastName', ''] }] } } },
                  '$user.name'
                ]
              }
            }
          },
          totalTasks: 1,
          completedTasks: 1,
          completionRate: {
            $cond: [
              { $gt: ['$totalTasks', 0] },
              { $multiply: [{ $divide: ['$completedTasks', '$totalTasks'] }, 100] },
              0
            ]
          },
          efficiency: {
            $cond: [
              { $and: [{ $gt: ['$totalEstimated', 0] }, { $gt: ['$totalActual', 0] }] },
              { $multiply: [{ $divide: ['$totalEstimated', '$totalActual'] }, 100] },
              100
            ]
          }
        }
      },
      { $sort: { completionRate: -1, totalTasks: -1 } }
    ]);

    res.status(200).json({
      success: true,
      data: productivity
    });
  } catch (error) {
    logger.error('Team productivity error', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching team productivity' });
  }
};

/**
 * @desc    Project report as CSV, one row per project created in the range
 * @route   GET /api/reports/projects/export
 * @access  view_reports + export_reports (budget columns need view_project_finance)
 */
export const exportProjectReport = async (req: Request, res: Response) => {
  try {
    const created = await createdWithin(req, res);
    if (!created) return;
    const finance = seesProjectFinance(req);
    const timeZone = await resolveOrgTimeZone();

    const projects = await Project.find(created)
      .select('name status priority progress startDate endDate manager team budget spentBudget isArchived')
      .populate('manager', 'firstName lastName')
      .sort({ createdAt: -1 })
      .limit(5000)
      .lean();

    const now = new Date();
    const taskCounts = await Task.aggregate([
      { $match: { ...NOT_ARCHIVED, project: { $in: projects.map(p => p._id) } } },
      {
        $group: {
          _id: '$project',
          total: { $sum: 1 },
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          overdue: {
            $sum: {
              $cond: [
                { $and: [{ $lt: ['$dueDate', now] }, { $gt: ['$dueDate', null] }, { $ne: ['$status', 'completed'] }] },
                1,
                0
              ]
            }
          }
        }
      }
    ]);
    const countsByProject = new Map(taskCounts.map(c => [String(c._id), c]));

    type Row = (typeof projects)[number];
    const day = (value?: Date | null) => (value ? zonedDayKey(new Date(value), timeZone) : '');
    const managerName = (p: Row) => {
      const m = p.manager as unknown as { firstName?: string; lastName?: string } | null;
      return m ? `${m.firstName ?? ''} ${m.lastName ?? ''}`.trim() : '';
    };
    const counts = (p: Row) => countsByProject.get(String(p._id)) ?? { total: 0, completed: 0, overdue: 0 };

    const columns: Array<[string, (p: Row) => unknown]> = [
      ['Project', p => p.name],
      ['Status', p => p.status],
      ['Priority', p => p.priority],
      ['Progress %', p => p.progress ?? 0],
      ['Start date', p => day(p.startDate)],
      ['End date', p => day(p.endDate)],
      ['Manager', managerName],
      ['Team size', p => (p.team?.length ?? 0)],
      ['Tasks', p => counts(p).total],
      ['Completed tasks', p => counts(p).completed],
      ['Overdue tasks', p => counts(p).overdue],
      ['Archived', p => (p.isArchived ? 'Yes' : 'No')],
    ];
    if (finance) {
      columns.push(['Budget (INR)', p => p.budget ?? '']);
      columns.push(['Spent (INR)', p => p.spentBudget ?? '']);
    }

    const csv = toCsv(projects, columns);
    const stamp = zonedDayKey(now, timeZone);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="project-report-${stamp}.csv"`);
    // BOM so Excel opens the file as UTF-8 (₹, names with diacritics).
    res.status(200).send(`﻿${csv}`);
  } catch (error) {
    logger.error('Project report export failed', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Could not export the project report' });
  }
};
