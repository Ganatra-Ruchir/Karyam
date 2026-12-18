import * as cron from 'node-cron';
import { notifyUser } from '../services/notificationService';
import { logger } from '../utils/logger';
import BiometricMachine from '../models/BiometricMachine';
import { BiometricService } from '../services/biometricService';

/**
 * Warn assignees with unfinished work that the monthly submission window closes
 * tomorrow. No-ops on any other day.
 *
 * Warning only those with something outstanding: a notification sent to people
 * with nothing to do trains everyone to ignore the ones that matter.
 */
async function warnOfTaskSubmissionDeadline(): Promise<number> {
  const { isTaskSubmissionLocked } = await import('../middleware/taskSubmissionWindow.middleware');

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);

  // Only on the eve of the freeze: tomorrow is locked, today is not.
  if (!isTaskSubmissionLocked(tomorrow) || isTaskSubmissionLocked(new Date())) return 0;

  const Task = (await import('../models/Task')).default;

  const assignees: any[] = await Task.distinct('assignedTo', {
    status: { $ne: 'completed' },
    isArchived: { $ne: true },
  });

  let sent = 0;
  for (const userId of assignees) {
    if (!userId) continue;
    // notifyUser swallows its own failures, so one undeliverable notification
    // cannot stop the rest of the run.
    const notification = await notifyUser({
      userId,
      type: 'TASK_SUBMISSION_DEADLINE',
      title: 'Task submissions close tomorrow',
      message:
        'The monthly task submission window closes tomorrow. Submit or update your tasks before then.',
      category: 'tasks',
    });
    if (notification) sent += 1;
  }

  return sent;
}

export const initializeCronJobs = () => {
  // Allocation overload alerts run daily from jobs/workJobs.ts.

  // Hourly analytics snapshot
  cron.schedule('0 * * * *', async () => {
    logger.info('Taking hourly analytics snapshot...');
    const { AnalyticsService } = require('../services/analyticsService');
    await AnalyticsService.takeSnapshot('hourly');
  });

  // Daily analytics snapshot at midnight
  cron.schedule('0 0 * * *', async () => {
    logger.info('Taking daily analytics snapshot...');
    const { AnalyticsService } = require('../services/analyticsService');
    await AnalyticsService.takeSnapshot('daily');
  });

  // Monthly task submission deadline warning, at 09:00 the day before the
  // window closes. Runs daily and no-ops on every other day, which is simpler
  // and more robust than a cron expression trying to express "day before the
  // last day" across months of differing length.
  cron.schedule('0 9 * * *', async () => {
    try {
      const sent = await warnOfTaskSubmissionDeadline();
      if (sent > 0) logger.info(`Sent ${sent} task submission deadline warning(s)`);
    } catch (error: any) {
      logger.error('Error sending task submission deadline warnings', { error: error?.message });
    }
  });

  // Meeting reminders every minute. The controller claims each meeting before
  // sending, so a run that overlaps the next tick cannot remind twice.
  cron.schedule('* * * * *', async () => {
    try {
      const { sendDueMeetingReminders } = await import('../controllers/meetingController');
      const sent = await sendDueMeetingReminders();
      if (sent > 0) logger.info(`Sent ${sent} meeting reminder(s)`);
    } catch (error: any) {
      logger.error('Error sending meeting reminders', { error: error?.message });
    }
  });

  // Sync Biometric Machines (SDK Pull) every 15 minutes
  cron.schedule('*/15 * * * *', async () => {
    try {
      // Offline machines are included on purpose: a failed pull marks a machine
      // offline and only a successful pull marks it online again, so filtering
      // on status: 'online' left a machine unsynced for good after one blip.
      const machines = await BiometricMachine.find({
        connectionType: 'sdk',
        isActive: true,
      });
      if (machines.length === 0) {
        logger.info('Biometric machine sync: no active SDK machines, nothing to pull');
        return;
      }
      logger.info(`Starting biometric machine sync for ${machines.length} machine(s)...`);

      let synced = 0;
      for (const machine of machines) {
        try {
          const summary = await BiometricService.pullLogsFromMachine(machine._id);
          synced++;
          logger.info(`Successfully synced machine: ${machine.name}`, { summary });
        } catch (err) {
          logger.error(`Failed to sync machine ${machine.name}:`, err);
        }
      }
      logger.info(`Biometric machine sync finished: ${synced}/${machines.length} machine(s) synced`);
    } catch (error) {
      logger.error('Error in biometric sync cron job:', error);
    }
  });

  logger.info('✅ Cron jobs initialized');
};

// Leave and attendance schedules live in jobs/timeJobs.ts, on the organisation's
// clock. Kept so server.ts's existing call stays valid.
export const initializeLeaveCronJobs = () => {
  logger.info('Leave schedules are registered by jobs/timeJobs.ts');
};
