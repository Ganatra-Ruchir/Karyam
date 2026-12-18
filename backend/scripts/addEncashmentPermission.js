const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

async function addEncashmentPermission() {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB\n');

    const Role = mongoose.model('Role', new mongoose.Schema({
      name: String,
      permissions: [String],
      isActive: Boolean
    }));

    // Find SuperAdmin role
    const superAdminRole = await Role.findOne({ name: 'SuperAdmin' });
    
    if (!superAdminRole) {
      console.log('❌ SuperAdmin role not found');
      await mongoose.disconnect();
      return;
    }

    console.log(`📋 SuperAdmin role found`);
    console.log(`   Current permissions: ${superAdminRole.permissions.length}`);
    console.log(`   Has approve_leave_encashment: ${superAdminRole.permissions.includes('approve_leave_encashment')}`);

    // Add approve_leave_encashment if not present
    if (!superAdminRole.permissions.includes('approve_leave_encashment')) {
      superAdminRole.permissions.push('approve_leave_encashment');
      await superAdminRole.save();
      console.log('\n✅ Added approve_leave_encashment permission to SuperAdmin role');
    } else {
      console.log('\n✅ approve_leave_encashment permission already exists in SuperAdmin role');
    }

    console.log(`\n📊 Updated permissions: ${superAdminRole.permissions.length}`);

    await mongoose.disconnect();
    console.log('\n✅ Disconnected from MongoDB');
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

addEncashmentPermission();
