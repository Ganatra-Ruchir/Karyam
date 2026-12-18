const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

async function checkUserPermissions() {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB\n');

    const User = mongoose.model('User', new mongoose.Schema({
      name: String,
      email: String,
      role: mongoose.Schema.Types.Mixed,
      roles: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Role' }],
      customPermissions: [String]
    }));

    const Role = mongoose.model('Role', new mongoose.Schema({
      name: String,
      permissions: [String],
      isActive: Boolean
    }));

    // Find all users
    const users = await User.find().populate('roles').lean();
    
    console.log('📋 Users in database:\n');
    for (const user of users) {
      console.log(`👤 User: ${user.name} (${user.email})`);
      console.log(`   Role: ${user.role}`);
      console.log(`   Roles (array):`, user.roles?.map(r => r.name) || []);
      
      // Collect all permissions
      const allPermissions = new Set();
      if (user.roles && Array.isArray(user.roles)) {
        for (const role of user.roles) {
          if (role.isActive !== false && role.permissions) {
            role.permissions.forEach(p => allPermissions.add(p));
          }
        }
      }
      if (user.customPermissions) {
        user.customPermissions.forEach(p => allPermissions.add(p));
      }
      
      console.log(`   Total Permissions: ${allPermissions.size}`);
      console.log(`   Has approve_leaves: ${allPermissions.has('approve_leaves')}`);
      console.log(`   Has approve_leave: ${allPermissions.has('approve_leave')}`);
      console.log('');
    }

    await mongoose.disconnect();
    console.log('✅ Disconnected from MongoDB');
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

checkUserPermissions();
