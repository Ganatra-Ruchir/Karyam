/**
 * Daily people jobs: employment lifecycle, training reminders and data
 * retention. Each job is idempotent — records are claimed atomically — so an
 * overlapping run or a second instance does no harm.
 */
import * as cron from 'node-cron';
import { logger } from '../utils/logger';
import { DEFAULT_ORG_TIME_ZONE } from '../constants/workingHours';
import { runLifecycleJobs } from '../services/lifecycleService';
import { runTrainingReminders } from '../services/trainingNotificationService';
import { processDataRetentionRequests } from '../services/dataRetentionService';

async function guarded(name: string, job: () => Promise<unknown>): Promise<void> {
  try {
    const result = await job();
    logger.info(`[peopleJobs] ${name} done ${JSON.stringify(result)}`);
  } catch (error) {
    logger.error(`[peopleJobs] ${name} failed: ${(error as Error)?.message}`);
  }
}

export function startPeopleJobs(): void {
  const timezone = DEFAULT_ORG_TIME_ZONE;
  // Just after midnight: last working days that ended yesterday, effective dates that start today.
  cron.schedule('15 0 * * *', () => guarded('lifecycle', () => runLifecycleJobs()), { timezone });
  // Morning, so reminders arrive at the start of the working day.
  cron.schedule('0 8 * * *', () => guarded('training reminders', runTrainingReminders), { timezone });
  // Quiet hours for anonymisation work.
  cron.schedule('30 2 * * *', () => guarded('data retention', processDataRetentionRequests), { timezone });
}
