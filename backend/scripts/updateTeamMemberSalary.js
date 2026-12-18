const mongoose = require('mongoose');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

async function updateTeamMemberSalary() {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('✅ Connected to MongoDB\n');

    const TeamMember = mongoose.model('TeamMember', new mongoose.Schema({
      teamMemberId: String,
      firstName: String,
      lastName: String,
      email: String,
      salary: Number,
      salaryType: String,
      userId: mongoose.Schema.Types.ObjectId
    }));

    // Get the team member ID from command line argument or use the one from logs
    const teamMemberId = process.argv[2] || '69d57450428fde5d4883f086';
    
    const teamMember = await TeamMember.findById(teamMemberId);
    
    if (!teamMember) {
      console.log('❌ Team Member not found with ID:', teamMemberId);
      await mongoose.disconnect();
      return;
    }

    console.log('📋 Current Team Member Details:');
    console.log(`   Name: ${teamMember.firstName} ${teamMember.lastName}`);
    console.log(`   Email: ${teamMember.email}`);
    console.log(`   Team Member ID: ${teamMember.teamMemberId}`);
    console.log(`   Current Salary: ${teamMember.salary}`);
    console.log(`   Salary Type: ${teamMember.salaryType}`);
    console.log('');

    // Get salary from command line or use default
    const newSalary = process.argv[3] ? parseFloat(process.argv[3]) : 50000;
    const salaryType = process.argv[4] || 'monthly';

    // Update the team member salary
    teamMember.salary = newSalary;
    teamMember.salaryType = salaryType;
    await teamMember.save();

    console.log('✅ Team Member salary updated successfully!');
    console.log(`   New Salary: ${newSalary}`);
    console.log(`   Salary Type: ${salaryType}`);
    console.log('');
    console.log('💡 Daily rate calculation:');
    const dailyRate = salaryType === 'monthly' ? newSalary / 30 : newSalary / 12 / 30;
    console.log(`   Daily Rate: ₹${dailyRate.toFixed(2)}`);
    console.log(`   1 day encashment: ₹${Math.round(dailyRate)}`);
    console.log(`   5 days encashment: ₹${Math.round(dailyRate * 5)}`);
    console.log(`   10 days encashment: ₹${Math.round(dailyRate * 10)}`);

    await mongoose.disconnect();
    console.log('\n✅ Disconnected from MongoDB');
  } catch (error) {
    console.error('❌ Error:', error);
    process.exit(1);
  }
}

console.log('');
console.log('═══════════════════════════════════════════════════════');
console.log('           UPDATE TEAM_MEMBER SALARY SCRIPT');
console.log('═══════════════════════════════════════════════════════');
console.log('');
console.log('Usage:');
console.log('  node updateTeamMemberSalary.js [teamMemberId] [salary] [salaryType]');
console.log('');
console.log('Examples:');
console.log('  node updateTeamMemberSalary.js 69d57450428fde5d4883f086 50000 monthly');
console.log('  node updateTeamMemberSalary.js 69d57450428fde5d4883f086 600000 annual');
console.log('');
console.log('Default values:');
console.log('  - Team Member ID: 69d57450428fde5d4883f086 (from logs)');
console.log('  - Salary: 50000');
console.log('  - Salary Type: monthly');
console.log('');
console.log('═══════════════════════════════════════════════════════');
console.log('');

updateTeamMemberSalary();
