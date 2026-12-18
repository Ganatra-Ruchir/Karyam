import { Request, Response } from 'express';
import mongoose from 'mongoose';
import ActivityLog from '../models/ActivityLog';
import User from '../models/User';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { zonedDayStart, zonedDayStartInstant, zonedDayEndInstant } from '../constants/workingHours';
import { rootActivityExclusions, rootUserIdentifiers } from '../utils/authorization';
import { searchRegex } from '../utils/textSafety';
import { logger } from '../utils/logger';

const ACTIONS = ['login', 'logout', 'create', 'update', 'delete', 'view', 'export', 'import'] as const;
const STATUSES = ['success', 'error', 'warning'] as const;

/**
 * What a browser may record about its own user. Sign-in and sign-out are
 * recorded by the server itself, so a client cannot add (or fake) them.
 */
const CLIENT_ACTIONS: ReadonlySet<string> = new Set(['create', 'update', 'delete', 'view', 'export', 'import']);
const MAX_BATCH = 20;
const MAX_DETAILS = 500;
const RESOURCE = /^[a-z][a-z0-9_-]{0,39}$/;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Root activity is never visible — to anyone, including root itself. */
const baseFilter = async (): Promise<Record<string, any>> => {
  const exclusions = rootActivityExclusions(await rootUserIdentifiers());
  return exclusions.length > 0 ? { $and: exclusions } : {};
};

/** Never hand a populated user's role (or anything else) to the client. */
const toRow = (log: any) => {
  const u = log.user && typeof log.user === 'object' && log.user.name !== undefined ? log.user : null;
  return {
    _id: String(log._id),
    timestamp: log.timestamp,
    user: u ? { _id: String(u._id), name: u.name, email: u.email } : null,
    action: log.action,
    resource: log.resource,
    status: log.status,
    origin: log.origin ?? 'server',
    details: log.details,
    ipAddress: log.ipAddress,
  };
};

const isRootRow = (log: any): boolean => {
  const role = log.user && typeof log.user === 'object' ? log.user.role : undefined;
  return role === 'root' || role === 'ROOT';
};

/**
 * Activity recorded by the browser for the signed-in user.
 *
 * The user is always the caller; the entry is marked as client-sourced; and a
 * client cannot record an error. Client "errors" are stored as warnings, so a
 * page that fails to load (or anyone with a script) cannot raise the Admin
 * Dashboard's System Alerts, which count server-side errors.
 */
