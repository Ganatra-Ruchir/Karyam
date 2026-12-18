import { Request, Response } from 'express';
import mongoose from 'mongoose';
import TeamMember from '../models/TeamMember';
import TeamMemberDocument from '../models/TeamMemberDocument';
import Team from '../models/Team';
import { applyReportingLines, hasKnownHierarchy, resolveReportingLines } from '../constants/orgChart';
import { logger } from '../utils/logger';
import { MAX_PAGE_SIZE } from '../utils/pagination';

// An org chart truncated at MAX_PAGE_SIZE (100) is unusable: it severs the hierarchy and
// most remaining nodes render as orphans. The chart endpoint therefore carries its own,
// much higher ceiling and reports `truncated` when it is hit.
const MAX_CHART_NODES = 2000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_YEAR = 365.25 * MS_PER_DAY;
const SEPARATED_STATUSES = ['inactive', 'terminated'];
const SPAN_OVERLOAD_THRESHOLD = 7;
const TOP_MANAGER_LIMIT = 8;
const DEFAULT_EXPIRY_WINDOW_DAYS = 60;
const MIN_EXPIRY_WINDOW_DAYS = 1;
const MAX_EXPIRY_WINDOW_DAYS = 365;
const TENURE_BUCKETS = ['<1y', '1-2y', '2-5y', '5-10y', '10y+'];

const round1 = (value: number): number => Math.round(value * 10) / 10;

const percentage = (part: number, total: number): number =>
  total > 0 ? round1((part / total) * 100) : 0;

// `department` is free text and optional, so normalise it before grouping.
const trimmedDepartment = { $trim: { input: { $ifNull: ['$department', ''] } } };

const startOfDay = (value: Date): Date => {
  const day = new Date(value);
  day.setHours(0, 0, 0, 0);
  return day;
};

interface ExpiringDocumentRow {
  _id: mongoose.Types.ObjectId;
  documentName: string;
  documentType: string;
  expiryDate: Date;
  teamMemberId: {
    _id: mongoose.Types.ObjectId;
    firstName?: string;
    lastName?: string;
    teamMemberId?: string;
    department?: string;
  } | null;
}

interface ChartTeamMemberRow {
  _id: mongoose.Types.ObjectId;
  firstName?: string;
  lastName?: string;
  teamMemberId?: string;
  position?: string;
  department?: string;
  avatarUrl?: string;
  manager?: mongoose.Types.ObjectId | null;
}

