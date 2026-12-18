import mongoose, { Document, Schema } from 'mongoose';
import { DEFAULT_ORG_TIME_ZONE } from '../constants/workingHours';
import { logger } from '../utils/logger';

export interface IAdminSettings extends Document {
  general: {
    companyName: string;
    supportEmail: string;
    timezone: string;
  };
  /** Read through services/securitySettings.ts, which validates and normalises it. */
  security: {
    requireMfa: boolean;
    passwordComplexity: string;
    /** Idle minutes (legacy values such as "24h" are still understood). */
    sessionTimeout: string;
    maxLoginAttempts: string;
    allowPasswordReset: boolean;
  };
  backup: {
    autoBackup: boolean;
    backupFrequency: string;
    retentionPeriod: string;
    /** Completion time of the last successful backup. Written only by backupService. */
    lastBackupDate?: Date | null;
    lastBackupStatus?: 'success' | 'failed' | null;
    lastBackupError?: string | null;
    lastBackupAttemptAt?: Date | null;
    lastBackupFileId?: mongoose.Types.ObjectId | null;
    /** Set while a backup runs; doubles as the cross-request lock. */
    runningSince?: Date | null;
  };
  attendance: {
    checkInOpensAt: string;
    checkInClosesAt: string;
    minWorkHours: number;
    maxWorkHours: number;
    earlyCheckInRequiresReview: boolean;
    lateCheckInRequiresReview: boolean;
    reviewDayTypeOptions: string[];
  };
}

const AdminSettingsSchema = new Schema<IAdminSettings>({
  // Date format, currency and language used to live here but nothing applied
  // them: money is always INR and dates en-IN. The notification toggles went for
  // the same reason. Old documents may still carry those keys; they are ignored.
  general: {
    // Named in account emails (password reset, sign-in codes).
    companyName: { type: String, default: '', trim: true, maxlength: 100 },
    supportEmail: { type: String, default: '', trim: true, lowercase: true, maxlength: 254 },
    timezone: { type: String, default: 'UTC' }
  },
  security: {
    requireMfa: { type: Boolean, default: false },
    passwordComplexity: { type: String, default: 'medium' },
    sessionTimeout: { type: String, default: '1440' },
    maxLoginAttempts: { type: String, default: '5' },
    allowPasswordReset: { type: Boolean, default: true }
  },
  backup: {
    // Off until an administrator turns it on: backups live in this database's
    // GridFS, so every retained copy costs storage on the same cluster.
    autoBackup: { type: Boolean, default: false },
    backupFrequency: { type: String, default: 'daily' },
    retentionPeriod: { type: String, default: '30d' },
    // No default — a date here must only ever mean a backup that really completed.
    lastBackupDate: { type: Date, default: null },
    lastBackupStatus: { type: String, enum: ['success', 'failed', null], default: null },
    lastBackupError: { type: String, default: null },
    lastBackupAttemptAt: { type: Date, default: null },
    lastBackupFileId: { type: Schema.Types.ObjectId, default: null },
    runningSince: { type: Date, default: null }
  },
  attendance: {
    // The full-day start window. These read 08:00-09:30 while the rules applied
    // 10:00-10:30, so a freshly seeded tenant was configured against a policy
    // nobody was held to.
    checkInOpensAt: { type: String, default: '10:00' },
    checkInClosesAt: { type: String, default: '10:30' },
    minWorkHours: { type: Number, default: 8 },
    maxWorkHours: { type: Number, default: 12 },
    // Arriving early is a good sign, not something to hold a day's attendance
    // over — it is approved on the spot, with a reason still asked for.
    earlyCheckInRequiresReview: { type: Boolean, default: false },
    lateCheckInRequiresReview: { type: Boolean, default: true },
    reviewDayTypeOptions: { type: [String], default: () => ['full_day', 'half_day', 'absent'] }
  }
}, {
  timestamps: true
});

const AdminSettings = mongoose.model<IAdminSettings>('AdminSettings', AdminSettingsSchema);

/* ------------------------------------------------------------------ *
 * Organisation time zone
 * ------------------------------------------------------------------ */

let cachedTimeZone: { value: string; readAt: number } | null = null;

/** How long a resolved zone is reused before settings are read again. */
const TIME_ZONE_CACHE_MS = 60_000;

const isUsableTimeZone = (candidate: string | undefined): candidate is string => {
  if (!candidate?.trim()) return false;
  try {
    // Throws RangeError on an unknown zone, which is the only reliable check.
    new Intl.DateTimeFormat('en-GB', { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
};

/**
 * The zone the organisation's working day is measured in.
 *
 * Read from settings rather than from the server's own clock, because the two
 * are routinely different: a UTC-hosted deployment serving an India-based team
 * would otherwise judge a 10:15 arrival as 04:45. The schema default is 'UTC',
 * which is nobody's working day, so it is treated as "unset" and falls through
 * to DEFAULT_ORG_TIME_ZONE — set `general.timezone` explicitly to override.
 *
 * Cached briefly: this is read on every check-in and check-out, and the answer
 * changes about once in the life of a deployment.
 */
export const resolveOrgTimeZone = async (): Promise<string> => {
  if (cachedTimeZone && Date.now() - cachedTimeZone.readAt < TIME_ZONE_CACHE_MS) {
    return cachedTimeZone.value;
  }

  let value = DEFAULT_ORG_TIME_ZONE;
  try {
    const settings = await AdminSettings.findOne().select('general.timezone').lean();
    const configured = settings?.general?.timezone?.trim();
    if (configured && configured !== 'UTC') {
      if (isUsableTimeZone(configured)) {
        value = configured;
      } else {
        logger.warn(
          `AdminSettings general.timezone="${configured}" is not a known IANA zone; using ${DEFAULT_ORG_TIME_ZONE}`
        );
      }
    }
  } catch (error) {
    // Falling back is safe and silent-free: the default is the zone the
    // organisation operates in, and the failure is recorded.
    logger.warn(`Could not read the organisation time zone: ${(error as Error)?.message}`);
  }

  cachedTimeZone = { value, readAt: Date.now() };
  return value;
};

/** Drops the cached zone. For settings updates and for tests. */
export const clearOrgTimeZoneCache = (): void => {
  cachedTimeZone = null;
};

export default AdminSettings;