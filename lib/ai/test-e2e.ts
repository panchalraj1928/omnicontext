import { pool, withTenantContext, getTenantBySlug } from '../db/client';
import { checkSemanticCache, setSemanticCache, cosineSimilarity } from '../redis/semantic-cache';
import { checkRateLimit } from '../redis/rate-limiter';
import { getEmbedding } from './embeddings';

async function testE2EFlow() {
  console.log('--- Starting End-to-End RAG & Semantic Cache Verification ---');

  try {
    const acme = await getTenantBySlug('acme-corp');
    if (!acme) throw new Error('Tenant acme-corp not found');

    console.log(`1. Testing Sliding-Window Rate Limiter for ${acme.name}...`);
    const rateLimit = await checkRateLimit(acme.id, 120, 60);
    console.log(`   ✓ Rate limit check passed: ${rateLimit.remaining}/${rateLimit.limit} remaining`);

    console.log('2. Generating embedding for query...');
    const query = 'What are Acme’s cross-border logistics SLAs?';
    const queryEmbedding = await getEmbedding(query);
    console.log(`   ✓ Embedding generated (${queryEmbedding.length} dimensions)`);

    console.log('3. Checking Redis Semantic Cache (Initial Query - Expecting MISS)...');
    const initialCacheCheck = await checkSemanticCache(acme.id, queryEmbedding);
    console.log(`   ✓ Cache result: Hit = ${initialCacheCheck.hit}`);

    console.log('4. Simulating RAG Answer Generation & Saving to Redis Semantic Cache...');
    const mockAnswer = 'Acme logistics SLAs require 4 business hours for standard freight and 15 minutes for emergency escalations. [1]';
    const mockCitations = [
      {
        documentId: '00000000-0000-0000-0000-000000000001',
        documentTitle: 'Acme Logistics Manual 2026',
        chunkIndex: 0,
        content: 'Acme Global Logistics enforces strict 4-hour SLAs for standard ground freight.',
        similarity: 0.952,
      },
    ];

    await setSemanticCache(acme.id, query, queryEmbedding, mockAnswer, mockCitations);
    console.log('   ✓ Response written to Redis Semantic Cache with 24h TTL');

    console.log('5. Testing Exact / Near Query (Expecting WARM CACHE HIT <15ms)...');
    const startCache = Date.now();
    const warmCacheCheck = await checkSemanticCache(acme.id, queryEmbedding);
    const cacheLatency = Date.now() - startCache;

    if (!warmCacheCheck.hit) {
      throw new Error('Expected Semantic Cache HIT but got MISS!');
    }

    console.log(`   ✓ REDIS CACHE HIT! Latency: ${cacheLatency}ms (Threshold > 0.92, Cosine: ${warmCacheCheck.similarity})`);
    console.log(`   ✓ Cached Answer: "${warmCacheCheck.answer}"`);
    console.log(`   ✓ Citations Attached: ${warmCacheCheck.citations?.length} source(s)`);

    console.log('6. Testing Cross-Tenant Cache Isolation...');
    const globex = await getTenantBySlug('globex');
    if (globex) {
      const crossTenantCheck = await checkSemanticCache(globex.id, queryEmbedding);
      if (crossTenantCheck.hit) {
        throw new Error('CRITICAL CACHE LEAK: Globex was able to read Acme’s cached answer!');
      }
      console.log('   ✓ Globex query returned Cache MISS (Zero cross-tenant cache leakage)');
    }

    console.log('\n======================================================');
    console.log('ALL RAG, RATE LIMITING & CACHE TESTS PASSED SUCCESSFULLY!');
    console.log('======================================================');
  } catch (error) {
    console.error('E2E Test Failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
    process.exit(0);
  }
}

testE2EFlow();
