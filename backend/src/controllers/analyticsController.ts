import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Allocation from '../models/Allocation';
import Project from '../models/Project';
import TeamMember from '../models/TeamMember';
import Task from '../models/Task';
import Attendance from '../models/Attendance';
import Leave from '../models/Leave';
import Holiday from '../models/Holiday';
import { isSubmissionLate } from '../constants/taskRules';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { BASELINE_SCORE } from '../constants/performanceScores';
import { MIN_WORK_HOURS, countDaysPresent, countExpectedDays, zonedDayStart, zonedParts } from '../constants/workingHours';
import { holdsAllPermissions, isRoot } from '../utils/authorization';
import { logger } from '../utils/logger';
import { getCachedResult, CacheKeys } from '../utils/cache';
import { AnalyticsService } from '../services/analyticsService';
import { parseDate } from '../utils/parseDate';

export const getUtilizationTrends = async (req: Request, res: Response) => {
  try {
    const { startDate, endDate, department } = req.query;
    const cacheKey = `analytics:utilization:${startDate}:${endDate}:${department || 'all'}`;
    
    const result = await getCachedResult(cacheKey, async () => {
      const matchStage: any = { status: 'active' };
      if (startDate) {
        const s = parseDate(startDate);
        if (s) matchStage.startDate = { $gte: s };
      }
      if (endDate) {
        const e = parseDate(endDate);
        if (e) matchStage.endDate = { $lte: e };
      }

      const pipeline: any[] = [
        { $match: matchStage },
        { $lookup: { from: 'teammembers', localField: 'teamMember', foreignField: '_id', as: 'teamMemberData' } },
        { $unwind: '$teamMemberData' }
      ];
      
      if (department) {
        pipeline.push({ $match: { 'teamMemberData.department': department } });
      }
      
      pipeline.push(
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m', date: '$startDate' } },
            totalPercentage: { $sum: '$percentage' },
            count: { $sum: 1 },
            teamMembers: { $addToSet: '$teamMember' }
          }
        },
        {
          $project: {
            month: '$_id',
            avgUtilization: { $divide: ['$totalPercentage', '$count'] },
            totalAllocations: '$count',
            uniqueTeamMembers: { $size: '$teamMembers' }
          }
        },
        { $sort: { month: 1 } }
      );

      return await Allocation.aggregate(pipeline);
    }, 600);

    res.json(result);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getForecast = async (req: Request, res: Response) => {
  try {
    const cacheKey = 'analytics:forecast';
    
    const forecast = await getCachedResult(cacheKey, async () => {
      const now = new Date();
      const next30 = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      const next60 = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

      // An archived project is not upcoming work, and this forecast ends in a
      // hiring recommendation — counting shelved projects as demand is how it
      // would recommend hiring for work nobody intends to do.
      const notArchived = { isArchived: { $ne: true } };

      const [upcomingProjects, currentAllocations, teamMemberCount] = await Promise.all([
        Project.countDocuments({
          ...notArchived,
          startDate: { $gte: now, $lte: next60 },
          status: { $in: ['planning', 'active'] }
        }),
        Allocation.aggregate([
          { $match: { status: 'active', endDate: { $gte: now } } },
          { $group: { _id: null, totalPercentage: { $sum: '$percentage' }, count: { $sum: 1 } } }
        ]),
        TeamMember.countDocuments({ status: 'active' })
      ]);

      const allocData = currentAllocations[0] || { totalPercentage: 0, count: 0 };
      const currentUtilization = teamMemberCount > 0 ? allocData.totalPercentage / teamMemberCount : 0;
      
      const projectStats = await Project.aggregate([
        { $match: { ...notArchived, startDate: { $gte: now, $lte: next60 }, status: { $in: ['planning', 'active'] } } },
        { $group: { _id: null, requiredCapacity: { $sum: { $add: [{ $size: { $ifNull: ['$team', []] } }, 1] } } } }
      ]);
      
      const requiredCapacity = projectStats[0]?.requiredCapacity || 0;
      const availableCapacity = teamMemberCount - allocData.count;

      return {
        currentUtilization: currentUtilization.toFixed(2),
        upcomingProjects,
        requiredCapacity,
        availableCapacity,
        capacityGap: requiredCapacity - availableCapacity,
        recommendation: requiredCapacity > availableCapacity ? 'Consider hiring or reallocating resources' : 'Capacity sufficient',
        next30Days: await Project.countDocuments({ ...notArchived, startDate: { $gte: now, $lte: next30 }, status: { $in: ['planning', 'active'] } }),
        next60Days: upcomingProjects
      };
    }, 600);

    res.json(forecast);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getPerformanceAnalysis = async (req: Request, res: Response) => {
  try {
    // Budget and spend are finance data: analytics readers see them only with
    // the finance grant, and the cache is split so one never serves the other.
    const finance = holdsAllPermissions(req.user, ['view_analytics_finance']);
    const cacheKey = `analytics:performance:${finance ? 'finance' : 'basic'}`;

    const summary = await getCachedResult(cacheKey, async () => {
      // Archived projects are deliberately included here, unlike the forecast
      // above: archiving a delivered project files it away, it does not unmake
      // the delivery, and this is a retrospective of what was delivered.
      const analysis = await Project.aggregate([
        { $match: { status: 'completed' } },
        {
          $lookup: {
            from: 'allocations',
            localField: '_id',
            foreignField: 'project',
            as: 'allocations'
          }
        },
        {
          $project: {
            projectName: '$name',
            progress: 1,
            duration: {
              $divide: [
                { $subtract: ['$endDate', '$startDate'] },
                1000 * 60 * 60 * 24
              ]
            },
            teamSize: { $add: [{ $size: { $ifNull: ['$team', []] } }, 1] },
            avgUtilization: {
              $cond: {
                if: { $gt: [{ $size: '$allocations' }, 0] },
                then: { $avg: '$allocations.percentage' },
                else: 0
              }
            },
            ...(finance ? { budget: 1, spentBudget: 1 } : {})
          }
        },
        {
          // A project with no end date (or one ending the day it began) has no
          // measurable duration; dividing by it errored or produced Infinity.
          $addFields: {
            efficiency: {
              $cond: [{ $gt: ['$duration', 0] }, { $divide: ['$progress', '$duration'] }, null]
            }
          }
        }
      ]);

      const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
      const withDuration = analysis.filter(a => typeof a.duration === 'number' && Number.isFinite(a.duration));
      return {
        totalProjects: analysis.length,
        avgDuration: withDuration.length > 0 ? (withDuration.reduce((sum, a) => sum + a.duration, 0) / withDuration.length).toFixed(2) : '0',
        avgTeamSize: analysis.length > 0 ? (analysis.reduce((sum, a) => sum + num(a.teamSize), 0) / analysis.length).toFixed(2) : '0',
        avgUtilization: analysis.length > 0 ? (analysis.reduce((sum, a) => sum + num(a.avgUtilization), 0) / analysis.length).toFixed(2) : '0',
        projects: analysis.map(a => ({
          ...a,
          avgUtilization: num(a.avgUtilization).toFixed(2),
          efficiency: a.efficiency === null || a.efficiency === undefined ? null : num(a.efficiency).toFixed(2)
        }))
      };
    }, 600);

    res.json(summary);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getDashboardOverview = async (req: Request, res: Response) => {
  try {
    // The change badges compare today with the daily series; make sure today
    // is in it before reading.
    await AnalyticsService.ensureDailySnapshot();
    const [stats, trends] = await Promise.all([
      AnalyticsService.getRealTimeStats(),
      // Eight days: today plus the seven before it, so "vs 7 days ago" has a baseline.
      AnalyticsService.getTrends('daily', 8),
    ]);

    res.json({
      status: 'success',
      data: {
        current: stats,
        trends: trends.reverse()
      }
    });
  } catch (error: any) {
    logger.error('Error building analytics overview', { error: error?.message });
    res.status(500).json({ status: 'error', message: 'Could not load analytics' });
  }
};

export const triggerSnapshot = async (req: Request, res: Response) => {
  try {
    const snapshot = await AnalyticsService.takeSnapshot('snapshot');
    res.json({ status: 'success', data: { _id: snapshot._id, type: snapshot.type, timestamp: snapshot.timestamp } });
  } catch (error: any) {
    logger.error('Error taking analytics snapshot', { error: error?.message });
    res.status(500).json({ status: 'error', message: 'Could not record a snapshot' });
  }
};

/**
 * The five numbers the Analytics Dashboard is supposed to show:
 * tasks given this month, how many were finished on time, how many were
 * submitted late, an attendance score, and hours worked.
 *
 * The page it feeds used to render shop metrics — sales, orders, average order
 * value, product categories — which belong to a storefront, not to this system.
 *
 * Scope: your own figures by default. Someone holding `view_analytics` for the
 * whole organisation gets the org-wide roll-up, and may ask for one person with
 * `?userId=`. Anyone else asking for another user is refused rather than
 * silently shown their own numbers, which would be a confusing lie.
 */

export const getWorkSummary = async (req: Request, res: Response) => {
  try {
    const caller = req.user as any;
    // Another person's summary includes their attendance, so it takes both the
    // task-wide and the attendance-wide grant — the task grant alone used to
    // open everyone's attendance. The organisation roll-up is aggregate only,
    // which analytics readers may see.
    const seesAnyMember = isRoot(caller)
      || holdsAllPermissions(caller, ['view_all_team_member_tasks', 'view_all_team_member_attendance']);
    const seesOrganisation = seesAnyMember || holdsAllPermissions(caller, ['view_analytics']);

    const requestedUserId = typeof req.query.userId === 'string' ? req.query.userId : undefined;
    if (requestedUserId && !mongoose.Types.ObjectId.isValid(requestedUserId)) {
      return res.status(400).json({ message: 'Invalid userId' });
    }
    if (requestedUserId && requestedUserId !== caller?._id?.toString() && !seesAnyMember) {
      return res.status(403).json({ message: 'You may only view your own work summary' });
    }

    const scopeAll = req.query.scope === 'organization';
    if (scopeAll && !seesOrganisation) {
      return res.status(403).json({ message: 'You may only view your own work summary' });
    }

    // Month window. Defaults to the current calendar month in the
    // organisation's zone, which is what "this month" means to its people.
    const now = new Date();
    const orgTimeZone = await resolveOrgTimeZone();
    const today = zonedParts(now, orgTimeZone);
    const year = Number(req.query.year) || today.year;
    const month = Number(req.query.month) || today.month;
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12 || year < 2000 || year > 2100) {
      return res.status(400).json({ message: 'month must be between 1 and 12' });
    }
    // UTC month bounds, because that is how the days being counted are stored:
    // holidays are pinned to UTC midnight deliberately (see holidayController)
    // and attendance keys its `date` the same way. Built from the server's local
    // calendar instead, these bounds drift by the server's offset and clip a day
    // off each end of the month on any deployment not running in UTC.
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    const targetUserId = requestedUserId || caller?._id?.toString();

    // Archived work is out of the working set and so out of the count. `$ne: true`
    // rather than `false`, because tasks written before the field existed carry
    // no `isArchived` key and an equality test would drop them from the month.
    const taskFilter: any = {
      assignedAt: { $gte: start, $lt: end },
      isArchived: { $ne: true },
    };
    if (!scopeAll) taskFilter.assignedTo = new mongoose.Types.ObjectId(targetUserId);

    const tasks = await Task.find(taskFilter)
      .select('dueDate status completedAt completedFromMySide completedFromMySideAt lateSubmissionReason')
      .lean();

    let finishedOnTime = 0;
    let submittedLate = 0;
    let stillOpen = 0;

    // Lateness is judged against the end of the due day in the organisation's zone.
    const taskTimeZone = orgTimeZone;

    for (const task of tasks as any[]) {
      // "Submitted" is the assignee's own attestation where present, and the
      // completion stamp otherwise — a task can be accepted without the
      // attestation having been recorded on older records.
      const submittedAt: Date | null = task.completedFromMySideAt || task.completedAt || null;
      if (!submittedAt) {
        stillOpen += 1;
        continue;
      }
      // A recorded late-submission reason is proof the assignee was told they
      // were late at the time, so it wins over recomputing from the grace window.
      if (task.lateSubmissionReason || isSubmissionLate(task.dueDate, new Date(submittedAt), taskTimeZone)) {
        submittedLate += 1;
      } else {
        finishedOnTime += 1;
      }
    }

    // Attendance score: days present out of the working days that have already
    // passed this month, with weekends, holidays and approved leave taken out —
    // counting against days nobody was expected to work would score everyone
    // badly for no reason.
    const attendanceFilter: any = { date: { $gte: start, $lt: end } };
    let teamMemberIds: mongoose.Types.ObjectId[] = [];
    // Days before the person joined cannot have been missed.
    let countFrom = start;
    if (!scopeAll) {
      const tm = await TeamMember.findOne({ userId: targetUserId }).select('_id hireDate').lean();
      if (!tm) {
        return res.json(emptyWorkSummary(year, month, tasks.length, finishedOnTime, submittedLate, stillOpen));
      }
      teamMemberIds = [tm._id as mongoose.Types.ObjectId];
      attendanceFilter.teamMember = tm._id;
      const joined = (tm as any).hireDate ? new Date((tm as any).hireDate) : null;
      if (joined && !Number.isNaN(joined.getTime())) {
        const joinedDay = new Date(Date.UTC(joined.getUTCFullYear(), joined.getUTCMonth(), joined.getUTCDate()));
        if (joinedDay > countFrom) countFrom = joinedDay;
      }
    }

    const [allRecords, holidays, approvedLeaves, activeMemberIds] = await Promise.all([
      Attendance.find(attendanceFilter).select('status totalHours date').lean(),
      Holiday.find({ date: { $gte: start, $lt: end } }).select('date').lean(),
      Leave.find({
        status: 'approved',
        startDate: { $lt: end },
        endDate: { $gte: start },
        ...(teamMemberIds.length ? { teamMember: { $in: teamMemberIds } } : {}),
      }).select('teamMember startDate endDate').lean(),
      scopeAll ? TeamMember.distinct('_id', { status: 'active' }) : Promise.resolve([]),
    ]);
    const activeHeadcount = scopeAll ? activeMemberIds.length : 1;

    /** A day key in the frame the dates are stored in — see the bounds above. */
    const dayKey = (d: Date): string => d.toISOString().slice(0, 10);

    const holidayDays = new Set(holidays.map((h: any) => dayKey(new Date(h.date))));
    const leaveDays = new Set<string>();
    for (const leave of approvedLeaves as any[]) {
      for (
        let d = new Date(Math.max(new Date(leave.startDate).getTime(), start.getTime()));
        d < end && d <= new Date(leave.endDate);
        d.setUTCDate(d.getUTCDate() + 1)
      ) {
        leaveDays.add(dayKey(d));
      }
    }

    // In the current month, today is not yet a day that can have been missed: it
    // is still in progress, and counting it expected before the first check-in
    // dropped everybody's score the moment the day began. Only days that are over
    // count against a person; today counts once they have actually been in (the
    // record is already among those attendance days, so it is added to both sides).
    const todayStart = zonedDayStart(now, orgTimeZone);
    const inProgress = todayStart < end;
    const lastDay = inProgress ? new Date(todayStart.getTime() - 1) : new Date(end.getTime() - 1);
    let expectedDays = countFrom <= lastDay
      ? countExpectedDays({
          start: countFrom,
          lastDay,
          holidayKeys: holidayDays,
          leaveKeys: leaveDays,
          excludeLeave: !scopeAll,
        })
      : 0;
    if (inProgress && !scopeAll) {
      const todayKey = dayKey(todayStart);
      const cameInToday = (allRecords as any[]).some(r => dayKey(new Date(r.date)) === todayKey);
      if (cameInToday) expectedDays += 1;
    }

    // Organisation-wide, today is not yet expected of anyone, so today's
    // check-ins stay out of the numerator too (they lifted the rate past 100%).
    const records = scopeAll
      ? (allRecords as any[]).filter(r => new Date(r.date) <= lastDay)
      : allRecords;
    const daysPresent = countDaysPresent(records as Array<{ status?: string }>);
    const workHours = records.reduce((sum: number, r: any) => sum + (r.totalHours || 0), 0);

    // Organisation-wide, each active member's approved leave on a working day
    // comes out of the expected person-days, the same way one person's leave
    // comes out of their own expected days — leave is not absence.
    let leavePersonDays = 0;
    if (scopeAll && countFrom <= lastDay) {
      const active = new Set(activeMemberIds.map(id => String(id)));
      const seen = new Set<string>();
      for (const leave of approvedLeaves as any[]) {
        const member = String(leave.teamMember);
        if (!active.has(member)) continue;
        const from = new Date(Math.max(new Date(leave.startDate).getTime(), countFrom.getTime()));
        const until = Math.min(new Date(leave.endDate).getTime(), lastDay.getTime());
        for (const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())); d.getTime() <= until; d.setUTCDate(d.getUTCDate() + 1)) {
          const weekday = d.getUTCDay();
          const key = dayKey(d);
          if (weekday === 0 || weekday === 6 || holidayDays.has(key)) continue;
          const pair = `${member}:${key}`;
          if (seen.has(pair)) continue;
          seen.add(pair);
          leavePersonDays += 1;
        }
      }
    }

    const expected = scopeAll
      ? Math.max(0, Math.max(0, expectedDays) * Math.max(1, activeHeadcount) - leavePersonDays)
      : Math.max(0, expectedDays);
    // No expected days means nothing has been missed. A clean record scores the
    // baseline, the same rule the scorecard follows — `null` here rendered as a
    // dash, which reads as a fault rather than as "nothing against you yet".
    const attendanceScore = expected > 0
      ? Math.min(100, Math.round((daysPresent / expected) * 100))
      : BASELINE_SCORE;

    res.json({
      period: { year, month, start, end },
      scope: scopeAll ? 'organization' : 'user',
      tasksAssigned: tasks.length,
      finishedOnTime,
      submittedLate,
      stillOpen,
      // Nothing submitted is nothing late, so the baseline stands.
      onTimeRate: (finishedOnTime + submittedLate) > 0
        ? Math.round((finishedOnTime / (finishedOnTime + submittedLate)) * 100)
        : BASELINE_SCORE,
      attendanceScore,
      daysExpected: expected,
      daysPresent,
      workHours: Math.round(workHours * 100) / 100,
      // Averaged over days actually attended, half days included at their real
      // weight — otherwise a half day drags the average down as though it were
      // a short full one.
      averageHoursPerDay: daysPresent > 0
        ? Math.round((workHours / daysPresent) * 100) / 100
        : 0,
      targetHoursPerDay: MIN_WORK_HOURS,
    });
  } catch (error: any) {
    logger.error('Error building work summary', { error: error?.message });
    res.status(500).json({ message: 'Error building work summary' });
  }
};

/** Shape returned when the caller has no team member record, so no attendance. */
function emptyWorkSummary(
  year: number,
  month: number,
  tasksAssigned: number,
  finishedOnTime: number,
  submittedLate: number,
  stillOpen: number,
) {
  return {
    period: { year, month },
    scope: 'user' as const,
    tasksAssigned,
    finishedOnTime,
    submittedLate,
    stillOpen,
    onTimeRate: (finishedOnTime + submittedLate) > 0
      ? Math.round((finishedOnTime / (finishedOnTime + submittedLate)) * 100)
      : BASELINE_SCORE,
    // No team member record means no attendance can have been missed.
    attendanceScore: BASELINE_SCORE,
    daysExpected: 0,
    daysPresent: 0,
    workHours: 0,
    averageHoursPerDay: 0,
    targetHoursPerDay: MIN_WORK_HOURS,
  };
}

