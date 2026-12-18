const redis = require('redis');
const dotenv = require('dotenv');
const path = require('path');

dotenv.config({ path: path.join(__dirname, '../.env') });

async function clearAuthCache() {
  try {
    const client = redis.createClient({
      url: process.env.REDIS_URL || 'redis://localhost:6379'
    });

    await client.connect();
    console.log('✅ Connected to Redis\n');

    // Get all keys matching auth:user:*
    const keys = await client.keys('auth:user:*');
    
    if (keys.length === 0) {
      console.log('ℹ️  No auth cache keys found');
    } else {
      console.log(`🗑️  Found ${keys.length} auth cache keys`);
      
      for (const key of keys) {
        await client.del(key);
        console.log(`   Deleted: ${key}`);
      }
      
      console.log(`\n✅ Cleared ${keys.length} auth cache entries`);
    }

    await client.disconnect();
    console.log('\n✅ Disconnected from Redis');
  } catch (error) {
    console.error('❌ Error:', error.message);
    console.log('\nℹ️  If Redis is not running, the cache will be in-memory and will clear when you restart the server.');
    process.exit(1);
  }
}

clearAuthCache();
