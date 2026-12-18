/**
 * Migration for the Employment -> Service and Resignation -> Separation rename.
 *
 * Same shape as the employee -> team member migration, and needed for the same
 * reason: Mongoose derives the collection from the model name, so renaming
 * `EmploymentAgreement` to `ServiceAgreement` points the app at
 * `serviceagreements` while every existing record still sits in
 * `employmentagreements`. The permission strings moved too, and those live
 * inside Role and User documents.
 *
 * Safe to re-run: each step checks whether it has already been applied, and
 * refuses rather than guesses when both the old and new form are present.
 *
 * Usage:
 *   node scripts/migrateEmploymentToService.js           # dry run
 *   node scripts/migrateEmploymentToService.js --apply
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const APPLY = process.argv.includes('--apply');

const COLLECTION_RENAMES = [
  ['employmentagreements', 'serviceagreements'],
  ['resignations', 'separations'],
];

const PERMISSION_RENAMES = {
  view_employment_agreements: 'view_service_agreements',
  manage_employment_agreements: 'manage_service_agreements',
  view_resignations: 'view_separations',
  process_resignation: 'process_separation',
};

const plan = (msg) => console.log(`${APPLY ? '  ✔' : '  would'} ${msg}`);

async function renameCollections(db) {
  console.log('\n1. Collections');
  const existing = new Set((await db.listCollections().toArray()).map(c => c.name));

  for (const [from, to] of COLLECTION_RENAMES) {
    if (!existing.has(from)) {
      console.log(`  – ${from} not present (already renamed, or never created)`);
      continue;
    }
    if (existing.has(to)) {
      const count = await db.collection(from).countDocuments();
      console.log(`  ! both ${from} (${count} docs) and ${to} exist — refusing to merge them.`);
      console.log('    Inspect both and move the documents by hand, then re-run.');
      continue;
    }
    plan(`rename ${from} -> ${to}`);
    if (APPLY) await db.collection(from).rename(to);
  }
}

async function renamePermissions(db) {
  console.log('\n2. Permission strings');
  for (const [collectionName, field] of [['roles', 'permissions'], ['users', 'customPermissions']]) {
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

  const permissions = db.collection('permissions');
  for (const [from, to] of Object.entries(PERMISSION_RENAMES)) {
    const affected = await permissions.countDocuments({ name: from });
    if (affected === 0) continue;
    if (await permissions.countDocuments({ name: to }) > 0) {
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
    console.error('MONGO_URI env var is required.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  console.log(`Connected to ${db.databaseName}`);
  console.log(APPLY ? '\nAPPLYING CHANGES' : '\nDRY RUN — nothing will be written.');

  try {
    await renameCollections(db);
    await renamePermissions(db);
  } finally {
    await mongoose.disconnect();
  }

  console.log(APPLY
    ? '\n✅ Migration applied. Restart the app so Mongoose rebuilds indexes.'
    : '\n✅ Dry run complete. Re-run with --apply to commit.');
}

main().catch(err => {
  console.error(`❌ Migration failed: ${err.message}`);
  process.exit(1);
});
