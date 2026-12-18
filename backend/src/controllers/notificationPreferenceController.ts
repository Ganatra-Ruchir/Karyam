import { Request, Response } from 'express';
import NotificationPreference, {
  NOTIFICATION_CATEGORIES,
  NotificationCategory,
} from '../models/NotificationPreference';
import { getOrCreatePreferences } from '../services/notificationPreferenceService';
import { logger } from '../utils/logger';

const serialize = (doc: any) => {
  // Normalize Mongoose Map → plain object so the frontend gets predictable JSON.
  const m = doc.toObject({ getters: false });
  const toPlain = (v: any) => {
    if (!v) return {};
    if (v instanceof Map) return Object.fromEntries(v);
    return v;
  };
  return {
    _id: m._id,
    userId: m.userId,
    inApp: toPlain(m.inApp),
    email: toPlain(m.email),
    categories: NOTIFICATION_CATEGORIES,
    updatedAt: m.updatedAt,
  };
};

export const getMyNotificationPreferences = async (req: Request, res: Response) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }
    const pref = await getOrCreatePreferences(req.user._id.toString());
    res.json({ success: true, data: serialize(pref) });
  } catch (error: any) {
    logger.error(`getMyNotificationPreferences error: ${error.message}`);
    res.status(500).json({ success: false, message: 'Failed to load preferences' });
  }
};

export const updateMyNotificationPreferences = async (req: Request, res: Response) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({ success: false, message: 'Not authenticated' });
    }
    const { inApp, email } = req.body as {
      inApp?: Partial<Record<NotificationCategory, boolean>>;
      email?: Partial<Record<NotificationCategory, boolean>>;
    };

    if (!inApp && !email) {
      return res.status(400).json({ success: false, message: 'No preference fields provided' });
    }

    const pref = await getOrCreatePreferences(req.user._id.toString());

    const apply = (target: 'inApp' | 'email', src?: Partial<Record<NotificationCategory, boolean>>) => {
      if (!src) return;
      for (const cat of NOTIFICATION_CATEGORIES) {
        if (cat in src) (pref as any)[target].set(cat, !!src[cat]);
      }
    };

    apply('inApp', inApp);
    apply('email', email);
    await pref.save();

    res.json({ success: true, data: serialize(pref) });
  } catch (error: any) {
    logger.error(`updateMyNotificationPreferences error: ${error.message}`);
    res.status(400).json({ success: false, message: 'Failed to update preferences' });
  }
};

// For admins to inspect a user's preferences (future use).
export const _getUserNotificationPreferences = async (req: Request, res: Response) => {
  try {
    const pref = await NotificationPreference.findOne({ userId: req.params.id });
    if (!pref) {
      return res.status(404).json({ success: false, message: 'No preferences saved' });
    }
    res.json({ success: true, data: serialize(pref) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};
