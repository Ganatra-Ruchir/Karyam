/**
 * Seed Attendance Allowed Locations
 *
 * BEFORE RUNNING: Replace the placeholder latitude/longitude/radius values
 * below with your actual office coordinates.
 *
 * radius is in metres (e.g. 100 = 100m geofence around that point).
 *
 * Run with:
 *   node backend/scripts/seed-locations.js
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../backend/.env') });
if (!process.env.MONGO_URI) {
  require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
}
const mongoose = require('mongoose');

const LOCATIONS = [
  {
    name: 'Head Office',
    latitude: 0.000000,   // REPLACE with actual latitude
    longitude: 0.000000,  // REPLACE with actual longitude
    radius: 100
  },
  {
    name: 'Branch Office',
    latitude: 0.000000,   // REPLACE with actual latitude
    longitude: 0.000000,  // REPLACE with actual longitude
    radius: 100
  },
  {
    name: 'Site Office',
    latitude: 0.000000,   // REPLACE with actual latitude
    longitude: 0.000000,  // REPLACE with actual longitude
    radius: 100
  }
];

async function seed() {
  await mongoose.connect(process.env.MONGO_URI);
  console.log('Connected to MongoDB');

  const Setting = mongoose.model('Setting', new mongoose.Schema(
    { key: String, value: mongoose.Schema.Types.Mixed, scope: String },
    { strict: false }
  ));

  await Setting.findOneAndUpdate(
    { key: 'attendance_allowed_locations', scope: 'global' },
    { key: 'attendance_allowed_locations', scope: 'global', value: LOCATIONS },
    { upsert: true, new: true }
  );

  console.log('✓ Seeded attendance_allowed_locations with', LOCATIONS.length, 'locations:');
  LOCATIONS.forEach(l => console.log(`  - ${l.name} (${l.latitude}, ${l.longitude}) radius: ${l.radius}m`));

  await mongoose.disconnect();
  console.log('Done.');
}

seed().catch(err => { console.error(err); process.exit(1); });
