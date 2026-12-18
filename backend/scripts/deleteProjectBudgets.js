require('./_guard');
const mongoose = require('mongoose');
require('dotenv').config();

const ProjectBudgetSchema = new mongoose.Schema({
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  totalBudget: { type: Number, required: true },
  spentAmount: { type: Number, default: 0 },
  remainingBudget: { type: Number, required: true },
  budgetUtilization: { type: Number, default: 0 },
  categories: [mongoose.Schema.Types.Mixed],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  lastUpdated: { type: Date, default: Date.now }
}, { timestamps: true });

const ProjectBudget = mongoose.model('ProjectBudget', ProjectBudgetSchema);

async function deleteAllProjectBudgets() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB');

    const result = await ProjectBudget.deleteMany({});
    console.log(`Deleted ${result.deletedCount} project budgets`);

    console.log('Done!');
    process.exit(0);
  } catch (error) {
    console.error('Error:', error);
    process.exit(1);
  }
}

deleteAllProjectBudgets();
