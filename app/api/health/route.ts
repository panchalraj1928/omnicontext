import { NextRequest, NextResponse } from 'next/server';
import { getDbHealth } from '@/lib/db/client';
import { getRedisHealth } from '@/lib/redis/client';
import { getStorageHealth } from '@/lib/supabase/storage';
import { checkEmbeddingProviderHealth } from '@/lib/ai/embeddings';
import { checkLlmProviderHealth } from '@/lib/ai/llm';
import { getAiConfig, hasConfiguredAiKey } from '@/lib/ai/config';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const deep = searchParams.get('deep') === '1' || searchParams.get('deep') === 'true';

  const [dbHealth, redisHealthRaw, storageHealth] = await Promise.all([
    getDbHealth(),
    getRedisHealth(),
    getStorageHealth(),
  ]);

  const redisHealth = {
    status: redisHealthRaw.healthy ? ('healthy' as const) : ('unhealthy' as const),
    latencyMs: redisHealthRaw.latencyMs,
    ...(redisHealthRaw.error ? { error: redisHealthRaw.error } : {}),
  };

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
