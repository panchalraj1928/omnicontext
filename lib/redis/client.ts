import Redis from 'ioredis';

declare global {
  // eslint-disable-next-line no-var
  var __redisClient: Redis | undefined;
}

export function createRedisClient(): Redis {
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6380';

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    connectTimeout: 5000,
    lazyConnect: true,
    retryStrategy(times) {
      // Exponential backoff
      return Math.min(times * 100, 3000);
    },
  });

  client.on('error', (err) => {
    console.warn(`[Redis Connection Warning]: ${err.message}`);
  });

  client.on('connect', () => {
    // Connected to Redis
  });

  return client;
}

export const redis: Redis = global.__redisClient || createRedisClient();

if (process.env.NODE_ENV !== 'production') {
  global.__redisClient = redis;
}
