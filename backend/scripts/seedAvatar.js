/**
 * seedAvatar.js
 * Usage: node scripts/seedAvatar.js <userEmail> <imagePath>
 * Example: node scripts/seedAvatar.js admin@example.com ./avatar.jpg
 *
 * Uploads a local image file as the avatar for the given user.
 */

require('dotenv').config();
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

const MONGO_URI = process.env.MONGODB_URI || process.env.MONGO_URI;

async function main() {
  const [email, imagePath] = process.argv.slice(2);

  if (!email || !imagePath) {
    console.error('Usage: node scripts/seedAvatar.js <userEmail> <imagePath>');
    process.exit(1);
  }

  const absPath = path.resolve(imagePath);
  if (!fs.existsSync(absPath)) {
    console.error(`File not found: ${absPath}`);
    process.exit(1);
  }

  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB');

  const User = mongoose.model('User', new mongoose.Schema({ name: String, email: String, avatarUrl: String }, { strict: false }));

  const user = await User.findOne({ email });
  if (!user) {
    console.error(`User not found: ${email}`);
    await mongoose.disconnect();
    process.exit(1);
  }

  const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'avatars' });

  // Delete existing avatar if present
  if (user.avatarUrl) {
    try {
      const oldId = user.avatarUrl.split('/').pop();
      await bucket.delete(new mongoose.Types.ObjectId(oldId));
      console.log('Deleted old avatar');
    } catch { /* ignore if already gone */ }
  }

  const ext = path.extname(absPath).toLowerCase();
  const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp' };
  const contentType = mimeMap[ext] || 'image/jpeg';

  const uploadStream = bucket.openUploadStream(`user_${user._id}_${Date.now()}`, {
    contentType,
    metadata: { userId: user._id.toString(), type: 'user' }
  });

  fs.createReadStream(absPath).pipe(uploadStream);

  uploadStream.on('finish', async () => {
    const avatarUrl = `/api/avatars/${uploadStream.id}`;
    await User.findByIdAndUpdate(user._id, { avatarUrl });
    console.log(`Avatar seeded for ${email}`);
    console.log(`avatarUrl: ${avatarUrl}`);
    await mongoose.disconnect();
  });

  uploadStream.on('error', async (err) => {
    console.error('Upload failed:', err.message);
    await mongoose.disconnect();
    process.exit(1);
  });
}

main().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
