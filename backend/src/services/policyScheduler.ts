import cron from 'node-cron';
import { checkScheduledPolicies } from '../controllers/policyController';
import { invalidateOverallAnalyticsCache } from '../controllers/policyAnalyticsController';
import { sendPolicyReminders } from './policyNotificationService';
import Policy from '../models/Policy';
import { logger } from '../utils/logger';

const CRON_OPTIONS = { timezone: process.env.ORG_TIME_ZONE?.trim() || 'Asia/Kolkata' };

const archiveExpiredPolicies = async () => {
  try {
    const result = await Policy.updateMany(
      { status: 'published', expiryDate: { $lt: new Date() } },
      { $set: { status: 'archived' } }
    );
    if (result.modifiedCount > 0) {
      invalidateOverallAnalyticsCache();
      logger.info(`[PolicyScheduler] Archived ${result.modifiedCount} expired policy/policies`);
    }
  } catch (error) {
    logger.error('[PolicyScheduler] Error archiving expired policies:', error);
  }
};

export const initializePolicyScheduler = () => {
  // Auto-publish scheduled policies — every hour
  cron.schedule('0 * * * *', async () => {
    await checkScheduledPolicies();
  }, CRON_OPTIONS);

  // Acknowledgment reminders and overdue notices — daily at 09:00 organisation time
  cron.schedule('0 9 * * *', async () => {
    try {
      await sendPolicyReminders();
    } catch (error) {
      logger.error('[PolicyScheduler] Error sending policy reminders:', error);
    }
  }, CRON_OPTIONS);

  // Auto-archive expired published policies — daily at midnight organisation time
  cron.schedule('0 0 * * *', async () => {
    await archiveExpiredPolicies();
  }, CRON_OPTIONS);
};