export const postBatchActivities = async (req: Request, res: Response) => {
  try {
    const { logs } = req.body ?? {};
    if (!Array.isArray(logs) || logs.length === 0) {
      return res.status(400).json({ success: false, message: 'No logs provided' });
    }
    if (logs.length > MAX_BATCH) {
      return res.status(400).json({ success: false, message: `At most ${MAX_BATCH} entries per batch` });
    }

    const user = req.user as any;
    if (user?.role === 'root') {
      return res.status(201).json({ success: true, recorded: 0 });
    }
    const ipAddress = req.ip || 'unknown';

    const docs = logs
      .filter((log: any) => log && typeof log === 'object'
        && typeof log.action === 'string' && CLIENT_ACTIONS.has(log.action)
        && typeof log.resource === 'string' && RESOURCE.test(log.resource))
      .map((log: any) => ({
        user: user._id,
        action: log.action,
        resource: log.resource,
        details: (typeof log.details === 'string' && log.details.trim() ? log.details.trim() : `${log.action} ${log.resource}`).slice(0, MAX_DETAILS),
        status: log.status === 'error' || log.status === 'warning' ? 'warning' : 'success',
        origin: 'client',
        ipAddress,
        timestamp: new Date(),
      }));

    if (docs.length > 0) await ActivityLog.insertMany(docs, { ordered: false });
    res.status(201).json({ success: true, recorded: docs.length });
  } catch (error) {
    logger.error('Error saving client activities', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error saving activities' });
  }
};

export const getBatchActivities = async (req: Request, res: Response) => {
  try {
    const activities = await ActivityLog.find(await baseFilter())
      .sort({ timestamp: -1 })
      .limit(50)
      .populate('user', 'name email role')
      .lean();

    res.status(200).json({
      success: true,
      data: activities.filter(a => !isRootRow(a)).map(toRow),
    });
  } catch (error) {
    logger.error('Error fetching recent activities', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching activities' });
  }
};

/**
 * The audit trail, filtered and paginated on the server.
 *
 * Query: action, status, resource, user (id), startDate / endDate (YYYY-MM-DD,
 * organisation days, inclusive), search (details, resource, user name/email),
 * page, limit (max 100).
 */
export const getActivities = async (req: Request, res: Response) => {
  try {
    const q = req.query;
    const page = Math.max(1, parseInt(String(q.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(q.limit ?? '20'), 10) || 20));

    const filter: Record<string, any> = await baseFilter();
    const and: any[] = filter.$and ? [...filter.$and] : [];

    if (typeof q.action === 'string' && (ACTIONS as readonly string[]).includes(q.action)) and.push({ action: q.action });
    if (typeof q.status === 'string' && (STATUSES as readonly string[]).includes(q.status)) and.push({ status: q.status });
    if (typeof q.resource === 'string' && RESOURCE.test(q.resource)) and.push({ resource: q.resource });
    if (typeof q.user === 'string' && mongoose.isValidObjectId(q.user)) and.push({ user: new mongoose.Types.ObjectId(q.user) });

    const startDay = typeof q.startDate === 'string' && DAY.test(q.startDate) ? q.startDate : null;
    const endDay = typeof q.endDate === 'string' && DAY.test(q.endDate) ? q.endDate : null;
    if (startDay || endDay) {
      const timeZone = await resolveOrgTimeZone();
      const range: Record<string, Date> = {};
      if (startDay) range.$gte = zonedDayStartInstant(new Date(`${startDay}T00:00:00Z`), timeZone);
      if (endDay) range.$lte = zonedDayEndInstant(new Date(`${endDay}T00:00:00Z`), timeZone);
      and.push({ timestamp: range });
    }

    const search = searchRegex(q.search);
    if (search) {
      const matchingUsers = await User.find({ role: { $ne: 'root' }, $or: [{ name: search }, { email: search }] })
        .select('_id')
        .limit(200)
        .lean();
      and.push({
        $or: [
          { details: search },
          { resource: search },
          ...(matchingUsers.length ? [{ user: { $in: matchingUsers.map(u => u._id) } }] : []),
        ],
      });
    }

    const query = and.length ? { $and: and } : {};
    const [activities, total] = await Promise.all([
      ActivityLog.find(query)
        .sort({ timestamp: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('user', 'name email role')
        .lean(),
      ActivityLog.countDocuments(query),
    ]);

    res.status(200).json({
      success: true,
      data: activities.filter(a => !isRootRow(a)).map(toRow),
      pagination: {
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    logger.error('Error fetching activities', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching activities' });
  }
};

/**
 * Aggregate counts for the activity dashboard's stat tiles.
 *
 * The same root exclusion the listing applies is applied here: a figure that
 * counted root activity would leak its existence through the totals even
 * though no row is ever shown. `errorCount` is today's server-side errors
 * (organisation day), which is what the tile is labelled.
 */
export const getActivityStats = async (req: Request, res: Response) => {
  try {
    const match = await baseFilter();
    const timeZone = await resolveOrgTimeZone();
    const startOfToday = zonedDayStartInstant(zonedDayStart(new Date(), timeZone), timeZone);

    const [totals] = await ActivityLog.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalLogs: { $sum: 1 },
          successCount: { $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] } },
          errorCount: {
            $sum: { $cond: [{ $and: [{ $eq: ['$status', 'error'] }, { $gte: ['$timestamp', startOfToday] }] }, 1, 0] },
          },
          warningCount: { $sum: { $cond: [{ $eq: ['$status', 'warning'] }, 1, 0] } },
          users: { $addToSet: '$user' },
        },
      },
      {
        $project: {
          _id: 0,
          totalLogs: 1,
          successCount: 1,
          errorCount: 1,
          warningCount: 1,
          activeUsers: { $size: '$users' },
        },
      },
    ]);

    const stats = totals ?? {
      totalLogs: 0,
      successCount: 0,
      errorCount: 0,
      warningCount: 0,
      activeUsers: 0,
    };

    res.status(200).json({
      success: true,
      data: {
        ...stats,
        // Rounded to a whole percent because that is how it is displayed. Zero
        // logs reports 0% rather than dividing by zero.
        successRate: stats.totalLogs > 0
          ? Math.round((stats.successCount / stats.totalLogs) * 100)
          : 0,
      },
    });
  } catch (error) {
    logger.error('Error fetching activity stats', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Error fetching activity stats' });
  }
};
