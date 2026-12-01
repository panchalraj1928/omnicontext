import { redis } from './client';
import { getTenantCacheEntryCount, getTenantKbVersion } from './semantic-cache';

export interface TenantTelemetrySnapshot {
  totalQueries: number;
  cacheHits: number;
  cacheMisses: number;
  errorCount: number;
  cacheHitRatio: number | null;
  avgWarmLatencyMs: number | null;
  avgColdLatencyMs: number | null;
  recentWarmLatenciesMs: number[];
  recentColdLatenciesMs: number[];
  activeCacheEntries: number;
  kbVersion: string;
  lastQueryAt: string | null;
}

export async function recordChatTelemetry(params: {
  tenantId: string;
  hit: boolean;
  latencyMs: number;
  error?: boolean;
}): Promise<void> {
  const { tenantId, hit, latencyMs, error = false } = params;
  const metaKey = `telemetry:${tenantId}:meta`;

  try {
    const pipeline = redis.multi();
    pipeline.hincrby(metaKey, 'totalQueries', 1);
    if (error) {
      pipeline.hincrby(metaKey, 'errorCount', 1);
    } else if (hit) {
      pipeline.hincrby(metaKey, 'cacheHits', 1);
      pipeline.lpush(`telemetry:${tenantId}:warm_ms`, String(Math.max(0, Math.round(latencyMs))));
      pipeline.ltrim(`telemetry:${tenantId}:warm_ms`, 0, 49);
    } else {
      pipeline.hincrby(metaKey, 'cacheMisses', 1);
      pipeline.lpush(`telemetry:${tenantId}:cold_ms`, String(Math.max(0, Math.round(latencyMs))));
      pipeline.ltrim(`telemetry:${tenantId}:cold_ms`, 0, 49);
    }
    pipeline.hset(metaKey, 'lastQueryAt', new Date().toISOString());
    await pipeline.exec();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Telemetry write error';
    console.warn(`[Telemetry Warning] ${msg}`);
  }
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
}

export async function getTenantTelemetry(tenantId: string): Promise<TenantTelemetrySnapshot> {
  try {
    const metaKey = `telemetry:${tenantId}:meta`;
    const [meta, warmRaw, coldRaw, activeCacheEntries, kbVersion] = await Promise.all([
      redis.hgetall(metaKey),
      redis.lrange(`telemetry:${tenantId}:warm_ms`, 0, 49),
      redis.lrange(`telemetry:${tenantId}:cold_ms`, 0, 49),
      getTenantCacheEntryCount(tenantId),
      getTenantKbVersion(tenantId),
    ]);

    const totalQueries = Number(meta.totalQueries || 0);
    const cacheHits = Number(meta.cacheHits || 0);
    const cacheMisses = Number(meta.cacheMisses || 0);
    const errorCount = Number(meta.errorCount || 0);
    const recentWarmLatenciesMs = warmRaw.map(Number).filter(Number.isFinite);
    const recentColdLatenciesMs = coldRaw.map(Number).filter(Number.isFinite);

    const completedQueries = cacheHits + cacheMisses;
    const cacheHitRatio =
      completedQueries > 0
        ? parseFloat(((cacheHits / completedQueries) * 100).toFixed(1))
        : null;

    return {
      totalQueries,
      cacheHits,
      cacheMisses,
      errorCount,
      cacheHitRatio,
      avgWarmLatencyMs: avg(recentWarmLatenciesMs),
      avgColdLatencyMs: avg(recentColdLatenciesMs),
      recentWarmLatenciesMs,
      recentColdLatenciesMs,
      activeCacheEntries,
      kbVersion,
      lastQueryAt: meta.lastQueryAt || null,
    };
  } catch {
    return {
      totalQueries: 0,
      cacheHits: 0,
      cacheMisses: 0,
      errorCount: 0,
      cacheHitRatio: null,
      avgWarmLatencyMs: null,
      avgColdLatencyMs: null,
      recentWarmLatenciesMs: [],
      recentColdLatenciesMs: [],
      activeCacheEntries: 0,
      kbVersion: '1',
      lastQueryAt: null,
    };
  }
}
