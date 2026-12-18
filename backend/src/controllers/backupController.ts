import { Request, Response } from 'express';
import mongoose from 'mongoose';
import AdminSettings from '../models/AdminSettings';
import ActivityLog from '../models/ActivityLog';
import { logger } from '../utils/logger';
import { isRoot } from '../utils/authorization';
import {
  BACKUP_FREQUENCIES,
  BACKUP_RETENTION_PERIODS,
  BackupInProgressError,
  findBackup,
  getBackupStatus,
  listBackups,
  normalizeFrequency,
  openBackupDownloadStream,
  startBackup,
} from '../services/backupService';

// Root's own actions are never logged (system account); everyone else's
// backup actions are, because a download is a copy of every record in the system.
const audit = async (req: Request, action: 'create' | 'export', details: string): Promise<void> => {
  if (!req.user || isRoot(req.user)) return;
  try {
    await ActivityLog.create({
      user: req.user._id,
      action,
      resource: 'backup',
      status: 'success',
      details,
      ipAddress: req.ip || 'unknown',
    });
  } catch (error) {
    logger.warn('Could not record backup activity', { error: (error as Error)?.message });
  }
};

/** GET /api/admin/backups — the backups, the schedule and the state of the last run. */
export const getBackups = async (req: Request, res: Response) => {
  try {
    const [backups, status, settings] = await Promise.all([
      listBackups(),
      getBackupStatus(),
      AdminSettings.findOne().select('backup.autoBackup backup.backupFrequency backup.retentionPeriod').lean(),
    ]);
    res.json({
      success: true,
      data: {
        backups,
        status,
        settings: {
          autoBackup: settings?.backup?.autoBackup === true,
          backupFrequency: normalizeFrequency(settings?.backup?.backupFrequency),
          retentionPeriod: settings?.backup?.retentionPeriod ?? '30d',
        },
        options: {
          frequencies: BACKUP_FREQUENCIES,
          retentionPeriods: BACKUP_RETENTION_PERIODS,
        },
      },
    });
  } catch (error) {
    logger.error('List backups failed', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Could not load backups' });
  }
};

/** POST /api/admin/backups — start a manual backup; poll GET for the result. */
export const createBackup = async (req: Request, res: Response) => {
  try {
    const actorName = isRoot(req.user) ? 'Administrator' : (req.user?.name ?? null);
    const { startedAt } = await startBackup('manual', {
      userId: req.user?._id ? String(req.user._id) : null,
      name: actorName,
    });
    await audit(req, 'create', 'Started a manual backup');
    res.status(202).json({ success: true, data: { startedAt } });
  } catch (error) {
    if (error instanceof BackupInProgressError) {
      return res.status(409).json({ success: false, code: 'BACKUP_IN_PROGRESS', message: error.message });
    }
    logger.error('Start backup failed', { error: (error as Error)?.message });
    res.status(500).json({ success: false, message: 'Could not start a backup' });
  }
};

/** GET /api/admin/backups/:id/download — stream the gzipped file. */
export const downloadBackup = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ success: false, message: 'Invalid backup id' });
    }
    const backup = await findBackup(id);
    if (!backup) {
      return res.status(404).json({ success: false, message: 'Backup not found' });
    }

    await audit(req, 'export', `Downloaded backup ${backup.filename}`);

    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${backup.filename.replace(/[^\w.-]/g, '_')}"`);
    res.setHeader('Content-Length', String(backup.sizeBytes));
    res.setHeader('Cache-Control', 'no-store');

    const stream = openBackupDownloadStream(id);
    stream.on('error', (error) => {
      logger.error('Backup download stream failed', { error: error.message });
      if (!res.headersSent) {
        res.status(500).json({ success: false, message: 'Could not read the backup' });
      } else {
        res.destroy(error);
      }
    });
    stream.pipe(res);
  } catch (error) {
    logger.error('Download backup failed', { error: (error as Error)?.message });
    if (!res.headersSent) res.status(500).json({ success: false, message: 'Could not read the backup' });
  }
};
