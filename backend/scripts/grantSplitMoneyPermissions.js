// One-shot migration: keep existing roles working after the settlement and
// expense permissions were split.
//
// Approving a full and final settlement used to need process_settlement; it now
// needs approve_settlement. Raising an expense used to need view_expenses,
// approve_expense or view_project_finance; it now needs create_expense. Paying
// an approved expense used to need approve_expense; it now needs
// process_expense. Without this script, every existing role silently loses
// those abilities on deploy.
//
// For each role (and each user's custom permissions) it adds the new
// permission wherever the old one was held, so nobody gains or loses anything.
// Remove the grants afterwards in Access Control where you want the duties
// held by different roles.
//
// Usage:
//   node scripts/grantSplitMoneyPermissions.js            # dry run: report only
//   node scripts/grantSplitMoneyPermissions.js --apply    # write the grants
//
// With NODE_ENV=production it also requires --i-know. Idempotent.

const mongoose = require('mongoose');
require('dotenv').config();

const APPLY = process.argv.includes('--apply');

if (process.env.NODE_ENV === 'production' && !process.argv.includes('--i-know')) {
  console.error('Refusing to run with NODE_ENV=production without --i-know.');
  process.exit(1);
}
if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is not set.');
  process.exit(1);
}

// new permission → any of these old ones earns it
const GRANTS = {
  approve_settlement: ['process_settlement'],
  create_expense: ['view_expenses', 'approve_expense', 'view_project_finance'],
  process_expense: ['approve_expense'],
};

const missingGrants = (held) => {
  const set = new Set(held || []);
  return Object.entries(GRANTS)
    .filter(([next, from]) => !set.has(next) && from.some((p) => set.has(p)))
    .map(([next]) => next);
};

async function migrate(collection, field, label) {
  const anyOld = [...new Set(Object.values(GRANTS).flat())];
  const docs = await collection
    .find({ [field]: { $in: anyOld } }, { projection: { name: 1, email: 1, [field]: 1 } })
    .toArray();
  let changed = 0;
  for (const doc of docs) {
    const add = missingGrants(doc[field]);
    if (add.length === 0) continue;
    changed += 1;
    console.log(`  ${label} ${doc.name || doc.email || doc._id}: + ${add.join(', ')}`);
    if (APPLY) {
      await collection.updateOne({ _id: doc._id }, { $addToSet: { [field]: { $each: add } } });
    }
  }
  return changed;
}

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;

  console.log(APPLY ? 'Applying grants:' : 'Dry run (pass --apply to write):');
  const roles = await migrate(db.collection('roles'), 'permissions', 'role');
  const users = await migrate(db.collection('users'), 'customPermissions', 'user');
  console.log(`${roles} role(s) and ${users} user(s) ${APPLY ? 'updated' : 'would be updated'}.`);

  await mongoose.disconnect();
}

run().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
