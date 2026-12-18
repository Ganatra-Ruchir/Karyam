require('./_guard');
const mongoose = require('mongoose');
require('dotenv').config();

async function migrateProjectBudgets() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB\n');

    const ProjectBudget = mongoose.connection.db.collection('projectbudgets');
    const Budget = mongoose.connection.db.collection('budgets');
    const Project = mongoose.connection.db.collection('projects');

    const oldBudgets = await ProjectBudget.find({}).toArray();
    console.log(`Found ${oldBudgets.length} old project budgets to migrate\n`);

    let migrated = 0;
    let skipped = 0;

    for (const oldBudget of oldBudgets) {
      try {
        const project = await Project.findOne({ _id: oldBudget.projectId });
        
        if (!project) {
          console.log(`⚠️  Skipping budget for non-existent project: ${oldBudget.projectId}`);
          skipped++;
          continue;
        }

        // Check if budget already exists for this project
        const existingBudget = await Budget.findOne({ project: oldBudget.projectId });
        if (existingBudget) {
          console.log(`⚠️  Budget already exists for project: ${project.name}`);
          skipped++;
          continue;
        }

        // Create new general budget from old project budget
        const newBudget = {
          name: `${project.name} - Budget`,
          description: `Migrated budget for ${project.name}`,
          type: 'project',
          project: oldBudget.projectId,
          fiscalYear: new Date().getFullYear(),
          startDate: project.startDate || new Date(),
          endDate: project.endDate || new Date(),
          status: 'approved',
          totalAmount: oldBudget.totalBudget || 0,
          spentAmount: oldBudget.spentAmount || 0,
          remainingAmount: oldBudget.remainingBudget || 0,
          categories: oldBudget.categories || [],
          createdBy: oldBudget.createdBy,
          approvedBy: oldBudget.createdBy,
          approvedAt: new Date(),
          createdAt: oldBudget.createdAt || new Date(),
          updatedAt: new Date()
        };

        const result = await Budget.insertOne(newBudget);
        
        // Update project with assigned budget
        await Project.updateOne(
          { _id: oldBudget.projectId },
          { $set: { assignedBudget: result.insertedId } }
        );

        console.log(`✅ Migrated budget for project: ${project.name}`);
        migrated++;
      } catch (error) {
        console.error(`❌ Error migrating budget:`, error.message);
        skipped++;
      }
    }

    console.log(`\n=== Migration Complete ===`);
    console.log(`✅ Migrated: ${migrated}`);
    console.log(`⚠️  Skipped: ${skipped}`);
    console.log(`📊 Total: ${oldBudgets.length}`);

    // Ask if user wants to delete old budgets
    console.log(`\n⚠️  Old project budgets still exist in 'projectbudgets' collection`);
    console.log(`Run: db.projectbudgets.deleteMany({}) to remove them`);

    process.exit(0);
  } catch (error) {
    console.error('Migration error:', error);
    process.exit(1);
  }
}

migrateProjectBudgets();
