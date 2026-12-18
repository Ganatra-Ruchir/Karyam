// One-off: the Meeting model replaced its global unique `googleEventId` index with a
// per-organizer compound unique index. Mongoose creates the new index on boot but never
// drops the old one, which would keep rejecting a second invitee's import of the same
// Google event. Run once after deploying:  node scripts/migrateMeetingGoogleIndex.js
require('dotenv').config();
const mongoose = require('mongoose');

(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  const col = mongoose.connection.db.collection('meetings');
  const indexes = await col.indexes().catch(() => []);
  const old = indexes.find((i) => i.name === 'googleEventId_1');
  if (old) {
    await col.dropIndex('googleEventId_1');
    console.log('Dropped legacy googleEventId_1 index');
  } else {
    console.log('No legacy googleEventId_1 index found — nothing to do');
  }
  process.exit(0);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
