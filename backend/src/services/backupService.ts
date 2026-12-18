/**
 * Logical database backups.
 *
 * A backup is one gzipped file in the `backups` GridFS bucket holding
 * newline-delimited canonical Extended JSON:
 *
 *   {"format":"karyam-backup","version":1,"createdAt":{"$date":...},"collections":[...]}
 *   {"c":"<collection>","i":[<index specs>]}      one per collection, before its documents
 *   {"c":"<collection>","d":<document>}           one per document
 *
 * Canonical EJSON keeps ObjectIds, Dates, Decimal128 and binary exact, so a
 * restore (backend/scripts/restoreBackup.js — script only, never an API) puts
 * back identical documents.
 *
 * The bucket lives in the application database. That protects against bad
 * writes and deletions, not against losing the cluster: download copies to keep
 * elsewhere.
 */
import mongoose from 'mongoose';
import zlib from 'zlib';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import AdminSettings from '../models/AdminSettings';
import { logger } from '../utils/logger';

export const BACKUP_BUCKET = 'backups';
export const BACKUP_FORMAT = 'karyam-backup';
export const BACKUP_FORMAT_VERSION = 1;

export const BACKUP_FREQUENCIES = ['daily', 'weekly', 'monthly'] as const;
export type BackupFrequency = (typeof BACKUP_FREQUENCIES)[number];

export const BACKUP_RETENTION_PERIODS = ['7d', '14d', '30d', '90d', '365d'] as const;
export type BackupRetentionPeriod = (typeof BACKUP_RETENTION_PERIODS)[number];

export type BackupTrigger = 'manual' | 'scheduled';

/**
 * Never exported. `sessions` holds live bearer tokens — a downloaded backup
 * must not be a way to sign in as anyone, root included. The bucket's own
 * collections would make every backup contain all earlier ones.
 */
const EXCLUDED_COLLECTIONS = new Set<string>([
  'sessions',
  `${BACKUP_BUCKET}.files`,
  `${BACKUP_BUCKET}.chunks`,
]);

/** A run that has held the lock this long is assumed dead (process restart mid-backup). */
const STALE_LOCK_MS = 2 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const FREQUENCY_MS: Record<BackupFrequency, number> = {
  daily: DAY_MS,
  weekly: 7 * DAY_MS,
  monthly: 30 * DAY_MS,
};

/**
 * The scheduler ticks hourly, so "due" allows an hour of slack — otherwise a
 * backup finishing at 02:05 would not be due again until 03:00 the next day,
 * and the run time would creep forward an hour every cycle.
 */
const SCHEDULE_SLACK_MS = 60 * 60 * 1000;

export class BackupInProgressError extends Error {
  constructor() {
    super('A backup is already running');
    this.name = 'BackupInProgressError';
  }
}

export interface BackupActor {
  userId?: string | null;
  name?: string | null;
}

export interface BackupSummary {
  id: string;
  filename: string;
  sizeBytes: number;
  createdAt: Date;
  trigger: BackupTrigger | 'unknown';
  triggeredByName: string | null;
  collectionCount: number;
  documentCount: number | null;
}

export interface BackupStatus {
  running: boolean;
  runningSince: Date | null;
  lastSuccessAt: Date | null;
  lastStatus: 'success' | 'failed' | null;
  lastError: string | null;
  lastAttemptAt: Date | null;
}

const database = () => {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database is not connected');
  return db;
};

// `as any`: mongoose types `connection.db` loosely; GridFSBucket comes from the
// driver mongoose bundles, so the two always match at runtime.
const backupBucket = () =>
  new mongoose.mongo.GridFSBucket(database() as any, { bucketName: BACKUP_BUCKET });

const EJSON = mongoose.mongo.BSON.EJSON;

export const normalizeFrequency = (value: unknown): BackupFrequency =>
  (BACKUP_FREQUENCIES as readonly string[]).includes(String(value)) ? (value as BackupFrequency) : 'daily';

/** Accepts the allowlisted forms and older stored values such as "30". */
export const retentionDays = (value: unknown): number => {
  const match = String(value ?? '').trim().match(/^(\d{1,4})d?$/);
  const days = match ? parseInt(match[1], 10) : 30;
  return Math.min(3650, Math.max(1, days));
};

const ensureSettingsDocument = async (): Promise<void> => {
  const existing = await AdminSettings.exists({});
  if (!existing) await AdminSettings.create({});
};

