// Enhanced cache with Redis support and fallback to in-memory
import { logger } from './logger';

interface CacheAdapter {
  get(key: string): Promise<any | null>;
  set(key: string, value: any, ttl: number): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
}

class InMemoryCache implements CacheAdapter {
  private cache = new Map<string, { data: any; expiresAt: number }>();
  
  async get(key: string): Promise<any | null> {
    const item = this.cache.get(key);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return item.data;
  }
  
  async set(key: string, data: any, ttl: number): Promise<void> {
    this.cache.set(key, { data, expiresAt: Date.now() + ttl * 1000 });
  }
  
  async del(key: string): Promise<void> {
    this.cache.delete(key);
  }
  
  async clear(): Promise<void> {
    this.cache.clear();
  }
  
  cleanup(): void {
    const now = Date.now();
    for (const [key, item] of this.cache.entries()) {
      if (now > item.expiresAt) {
        this.cache.delete(key);
      }
    }
  }

  keys(): IterableIterator<string> {
    return this.cache.keys();
  }
}

class RedisCache implements CacheAdapter {
  private client: any;
  
  constructor(client: any) {
    this.client = client;
  }
  
  async get(key: string): Promise<any | null> {
    try {
      const data = await this.client.get(key);
      return data ? JSON.parse(data) : null;
    } catch (err) {
      logger.warn('Redis cache get failed', { key, err: (err as Error)?.message });
      return null;
    }
  }

  async set(key: string, value: any, ttl: number): Promise<void> {
    try {
      await this.client.setEx(key, ttl, JSON.stringify(value));
    } catch (err) {
      logger.warn('Redis cache set failed', { key, err: (err as Error)?.message });
    }
  }

  async del(key: string): Promise<void> {
    try {
      await this.client.del(key);
    } catch (err) {
      logger.warn('Redis cache del failed', { key, err: (err as Error)?.message });
    }
  }

  async clear(): Promise<void> {
    try {
      await this.client.flushDb();
    } catch (err) {
      logger.warn('Redis cache clear failed', { err: (err as Error)?.message });
    }
  }
}

class QueryCache {
  get(key: string): Promise<any | null> {
    return cacheAdapter.get(key);
  }

  set(key: string, data: any, ttlSeconds: number = 300): Promise<void> {
    return cacheAdapter.set(key, data, ttlSeconds);
  }

  delete(key: string): Promise<void> {
    return cacheAdapter.del(key);
  }

  clear(): Promise<void> {
    return cacheAdapter.clear();
  }
}

const inMemoryAdapter = new InMemoryCache();
let cacheAdapter: CacheAdapter = inMemoryAdapter;

export const initializeRedis = (redisClient: any) => {
  cacheAdapter = new RedisCache(redisClient);
};

export const queryCache = new QueryCache();

// Auto cleanup for in-memory cache
const cleanupTimer = setInterval(() => {
  if (cacheAdapter instanceof InMemoryCache) {
    (cacheAdapter as InMemoryCache).cleanup();
  }
}, 5 * 60 * 1000);
// Unref'd so this housekeeping timer alone never keeps the process alive —
// otherwise importing this module holds open any short-lived process (tests,
// migration scripts, one-shot CLI tasks) for up to five minutes.
cleanupTimer.unref?.();

// Cache helper functions
export const getCachedResult = async <T>(
  key: string,
  queryFn: () => Promise<T>,
  ttlSeconds: number = 300
): Promise<T> => {
  const cached = await cacheAdapter.get(key);
  if (cached) return cached;

  const result = await queryFn();
  await cacheAdapter.set(key, result, ttlSeconds);
  return result;
};

export const invalidateCache = async (pattern: string): Promise<void> => {
  if (pattern === '*') {
    await cacheAdapter.clear();
    return;
  }
  // Prefix-based invalidation for in-memory
  if (cacheAdapter instanceof InMemoryCache) {
    const mem = cacheAdapter as InMemoryCache;
    for (const key of mem.keys()) {
      if (key.startsWith(pattern)) (mem as any).cache.delete(key);
    }
    return;
  }
  // Redis: use SCAN to find and delete matching keys
  try {
    const redis = (cacheAdapter as any).client;
    let cursor = 0;
    do {
      const reply = await redis.scan(cursor, { MATCH: `${pattern}*`, COUNT: 100 });
      cursor = reply.cursor;
      if (reply.keys.length) await redis.del(reply.keys);
    } while (cursor !== 0);
  } catch (err) {
    logger.warn('Redis SCAN-based invalidation failed', { pattern, err: (err as Error)?.message });
  }
};

// Cache keys for common data
export const CacheKeys = {
  DASHBOARD_STATS: 'dashboard:stats',
  USER_PERMISSIONS: (userId: string) => `user:${userId}:permissions`,
  ROLES: 'roles:all',
  PERMISSIONS: 'permissions:all',
  DEPARTMENTS: 'lookup:departments',
  LEAVE_TYPES: 'lookup:leave-types',
  TEAM_MEMBER_LIST: (page: number, limit: number) => `teamMembers:list:${page}:${limit}`,
  PROJECT_LIST: (page: number, limit: number) => `projects:list:${page}:${limit}`,
};