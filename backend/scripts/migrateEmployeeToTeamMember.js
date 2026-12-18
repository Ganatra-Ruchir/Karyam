/**
 * One-off migration for the employee -> team member rename.
 *
 * The code rename alone is not enough: Mongoose derives the collection name from
 * the model name, so `mongoose.model('TeamMember')` reads `teammembers` while all
 * existing records still live in `employees`. Field names and the permission
 * strings stored inside Role documents are in the same position — renamed in code,
 * unchanged on disk. Until this runs, the app comes up pointing at empty
 * collections and every non-root user loses their team-member permissions.
 *
 * Safe to re-run: every step checks whether it has already been applied.
 *
 * Usage:
 *   node scripts/migrateEmployeeToTeamMember.js                  # dry run, changes nothing
 *   node scripts/migrateEmployeeToTeamMember.js --apply          # perform the migration
 *
 * Stop the application before running with --apply.
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const APPLY = process.argv.includes('--apply');

/** Collections renamed because their Mongoose model name changed. */
const COLLECTION_RENAMES = [
  ['employees', 'teammembers'],
  ['employeedocuments', 'teammemberdocuments'],
];

/** Document fields renamed on every collection that carries them. */
const FIELD_RENAMES = [
  ['employee', 'teamMember'],
  ['employeeId', 'teamMemberId'],
];

/** Permission strings, as stored in Role.permissions and User.customPermissions. */
const PERMISSION_RENAMES = {
  view_employees: 'view_team_members',
  create_employee: 'create_team_member',
  update_employee: 'update_team_member',
  delete_employee: 'delete_team_member',
  view_employee_reports: 'view_team_member_reports',
  generate_employee_reports: 'generate_team_member_reports',
  export_employee_reports: 'export_team_member_reports',
  view_all_employee_tasks: 'view_all_team_member_tasks',
  view_all_employee_activities: 'view_all_team_member_activities',
  view_all_employee_attendance: 'view_all_team_member_attendance',
  view_all_employee_leaves: 'view_all_team_member_leaves',
  view_all_employee_projects: 'view_all_team_member_projects',
  view_employee_performance_metrics: 'view_team_member_performance_metrics',
};

const log = (...args) => console.log(...args);
const plan = (message) => log(`${APPLY ? '  ✔' : '  would'} ${message}`);

async function renameCollections(db) {
  log('\n1. Collections');
  const existing = new Set((await db.listCollections().toArray()).map(c => c.name));

  for (const [from, to] of COLLECTION_RENAMES) {
    if (!existing.has(from)) {
      log(`  – ${from} not present (already renamed, or never created)`);
      continue;
    }
    if (existing.has(to)) {
      const count = await db.collection(from).countDocuments();
      log(`  ! both ${from} (${count} docs) and ${to} exist — refusing to merge them automatically.`);
      log(`    Inspect both and move the documents by hand, then re-run.`);
      continue;
    }
    plan(`rename ${from} -> ${to}`);
    if (APPLY) await db.collection(from).rename(to);
  }
}

async function renameFields(db) {
  log('\n2. Document fields');
  const collections = (await db.listCollections().toArray()).map(c => c.name);

  for (const name of collections) {
    const collection = db.collection(name);
    for (const [from, to] of FIELD_RENAMES) {
      const affected = await collection.countDocuments({ [from]: { $exists: true } });
      if (affected === 0) continue;

      const clashes = await collection.countDocuments({
        [from]: { $exists: true },
        [to]: { $exists: true },
      });
      if (clashes > 0) {
        log(`  ! ${name}: ${clashes} doc(s) already carry both ${from} and ${to} — skipped.`);
        continue;
      }

      plan(`rename ${name}.${from} -> ${to} on ${affected} doc(s)`);
      if (APPLY) await collection.updateMany({ [from]: { $exists: true } }, { $rename: { [from]: to } });
    }
  }
}

/**
 * An index built on a renamed field now points at a path no document has. That is
 * not merely dead weight: `employeeId` carries a unique index, so once every
 * document reads as null on it the next insert collides with the existing nulls.
 * Mongoose rebuilds the equivalents on the new paths at startup.
 */
async function dropStaleIndexes(db) {
  log('\n3. Indexes on renamed fields');
  const collections = (await db.listCollections().toArray()).map(c => c.name);
  const renamedPaths = new Set(FIELD_RENAMES.map(([from]) => from));

  for (const name of collections) {
    const collection = db.collection(name);
    let indexes;
    try {
      indexes = await collection.indexes();
    } catch {
      continue;
    }
    for (const index of indexes) {
      if (index.name === '_id_') continue;
      const touchesRenamed = Object.keys(index.key).some(
        key => renamedPaths.has(key) || renamedPaths.has(key.split('.')[0]),
      );
      if (!touchesRenamed) continue;
      plan(`drop index ${name}.${index.name} (${Object.keys(index.key).join(', ')})`);
      if (APPLY) await collection.dropIndex(index.name);
    }
  }
}

async function renamePermissions(db) {
  log('\n4. Permission strings');
  const targets = [
    ['roles', 'permissions'],
    ['users', 'customPermissions'],
  ];

  for (const [collectionName, field] of targets) {
    const collection = db.collection(collectionName);
    for (const [from, to] of Object.entries(PERMISSION_RENAMES)) {
      const affected = await collection.countDocuments({ [field]: from });
      if (affected === 0) continue;
      plan(`${collectionName}.${field}: ${from} -> ${to} on ${affected} doc(s)`);
      if (APPLY) {
        await collection.updateMany({ [field]: from }, { $set: { [`${field}.$[element]`]: to } }, {
          arrayFilters: [{ element: from }],
        });
      }
    }
  }

  // The catalog collection itself, which the RBAC screens read to list permissions.
  const permissions = db.collection('permissions');
  for (const [from, to] of Object.entries(PERMISSION_RENAMES)) {
    const affected = await permissions.countDocuments({ name: from });
    if (affected === 0) continue;
    const alreadyThere = await permissions.countDocuments({ name: to });
    if (alreadyThere > 0) {
      plan(`permissions: drop duplicate ${from} (${to} already seeded)`);
      if (APPLY) await permissions.deleteMany({ name: from });
      continue;
    }
    plan(`permissions: ${from} -> ${to}`);
    if (APPLY) await permissions.updateMany({ name: from }, { $set: { name: to } });
  }
}

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI env var is required.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  log(`Connected to ${db.databaseName}`);
  log(APPLY ? '\nAPPLYING CHANGES' : '\nDRY RUN — nothing will be written. Re-run with --apply to commit.');

  try {
    await renameCollections(db);
    await renameFields(db);
    await dropStaleIndexes(db);
    await renamePermissions(db);
  } finally {
    await mongoose.disconnect();
  }

  log(APPLY
    ? '\n✅ Migration applied. Restart the app so Mongoose rebuilds indexes, and have users re-log in (the auth cache holds permissions for 10 minutes).'
    : '\n✅ Dry run complete. Re-run with --apply to commit these changes.');
}

main().catch(err => {
  console.error(`❌ Migration failed: ${err.message}`);
  process.exit(1);
});