// Headline headcount, department spread and attrition rate.
export const getHeadcount = async (req: Request, res: Response) => {
  try {
    const [facets] = await TeamMember.aggregate([
      {
        $facet: {
          active: [{ $match: { status: 'active' } }, { $count: 'count' }],
          separated: [{ $match: { status: { $in: SEPARATED_STATUSES } } }, { $count: 'count' }],
          byDepartment: [
            { $match: { status: 'active' } },
            { $project: { department: trimmedDepartment } },
            { $match: { department: { $ne: '' } } },
            { $group: { _id: '$department', count: { $sum: 1 } } },
            { $sort: { count: -1, _id: 1 } },
            { $project: { _id: 0, department: '$_id', count: 1 } }
          ]
        }
      }
    ]);

    const activeHeadcount: number = facets?.active?.[0]?.count || 0;
    const separatedCount: number = facets?.separated?.[0]?.count || 0;
    const byDepartment = facets?.byDepartment || [];

    res.json({
      success: true,
      data: {
        activeHeadcount,
        departmentCount: byDepartment.length,
        attritionRate: percentage(separatedCount, activeHeadcount + separatedCount),
        separatedCount,
        byDepartment
      }
    });
  } catch (error: any) {
    logger.error(`Get org headcount error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Failed to load headcount summary' });
  }
};

// Documents expiring within the requested window, plus already-expired ones.
export const getExpiringDocuments = async (req: Request, res: Response) => {
  try {
    const rawDays = req.query.days;
    const parsedDays =
      typeof rawDays === 'string' && /^\d+$/.test(rawDays.trim()) ? parseInt(rawDays.trim(), 10) : NaN;
    const days = Number.isFinite(parsedDays)
      ? Math.min(MAX_EXPIRY_WINDOW_DAYS, Math.max(MIN_EXPIRY_WINDOW_DAYS, parsedDays))
      : DEFAULT_EXPIRY_WINDOW_DAYS;

    const now = new Date();
    const cutoff = new Date(now.getTime() + days * MS_PER_DAY);

    // `$ne: null` is load-bearing: BSON sorts null below Date, so `$lte` on its own would
    // also match documents that carry no expiry date at all.
    const documents = await TeamMemberDocument.find({ expiryDate: { $ne: null, $lte: cutoff } })
      .populate('teamMemberId', 'firstName lastName teamMemberId department')
      .sort({ expiryDate: 1 })
      .limit(MAX_PAGE_SIZE)
      .lean<ExpiringDocumentRow[]>();

    const today = startOfDay(now);

    const data = documents.map((doc) => {
      const expiry = new Date(doc.expiryDate);
      // The populated ref is null when the referenced team member record was deleted.
      const teamMember = doc.teamMemberId;

      return {
        _id: doc._id,
        documentName: doc.documentName,
        documentType: doc.documentType,
        expiryDate: doc.expiryDate,
        daysLeft: Math.round((startOfDay(expiry).getTime() - today.getTime()) / MS_PER_DAY),
        expired: expiry.getTime() < now.getTime(),
        teamMember: teamMember
          ? {
              _id: teamMember._id,
              firstName: teamMember.firstName ?? null,
              lastName: teamMember.lastName ?? null,
              teamMemberId: teamMember.teamMemberId ?? null,
              department: teamMember.department ?? null
            }
          : null
      };
    });

    res.json({ success: true, data });
  } catch (error: any) {
    logger.error(`Get expiring documents error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Failed to load expiring documents' });
  }
};

// Span of control, tenure distribution, attrition by department and headless departments.
export const getAnalytics = async (req: Request, res: Response) => {
  try {
    const now = new Date();

    const [activeHeadcount, managerRows, tenureFacets, departmentRows, headedRows] = await Promise.all([
      TeamMember.countDocuments({ status: 'active' }),

      // Distinct managers of at least one active team member, with their direct-report count.
      TeamMember.aggregate([
        { $match: { status: 'active', manager: { $type: 'objectId' } } },
        { $group: { _id: '$manager', directReports: { $sum: 1 } } },
        { $sort: { directReports: -1 } },
        { $lookup: { from: TeamMember.collection.name, localField: '_id', foreignField: '_id', as: 'managerDoc' } },
        // preserveNullAndEmptyArrays: a manager ref can dangle if that record was deleted.
        { $unwind: { path: '$managerDoc', preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 1,
            directReports: 1,
            firstName: '$managerDoc.firstName',
            lastName: '$managerDoc.lastName',
            position: '$managerDoc.position',
            department: '$managerDoc.department',
            status: '$managerDoc.status'
          }
        }
      ]),

      TeamMember.aggregate([
        { $match: { status: 'active', hireDate: { $type: 'date' } } },
        { $project: { years: { $divide: [{ $subtract: [now, '$hireDate'] }, MS_PER_YEAR] } } },
        {
          $facet: {
            average: [{ $group: { _id: null, averageYears: { $avg: '$years' } } }],
            distribution: [
              {
                $group: {
                  _id: {
                    $switch: {
                      branches: [
                        { case: { $lt: ['$years', 1] }, then: '<1y' },
                        { case: { $lt: ['$years', 2] }, then: '1-2y' },
                        { case: { $lt: ['$years', 5] }, then: '2-5y' },
                        { case: { $lt: ['$years', 10] }, then: '5-10y' }
                      ],
                      default: '10y+'
                    }
                  },
                  count: { $sum: 1 }
                }
              }
            ]
          }
        }
      ]),

      TeamMember.aggregate([
        { $project: { department: trimmedDepartment, status: 1 } },
        { $match: { department: { $ne: '' } } },
        {
          $group: {
            _id: '$department',
            total: { $sum: 1 },
            active: { $sum: { $cond: [{ $eq: ['$status', 'active'] }, 1, 0] } },
            separated: { $sum: { $cond: [{ $in: ['$status', SEPARATED_STATUSES] }, 1, 0] } }
          }
        }
      ]),

      // A department is "headed" when at least one active team member in it manages
      // another team member of that same department. Everything else is headless.
      TeamMember.aggregate([
        { $match: { status: 'active', manager: { $type: 'objectId' } } },
        { $lookup: { from: TeamMember.collection.name, localField: 'manager', foreignField: '_id', as: 'managerDoc' } },
        // No preserveNullAndEmptyArrays here: a dangling manager ref cannot head anything.
        { $unwind: '$managerDoc' },
        {
          $match: {
            $expr: {
              $and: [
                { $eq: ['$managerDoc.status', 'active'] },
                { $ne: ['$managerDoc._id', '$_id'] },
                {
                  $eq: [
                    { $trim: { input: { $ifNull: ['$managerDoc.department', ''] } } },
                    { $trim: { input: { $ifNull: ['$department', ''] } } }
                  ]
                }
              ]
            }
          }
        },
        { $group: { _id: trimmedDepartment } },
        { $match: { _id: { $ne: '' } } }
      ])
    ]);

    const managerCount = managerRows.length;
    const activeManagerIds = new Set(
      managerRows.filter((row: any) => row.status === 'active').map((row: any) => String(row._id))
    );
    const individualContributorCount = Math.max(0, activeHeadcount - activeManagerIds.size);

    const reportCounts: number[] = managerRows.map((row: any) => row.directReports as number);
    const totalReports = reportCounts.reduce((sum, count) => sum + count, 0);

    const spanOfControl = {
      average: managerCount > 0 ? round1(totalReports / managerCount) : 0,
      max: reportCounts.reduce((max, count) => (count > max ? count : max), 0),
      overloadedManagers: reportCounts.filter((count) => count > SPAN_OVERLOAD_THRESHOLD).length,
      topManagers: managerRows.slice(0, TOP_MANAGER_LIMIT).map((row: any) => ({
        _id: row._id,
        firstName: row.firstName ?? null,
        lastName: row.lastName ?? null,
        position: row.position ?? null,
        department: row.department ?? null,
        directReports: row.directReports
      }))
    };

    const averageYears = tenureFacets?.[0]?.average?.[0]?.averageYears;
    const bucketCounts = new Map<string, number>(
      (tenureFacets?.[0]?.distribution || []).map((row: any): [string, number] => [row._id, row.count])
    );

    const tenure = {
      averageYears: typeof averageYears === 'number' ? round1(averageYears) : 0,
      distribution: TENURE_BUCKETS.map((bucket) => ({ bucket, count: bucketCounts.get(bucket) || 0 }))
    };

    const attritionByDepartment = departmentRows
      .map((row: any) => ({
        department: row._id as string,
        separated: row.separated as number,
        total: row.total as number,
        rate: percentage(row.separated, row.total)
      }))
      .sort((a, b) => b.rate - a.rate);

    const headedDepartments = new Set(headedRows.map((row: any) => row._id as string));
    const headlessDepartmentNames: string[] = departmentRows
      .filter((row: any) => row.active > 0 && !headedDepartments.has(row._id))
      .map((row: any) => row._id as string)
      .sort();

    res.json({
      success: true,
      data: {
        managerCount,
        individualContributorCount,
        spanOfControl,
        tenure,
        attritionByDepartment,
        headlessDepartments: headlessDepartmentNames.length,
        headlessDepartmentNames
      }
    });
  } catch (error: any) {
    logger.error(`Get org analytics error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Failed to load organisation analytics' });
  }
};

// Flat node list for the org chart; the client builds the tree from `managerId`.
//
// The rules themselves — recorded lines first, team membership filling the gaps,
// cycles cut rather than left to swallow people — live in constants/orgChart.ts
// so they can be exercised without a database. This is the query around them.
export const getChart = async (req: Request, res: Response) => {
  try {
    // Fetch one extra row so truncation can be detected without a second count query.
    const rows = await TeamMember.find({ status: 'active' })
      .select('firstName lastName teamMemberId position department avatarUrl manager')
      .sort({ hireDate: 1 })
      .limit(MAX_CHART_NODES + 1)
      .lean<ChartTeamMemberRow[]>();

    const truncated = rows.length > MAX_CHART_NODES;
    const visible = truncated ? rows.slice(0, MAX_CHART_NODES) : rows;

    const teams = await Team.find({ isActive: { $ne: false } })
      .select('manager members')
      .lean();

    const members = visible.map(row => ({
      id: String(row._id),
      managerId: row.manager ? String(row.manager) : null,
    }));

    const lines = applyReportingLines(
      members,
      resolveReportingLines(
        members,
        teams.map(team => ({
          managerId: team.manager ? String(team.manager) : null,
          memberIds: (team.members ?? []).map(String),
        })),
      ),
    );

    const nodes = visible.map((row) => {
      const line = lines.get(String(row._id)) ?? { managerId: null, via: null };
      return {
        _id: row._id,
        firstName: row.firstName ?? null,
        lastName: row.lastName ?? null,
        teamMemberId: row.teamMemberId ?? null,
        position: row.position ?? null,
        department: row.department ?? null,
        avatarUrl: row.avatarUrl ?? null,
        managerId: line.managerId,
        // Lets the chart mark a line taken from team membership, so an inferred
        // edge is never read as a stated one.
        via: line.via,
      };
    });

    const roots = nodes
      .filter((node) => node.managerId === null)
      .map((node) => String(node._id));

    const data: Record<string, unknown> = {
      nodes,
      roots,
      hierarchyKnown: hasKnownHierarchy(nodes.length, roots.length),
    };
    if (truncated) {
      data.truncated = true;
    }

    res.json({ success: true, data });
  } catch (error: any) {
    logger.error(`Get org chart error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Failed to load organisation chart' });
  }
};
