import { Request, Response } from 'express';
import mongoose from 'mongoose';
import ActivityLog from '../models/ActivityLog';
import { rootActivityExclusions, rootUserIdentifiers } from '../utils/authorization';
import { searchRegex } from '../utils/textSafety';
import { logger } from '../utils/logger';

/**
 * Get all user activities. Root user logs are completely invisible to
 * everyone — including root itself. Access is gated by the
 * `view_user_activities` permission at the route level.
 */
export const getAllUserActivities = async (req: Request, res: Response) => {
  try {
    const { user, action, status, resource, startDate, endDate } = req.query;
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit ?? '50'), 10) || 50));
    const skip = (page - 1) * limit;

    const filter: any = {};
    if (typeof action === 'string' && action) filter.action = action;
    if (typeof status === 'string' && status) filter.status = status;
    const resourcePattern = searchRegex(resource, 40);
    if (resourcePattern) filter.resource = resourcePattern;
    const from = typeof startDate === 'string' ? new Date(startDate) : null;
    const to = typeof endDate === 'string' ? new Date(endDate) : null;
    if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
      filter.timestamp = {};
      if (from && !Number.isNaN(from.getTime())) filter.timestamp.$gte = from;
      if (to && !Number.isNaN(to.getTime())) filter.timestamp.$lte = to;
    }
    if (user !== undefined && (typeof user !== 'string' || !mongoose.isValidObjectId(user))) {
      return res.status(400).json({ success: false, message: 'Invalid user id' });
    }

    // Exclude ALL root user activities — root is never visible, to anyone.
    // Some logs store user as ObjectId, some as string name/email — handle all.
    const identifiers = await rootUserIdentifiers();
    const exclusions = rootActivityExclusions(identifiers);
    if (exclusions.length > 0) {
      filter.$and = [...(filter.$and || []), ...exclusions];
    }

    // If user filter is specified, add it separately
    if (user) {
      // Ensure the requested user is not a root user
      const isRequestedUserRoot = identifiers.ids.some(id => id.toString() === user) ||
        identifiers.names.includes(user as string) ||
        identifiers.emails.includes(user as string);
      if (isRequestedUserRoot) {
        // Return empty result — cannot view root user activities
        return res.status(200).json({
          success: true,
          data: [],
          pagination: { total: 0, page: Number(page), limit: Number(limit), pages: 0 }
        });
      }
      filter.$and = [...(filter.$and || []), { user: user }];
    }

    const [activities, total] = await Promise.all([
      ActivityLog.find(filter)
        .populate('user', 'name email role')
        .sort({ timestamp: -1 })
        .skip(skip)
        .limit(Number(limit)),
      ActivityLog.countDocuments(filter)
    ]);

    // Final safety net: after populate, filter out any root user activities that slipped through
    const rootIds = new Set(identifiers.ids.map(id => id.toString()));
    const rootNames = new Set(identifiers.names.map(n => n.toLowerCase()));
    const rootEmails = new Set(identifiers.emails.map(e => e.toLowerCase()));

    const finalActivities = activities.filter(activity => {
      const activityUser = activity.user as any;

      // If user was populated (is an object with role)
      if (activityUser && typeof activityUser === 'object' && activityUser._id) {
        if (activityUser.role === 'root' || activityUser.role === 'ROOT') return false;
        if (rootIds.has(activityUser._id.toString())) return false;
        return true;
      }

      // If user is stored as a string (name or email)
      if (typeof activityUser === 'string') {
        const lower = activityUser.toLowerCase();
        if (rootNames.has(lower) || rootEmails.has(lower)) return false;
        // Also check partial match for safety (e.g., "Root Admin")
        if (lower.includes('root')) return false;
      }

      return true;
    });

    res.status(200).json({
      success: true,
      data: finalActivities,
      pagination: {
        total,
        page: Number(page),
        limit: Number(limit),
        pages: Math.ceil(total / Number(limit))
      }
    });
  } catch (error) {
    logger.error('User activity query failed', { error: (error as Error)?.message });
    res.status(500).json({
      success: false,
      message: 'Error fetching user activities'
    });
  }
};

/**
 * Get activity statistics — root user data is excluded for everyone.
 */
export const getActivityStats = async (req: Request, res: Response) => {
  try {
    // Build match filter that excludes root users by ObjectId, name and email
    const exclusions = rootActivityExclusions(await rootUserIdentifiers());
    const baseMatch = exclusions.length > 0 ? { $and: exclusions } : {};

    const [totalActivities, actionStats, statusStats, recentUsers] = await Promise.all([
      ActivityLog.countDocuments(baseMatch),
      ActivityLog.aggregate([
        { $match: baseMatch },
        { $group: { _id: '$action', count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      ActivityLog.aggregate([
        { $match: baseMatch },
        { $group: { _id: '$status', count: { $sum: 1 } } }
      ]),
      ActivityLog.aggregate([
        { $match: baseMatch },
        { $sort: { timestamp: -1 } },
        { $limit: 100 },
        { $group: { _id: '$user', lastActivity: { $first: '$timestamp' }, activityCount: { $sum: 1 } } },
        { $sort: { lastActivity: -1 } },
        { $limit: 10 },
        { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'userInfo' } },
        { $unwind: { path: '$userInfo', preserveNullAndEmptyArrays: true } },
        { $match: { $or: [{ userInfo: null }, { 'userInfo.role': { $nin: ['root', 'ROOT'] } }] } },
        { $project: { name: '$userInfo.name', email: '$userInfo.email', lastActivity: 1, activityCount: 1 } }
      ])
    ]);

    res.status(200).json({
      success: true,
      data: {
        totalActivities,
        actionStats,
        statusStats,
        recentUsers
      }
    });
  } catch (error) {
    logger.error('User activity query failed', { error: (error as Error)?.message });
    res.status(500).json({
      success: false,
      message: 'Error fetching activity stats'
    });
  }
};
