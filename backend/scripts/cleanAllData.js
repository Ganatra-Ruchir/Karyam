const mongoose = require('mongoose');
require('dotenv').config();

// SAFETY GUARDS — destructive. Refuse to run unless explicitly confirmed.
if (process.env.NODE_ENV === 'production') {
  console.error('❌ Refusing to run in production (NODE_ENV=production).');
  process.exit(1);
}
if (!process.argv.includes('--i-understand-this-deletes-data')) {
  console.error('❌ Missing required flag --i-understand-this-deletes-data');
  process.exit(1);
}
const dbNameFromUri = (() => {
  try {
    const u = (process.env.MONGO_URI || '').replace('mongodb+srv://', 'http://').replace('mongodb://', 'http://');
    return new URL(u).pathname.replace(/^\//, '') || 'default';
  } catch { return 'default'; }
})();
if (process.env.CONFIRM_WIPE !== dbNameFromUri) {
  console.error(`❌ CONFIRM_WIPE must equal the target database name (expected "${dbNameFromUri}").`);
  process.exit(1);
}

async function cleanAllData() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB');

    const collections = [
      'projectbudgets',
      'expenses',
      'projects',
      'tasks',
      'teammembers',
      'customers',
      'suppliers',
      'products',
      'orders',
      'inventory',
      'attendance',
      'leaves',
      'contacts',
      'activities'
    ];

    for (const collection of collections) {
      const result = await mongoose.connection.db.collection(collection).deleteMany({});
      console.log(`Deleted ${result.deletedCount} documents from ${collection}`);
    }

    console.log('\nAll dummy data cleaned successfully!');
    process.exit(0);
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
}

cleanAllData();
