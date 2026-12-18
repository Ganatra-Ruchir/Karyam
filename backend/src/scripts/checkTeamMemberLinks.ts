/**
 * Find team member records that more than one user account points at.
 *
 * Attendance is keyed on the TeamMember, and check-in resolves that record from
 * the authenticated caller — so two people cannot normally collide. But
 * `TeamMember.userId` carries no unique constraint, so a record CAN end up
 * serving two accounts: an admin edit that reassigns a link, a migration, a
 * duplicate created by hand. When that happens the two accounts share one
 * attendance record, and the second person to check in is told the day is
 * already recorded — which reads exactly like "only one account can check in".
 *
 * This reports it. It changes nothing by default: which of two accounts should
 * keep a shared record is a question about the organisation, not about the data,
 * and guessing would silently detach somebody's history.
 *
 *   npm run check:team-member-links
 *   npm run check:team-member-links -- --enforce
 *
 * `--enforce` adds a unique index on `userId`, so once the data is clean the
 * state cannot come back. It is a separate, deliberate step rather than a
 * constraint on the model: creating an index that existing duplicates violate
 * fails, and a schema that tries it on every boot would fail on every boot. Run
 * the report first, resolve anything it finds, then enforce.
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import TeamMember from '../models/TeamMember';

dotenv.config();

const checkTeamMemberLinks = async () => {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error('MONGO_URI not found in environment variables');
  }

  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB\n');

  const { default: User } = await import('../models/User');

  // One user, many team member records. Each account then resolves to whichever
  // comes back first, which can change between requests.
  const byUser = await TeamMember.aggregate([
    { $match: { userId: { $ne: null } } },
    { $group: { _id: '$userId', records: { $push: '$_id' }, count: { $sum: 1 } } },
    { $match: { count: { $gt: 1 } } },
  ]);

  if (byUser.length === 0) {
    console.log('✓ No user account is linked to more than one team member record.');
  } else {
    console.log(`✗ ${byUser.length} user account(s) linked to several team member records:\n`);
    for (const row of byUser) {
      const user = await User.findById(row._id).select('name email').lean();
      console.log(`  user ${String(row._id)}${user ? ` (${user.email})` : ''}`);
      for (const id of row.records) {
        const tm = await TeamMember.findById(id).select('teamMemberId firstName lastName email').lean();
        console.log(`    → ${String(id)}  ${tm?.teamMemberId ?? '?'}  ${tm?.email ?? ''}`);
      }
      console.log('');
    }
  }

  // The case that produces the reported symptom: several accounts, one record.
  const linkedRecords = await TeamMember.find({ userId: { $ne: null } })
    .select('_id userId teamMemberId firstName lastName email')
    .lean();

  // A single record cannot literally hold two userId values, so the shape this
  // fault actually takes is a record linked to an account that is not the person
  // the record describes — the adoption path in teamMemberResolver keys on
  // email, so a mismatched email is the tell.
  const suspicious: string[] = [];
  for (const record of linkedRecords) {
    if (!record.email || !record.userId) continue;
    const owner = await User.findById(record.userId).select('email').lean();
    if (owner?.email && owner.email.toLowerCase() !== String(record.email).toLowerCase()) {
      suspicious.push(
        `  ${record.teamMemberId ?? String(record._id)}  record email ${record.email}  `
        + `but linked to account ${owner.email}`,
      );
    }
  }

  if (suspicious.length === 0) {
    console.log('✓ Every linked team member record carries its own account\'s email address.');
  } else {
    console.log(`\n✗ ${suspicious.length} record(s) linked to an account with a different email:\n`);
    suspicious.forEach(line => console.log(line));
    console.log('\n  These are the ones to look at first: attendance follows the record, so');
    console.log('  whoever holds the account is stamping the attendance of whoever the');
    console.log('  record describes.');
  }

  if (!process.argv.includes('--enforce')) {
    console.log('\nRun again with --enforce to add the unique constraint once this is clean.');
    return;
  }

  if (byUser.length > 0) {
    console.log('\nNot enforcing: resolve the duplicates above first, or the index cannot be built.');
    process.exitCode = 1;
    return;
  }

  // Partial, so the many records with no linked account do not all collide on
  // a missing value.
  console.log('\nCreating the unique index on userId…');
  await TeamMember.collection.createIndex(
    { userId: 1 },
    { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } },
  );
  console.log('✓ One team member record per account is now enforced by the database.');
};

checkTeamMemberLinks()
  .catch(error => {
    console.error('Failed to check team member links:', error?.message || error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
