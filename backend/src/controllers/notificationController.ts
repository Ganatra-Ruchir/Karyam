import { Request, Response } from 'express';
import mongoose from 'mongoose';
import Notification from '../models/Notification';
import { logger } from '../utils/logger';

const MAX_PAGE_SIZE = 100;

/**
 * The caller's notifications, newest first, a page at a time.
 *
 * `before` is the `_id` of the last notification already shown; the next page
 * starts strictly after it in (createdAt, _id) order, so rows created while the
 * reader scrolls never shift or repeat a page. `nextCursor` is null on the last
 * page.
 */
export const getNotifications = async (req: Request, res: Response) => {
  try {
    const { limit = 20, unreadOnly = false, before } = req.query;
    const userId = (req as any).user._id;

    const filter: any = { userId };
    if (unreadOnly === 'true') {
      filter.isRead = false;
    }

    const parsedLimit = Number.parseInt(limit as string, 10);
    const pageSize = Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(parsedLimit, MAX_PAGE_SIZE)
      : 20;

    if (before !== undefined && before !== '') {
      if (typeof before !== 'string' || !mongoose.isValidObjectId(before)) {
        return res.status(400).json({ success: false, error: 'Invalid cursor' });
      }
      const anchor = await Notification.findOne({ _id: before, userId }).select('createdAt').lean();
      if (!anchor) return res.status(400).json({ success: false, error: 'Invalid cursor' });
      filter.$or = [
        { createdAt: { $lt: anchor.createdAt } },
        { createdAt: anchor.createdAt, _id: { $lt: anchor._id } },
      ];
    }

    const rows = await Notification.find(filter)
      .populate('productId', 'name sku stockQuantity')
      .sort({ createdAt: -1, _id: -1 })
      .limit(pageSize + 1);

    const hasMore = rows.length > pageSize;
    const notifications = hasMore ? rows.slice(0, pageSize) : rows;
    const unreadCount = await Notification.countDocuments({ userId, isRead: false });

    res.status(200).json({
      success: true,
      count: notifications.length,
      unreadCount,
      hasMore,
      nextCursor: hasMore ? String(notifications[notifications.length - 1]._id) : null,
      data: notifications
    });
  } catch (error) {
    logger.error(`Error fetching notifications: ${error}`);
    res.status(500).json({ success: false, error: 'Failed to fetch notifications' });
  }
};

/** Just the badge number, for polling without pulling a page of rows. */
export const getUnreadCount = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;
    const unreadCount = await Notification.countDocuments({ userId, isRead: false });
    res.status(200).json({ success: true, unreadCount });
  } catch (error) {
    logger.error(`Error counting notifications: ${error}`);
    res.status(500).json({ success: false, error: 'Failed to count notifications' });
  }
};

export const markAsRead = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).user._id;

    // Scoped to the caller's own notifications. Matching on id alone let any
    // authenticated user mark someone else's notification read.
    const notification = await Notification.findOneAndUpdate(
      { _id: id, userId },
      { isRead: true },
      { new: true }
    );

    if (!notification) {
      return res.status(404).json({ success: false, error: 'Notification not found' });
    }

    res.status(200).json({ success: true, data: notification });
  } catch (error) {
    logger.error(`Error marking notification as read: ${error}`);
    res.status(500).json({ success: false, error: 'Failed to update notification' });
  }
};

export const markAllAsRead = async (req: Request, res: Response) => {
  try {
    const userId = (req as any).user._id;

    await Notification.updateMany(
      { userId, isRead: false },
      { isRead: true }
    );

    res.status(200).json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    logger.error(`Error marking all notifications as read: ${error}`);
    res.status(500).json({ success: false, error: 'Failed to update notifications' });
  }
};

export const deleteNotification = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const userId = (req as any).user._id;

    // Same scoping as markAsRead: you may only delete your own.
    const notification = await Notification.findOneAndDelete({ _id: id, userId });

    if (!notification) {
      return res.status(404).json({ success: false, error: 'Notification not found' });
    }

    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    logger.error(`Error deleting notification: ${error}`);
    res.status(500).json({ success: false, error: 'Failed to delete notification' });
  }
};
