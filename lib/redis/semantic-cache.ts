import crypto from 'crypto';
import { redis } from './client';
import { getAiConfig, EMBEDDING_DIMENSION } from '@/lib/ai/config';

export interface Citation {
  documentId: string;
  documentTitle: string;
  fileName?: string;
  chunkIndex: number;
  content: string;
  similarity: number;
  pageNumber?: number;
  sectionTitle?: string;
}

export interface CachedRAGResponse {
  query: string;
  embedding: number[];
  answer: string;
  citations: Citation[];
  createdAt: string;
  model: string;
  embeddingModel: string;
  kbVersion: string;
  permissionScope: string;
}

export interface SemanticCacheCheckResult {
  hit: boolean;
  similarity?: number;
  answer?: string;
  citations?: Citation[];
  originalQuery?: string;
  cachedAt?: string;
  kbVersion?: string;
}

/**
 * Compute cosine similarity between two float vectors.
 */
export function cosineSimilarity(vecA: number[], vecB: number[]): number {
  if (vecA.length !== vecB.length || vecA.length === 0) return 0;

  let dotProduct = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < vecA.length; i++) {
    dotProduct += vecA[i] * vecB[i];
    normA += vecA[i] * vecA[i];
    normB += vecB[i] * vecB[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) return 0;
  return dotProduct / denominator;
}

const DEFAULT_THRESHOLD = Number(
  process.env.SEMANTIC_CACHE_SIMILARITY_THRESHOLD || '0.92'
);

