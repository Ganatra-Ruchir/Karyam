/**
 * One-time script to remove all existing root user activity logs from the database.
 * This ensures historical root user activities are also hidden.
 * 
 * Usage: node scripts/cleanRootActivityLogs.js
 *
 * Deletes audit-trail entries, so it refuses to run with NODE_ENV=production
 * unless ALLOW_DESTRUCTIVE_SCRIPTS=yes is set for that one invocation.
 */

require('./_guard');
require('dotenv').config();
const mongoose = require('mongoose');

async function cleanRootLogs() {
  try {
    const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!mongoUri) {
      console.error('ERROR: No MongoDB URI found in environment variables');
      process.exit(1);
    }

    await mongoose.connect(mongoUri);
    console.log('Connected to MongoDB');

    const User = mongoose.model('User', new mongoose.Schema({ name: String, email: String, role: String }));
    const ActivityLog = mongoose.model('ActivityLog', new mongoose.Schema({
      user: mongoose.Schema.Types.Mixed,
      action: String,
      resource: String,
      status: String,
      details: String,
      ipAddress: String,
      timestamp: Date
    }));

    // Find all root users
    const rootUsers = await User.find({ role: { $in: ['root', 'ROOT'] } }).select('_id name email').lean();
    console.log(`Found ${rootUsers.length} root user(s):`, rootUsers.map(u => `${u.name} (${u.email})`));

    if (rootUsers.length === 0) {
      console.log('No root users found. Nothing to clean.');
      process.exit(0);
    }

    const rootUserIds = rootUsers.map(u => u._id);
    const rootUserNames = rootUsers.map(u => u.name);
    const rootUserEmails = rootUsers.map(u => u.email);

    // Delete all activity logs where user matches root user by ID, name, or email
    const result = await ActivityLog.deleteMany({
      $or: [
        { user: { $in: rootUserIds } },
        { user: { $in: rootUserNames } },
        { user: { $in: rootUserEmails } },
        // Also catch any string containing "root" in user field (case-insensitive)
        { user: { $regex: /root/i } }
      ]
    });

    console.log(`\nDeleted ${result.deletedCount} root user activity log(s)`);
    console.log('Root user activity logs have been cleaned successfully.');

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

cleanRootLogs();
