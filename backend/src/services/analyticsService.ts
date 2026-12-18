//path: backend/src/services/analyticsService.ts

import Project from '../models/Project';
import Task from '../models/Task';
import TeamMember from '../models/TeamMember';
import Leave from '../models/Leave';
import Attendance from '../models/Attendance';
import Goal from '../models/Goal';
import PerformanceReview from '../models/PerformanceReview';
import Analytics, { IAnalytics } from '../models/Analytics';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { countDaysPresent, zonedDayKey, zonedDayStart } from '../constants/workingHours';
import { notify } from '../utils/realtime';
import { logger } from '../utils/logger';

/** Analytics figures are organisation-wide, so their change signals go to analytics readers only. */
const ANALYTICS_AUDIENCE = { permissions: ['view_analytics' as const] };

/** Task states that are still open work (the Task model's own enum, minus completed). */
const OPEN_TASK_STATUSES = ['todo', 'in-progress', 'review', 'feedback'];

export class AnalyticsService {
  /**
   * Aggregates real-time metrics across all relevant modules.
   */
  static async getRealTimeStats() {
    try {
      // The organisation's day, not the server's. Attendance rows are keyed on
      // the UTC midnight of the local day, so bounds built with `setHours` on a
      // server west of UTC start after every one of today's rows and the day
      // read as empty. `now` was also mutated by those two calls.
      const timeZone = await resolveOrgTimeZone();
      const startOfDay = zonedDayStart(new Date(), timeZone);
      const endOfDay = new Date(startOfDay);
      endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);

      const [
        projectStats,
        taskStats,
        teamMemberStats,
        hrStats,
        performanceStats
      ] = await Promise.all([
        this.aggregateProjectStats(),
        this.aggregateTaskStats(),
        this.aggregateTeamMemberStats(),
        this.aggregateHRStats(startOfDay, endOfDay),
        this.aggregatePerformanceStats()
      ]);

      return {
        projects: projectStats,
        tasks: taskStats,
        teamMembers: teamMemberStats,
        hr: hrStats,
        performance: performanceStats,
        timestamp: new Date()
      };
    } catch (error) {
      logger.error('Error aggregating real-time stats:', error);
      throw error;
    }
  }

  /**
   * Archiving is how work leaves the working set, so it has to leave the figures
   * with it. None of these aggregates filtered on it, which meant archiving a
   * task changed nothing about the numbers anyone read — and "overdue" in
   * particular accumulated archived stragglers for the life of the installation.
   *
   * `$ne: true` rather than `false`: documents written before the field existed
   * carry no `isArchived` key at all, and an equality test would silently drop
   * them from every total.
   */
  private static readonly NOT_ARCHIVED = { isArchived: { $ne: true } };

  private static async aggregateProjectStats() {
    const stats = await Project.aggregate([
      { $match: this.NOT_ARCHIVED },
      {
        $addFields: {
          delayHours: {
            $cond: [
              { $and: [
                { $eq: ['$status', 'completed'] },
                { $gt: ['$actualEndDate', '$endDate'] }
              ]},
              { $divide: [{ $subtract: ['$actualEndDate', '$endDate'] }, 3600000] },
              0
            ]
          },
          isDelayed: {
            $cond: [
              { $and: [
                { $eq: ['$status', 'completed'] },
                { $gt: ['$actualEndDate', '$endDate'] }
              ]},
              1,
              0
            ]
          }
        }
      },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
          completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          onHold: { $sum: { $cond: [{ $eq: ['$status', 'on-hold'] }, 1, 0] } },
          avgProgress: { $avg: '$progress' },
          highPriority: { $sum: { $cond: [{ $in: ['$priority', ['high', 'critical']] }, 1, 0] } },
          avgProjectDelayHours: { $avg: '$delayHours' },
          delayedProjectCount: { $sum: '$isDelayed' }
        }
      }
    ]);
    return stats[0] || { 
      total: 0, active: 0, completed: 0, onHold: 0, avgProgress: 0, highPriority: 0,
      avgProjectDelayHours: 0, delayedProjectCount: 0 
    };
  }

  private static async aggregateTaskStats() {
    const now = new Date();
    
    const [countStats, statusStats, priorityStats, delayStats] = await Promise.all([
      Task.aggregate([
        { $match: this.NOT_ARCHIVED },
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            pending: { $sum: { $cond: [{ $in: ['$status', OPEN_TASK_STATUSES] }, 1, 0] } },
            completed: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
            // A task with no due date cannot be overdue; a missing field compares
            // as null, which sorts below every date, hence the explicit guard.
            overdue: {
              $sum: {
                $cond: [
                  { $and: [{ $gt: ['$dueDate', null] }, { $lt: ['$dueDate', now] }, { $ne: ['$status', 'completed'] }] },
                  1,
                  0
                ]
              }
            }
          }
        }
      ]),
      Task.aggregate([
        { $match: this.NOT_ARCHIVED },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      Task.aggregate([
        { $match: this.NOT_ARCHIVED },
        { $group: { _id: '$priority', count: { $sum: 1 } } }
      ]),
      Task.aggregate([
        {
          $match: {
            ...this.NOT_ARCHIVED,
            status: 'completed',
            dueDate: { $exists: true },
            completedAt: { $exists: true }
          }
        },
        {
          $project: {
            delayHours: {
              $divide: [
                { $subtract: ['$completedAt', '$dueDate'] },
                3600000
              ]
            }
          }
        },
        {
          $group: {
            _id: null,
            avgDelay: { $avg: { $cond: [{ $gt: ['$delayHours', 0] }, '$delayHours', 0] } },
            delayedCount: { $sum: { $cond: [{ $gt: ['$delayHours', 0] }, 1, 0] } }
          }
        }
      ])
    ]);

    const byStatus: Record<string, number> = {};
    statusStats.forEach(s => { if (s._id) byStatus[s._id] = s.count; });

    const byPriority: Record<string, number> = {};
    priorityStats.forEach(p => { if (p._id) byPriority[p._id] = p.count; });

    const base = countStats[0] || { total: 0, pending: 0, completed: 0, overdue: 0 };
    const delay = delayStats[0] || { avgDelay: 0, delayedCount: 0 };
    
    return {
      ...base,
      avgCompletionTime: 0,
      byStatus,
      byPriority,
      avgDelayHours: delay.avgDelay,
      delayedTaskCount: delay.delayedCount
    };
  }

  /**
   * Headcount is the people currently employed. Terminated records stay in the
   * collection for history and must not be counted as workforce; the department
   * split is of the active team only.
   */
  private static async aggregateTeamMemberStats() {
    const [stats, total, active] = await Promise.all([
      TeamMember.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$department', count: { $sum: 1 } } }
      ]),
      TeamMember.countDocuments({ status: { $ne: 'terminated' } }),
      TeamMember.countDocuments({ status: 'active' }),
    ]);

    const byDepartment: Record<string, number> = {};
    stats.forEach(s => {
      if (s._id) byDepartment[s._id] = s.count;
    });

    return { total, active, byDepartment };
  }

  /**
   * Today's HR picture. `start`/`end` bound the organisation's current day.
   *
   * `attendanceRate` is the share of the active team that is in today. Two
   * things were wrong with it:
   *
   *  - It counted only `status: 'present'`, so a late arrival, a half day and a
   *    day cut short all read as nobody having turned up. Late is attendance;
   *    countDaysPresent is the same weighting the work summary and the
   *    scorecards use, with a half day worth half a person-day.
   *  - Nothing bounded it at 100. The denominator is a headcount, so any range
   *    wider than a single day would have returned a percentage in the
   *    hundreds — this is only ever called for one day, and the clamp keeps it
   *    honest if that ever changes.
   */
  private static async aggregateHRStats(start: Date, end: Date) {
    const [membersOnLeave, pendingLeaves, sosRequests, records, totalActiveTeamMembers] = await Promise.all([
      Leave.distinct('teamMember', { status: 'approved', startDate: { $lt: end }, endDate: { $gte: start } }),
      Leave.countDocuments({ status: 'pending' }),
      Leave.countDocuments({ isSOS: true, createdAt: { $gte: start } }),
      Attendance.find({ date: { $gte: start, $lt: end } }).select('status').lean(),
      TeamMember.countDocuments({ status: 'active' }),
    ]);

    // Someone on approved leave was not expected in, so they leave the
    // denominator rather than being counted as absent.
    const onLeave = membersOnLeave.length;
    const expectedIn = Math.max(0, totalActiveTeamMembers - onLeave);
    const daysPresent = countDaysPresent(records as Array<{ status?: string }>);
    const attendanceRate = expectedIn > 0
      ? Math.min(100, (daysPresent / expectedIn) * 100)
      : 0;

    return {
      attendanceRate,
      onLeave,
      leaveRequestsPending: pendingLeaves,
      sosRequests
    };
  }

  private static async aggregatePerformanceStats() {
    const stats = await Goal.aggregate([
      {
        $group: {
          _id: null,
          totalGoals: { $sum: 1 },
          // The Goal model's statuses: not_started | in_progress | at_risk | completed | cancelled.
          achieved: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
          active: { $sum: { $cond: [{ $in: ['$status', ['not_started', 'in_progress', 'at_risk']] }, 1, 0] } }
        }
      }
    ]);

    const avgRatingData = await PerformanceReview.aggregate([
      { $match: { status: 'completed' } },
      { $group: { _id: null, avgRating: { $avg: '$overallRating' }, completed: { $sum: 1 } } }
    ]);

    const goalStats = stats[0] || { totalGoals: 0, achieved: 0, active: 0 };
    const ratingStats = avgRatingData[0] || { avgRating: 0, completed: 0 };

    return {
      avgRating: ratingStats.avgRating,
      reviewsCompleted: ratingStats.completed,
      goalsAchieved: goalStats.achieved,
      activeGoals: goalStats.active
    };
  }

  /**
   * Notifies the frontend that a data change occurred, triggering a refresh.
   */
  static notifyChange(module: string) {
    notify('analyticsDataChanged', { module }, ANALYTICS_AUDIENCE);
  }

  /**
   * Captures a snapshot of current metrics and saves it to the database.
   */
  static async takeSnapshot(type: 'hourly' | 'daily' | 'weekly' | 'snapshot' = 'snapshot') {
    try {
      const metrics = await this.getRealTimeStats();
      const snapshot = new Analytics({
        type,
        metrics: {
          projects: metrics.projects,
          tasks: metrics.tasks,
          teamMembers: metrics.teamMembers,
          hr: metrics.hr,
          performance: metrics.performance
        },
        timestamp: new Date()
      });

      await snapshot.save();

      notify('analyticsUpdate', { snapshotId: String(snapshot._id), type }, ANALYTICS_AUDIENCE);

      return snapshot;
    } catch (error) {
      logger.error('Error taking analytics snapshot:', error);
      throw error;
    }
  }

  /**
   * Record today's daily snapshot if nobody has yet. The trend series behind the
   * dashboard's change badges is built from these; recording lazily on the first
   * dashboard read of the day keeps it filling without a scheduler, and the
   * unique (type, dayKey) index means concurrent readers create one row.
   */
  static async ensureDailySnapshot(): Promise<void> {
    try {
      const timeZone = await resolveOrgTimeZone();
      const dayKey = zonedDayKey(new Date(), timeZone);
      if (await Analytics.exists({ type: 'daily', dayKey })) return;
      const metrics = await this.getRealTimeStats();
      await Analytics.updateOne(
        { type: 'daily', dayKey },
        {
          $setOnInsert: {
            type: 'daily',
            dayKey,
            metrics: {
              projects: metrics.projects,
              tasks: metrics.tasks,
              teamMembers: metrics.teamMembers,
              hr: metrics.hr,
              performance: metrics.performance,
            },
            timestamp: new Date(),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      // A duplicate-key race means another request recorded it first.
      if ((error as { code?: number })?.code !== 11000) {
        logger.warn('Daily analytics snapshot failed', { error: (error as Error)?.message });
      }
    }
  }

  /**
   * Retrieves historical trends.
   */
  static async getTrends(type: string, limit = 10) {
    return await Analytics.find({ type })
      .sort({ timestamp: -1 })
      .limit(limit);
  }
}