function getScopeKey(permissionScope = 'tenant-member'): string {
  const cfg = getAiConfig();
  const raw = `${cfg.provider}:${cfg.llmModel}:${cfg.embeddingModel}:${EMBEDDING_DIMENSION}:${permissionScope}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 12);
}

/**
 * Retrieve the tenant's current knowledge-base version counter.
 * Incrementing this immediately invalidates stale cached answers across document mutations.
 */
export async function getTenantKbVersion(tenantId: string): Promise<string> {
  try {
    const val = await redis.get(`kbver:${tenantId}`);
    if (val) return val;
    await redis.set(`kbver:${tenantId}`, '1', 'NX');
    return '1';
  } catch {
    return '1';
  }
}

export async function bumpTenantKbVersion(tenantId: string): Promise<string> {
  try {
    const next = await redis.incr(`kbver:${tenantId}`);
    return String(next);
  } catch {
    return String(Date.now());
  }
}

/**
 * Non-blocking Redis SCAN helper (avoids O(N) KEYS command blocking in production).
 */
async function scanKeys(pattern: string, limit = 500): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';

  do {
    const [nextCursor, batch] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 100);
    cursor = nextCursor;
    for (const k of batch) {
      keys.push(k);
      if (keys.length >= limit) {
        return keys;
      }
    }
  } while (cursor !== '0');

  return keys;
}

/**
 * Check if a semantically similar query was previously answered for this tenant,
 * scoped by tenantId, KB version, model/embedding fingerprint, and permission scope.
 */
export async function checkSemanticCache(
  tenantId: string,
  queryEmbedding: number[],
  threshold = DEFAULT_THRESHOLD,
  permissionScope = 'tenant-member'
): Promise<SemanticCacheCheckResult> {
  if (!tenantId || !Array.isArray(queryEmbedding) || queryEmbedding.length === 0) {
    return { hit: false };
  }

  try {
    const kbVersion = await getTenantKbVersion(tenantId);
    const scopeHash = getScopeKey(permissionScope);
    const pattern = `semcache:${tenantId}:v${kbVersion}:${scopeHash}:*`;

    const keys = await scanKeys(pattern, 200);
    if (keys.length === 0) {
      return { hit: false, kbVersion };
    }

    const pipeline = redis.pipeline();
    for (const key of keys) {
      pipeline.get(key);
    }

    const results = await pipeline.exec();
    if (!results) return { hit: false, kbVersion };

    const cfg = getAiConfig();
    let bestMatch: CachedRAGResponse | null = null;
    let highestSimilarity = -1;

    for (const [err, rawData] of results) {
      if (err || !rawData || typeof rawData !== 'string') continue;

      try {
        const item = JSON.parse(rawData) as CachedRAGResponse;
        if (!item.embedding || !Array.isArray(item.embedding)) continue;
        if (item.embedding.length !== queryEmbedding.length) continue;
        if (item.kbVersion !== kbVersion) continue;
        if (item.embeddingModel !== cfg.embeddingModel || item.model !== cfg.llmModel) continue;
        if (item.permissionScope !== permissionScope) continue;

        const similarity = cosineSimilarity(queryEmbedding, item.embedding);
        if (similarity > highestSimilarity) {
          highestSimilarity = similarity;
          bestMatch = item;
        }
      } catch {
        // Skip malformed cache entry
      }
    }

    if (bestMatch && highestSimilarity >= threshold) {
      return {
        hit: true,
        similarity: parseFloat(highestSimilarity.toFixed(4)),
        answer: bestMatch.answer,
        citations: bestMatch.citations,
        originalQuery: bestMatch.query,
        cachedAt: bestMatch.createdAt,
        kbVersion,
      };
    }

    return {
      hit: false,
      similarity: highestSimilarity > 0 ? parseFloat(highestSimilarity.toFixed(4)) : undefined,
      kbVersion,
    };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Redis error';
    console.warn(`[SemanticCache Warning] Redis search error: ${msg}`);
    return { hit: false };
  }
}

/**
 * Save a newly synthesized RAG response into Redis semantic cache.
 * TTL defaults to 24 hours (86,400 seconds).
 */
export async function setSemanticCache(
  tenantId: string,
  query: string,
  embedding: number[],
  answer: string,
  citations: Citation[],
  ttlSeconds = 86400,
  permissionScope = 'tenant-member'
): Promise<void> {
  if (!tenantId || !query.trim() || !answer.trim() || embedding.length === 0) return;

  try {
    const cfg = getAiConfig();
    const kbVersion = await getTenantKbVersion(tenantId);
    const scopeHash = getScopeKey(permissionScope);
    const hash = crypto
      .createHash('sha256')
      .update(query.trim().toLowerCase())
      .digest('hex')
      .slice(0, 16);
    const key = `semcache:${tenantId}:v${kbVersion}:${scopeHash}:${hash}`;

    const payload: CachedRAGResponse = {
      query,
      embedding,
      answer,
      citations,
      createdAt: new Date().toISOString(),
      model: cfg.llmModel,
      embeddingModel: cfg.embeddingModel,
      kbVersion,
      permissionScope,
    };

    await redis.set(key, JSON.stringify(payload), 'EX', ttlSeconds);
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Redis write error';
    console.warn(`[SemanticCache Warning] Failed to write cache entry: ${msg}`);
  }
}

/**
 * Invalidate all cached queries for a given tenant (e.g. upon document upload, reprocess, or deletion).
 * Bumps KB version atomically AND deletes existing keys via non-blocking SCAN.
 */
export async function invalidateTenantSemanticCache(tenantId: string): Promise<number> {
  await bumpTenantKbVersion(tenantId);
  const pattern = `semcache:${tenantId}:*`;
  try {
    const keys = await scanKeys(pattern, 1000);
    if (keys.length > 0) {
      await redis.del(...keys);
      return keys.length;
    }
    return 0;
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Redis delete error';
    console.warn(`[SemanticCache Warning] Failed to invalidate cache: ${msg}`);
    return 0;
  }
}

/**
 * Count active cached entries for the current KB version of a tenant.
 */
export async function getTenantCacheEntryCount(tenantId: string): Promise<number> {
  try {
    const kbVersion = await getTenantKbVersion(tenantId);
    const keys = await scanKeys(`semcache:${tenantId}:v${kbVersion}:*`, 500);
    return keys.length;
  } catch {
    return 0;
  }
}
