/**
 * Backfill for fields that became required after records already existed.
 *
 * A `required` field is only validated when a document is written, so existing
 * rows survive the schema change and then fail the next time anyone edits them —
 * a failure that surfaces far from its cause. This fills the gaps up front.
 *
 * Values chosen to be honest rather than convenient: `other` for an unknown
 * partner category says "nobody has classified this yet", which is true, and is
 * visible in the UI as something to correct. Nothing already set is touched.
 *
 * Contacts without an email cannot be invented one, so they are reported rather
 * than filled — someone has to supply the real address.
 *
 * Usage:
 *   node scripts/backfillRequiredFields.js           # dry run
 *   node scripts/backfillRequiredFields.js --apply
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const APPLY = process.argv.includes('--apply');
const plan = (msg) => console.log(`${APPLY ? '  ✔' : '  would'} ${msg}`);

async function main() {
  if (!process.env.MONGO_URI) {
    console.error('MONGO_URI env var is required.');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  const db = mongoose.connection.db;
  console.log(`Connected to ${db.databaseName}`);
  console.log(APPLY ? '\nAPPLYING CHANGES\n' : '\nDRY RUN — nothing will be written.\n');

  // Partner.category — newly required.
  const partners = db.collection('partners');
  const missingCategory = await partners.countDocuments({
    $or: [{ category: { $exists: false } }, { category: null }, { category: '' }],
  });
  if (missingCategory > 0) {
    plan(`set partners.category = 'other' on ${missingCategory} record(s)`);
    if (APPLY) {
      await partners.updateMany(
        { $or: [{ category: { $exists: false } }, { category: null }, { category: '' }] },
        { $set: { category: 'other' } },
      );
    }
  } else {
    console.log('  – every partner already has a category');
  }

  // Contact.categories / vendorTypes — new arrays, absent on old records.
  const contacts = db.collection('contacts');
  const missingCategories = await contacts.countDocuments({ categories: { $exists: false } });
  if (missingCategories > 0) {
    plan(`set contacts.categories = [] on ${missingCategories} record(s)`);
    if (APPLY) {
      await contacts.updateMany(
        { categories: { $exists: false } },
        { $set: { categories: [], vendorTypes: [] } },
      );
    }
  } else {
    console.log('  – every contact already has a categories array');
  }

  // Contact.email — newly required, and not something a script can invent.
  const missingEmail = await contacts.countDocuments({
    $or: [{ email: { $exists: false } }, { email: null }, { email: '' }],
  });
  if (missingEmail > 0) {
    console.log(`\n  ! ${missingEmail} contact(s) have no email address.`);
    console.log('    Email is now required, so editing one of these will be refused until');
    console.log('    a real address is supplied. They are listed below; fill them in from');
    console.log('    the Contacts screen. Nothing is guessed here.');
    const sample = await contacts
      .find({ $or: [{ email: { $exists: false } }, { email: null }, { email: '' }] })
      .project({ name: 1, phone: 1 })
      .limit(20)
      .toArray();
    for (const c of sample) console.log(`      - ${c.name || '(unnamed)'}  ${c.phone || ''}`);
    if (missingEmail > sample.length) console.log(`      ... and ${missingEmail - sample.length} more`);
  } else {
    console.log('  – every contact already has an email');
  }

  await mongoose.disconnect();
  console.log(APPLY ? '\n✅ Backfill applied.' : '\n✅ Dry run complete. Re-run with --apply.');
}

main().catch(err => {
  console.error(`❌ Backfill failed: ${err.message}`);
  process.exit(1);
});
