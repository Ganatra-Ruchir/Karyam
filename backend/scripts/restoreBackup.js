/**
 * Restore a Karyam backup (written by src/services/backupService.ts).
 *
 * This script is the ONLY way to restore — there is deliberately no API or
 * screen for it. It overwrites data: for every collection it restores, every
 * existing document in that collection is deleted first and replaced with the
 * backup's copy. Collections not in the backup (and `sessions`, which backups
 * never contain) are left untouched.
 *
 * Source — exactly one of:
 *   --backup-id <id>   a backup stored in this database's `backups` GridFS bucket
 *   --file <path>      a downloaded .ndjson.gz file (use this if the database is gone)
 *
 * Options:
 *   --dry-run                              read and validate the backup, print what would change, write nothing
 *   --collections users,roles              restore only these collections
 *   --i-understand-this-overwrites-data    required for any run that writes
 *
 * Usage (from backend/, MONGO_URI in backend/.env or the environment):
 *   node scripts/restoreBackup.js --backup-id 665f0c... --dry-run
 *   node scripts/restoreBackup.js --backup-id 665f0c... --i-understand-this-overwrites-data
 *   node scripts/restoreBackup.js --file ./karyam-backup-2026-12-02T02-17-00-000Z.ndjson.gz --dry-run
 *
 * The whole file is parsed and validated before anything is written, so a
 * truncated or corrupt backup is refused rather than half-restored. Stop the
 * backend (or scale it to zero) while restoring so nothing writes in between.
 * Afterwards restart it, and clear Redis if REDIS_URL is set (cached sessions
 * and permissions would otherwise outlive the restore for up to ten minutes).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '../.env') });

const BACKUP_BUCKET = 'backups';
const BACKUP_FORMAT = 'karyam-backup';
const NEVER_RESTORE = new Set(['sessions', `${BACKUP_BUCKET}.files`, `${BACKUP_BUCKET}.chunks`]);
const INSERT_BATCH = 1000;
const OVERWRITE_FLAG = '--i-understand-this-overwrites-data';

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function parseArgs(argv) {
  const args = { dryRun: false, confirmed: false, backupId: null, file: null, collections: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === OVERWRITE_FLAG) args.confirmed = true;
    else if (arg === '--backup-id') args.backupId = argv[++i];
    else if (arg === '--file') args.file = argv[++i];
    else if (arg === '--collections') {
      args.collections = new Set(String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    } else fail(`Unknown argument: ${arg}`);
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (!!args.backupId === !!args.file) fail('Give exactly one source: --backup-id <id> or --file <path>.');
if (args.backupId && !/^[a-f0-9]{24}$/i.test(args.backupId)) fail('--backup-id must be a 24-character hex id.');
if (args.file && !fs.existsSync(args.file)) fail(`File not found: ${args.file}`);
if (!args.dryRun && !args.confirmed) {
  fail(`This overwrites data. Run with --dry-run first, then again with ${OVERWRITE_FLAG}.`);
}
if (!process.env.MONGO_URI) fail('MONGO_URI is required (backend/.env or the environment).');

const EJSON = mongoose.mongo.BSON.EJSON;

function openSource(db) {
  const raw = args.file
    ? fs.createReadStream(args.file)
    : new mongoose.mongo.GridFSBucket(db, { bucketName: BACKUP_BUCKET }).openDownloadStream(
        new mongoose.Types.ObjectId(args.backupId),
      );
  return raw.pipe(zlib.createGunzip());
}

/** Calls onRecord(record) for every line after the header; returns the header. */
async function readBackup(db, onRecord) {
  const lines = readline.createInterface({ input: openSource(db), crlfDelay: Infinity });
  let header = null;
  let lineNo = 0;
  for await (const line of lines) {
    lineNo += 1;
    if (!line.trim()) continue;
    let record;
    try {
      record = EJSON.parse(line, { relaxed: false });
    } catch (error) {
      throw new Error(`Line ${lineNo} is not valid Extended JSON: ${error.message}`);
    }
    if (!header) {
      if (record.format !== BACKUP_FORMAT) throw new Error('Not a Karyam backup (missing header line).');
      header = record;
      continue;
    }
    if (typeof record.c !== 'string') throw new Error(`Line ${lineNo} has no collection name.`);
    await onRecord(record);
  }
  if (!header) throw new Error('The backup is empty.');
  return header;
}

const selected = (name) => !NEVER_RESTORE.has(name) && (!args.collections || args.collections.has(name));

async function main() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  console.log(`✅ Connected to MongoDB (database "${db.databaseName}")`);

  // Pass 1: validate the entire file and count what is in it.
  const counts = new Map();
  const header = await readBackup(db, async (record) => {
    if (!counts.has(record.c)) counts.set(record.c, 0);
    if (record.d !== undefined) counts.set(record.c, counts.get(record.c) + 1);
  });

  const createdAt = header.createdAt instanceof Date ? header.createdAt.toISOString() : String(header.createdAt);
  console.log(`📦 Backup taken ${createdAt}, format v${header.version}, ${counts.size} collection(s).`);

  if (args.collections) {
    const unknown = [...args.collections].filter((c) => !counts.has(c));
    if (unknown.length) fail(`Not in this backup: ${unknown.join(', ')}`);
  }

  const plan = [...counts.entries()].filter(([name]) => selected(name));
  for (const [name, count] of plan) {
    const existing = await db.collection(name).estimatedDocumentCount().catch(() => 0);
    console.log(`   ${name}: replace ${existing} existing document(s) with ${count} from the backup`);
  }

  if (args.dryRun) {
    console.log('ℹ️  Dry run — nothing was written.');
    return;
  }

  console.log('⚠️  Writing in 5 seconds. Press Ctrl+C to abort.');
  await new Promise((resolve) => setTimeout(resolve, 5000));

  // Pass 2: write. Each selected collection is emptied the first time it is seen.
  const cleared = new Set();
  const pendingIndexes = new Map();
  let batch = [];
  let batchCollection = null;

  const flush = async () => {
    if (batch.length && batchCollection) {
      await db.collection(batchCollection).insertMany(batch, { ordered: false });
    }
    batch = [];
  };

  await readBackup(db, async (record) => {
    if (!selected(record.c)) return;
    if (!cleared.has(record.c)) {
      await flush();
      await db.collection(record.c).deleteMany({});
      cleared.add(record.c);
    }
    if (Array.isArray(record.i)) {
      pendingIndexes.set(record.c, record.i);
      return;
    }
    if (record.d === undefined) return;
    if (batchCollection !== record.c) {
      await flush();
      batchCollection = record.c;
    }
    batch.push(record.d);
    if (batch.length >= INSERT_BATCH) await flush();
  });
  await flush();

  for (const [name, indexes] of pendingIndexes) {
    for (const spec of indexes) {
      if (spec.name === '_id_') continue;
      const { key, v, ns, ...options } = spec;
      try {
        await db.collection(name).createIndex(key, options);
      } catch (error) {
        console.warn(`   ⚠️  ${name}: index ${spec.name} not recreated (${error.message})`);
      }
    }
  }

  console.log(`✅ Restored ${cleared.size} collection(s). Restart the backend and clear Redis if it is in use.`);
}

main()
  .catch((error) => {
    console.error(`❌ Restore failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
