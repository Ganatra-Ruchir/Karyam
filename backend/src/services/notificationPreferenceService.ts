import NotificationPreference, {
  NotificationCategory,
  NOTIFICATION_CATEGORIES,
} from '../models/NotificationPreference';
import { logger } from '../utils/logger';

type Channel = 'inApp' | 'email';

const toRecord = (m: Map<string, boolean> | Record<string, boolean> | undefined): Record<NotificationCategory, boolean> => {
  const out = {} as Record<NotificationCategory, boolean>;
  for (const cat of NOTIFICATION_CATEGORIES) {
    if (!m) { out[cat] = true; continue; }
    // Mongoose Map vs POJO compat.
    if (m instanceof Map) {
      out[cat] = m.has(cat) ? !!m.get(cat) : true;
    } else {
      out[cat] = cat in m ? !!(m as Record<string, boolean>)[cat] : true;
    }
  }
  return out;
};

// Default: every category is ON. We only suppress when the user has
// explicitly opted out — never silently drop notifications.
export const shouldNotify = async (
  userId: string | undefined,
  category: NotificationCategory,
  channel: Channel = 'inApp'
): Promise<boolean> => {
  if (!userId) return true;
  try {
    const pref = await NotificationPreference.findOne({ userId }).lean();
    if (!pref) return true;
    const map = channel === 'email' ? pref.email : pref.inApp;
    const rec = toRecord(map as any);
    return rec[category] !== false;
  } catch (err) {
    // Fail open — never silently drop notifications because of a pref read error.
    logger.warn(`shouldNotify lookup failed for user=${userId} cat=${category}: ${(err as Error).message}`);
    return true;
  }
};

export const getOrCreatePreferences = async (userId: string) => {
  let pref = await NotificationPreference.findOne({ userId });
  if (!pref) {
    pref = await NotificationPreference.create({ userId });
  }
  return pref;
};

export { NOTIFICATION_CATEGORIES };
export type { NotificationCategory };
