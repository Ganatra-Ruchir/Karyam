const mongoose = require('mongoose');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const permissionSchema = new mongoose.Schema({
  name: String,
  description: String,
  category: String,
  isActive: Boolean
}, { timestamps: true });

const Permission = mongoose.model('Permission', permissionSchema);

const hqSentraPermissions = [
  {
    name: 'access_hq_sentra',
    description: 'Access HQ-Sentra centralized monitoring',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_all_team_member_tasks',
    description: 'View all team member tasks',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_all_team_member_activities',
    description: 'View all team member activities',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_all_team_member_attendance',
    description: 'View all team member attendance',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_all_team_member_leaves',
    description: 'View all team member leaves',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_all_team_member_projects',
    description: 'View all team member projects',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'view_team_member_performance_metrics',
    description: 'View team member performance metrics',
    category: 'HQ-Sentra',
    isActive: true
  },
  {
    name: 'export_hq_sentra_data',
    description: 'Export HQ-Sentra monitoring data',
    category: 'HQ-Sentra',
    isActive: true
  }
];

async function seedHQSentraPermissions() {
  try {
    await mongoose.connect(process.env.DATABASE_URL || process.env.MONGO_URI);
    console.log('Connected to database');

    for (const permData of hqSentraPermissions) {
      const existing = await Permission.findOne({ name: permData.name });
      
      if (existing) {
        console.log(`✓ Permission already exists: ${permData.name}`);
      } else {
        await Permission.create(permData);
        console.log(`✓ Created permission: ${permData.name}`);
      }
    }

    console.log('\n✅ HQ-Sentra permissions seeded successfully!');
    console.log('\nNext steps:');
    console.log('1. Assign permissions to roles using RBAC interface');
    console.log('2. Or assign directly to users via custom permissions');
    console.log('3. Access HQ-Sentra at: /dashboard/hq-sentra');

    process.exit(0);
  } catch (error) {
    console.error('Error seeding HQ-Sentra permissions:', error);
    process.exit(1);
  }
}

seedHQSentraPermissions();
