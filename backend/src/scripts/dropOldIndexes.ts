import mongoose from 'mongoose';
import dotenv from 'dotenv';
import LeavePolicy from '../models/LeavePolicy';

// Load environment variables
dotenv.config();

const dropOldIndexes = async () => {
  try {
    console.log('Connecting to MongoDB...');
    
    const mongoUri = process.env.MONGO_URI;
    if (!mongoUri) {
      throw new Error('MONGO_URI not found in environment variables');
    }
    
    await mongoose.connect(mongoUri);
    
    console.log('Connected to MongoDB');
    
    const collection = mongoose.connection.collection('leavepolicies');
    
    console.log('\nCurrent indexes:');
    const indexes = await collection.indexes();
    indexes.forEach(index => {
      console.log(`  - ${index.name}:`, JSON.stringify(index.key));
    });
    
    try {
      console.log('\nDropping isDefault_1 index...');
      await collection.dropIndex('isDefault_1');
      console.log('✓ Successfully dropped isDefault_1 index');
    } catch (error: any) {
      if (error.code === 27 || error.message.includes('index not found')) {
        console.log('✓ Index isDefault_1 does not exist');
      } else {
        throw error;
      }
    }
    
    try {
      console.log('\nDropping old department_1 index...');
      await collection.dropIndex('department_1');
      console.log('✓ Successfully dropped department_1 index');
    } catch (error: any) {
      if (error.code === 27 || error.message.includes('index not found')) {
        console.log('✓ Index department_1 does not exist');
      } else {
        throw error;
      }
    }
    
    console.log('\nRecreating indexes from model...');
    await LeavePolicy.syncIndexes();
    console.log('✓ Indexes synchronized');
    
    console.log('\nFinal indexes:');
    const finalIndexes = await collection.indexes();
    finalIndexes.forEach(index => {
      console.log(`  - ${index.name}:`, JSON.stringify(index.key), index.partialFilterExpression ? `(partial: ${JSON.stringify(index.partialFilterExpression)})` : '');
    });
    
    console.log('\n✓ Migration completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('✗ Migration failed:', error);
    process.exit(1);
  }
};

dropOldIndexes();