/** Take the lock atomically; refuses while another run holds a fresh one. */
const acquireLock = async (): Promise<Date> => {
  await ensureSettingsDocument();
  const now = new Date();
  const staleBefore = new Date(now.getTime() - STALE_LOCK_MS);
  const locked = await AdminSettings.findOneAndUpdate(
    {
      $or: [
        { 'backup.runningSince': null },
        { 'backup.runningSince': { $lt: staleBefore } },
      ],
    },
    { $set: { 'backup.runningSince': now, 'backup.lastBackupAttemptAt': now } },
    { new: true },
  ).select('_id').lean();
  if (!locked) throw new BackupInProgressError();
  return now;
};

const listCollectionNames = async (): Promise<string[]> => {
  const infos = (await database().listCollections({}, { nameOnly: true }).toArray()) as Array<{
    name: string;
    type?: string;
  }>;
  return infos
    .filter((c) => c.type !== 'view')
    .map((c) => c.name)
    .filter((name) => !name.startsWith('system.') && !EXCLUDED_COLLECTIONS.has(name))
    .sort();
};

async function* backupLines(collections: string[], counts: Record<string, number>, createdAt: Date) {
  yield `${EJSON.stringify(
    { format: BACKUP_FORMAT, version: BACKUP_FORMAT_VERSION, createdAt, collections },
    { relaxed: false },
  )}\n`;
  const db = database();
  for (const name of collections) {
    const collection = db.collection(name);
    const indexes = await collection.indexes().catch(() => []);
    yield `${EJSON.stringify({ c: name, i: indexes }, { relaxed: false })}\n`;
    let count = 0;
    const cursor = collection.find({}, { batchSize: 500 });
    try {
      for await (const doc of cursor) {
        count += 1;
        yield `${EJSON.stringify({ c: name, d: doc }, { relaxed: false })}\n`;
      }
    } finally {
      await cursor.close().catch(() => undefined);
    }
    counts[name] = count;
  }
}

const runLocked = async (trigger: BackupTrigger, actor: BackupActor, startedAt: Date): Promise<BackupSummary> => {
  const collections = await listCollectionNames();
  const counts: Record<string, number> = {};
  const filename = `karyam-backup-${startedAt.toISOString().replace(/[:.]/g, '-')}.ndjson.gz`;

  const upload = backupBucket().openUploadStream(filename, {
    contentType: 'application/gzip',
    metadata: {
      format: BACKUP_FORMAT,
      version: BACKUP_FORMAT_VERSION,
      trigger,
      triggeredBy: actor.userId ?? null,
      triggeredByName: actor.name ?? null,
      collections,
    },
  });

  try {
    await pipeline(Readable.from(backupLines(collections, counts, startedAt)), zlib.createGzip({ level: 6 }), upload);
  } catch (error) {
    // Drops the chunks already written so a half-file never looks like a backup.
    await upload.abort().catch(() => undefined);
    throw error;
  }

  const documentCount = Object.values(counts).reduce((sum, n) => sum + n, 0);
  await database()
    .collection(`${BACKUP_BUCKET}.files`)
    .updateOne({ _id: upload.id }, { $set: { 'metadata.counts': counts, 'metadata.documentCount': documentCount } });

  const finishedAt = new Date();
  await AdminSettings.updateOne(
    {},
    {
      $set: {
        'backup.lastBackupDate': finishedAt,
        'backup.lastBackupStatus': 'success',
        'backup.lastBackupError': null,
        'backup.lastBackupFileId': upload.id,
        'backup.runningSince': null,
      },
    },
  );

  logger.info(`Backup ${filename} written: ${collections.length} collections, ${documentCount} documents (${trigger})`);

  return {
    id: String(upload.id),
    filename,
    sizeBytes: upload.length ?? 0,
    createdAt: finishedAt,
    trigger,
    triggeredByName: actor.name ?? null,
    collectionCount: collections.length,
    documentCount,
  };
};

const recordFailure = async (error: unknown): Promise<void> => {
  const message = (error as Error)?.message || 'Unknown error';
  logger.error('Backup failed', { error: message });
  await AdminSettings.updateOne(
    {},
    {
      $set: {
        'backup.lastBackupStatus': 'failed',
        'backup.lastBackupError': message.slice(0, 500),
        'backup.runningSince': null,
      },
    },
  ).catch((e) => logger.error('Could not record backup failure', { error: (e as Error)?.message }));
};

/** Run a backup to completion. Throws BackupInProgressError if one is running. */
export async function runBackup(trigger: BackupTrigger, actor: BackupActor = {}): Promise<BackupSummary> {
  const startedAt = await acquireLock();
  try {
    return await runLocked(trigger, actor, startedAt);
  } catch (error) {
    await recordFailure(error);
    throw error;
  }
}

/**
 * Take the lock now and finish in the background, so an HTTP request is not
 * held open for the length of the export. The caller polls getBackupStatus.
 */
