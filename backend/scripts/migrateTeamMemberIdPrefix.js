// One-shot migration: rewrite legacy teamMemberId prefix EMP → TM-.
//
//   EMP0001            → TM-0001        (counter-managed sequential ID)
//   EMP-1748212345678  → TM-AUTO-…      (timestamp-style auto-create fallback)
//
// After rewriting records, reseeds the `teamMemberId` Counter to the max numeric
// value among counter-managed IDs (timestamp/AUTO IDs are excluded) so the next
// /api/team-members POST issues a contiguous TM-NNNN.
//
// Usage:
//   node scripts/migrateTeamMemberIdPrefix.js --i-understand-this-rewrites-teamMember-ids
//
// Refuses to run in production. Idempotent — safe to re-run; records already
// in TM- form are skipped.

const mongoose = require('mongoose');
require('dotenv').config();

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run in production (NODE_ENV=production).');
  process.exit(1);
}
if (!process.argv.includes('--i-understand-this-rewrites-teamMember-ids')) {
  console.error('Missing required flag --i-understand-this-rewrites-teamMember-ids');
  process.exit(1);
}
if (!process.env.MONGO_URI) {
  console.error('MONGO_URI is not set.');
  process.exit(1);
}

async function run() {
  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  // Mongoose derives the collection name as lowercase-pluralised.
  const teamMembers = db.collection('teammembers');
  const counters = db.collection('counters');

  // Phase 1: EMP\d+ (counter-managed) → TM-\d+
  const seqCursor = teamMembers.find({ teamMemberId: { $regex: /^EMP\d+$/ } }, { projection: { teamMemberId: 1 } });
  let renamedSeq = 0;
  while (await seqCursor.hasNext()) {
    const doc = await seqCursor.next();
    const digits = doc.teamMemberId.slice(3);
    const next = `TM-${digits}`;
    const clash = await teamMembers.findOne({ teamMemberId: next, _id: { $ne: doc._id } }, { projection: { _id: 1 } });
    if (clash) {
      console.warn(`Skipping ${doc.teamMemberId}: target ${next} already exists on another record.`);
      continue;
    }
    await teamMembers.updateOne({ _id: doc._id }, { $set: { teamMemberId: next } });
    renamedSeq += 1;
  }

  // Phase 2: EMP-\d+ (timestamp fallback) → TM-AUTO-\d+
  const fallbackCursor = teamMembers.find({ teamMemberId: { $regex: /^EMP-\d+$/ } }, { projection: { teamMemberId: 1 } });
  let renamedFallback = 0;
  while (await fallbackCursor.hasNext()) {
    const doc = await fallbackCursor.next();
    const digits = doc.teamMemberId.slice(4);
    const next = `TM-AUTO-${digits}`;
    const clash = await teamMembers.findOne({ teamMemberId: next, _id: { $ne: doc._id } }, { projection: { _id: 1 } });
    if (clash) {
      console.warn(`Skipping ${doc.teamMemberId}: target ${next} already exists on another record.`);
      continue;
    }
    await teamMembers.updateOne({ _id: doc._id }, { $set: { teamMemberId: next } });
    renamedFallback += 1;
  }

  // Phase 3: reseed Counter from max counter-managed TM-NNNN.
  const tmDocs = await teamMembers.find(
    { teamMemberId: { $regex: /^TM-\d+$/ } },
    { projection: { teamMemberId: 1 } },
  ).toArray();
  const maxSeq = tmDocs.reduce((max, e) => {
    const n = parseInt(e.teamMemberId.slice(3), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  await counters.updateOne(
    { _id: 'teamMemberId' },
    { $set: { seq: maxSeq } },
    { upsert: true },
  );

  console.log(`Renamed ${renamedSeq} EMPNNNN → TM-NNNN, ${renamedFallback} EMP-… → TM-AUTO-…`);
  console.log(`Counter 'teamMemberId' reseeded to ${maxSeq}. Next generated ID will be TM-${String(maxSeq + 1).padStart(4, '0')}.`);
  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
