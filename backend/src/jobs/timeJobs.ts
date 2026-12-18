/**
 * Time & Attendance schedules, run on the organisation's clock (node-cron's
 * own default is the server's zone — UTC on Railway — which put the "end of
 * day" check at 05:00 IST the next morning).
 *
 * Every job here is safe to run twice: accrual and carry-forward set values
 * from their ledgers, comp-off expiry claims each credit atomically, reminders
 * record the day they were sent, and auto-close only touches still-open rows.
 */
import * as cron from 'node-cron';
import mongoose from 'mongoose';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import Attendance from '../models/Attendance';
import Notification from '../models/Notification';
import TeamMember from '../models/TeamMember';
import { zonedDayStartInstant } from '../constants/workingHours';
import { orgClock } from '../services/orgClock';
import { carryForward, processMonthlyAccrual } from '../services/leaveBalanceService';
import { CompOffReminderService } from '../services/compOffReminderService';
import { autoCloseOpenAttendance, loadAttendanceSettings } from '../services/attendanceLifecycleService';
import { notifyUser } from '../services/notificationService';
import { escapeRegex } from '../utils/textSafety';
import { logger } from '../utils/logger';

const run = (name: string, job: () => Promise<unknown>) => async () => {
  if (mongoose.connection.readyState !== 1) return;
  try {
    const result = await job();
    logger.info(`[time-jobs] ${name} done`, { result });
  } catch (error: any) {
    logger.error(`[time-jobs] ${name} failed`, { error: error?.message });
  }
};

/**
 * One alert per (manager, team member, day): missing check-out, or hours
 * outside the configured range. The previous dedupe keyed on the manager alone,
 * so the first report's alert silenced every other report's that day.
 */
export async function checkWorkHoursCompliance(): Promise<{ alerts: number }> {
  const clock = await orgClock();
  const settings = await loadAttendanceSettings();
  const dayStarted = zonedDayStartInstant(clock.today, clock.timeZone);
  const records = await Attendance.find({ date: clock.today })
    .populate('teamMember', 'firstName lastName teamMemberId manager')
    .lean<any[]>();

  let alerts = 0;
  for (const record of records) {
    const member = record.teamMember;
    if (!member?.manager) continue;
    const manager = await TeamMember.findById(member.manager).select('userId').lean<{ userId?: unknown }>();
    if (!manager?.userId) continue;

    const missing = !record.checkOut;
    const hours = record.totalHours ?? 0;
    const under = !missing && hours < settings.minWorkHours;
    const over = !missing && hours > settings.maxWorkHours;
    if (!missing && !under && !over) continue;

    const tag = `(${member.teamMemberId})`;
    const already = await Notification.exists({
      type: 'WORK_HOURS_ALERT',
      userId: manager.userId,
      createdAt: { $gte: dayStarted },
      message: { $regex: escapeRegex(tag) },
    });
    if (already) continue;

    const name = `${member.firstName} ${member.lastName} ${tag}`;
    const day = clock.today.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
    await notifyUser({
      userId: String(manager.userId),
      type: 'WORK_HOURS_ALERT',
      title: missing ? 'Team member has not checked out' : under ? 'Team member under hours' : 'Team member over hours',
      message: missing
        ? `${name} has not checked out on ${day}. Their day will be closed automatically and sent for review.`
        : `${name} worked ${hours.toFixed(2)} hours on ${day} (expected ${settings.minWorkHours}–${settings.maxWorkHours}).`,
      category: 'attendance',
    });
    alerts += 1;
  }
  return { alerts };
}

export function startTimeJobs(): void {
  resolveOrgTimeZone()
    .then(timezone => {
      const opts = { timezone };
      cron.schedule('5 0 * * *', run('comp-off expiry', () => CompOffReminderService.expireCompOffs()), opts);
      cron.schedule('0 9 * * *', run('comp-off expiry reminders', () => CompOffReminderService.sendExpiryReminders()), opts);
      // The 1st, with two days' grace for a missed run; idempotent through the accrual ledger.
      cron.schedule('10 0 1-3 * *', run('monthly accrual', async () => {
        const clock = await orgClock();
        return processMonthlyAccrual(clock.year, clock.month);
      }), opts);
      cron.schedule('20 0 1-3 1 *', run('year-end carry-forward', async () => {
        const clock = await orgClock();
        return carryForward(clock.year - 1);
      }), opts);
      cron.schedule('30 23 * * *', run('work hours compliance', checkWorkHoursCompliance), opts);
      cron.schedule('15 * * * *', run('auto-close open attendance', () => autoCloseOpenAttendance()), opts);
      logger.info(`Time & Attendance jobs scheduled in ${timezone}`);
    })
    .catch(error => logger.error('Time & Attendance jobs not scheduled', { error: error?.message }));
}
