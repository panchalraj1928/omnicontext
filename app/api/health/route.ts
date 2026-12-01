import { NextRequest, NextResponse } from 'next/server';
import { getDbHealth } from '@/lib/db/client';
import { redis } from '@/lib/redis/client';
import { getStorageHealth } from '@/lib/supabase/storage';
import { checkEmbeddingProviderHealth } from '@/lib/ai/embeddings';
import { checkLlmProviderHealth } from '@/lib/ai/llm';
import { getAiConfig, hasConfiguredAiKey } from '@/lib/ai/config';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const deep = searchParams.get('deep') === '1' || searchParams.get('deep') === 'true';

  const redisStart = Date.now();
  let redisHealth: { status: 'healthy' | 'unhealthy'; latencyMs: number; error?: string };
  try {
    const pong = await redis.ping();
    redisHealth = {
      status: pong === 'PONG' ? 'healthy' : 'unhealthy',
      latencyMs: Date.now() - redisStart,
    };
  } catch (err: unknown) {
    redisHealth = {
      status: 'unhealthy',
      latencyMs: Date.now() - redisStart,
      error: err instanceof Error ? err.message : 'Redis unavailable',
    };
  }

  const [dbHealth, storageHealth] = await Promise.all([getDbHealth(), getStorageHealth()]);
  const aiConfig = getAiConfig();
  const keyConfigured = hasConfiguredAiKey();

  const [embeddingHealth, llmHealth] = deep
    ? await Promise.all([checkEmbeddingProviderHealth(), checkLlmProviderHealth()])
    : [
        {
          status: keyConfigured ? ('configured' as const) : ('unhealthy' as const),
          provider: aiConfig.provider,
          model: aiConfig.embeddingModel,
          dimensions: aiConfig.embeddingDimension,
          error: keyConfigured ? undefined : 'API key not configured',
        },
        {
          status: keyConfigured ? ('configured' as const) : ('unhealthy' as const),
          provider: aiConfig.provider,
          model: aiConfig.llmModel,
          error: keyConfigured ? undefined : 'API key not configured',
        },
      ];

  const allHealthy =
    dbHealth.status === 'healthy' &&
    redisHealth.status === 'healthy' &&
    storageHealth.status === 'healthy' &&
    (deep
      ? embeddingHealth.status === 'healthy' && llmHealth.status === 'healthy'
      : keyConfigured);

  return NextResponse.json(
    {
      status: allHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      deepProbe: deep,
      services: {
        database: dbHealth,
        redis: redisHealth,
        storage: storageHealth,
        embeddings: embeddingHealth,
        llm: llmHealth,
      },
    },
    { status: allHealthy ? 200 : 503 }
  );
}
