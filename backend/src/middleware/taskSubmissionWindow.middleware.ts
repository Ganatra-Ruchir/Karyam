// backend/src/middleware/taskSubmissionWindow.middleware.ts
/**
 * Monthly task submission cutoff.
 *
 * Karyam requirement: from 12:00 AM on the last day of the month, team members may
 * no longer create tasks, edit submitted tasks, or modify task details. The
 * month's log is frozen so it can be compiled and reported on; the window
 * reopens on the 1st.
 *
 * `TASK_SUBMISSION_LOCK_DAYS` widens the freeze to the last N calendar days
 * (default 1 — the last day only). Kept in env so the business can lengthen the
 * reporting window without a redeploy.
 *
 * Only holders of `override_task_submission_deadline` (and root, via
 * `holdsAllPermissions`) may write during the freeze. The check is a permission
 * string, not a role label — `admin` carries no intrinsic power here.
 */

import { Request, Response, NextFunction } from 'express';
import { holdsAllPermissions } from '../utils/authorization';
import { logger } from '../utils/logger';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { DEFAULT_ORG_TIME_ZONE, zonedDayStartInstant, zonedParts } from '../constants/workingHours';

const DEFAULT_LOCK_DAYS = 1;

/** Trailing calendar days of each month during which submissions are frozen. */
const lockDays = (): number => {
  const raw = process.env.TASK_SUBMISSION_LOCK_DAYS;
  if (raw === undefined || raw.trim() === '') return DEFAULT_LOCK_DAYS;

  const parsed = Number(raw);
  // A malformed value must not silently disable the cutoff, nor freeze the whole
  // month. Fall back to the default and say so.
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 27) {
    logger.warn(
      `TASK_SUBMISSION_LOCK_DAYS="${raw}" is not an integer in 0..27; using ${DEFAULT_LOCK_DAYS}`,
    );
    return DEFAULT_LOCK_DAYS;
  }
  return parsed;
};

/**
 * True when `now` falls inside the frozen tail of its month.
 *
 * "The last day of the month" is the organisation's calendar day, not the
 * server's: a UTC-hosted server would otherwise open and close the window at
 * 05:30 IST. Callers that cannot await the configured zone get the default
 * organisation zone.
 */
export const isTaskSubmissionLocked = (
  now: Date = new Date(),
  timeZone: string = DEFAULT_ORG_TIME_ZONE,
): boolean => {
  const days = lockDays();
  if (days === 0) return false;
  const { year, month, day } = zonedParts(now, timeZone);
  // Day 0 of the next month is the last day of this one.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day > daysInMonth - days;
};

/** Midnight (organisation time) on the 1st of the month after `now` — when the window reopens. */
export const taskSubmissionReopensAt = (
  now: Date = new Date(),
  timeZone: string = DEFAULT_ORG_TIME_ZONE,
): Date => {
  const { year, month } = zonedParts(now, timeZone);
  // `month` is 1-12, so as a Date month index it already names the next month.
  return zonedDayStartInstant(new Date(Date.UTC(year, month, 1)), timeZone);
};

/**
 * Reject task writes made during the monthly freeze, unless the caller holds the
 * override permission.
 */
export const enforceTaskSubmissionWindow = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const now = new Date();
  const timeZone = await resolveOrgTimeZone().catch(() => DEFAULT_ORG_TIME_ZONE);
  if (!isTaskSubmissionLocked(now, timeZone)) return next();

  if (holdsAllPermissions(req.user, ['override_task_submission_deadline'])) {
    return next();
  }

  const reopensAt = taskSubmissionReopensAt(now, timeZone);
  return res.status(403).json({
    success: false,
    message:
      'The monthly task submission window has closed. Tasks cannot be created or ' +
      'edited until the next month begins.',
    reopensAt: reopensAt.toISOString(),
  });
};
