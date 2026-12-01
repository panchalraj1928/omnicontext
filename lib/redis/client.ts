import Redis from 'ioredis';

declare global {
  var __redisClient: Redis | undefined;
}

export function createRedisClient(): Redis {
  const redisUrl = process.env.REDIS_URL || 'redis://localhost:6380';

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 3,
    connectTimeout: 5000,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 100, 3000);
    },
  });

  client.on('error', (err) => {
    console.warn(`[Redis Connection Warning]: ${err.message}`);
  });

  return client;
}

export const redis: Redis = global.__redisClient || createRedisClient();

if (process.env.NODE_ENV !== 'production') {
  global.__redisClient = redis;
}

export async function getRedisHealth(): Promise<{
  healthy: boolean;
  latencyMs: number;
  error?: string;
}> {
  const start = Date.now();
  try {
    const pong = await redis.ping();
    return {
      healthy: pong === 'PONG',
      latencyMs: Date.now() - start,
    };
  } catch (err: unknown) {
    return {
      healthy: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Disconnected',
    };
  }
}
