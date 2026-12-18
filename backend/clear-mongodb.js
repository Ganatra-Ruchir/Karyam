/*
 * Destructive maintenance script — drops every user database on the connected MongoDB cluster.
 *
 * SAFETY:
 *   - Refuses to run in production (NODE_ENV=production).
 *   - Requires --i-understand-this-deletes-everything flag.
 *   - Requires interactive "DELETE ALL" confirmation.
 *   - Reads connection string ONLY from env (MONGO_URI). Never hardcode credentials.
 */
const { MongoClient } = require('mongodb');
const readline = require('readline');
require('dotenv').config();

if (process.env.NODE_ENV === 'production') {
  console.error('❌ Refusing to run in production (NODE_ENV=production).');
  process.exit(1);
}
if (!process.argv.includes('--i-understand-this-deletes-everything')) {
  console.error('❌ Missing required flag --i-understand-this-deletes-everything');
  process.exit(1);
}

const uri = process.env.MONGO_URI;
if (!uri) {
  console.error('❌ MONGO_URI env var is required.');
  process.exit(1);
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

async function checkAndClear() {
  const client = new MongoClient(uri);

  try {
    await client.connect();
    console.log('✓ Connected to MongoDB\n');

    const adminDb = client.db().admin();
    const { databases } = await adminDb.listDatabases();

    console.log('=== DATABASES FOUND ===');
    for (const db of databases) {
      console.log(`\nDatabase: ${db.name} (${(db.sizeOnDisk / 1024 / 1024).toFixed(2)} MB)`);
      const database = client.db(db.name);
      const collections = await database.listCollections().toArray();
      if (collections.length > 0) {
        console.log('Collections:');
        for (const col of collections) {
          const count = await database.collection(col.name).countDocuments();
          console.log(`  - ${col.name} (${count} documents)`);
        }
      } else {
        console.log('  No collections');
      }
    }

    console.log('\n======================\n');

    rl.question('⚠️  Type "DELETE ALL" to permanently clear all databases: ', async (answer) => {
      if (answer === 'DELETE ALL') {
        console.log('\n🗑️  Deleting all databases...\n');
        for (const db of databases) {
          if (!['admin', 'local', 'config'].includes(db.name)) {
            await client.db(db.name).dropDatabase();
            console.log(`✓ Dropped database: ${db.name}`);
          }
        }
        console.log('\n✓ All user databases cleared!');
      } else {
        console.log('\n✗ Operation cancelled');
      }
      rl.close();
      await client.close();
    });
  } catch (error) {
    console.error('Error:', error.message);
    rl.close();
    await client.close();
  }
}

checkAndClear();
