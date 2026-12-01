import crypto from 'crypto';
import { redis } from './client';

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  currentCount: number;
  resetSeconds: number;
  degraded?: boolean;
}

const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window_start = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local ttl_ms = tonumber(ARGV[4])
local req_id = ARGV[5]

redis.call('ZREMRANGEBYSCORE', key, 0, window_start)
local count = redis.call('ZCARD', key)
if count >= limit then
  return {0, count}
end
redis.call('ZADD', key, now, req_id)
redis.call('PEXPIRE', key, ttl_ms)
return {1, count + 1}
`;

/**
 * Atomic sliding-window rate limiter per tenant using Redis Lua script.
 */
export async function checkRateLimit(
  tenantId: string,
  limit = 120,
  windowSeconds = 60
): Promise<RateLimitResult> {
  const key = `ratelimit:${tenantId}`;
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const windowStart = now - windowMs;
  const requestId = crypto.randomUUID();

  try {
    const res = (await redis.eval(
      SLIDING_WINDOW_LUA,
      1,
      key,
      String(now),
      String(windowStart),
      String(limit),
      String(windowMs * 2),
      requestId
    )) as [number, number];

    const allowed = Number(res[0]) === 1;
    const currentCount = Number(res[1] || 0);

    return {
      allowed,
      limit,
      remaining: allowed ? Math.max(0, limit - currentCount) : 0,
      currentCount,
      resetSeconds: Math.ceil(windowSeconds),
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Redis error';
    console.warn(`[RateLimiter Warning] Redis check failed: ${msg}. Failing open in degraded mode.`);
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      currentCount: 1,
      resetSeconds: windowSeconds,
      degraded: true,
    };
  }
}
