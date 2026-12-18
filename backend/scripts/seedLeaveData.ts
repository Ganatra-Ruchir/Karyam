require('./_guard');
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import LeavePolicy from '../src/models/LeavePolicy';
import Holiday from '../src/models/Holiday';

dotenv.config();

const defaultLeavePolicy = {
  department: 'Default',
  isDefault: true,
  leaveTypes: [
    { type: 'sick', totalDays: 12, carryForwardLimit: 5, encashmentAllowed: true, maxEncashmentDays: 5, requiresApproval: true, maxConsecutiveDays: 5, documentRequired: false, priorityLevel: 'normal' },
    { type: 'vacation', totalDays: 21, carryForwardLimit: 10, encashmentAllowed: true, maxEncashmentDays: 10, requiresApproval: true, maxConsecutiveDays: 15, documentRequired: false, priorityLevel: 'normal' },
    { type: 'personal', totalDays: 5, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0, requiresApproval: true, maxConsecutiveDays: 3, documentRequired: false, priorityLevel: 'normal' },
    { type: 'maternity', totalDays: 180, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0, requiresApproval: true, maxConsecutiveDays: 180, documentRequired: true, priorityLevel: 'normal' },
    { type: 'paternity', totalDays: 15, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0, requiresApproval: true, maxConsecutiveDays: 15, documentRequired: true, priorityLevel: 'normal' },
    { type: 'emergency', totalDays: 3, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0, requiresApproval: true, maxConsecutiveDays: 3, documentRequired: false, priorityLevel: 'critical' },
    { type: 'sos', totalDays: 7, carryForwardLimit: 0, encashmentAllowed: false, maxEncashmentDays: 0, requiresApproval: false, maxConsecutiveDays: 7, documentRequired: true, priorityLevel: 'sos' }
  ]
};

const holidays2024 = [
  { name: 'New Year', date: new Date('2024-01-01'), type: 'public' },
  { name: 'Republic Day', date: new Date('2024-01-26'), type: 'public' },
  { name: 'Holi', date: new Date('2024-03-25'), type: 'public' },
  { name: 'Good Friday', date: new Date('2024-03-29'), type: 'optional' },
  { name: 'Independence Day', date: new Date('2024-08-15'), type: 'public' },
  { name: 'Gandhi Jayanti', date: new Date('2024-10-02'), type: 'public' },
  { name: 'Diwali', date: new Date('2024-11-01'), type: 'public' },
  { name: 'Christmas', date: new Date('2024-12-25'), type: 'public' }
];

async function seedLeaveData() {
  try {
    await mongoose.connect(process.env.MONGO_URI!);
    console.log('Connected to MongoDB');

    await LeavePolicy.deleteMany({});
    await LeavePolicy.create(defaultLeavePolicy);
    console.log('✅ Default leave policy created');

    await Holiday.deleteMany({});
    await Holiday.insertMany(holidays2024);
    console.log('✅ Holidays seeded');

    console.log('✅ Leave management data seeded successfully');
    process.exit(0);
  } catch (error) {
    console.error('❌ Error seeding data:', error);
    process.exit(1);
  }
}

seedLeaveData();
