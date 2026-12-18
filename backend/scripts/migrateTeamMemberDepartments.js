// One-shot migration: link team members to their Department by id.
//
// Team members used to carry their department as a name only. They now also
// carry `departmentId`; this script fills it in for every record that has a
// department name and no id, by matching the name (any letter case) to an
// ACTIVE Department. Names that match no active department — or more than one —
// are listed and left alone; create or rename the department, then re-run.
//
// It also reports active departments whose names differ only in letter case:
// those block the case-insensitive unique index on Department.name and must be
// merged (delete one with "reassign to" the other) before that index can build.
//
// Usage:
//   node scripts/migrateTeamMemberDepartments.js            # dry run: report only
//   node scripts/migrateTeamMemberDepartments.js --apply    # write the links
//
// With NODE_ENV=production it also requires --i-know. Idempotent — records that
// already carry a departmentId are never touched.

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

const key = (name) => String(name || '').trim().toLowerCase();

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  // Mongoose derives the collection names as lowercase-pluralised.
  const teamMembers = db.collection('teammembers');
  const departments = db.collection('departments');

  const allDepartments = await departments.find({}, { projection: { name: 1, isActive: 1 } }).toArray();

  const byKey = new Map();
  for (const dept of allDepartments) {
    const k = key(dept.name);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(dept);
  }

  const caseClashes = [...byKey.values()].filter((list) => list.length > 1);
  if (caseClashes.length > 0) {
    console.warn('Departments whose names differ only in letter case (merge these before the unique name index can build):');
    for (const list of caseClashes) {
      console.warn(`  - ${list.map((d) => `"${d.name}" (${d._id}${d.isActive ? '' : ', inactive'})`).join(', ')}`);
    }
  }

  const cursor = teamMembers.find(
    {
      department: { $type: 'string', $ne: '' },
      $or: [{ departmentId: { $exists: false } }, { departmentId: null }],
    },
    { projection: { department: 1 } },
  );

  let scanned = 0;
  let linked = 0;
  const unmatched = new Map();
  const ambiguous = new Map();

  while (await cursor.hasNext()) {
    const doc = await cursor.next();
    scanned += 1;
    const candidates = (byKey.get(key(doc.department)) || []).filter((d) => d.isActive !== false);

    if (candidates.length === 0) {
      unmatched.set(doc.department, (unmatched.get(doc.department) || 0) + 1);
      continue;
    }
    if (candidates.length > 1) {
      ambiguous.set(doc.department, (ambiguous.get(doc.department) || 0) + 1);
      continue;
    }

    const target = candidates[0];
    if (APPLY) {
      const result = await teamMembers.updateOne(
        { _id: doc._id, $or: [{ departmentId: { $exists: false } }, { departmentId: null }] },
        { $set: { departmentId: target._id, department: target.name } },
      );
      linked += result.modifiedCount;
    } else {
      linked += 1;
    }
  }

  console.log(`${APPLY ? 'Linked' : 'Would link'} ${linked} of ${scanned} team member(s) without a department id.`);
  if (unmatched.size > 0) {
    console.log('Department names with no active department (create or rename one, then re-run):');
    for (const [name, count] of unmatched) console.log(`  - "${name}": ${count} team member(s)`);
  }
  if (ambiguous.size > 0) {
    console.log('Department names matching more than one active department (merge them, then re-run):');
    for (const [name, count] of ambiguous) console.log(`  - "${name}": ${count} team member(s)`);
  }
  if (!APPLY) console.log('Dry run — nothing was written. Re-run with --apply to write the links.');

  await mongoose.disconnect();
}

run().catch(async (error) => {
  console.error('Migration failed:', error);
  try {
    await mongoose.disconnect();
  } catch {
    // already disconnected
  }
  process.exit(1);
});
