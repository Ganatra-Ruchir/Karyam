import * as cron from 'node-cron';
import { resolveOrgTimeZone } from '../models/AdminSettings';
import { DEFAULT_ORG_TIME_ZONE } from '../constants/workingHours';
import { runOverloadAlerts } from '../services/allocationService';
import { logger } from '../utils/logger';

/**
 * Work-module jobs.
 *
 * Allocation overload alert: once a day at 09:00 organisation time, so people
 * hear about it at the start of a working day rather than at midnight. The
 * AllocationAlert unique index keeps it to one alert per member per day even
 * if several instances run this schedule or the process restarts mid-run.
 */
export function startWorkJobs(): void {
  void resolveOrgTimeZone()
    .catch(() => DEFAULT_ORG_TIME_ZONE)
    .then((timezone) => {
      cron.schedule(
        '0 9 * * *',
        async () => {
          try {
            await runOverloadAlerts();
          } catch (error) {
            logger.error(`[Allocations] Overload alert run failed: ${(error as Error)?.message}`);
          }
        },
        { timezone },
      );
      logger.info(`[Allocations] Daily overload alert scheduled for 09:00 ${timezone}`);
    });
}
