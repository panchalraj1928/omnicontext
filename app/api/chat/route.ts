import { NextRequest, NextResponse } from 'next/server';
import { resolveTenant } from '@/lib/db/client';
import { checkRateLimit } from '@/lib/redis/rate-limiter';
import {
  checkSemanticCache,
  setSemanticCache,
} from '@/lib/redis/semantic-cache';
import { recordChatTelemetry } from '@/lib/redis/telemetry';
import { getEmbedding } from '@/lib/ai/embeddings';
import { retrieveRelevantCitations } from '@/lib/ai/retrieval';
import { streamRAGResponse, ChatHistoryTurn } from '@/lib/ai/llm';
import { AiProviderError, getAiConfig, redactSecrets } from '@/lib/ai/config';

export async function POST(req: NextRequest) {
  const startTime = Date.now();
  let resolvedTenantId: string | null = null;

  try {
    const body = (await req.json()) as {
      tenantId?: string;
      query?: string;
      history?: ChatHistoryTurn[];
      bypassCache?: boolean;
      filterDocumentId?: string;
    };

    const { tenantId: tenantParam, query, history, bypassCache = false, filterDocumentId } = body;

    if (!tenantParam || typeof tenantParam !== 'string') {
      return NextResponse.json({ error: 'Missing required field: tenantId' }, { status: 400 });
    }
    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return NextResponse.json({ error: 'Query cannot be empty.' }, { status: 400 });
    }
    if (query.length > 4000) {
      return NextResponse.json({ error: 'Query exceeds maximum length of 4,000 characters.' }, { status: 400 });
    }

    const cleanQuery = query.trim();

    // 1. Resolve Tenant Context
    const tenant = await resolveTenant(tenantParam);
    if (!tenant) {
      return NextResponse.json(
        { error: `Tenant '${tenantParam}' does not exist.` },
        { status: 404 }
      );
    }
    resolvedTenantId = tenant.id;

    // 2. Atomic Sliding-Window Rate Limiting per Tenant
    const rateLimit = await checkRateLimit(tenant.id, tenant.rate_limit_rpm || 120, 60);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Rate limit exceeded (${rateLimit.limit} req/min). Please retry in ${rateLimit.resetSeconds}s.`,
          rateLimit,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(rateLimit.resetSeconds),
            'X-RateLimit-Limit': String(rateLimit.limit),
            'X-RateLimit-Remaining': '0',
          },
        }
      );
    }

    // 3. Generate Vector Embedding for Query (1,536 dims)
    const queryEmbedding = await getEmbedding(cleanQuery, 'RETRIEVAL_QUERY');
    const aiCfg = getAiConfig();

    // 4. Redis Semantic Cache Check (isolated by tenant, KB version, model & scope)
    // Skip semantic cache when multi-turn history is supplied or bypassCache is true
    const hasHistory = Array.isArray(history) && history.length > 0;
    if (!bypassCache && !hasHistory && !filterDocumentId) {
      const cacheStart = Date.now();
      const cacheResult = await checkSemanticCache(tenant.id, queryEmbedding);

      if (cacheResult.hit && cacheResult.answer) {
        const cacheLatency = Date.now() - cacheStart;
        await recordChatTelemetry({ tenantId: tenant.id, hit: true, latencyMs: cacheLatency });

        return NextResponse.json(
          {
            source: 'redis-cache',
            latencyMs: cacheLatency,
            similarity: cacheResult.similarity,
            answer: cacheResult.answer,
            citations: cacheResult.citations || [],
            originalQuery: cacheResult.originalQuery,
            model: aiCfg.llmModel,
            provider: aiCfg.provider,
          },
          {
            headers: {
              'X-RAG-Source': 'redis-cache',
              'X-RAG-Latency': String(cacheLatency),
              'X-RAG-Model': aiCfg.llmModel,
              'X-RateLimit-Remaining': String(rateLimit.remaining),
            },
          }
        );
      }
    }

    // 5. Cache Miss: Hybrid Retrieval (pgvector cosine + FTS + reranking) under RLS
    const { citations } = await retrieveRelevantCitations({
      tenantId: tenant.id,
      query: cleanQuery,
      queryEmbedding,
      topK: 5,
      filterDocumentId,
    });

    // 6. Synthesize Live Streaming Grounded LLM Response
    const { stream, fullTextPromise, modelUsed, provider } = await streamRAGResponse({
      query: cleanQuery,
      tenantName: tenant.name,
      citations,
      history,
      signal: req.signal,
    });

    const headerLatency = Date.now() - startTime;

    fullTextPromise
      .then(async (fullAnswer) => {
        const totalColdLatency = Date.now() - startTime;
        await recordChatTelemetry({ tenantId: tenant.id, hit: false, latencyMs: totalColdLatency });

        if (fullAnswer && citations.length > 0 && !hasHistory && !filterDocumentId) {
          await setSemanticCache(
            tenant.id,
            cleanQuery,
            queryEmbedding,
            fullAnswer,
            citations
          );
        }
      })
      .catch(async (err: unknown) => {
        await recordChatTelemetry({
          tenantId: tenant.id,
          hit: false,
          latencyMs: Date.now() - startTime,
          error: true,
        });
        const msg = err instanceof Error ? err.message : 'Stream completion error';
        console.warn('[Chat Stream Completion Warning]', redactSecrets(msg));
      });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-RAG-Source': 'pgvector',
        'X-RAG-Latency': String(headerLatency),
        'X-RAG-Model': modelUsed,
        'X-RAG-Provider': provider,
        'X-RAG-Citations': encodeURIComponent(JSON.stringify(citations)),
        'X-RateLimit-Remaining': String(rateLimit.remaining),
      },
    });
  } catch (error: unknown) {
    const safeMsg =
      error instanceof Error ? redactSecrets(error.message) : 'Internal RAG pipeline error';
    console.error('Chat endpoint error:', safeMsg);

    if (resolvedTenantId) {
      await recordChatTelemetry({
        tenantId: resolvedTenantId,
        hit: false,
        latencyMs: Date.now() - startTime,
        error: true,
      }).catch(() => {});
    }

    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { error: safeMsg, provider: error.provider },
        { status: error.statusCode >= 400 ? error.statusCode : 502 }
      );
    }

    return NextResponse.json({ error: safeMsg }, { status: 500 });
  }
}
