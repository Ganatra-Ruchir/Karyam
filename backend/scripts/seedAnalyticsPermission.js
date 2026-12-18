const mongoose = require('mongoose');
require('dotenv').config();

// Read connection strings from environment — never hardcode credentials.
const databases = [
  process.env.LOCAL_MONGO_URI && { name: 'Local/Dev', uri: process.env.LOCAL_MONGO_URI },
  process.env.REMOTE_MONGO_URI && { name: 'Production/Remote', uri: process.env.REMOTE_MONGO_URI },
].filter(Boolean);
if (databases.length === 0) {
  console.error('❌ Set LOCAL_MONGO_URI and/or REMOTE_MONGO_URI to choose target(s).');
  process.exit(1);
}

const analyticsPermission = {
  name: 'view_analytics',
  description: 'View comprehensive analytics dashboard',
  category: 'Dashboard & Analytics',
  isActive: true
};

const permissionSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  description: { type: String, trim: true },
  category: { type: String, required: true, trim: true },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

async function seedToDatabase(dbConfig) {
  try {
    console.log(`\n🔌 Connecting to ${dbConfig.name}...`);
    await mongoose.connect(dbConfig.uri);
    console.log(`✅ Connected to ${dbConfig.name}\n`);

    const Permission = mongoose.models.Permission || mongoose.model('Permission', permissionSchema);

    const existing = await Permission.findOne({ name: analyticsPermission.name });

    if (!existing) {
      await Permission.create(analyticsPermission);
      console.log(`✨ Created: ${analyticsPermission.name} in ${dbConfig.name}`);
    } else {
      if (existing.description !== analyticsPermission.description || 
          existing.category !== analyticsPermission.category || 
          existing.isActive !== true) {
        await Permission.findByIdAndUpdate(existing._id, {
          description: analyticsPermission.description,
          category: analyticsPermission.category,
          isActive: true
        });
        console.log(`🔄 Updated: ${analyticsPermission.name} in ${dbConfig.name}`);
      } else {
        console.log(`ℹ️  Already exists: ${analyticsPermission.name} in ${dbConfig.name}`);
      }
    }

    await mongoose.disconnect();
    console.log(`✅ Disconnected from ${dbConfig.name}`);
    
    // Clear the model to avoid conflicts
    delete mongoose.models.Permission;
    delete mongoose.modelSchemas.Permission;

  } catch (error) {
    console.error(`❌ Error seeding to ${dbConfig.name}:`, error.message);
    await mongoose.disconnect();
  }
}

async function seedAllDatabases() {
  console.log('🚀 Starting to seed view_analytics permission to all databases...\n');
  
  for (const db of databases) {
    await seedToDatabase(db);
  }
  
  console.log('\n✅ Seeding completed for all databases!');
  process.exit(0);
}

seedAllDatabases();
