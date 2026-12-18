require('./_guard');
/**
 * Reset the root user's password.
 *
 * Credentials are read from env vars — never hardcoded.
 *
 * Usage (PowerShell):
 *   cd backend
 *   $env:ROOT_EMAIL="root@caa.ca"; $env:ROOT_NEW_PASSWORD="<new-password>"; node scripts/resetRootPassword.js
 *
 * Usage (bash):
 *   cd backend
 *   ROOT_EMAIL=root@caa.ca ROOT_NEW_PASSWORD='<new-password>' node scripts/resetRootPassword.js
 *
 * Side effects:
 *   - Re-hashes the user's password (bcrypt cost 12, via User pre-save hook).
 *   - Deletes all Session documents for the user, forcing re-login everywhere.
 *   - Clears Redis auth cache key (auth:user:<id>) if REDIS_URL is reachable.
 */

const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

const ROOT_EMAIL = process.env.ROOT_EMAIL;
const ROOT_NEW_PASSWORD = process.env.ROOT_NEW_PASSWORD;
const MONGO_URI = process.env.MONGO_URI;

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

if (!ROOT_EMAIL) fail('ROOT_EMAIL env var is required.');
if (!ROOT_NEW_PASSWORD) fail('ROOT_NEW_PASSWORD env var is required.');
if (ROOT_NEW_PASSWORD.length < 8) fail('ROOT_NEW_PASSWORD must be at least 8 characters (User model minlength).');
if (!MONGO_URI) fail('MONGO_URI env var is required (set in backend/.env).');

async function main() {
  await mongoose.connect(MONGO_URI);
  console.log('✅ Connected to MongoDB');

  // Use the compiled TS model via ts-node would be cleaner, but scripts here are plain JS.
  // Inline a minimal schema that matches src/models/User.ts so the pre-save hash hook runs.
  const bcrypt = require('bcryptjs');

  const userSchema = new mongoose.Schema(
    {
      name: String,
      email: { type: String, lowercase: true },
      password: { type: String, select: false },
      role: mongoose.Schema.Types.Mixed,
      mustChangePassword: Boolean,
    },
    { timestamps: true, collection: 'users' }
  );

  userSchema.pre('save', async function (next) {
    if (!this.isModified('password')) return next();
    const salt = await bcrypt.genSalt(12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  });

  const User = mongoose.models.User || mongoose.model('User', userSchema);

  const email = ROOT_EMAIL.toLowerCase().trim();
  const user = await User.findOne({ email }).select('+password');

  if (!user) fail(`No user found with email "${email}".`);
  if (user.role !== 'root') {
    fail(`Refusing to reset: user "${email}" has role "${user.role}", not "root". This script only targets the root account.`);
  }

  user.password = ROOT_NEW_PASSWORD;
  user.mustChangePassword = false;
  await user.save();
  console.log(`✅ Password updated for ${email} (id: ${user._id})`);

  // Invalidate every active session for this user — stolen tokens shouldn't outlive a reset.
  const Session = mongoose.connection.collection('sessions');
  const sessionResult = await Session.deleteMany({ userId: user._id });
  console.log(`✅ Deleted ${sessionResult.deletedCount} session(s) for this user`);

  // Best-effort Redis auth-cache clear. If Redis isn't running, the in-memory cache
  // clears on the next backend restart anyway.
  if (process.env.REDIS_URL) {
    try {
      const redis = require('redis');
      const client = redis.createClient({ url: process.env.REDIS_URL });
      await client.connect();
      const cacheKey = `auth:user:${user._id}`;
      const deleted = await client.del(cacheKey);
      console.log(`✅ Cleared Redis auth cache key ${cacheKey} (deleted=${deleted})`);
      await client.disconnect();
    } catch (err) {
      console.warn(`⚠️  Could not clear Redis auth cache: ${err.message}`);
      console.warn('   In-memory cache will clear on next backend restart.');
    }
  } else {
    console.log('ℹ️  REDIS_URL not set — skipping Redis cache clear (in-memory cache clears on backend restart).');
  }

  await mongoose.disconnect();
  console.log('✅ Done. The root user must log in again with the new password.');
}

main().catch((err) => {
  console.error('❌ Failed:', err);
  process.exit(1);
});
