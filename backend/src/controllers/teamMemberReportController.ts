import { Request, Response } from 'express';
import TeamMember from '../models/TeamMember';
import Attendance from '../models/Attendance';
import Leave from '../models/Leave';
import { parseDate } from '../utils/parseDate';
import { getPaginationOptions, createPaginatedResponse } from '../utils/pagination';
import { isRoot, holdsAllPermissions } from '../utils/authorization';

/**
 * Salary is a separate grant from the report itself. Rather than shutting the
 * whole report to anyone without payroll access — which would cost HR its
 * headcount and attendance reporting — the salary columns are simply withheld.
 */
const maySeeSalaries = (user: any): boolean =>
  isRoot(user) || holdsAllPermissions(user, ['view_salaries']);

/**
 * Per-team-member attendance and leave rollup.
 *
 * Paginated, and built from two grouped aggregations rather than a query pair
 * per member — the previous shape issued 2N queries and had no upper bound on N.
 */
export const getTeamMemberReport = async (req: Request, res: Response) => {
  try {
    const { department, includeTerminated } = req.query;

    const start = parseDate(req.query.startDate);
    const end = parseDate(req.query.endDate);
    if (req.query.startDate && !start) {
      return res.status(400).json({ message: 'startDate is not a valid date' });
    }
    if (req.query.endDate && !end) {
      return res.status(400).json({ message: 'endDate is not a valid date' });
    }
    if (start && end && start > end) {
      return res.status(400).json({ message: 'startDate must not be after endDate' });
    }
    // Make the range inclusive of the whole end day.
    if (end) end.setHours(23, 59, 59, 999);

    const filter: any = includeTerminated === 'true' ? {} : { status: { $ne: 'terminated' } };
    if (typeof department === 'string' && department) filter.department = department;

    const { page, limit, skip } = getPaginationOptions(req);

    const includeSalary = maySeeSalaries(req.user);

    const [teamMembers, total] = await Promise.all([
      TeamMember.find(filter)
        .select(
          includeSalary
            ? 'teamMemberId firstName lastName department position salary'
            : 'teamMemberId firstName lastName department position',
        )
        .sort({ teamMemberId: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      TeamMember.countDocuments(filter),
    ]);

    const ids = teamMembers.map(t => t._id);
    if (ids.length === 0) {
      return res.json(createPaginatedResponse([], total, { page, limit, skip }));
    }

    const attendanceMatch: any = { teamMember: { $in: ids } };
    if (start || end) {
      attendanceMatch.date = {};
      if (start) attendanceMatch.date.$gte = start;
      if (end) attendanceMatch.date.$lte = end;
    }

    // Leave has startDate/endDate, not `date`. The previous version reused the
    // attendance filter verbatim, so a dated report matched on a field Leave
    // does not have and every member's leave total came back as zero.
    const leaveMatch: any = { teamMember: { $in: ids }, status: 'approved' };
    if (start) leaveMatch.endDate = { $gte: start };
    if (end) leaveMatch.startDate = { $lte: end };

    const [attendanceRows, leaveRows] = await Promise.all([
      Attendance.aggregate([
        { $match: attendanceMatch },
        {
          $group: {
            _id: '$teamMember',
            totalDays: { $sum: 1 },
            presentDays: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } },
            lateDays: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } },
            totalHours: { $sum: { $ifNull: ['$totalHours', 0] } },
          },
        },
      ]),
      Leave.aggregate([
        { $match: leaveMatch },
        {
          $group: {
            _id: { teamMember: '$teamMember', leaveType: '$leaveType' },
            days: { $sum: { $ifNull: ['$totalDays', 0] } },
          },
        },
      ]),
    ]);

    const attendanceById = new Map(attendanceRows.map((a: any) => [String(a._id), a]));
    const leavesById = new Map<string, { totalLeaves: number; leavesByType: Record<string, number> }>();
    for (const row of leaveRows as any[]) {
      const key = String(row._id.teamMember);
      const entry = leavesById.get(key) ?? { totalLeaves: 0, leavesByType: {} };
      entry.totalLeaves += row.days;
      entry.leavesByType[row._id.leaveType] = (entry.leavesByType[row._id.leaveType] || 0) + row.days;
      leavesById.set(key, entry);
    }

    const report = teamMembers.map(emp => {
      const att = attendanceById.get(String(emp._id));
      const lv = leavesById.get(String(emp._id));
      return {
        teamMember: {
          _id: emp._id,
          teamMemberId: emp.teamMemberId,
          name: `${emp.firstName} ${emp.lastName}`,
          department: emp.department,
          position: emp.position,
          // Absent entirely rather than null, so a client cannot tell a withheld
          // figure from a zero one.
          ...(includeSalary ? { salary: emp.salary } : {}),
        },
        attendance: {
          totalDays: att?.totalDays ?? 0,
          presentDays: att?.presentDays ?? 0,
          lateDays: att?.lateDays ?? 0,
          totalHours: att?.totalHours ?? 0,
        },
        leaves: {
          totalLeaves: lv?.totalLeaves ?? 0,
          leavesByType: lv?.leavesByType ?? {},
        },
      };
    });

    res.json(createPaginatedResponse(report, total, { page, limit, skip }));
  } catch (error: any) {
    res.status(500).json({ message: 'Error generating team member report', error: error?.message });
  }
};

/**
 * Headcount and average salary per field. Only active members are counted —
 * including leavers would make the averages describe everyone who ever worked
 * here rather than the organisation as it stands.
 */
export const getDepartmentSummary = async (req: Request, res: Response) => {
  try {
    const includeSalary = maySeeSalaries(req.user);

    const departments = await TeamMember.aggregate([
      { $match: { status: 'active' } },
      {
        $group: {
          // `department` is optional on the model, so unset and empty-string
          // must land in one bucket rather than two.
          _id: {
            $cond: [
              { $in: [{ $ifNull: ['$department', ''] }, ['', null]] },
              'Unassigned',
              '$department',
            ],
          },
          count: { $sum: 1 },
          avgSalary: { $avg: '$salary' },
        },
      },
      { $sort: { count: -1 } },
    ]);

    res.json(
      includeSalary
        ? departments
        : departments.map(({ avgSalary, ...rest }: any) => rest),
    );
  } catch (error: any) {
    res.status(500).json({ message: 'Error generating department summary', error: error?.message });
  }
};

export const getAttendanceSummary = async (req: Request, res: Response) => {
  try {
    // Previously `parseInt(undefined)` produced NaN, which built an Invalid Date
    // and silently matched nothing. Validate before touching the range.
    const month = Number(req.query.month);
    const year = Number(req.query.year);
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return res.status(400).json({ message: 'month is required and must be between 1 and 12' });
    }
    if (!Number.isInteger(year) || year < 1970 || year > 9999) {
      return res.status(400).json({ message: 'year is required and must be a four-digit year' });
    }

    const startDate = new Date(year, month - 1, 1, 0, 0, 0, 0);
    const endDate = new Date(year, month, 0, 23, 59, 59, 999);

    const summary = await Attendance.aggregate([
      { $match: { date: { $gte: startDate, $lte: endDate } } },
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalHours: { $sum: { $ifNull: ['$totalHours', 0] } },
        },
      },
    ]);

    res.json(summary);
  } catch (error: any) {
    res.status(500).json({ message: 'Error generating attendance summary', error: error?.message });
  }
};