export async function startBackup(trigger: BackupTrigger, actor: BackupActor = {}): Promise<{ startedAt: Date }> {
  const startedAt = await acquireLock();
  runLocked(trigger, actor, startedAt).catch((error) => recordFailure(error));
  return { startedAt };
}

interface StoredBackupFile {
  _id: unknown;
  filename: string;
  length?: number;
  uploadDate: Date;
  metadata?: Record<string, unknown>;
}

const toSummary = (file: StoredBackupFile): BackupSummary => {
  const meta = (file.metadata ?? {}) as Record<string, any>;
  return {
    id: String(file._id),
    filename: file.filename,
    sizeBytes: file.length ?? 0,
    createdAt: file.uploadDate,
    trigger: meta.trigger === 'manual' || meta.trigger === 'scheduled' ? meta.trigger : 'unknown',
    triggeredByName: typeof meta.triggeredByName === 'string' ? meta.triggeredByName : null,
    collectionCount: Array.isArray(meta.collections) ? meta.collections.length : 0,
    documentCount: typeof meta.documentCount === 'number' ? meta.documentCount : null,
  };
};

export async function listBackups(limit = 100): Promise<BackupSummary[]> {
  const files = await backupBucket()
    .find({}, { sort: { uploadDate: -1 }, limit: Math.min(500, Math.max(1, limit)) })
    .toArray();
  return files.map((f) => toSummary(f as unknown as StoredBackupFile));
}

/** Newest completed backup's time — the bucket is the source of truth, not the settings field. */
const newestBackupAt = async (): Promise<Date | null> => {
  const [newest] = await backupBucket().find({}, { sort: { uploadDate: -1 }, limit: 1 }).toArray();
  return newest?.uploadDate ?? null;
};

export async function getBackupStatus(): Promise<BackupStatus> {
  const settings = await AdminSettings.findOne().select('backup').lean();
  const b = (settings?.backup ?? {}) as Partial<NonNullable<typeof settings>['backup']>;
  const runningSince = b.runningSince ?? null;
  const running = !!runningSince && Date.now() - new Date(runningSince).getTime() < STALE_LOCK_MS;
  return {
    running,
    runningSince: running ? runningSince : null,
    lastSuccessAt: await newestBackupAt(),
    lastStatus: b.lastBackupStatus ?? null,
    lastError: b.lastBackupError ?? null,
    lastAttemptAt: b.lastBackupAttemptAt ?? null,
  };
}

export async function findBackup(id: string): Promise<BackupSummary | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  const [file] = await backupBucket()
    .find({ _id: new mongoose.Types.ObjectId(id) }, { limit: 1 })
    .toArray();
  return file ? toSummary(file as unknown as StoredBackupFile) : null;
}

export function openBackupDownloadStream(id: string) {
  return backupBucket().openDownloadStream(new mongoose.Types.ObjectId(id));
}

/**
 * Delete backups older than the retention period. The newest backup is always
 * kept, so retention can never leave the organisation with none.
 */
export async function pruneBackups(retention: unknown): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays(retention) * DAY_MS);
  const bucket = backupBucket();
  const [newest] = await bucket.find({}, { sort: { uploadDate: -1 }, limit: 1 }).toArray();
  if (!newest) return 0;
  const expired = await bucket.find({ uploadDate: { $lt: cutoff }, _id: { $ne: newest._id } }).toArray();
  let removed = 0;
  for (const file of expired) {
    try {
      await bucket.delete(file._id);
      removed += 1;
    } catch (error) {
      logger.warn(`Could not delete expired backup ${file.filename}`, { error: (error as Error)?.message });
    }
  }
  if (removed > 0) logger.info(`Backup retention: removed ${removed} backup(s) older than ${cutoff.toISOString()}`);
  return removed;
}

/** One scheduler tick: back up if due, then apply retention. */
export async function runScheduledBackupIfDue(now = new Date()): Promise<void> {
  const settings = await AdminSettings.findOne().select('backup').lean();
  const b = (settings?.backup ?? {}) as Partial<NonNullable<typeof settings>['backup']>;

  if (b.autoBackup === true) {
    const last = await newestBackupAt();
    const interval = FREQUENCY_MS[normalizeFrequency(b.backupFrequency)];
    const due = !last || now.getTime() - new Date(last).getTime() >= interval - SCHEDULE_SLACK_MS;
    if (due) {
      try {
        await runBackup('scheduled', { name: 'Scheduled' });
      } catch (error) {
        if (!(error instanceof BackupInProgressError)) {
          logger.error('Scheduled backup failed', { error: (error as Error)?.message });
        }
      }
    }
  }

  await pruneBackups(b.retentionPeriod);
}
