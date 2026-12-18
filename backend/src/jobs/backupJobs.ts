import cron from 'node-cron';
import { runScheduledBackupIfDue } from '../services/backupService';
import { logger } from '../utils/logger';

/**
 * Hourly tick: runs a backup when one is due under AdminSettings.backup
 * (autoBackup + backupFrequency), then deletes backups past the retention
 * period. Minute 17 keeps it clear of the jobs that fire on the hour.
 */
export function startBackupJobs(): void {
  cron.schedule('17 * * * *', async () => {
    try {
      await runScheduledBackupIfDue();
    } catch (error) {
      logger.error('Backup scheduler tick failed', { error: (error as Error)?.message });
    }
  });
  logger.info('Backup scheduler started (hourly check)');
}
