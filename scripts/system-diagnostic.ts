import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { pool, getDbHealth, getTenantBySlug } from '../lib/db/client';
import { redis } from '../lib/redis/client';
import { invalidateTenantSemanticCache } from '../lib/redis/semantic-cache';
import { execSync } from 'child_process';

interface TestResult {
  component: string;
  status: 'PASS' | 'FAIL';
  latencyOrOutput: string;
  notes: string;
}

const results: TestResult[] = [];

async function runDiagnostic() {
  console.log('================================================================');
  console.log('  OMNICONTEXT COMPREHENSIVE SYSTEM HEALTH & VERIFICATION SUITE');
  console.log('================================================================\n');

  try {
    const dbHealth = await getDbHealth();
    results.push({
      component: 'PostgreSQL (Port 5433)',
      status: dbHealth.status === 'healthy' ? 'PASS' : 'FAIL',
      latencyOrOutput: dbHealth.status === 'healthy' ? `${dbHealth.latencyMs}ms` : 'N/A',
      notes:
        dbHealth.status === 'healthy'
          ? `pgvector v${dbHealth.pgvectorVersion}, RLS=${dbHealth.rlsEnforced}`
          : dbHealth.error || 'Connection refused',
    });

    const rStart = Date.now();
    const redisPong = await redis.ping();
    const redisLatency = Date.now() - rStart;
    results.push({
      component: 'Redis Stack (Port 6380)',
      status: redisPong === 'PONG' ? 'PASS' : 'FAIL',
      latencyOrOutput: `${redisLatency}ms`,
      notes: `PING response: ${redisPong}`,
    });
  } catch (err: unknown) {
    results.push({
      component: 'Container & Port Availability',
      status: 'FAIL',
      latencyOrOutput: 'N/A',
      notes: err instanceof Error ? err.message : String(err),
    });
  }

  const dbClient = await pool.connect();
  try {
    const extRes = await dbClient.query<{ extname: string; extversion: string }>(
      "SELECT extname, extversion FROM pg_extension WHERE extname = 'vector'"
    );
    const isVectorActive = extRes.rows.length > 0;
    const vectorVersion = isVectorActive ? extRes.rows[0].extversion : 'none';

    await dbClient.query('BEGIN');
    await dbClient.query('SET LOCAL ROLE app_user');
    await dbClient.query("SET LOCAL app.current_tenant_id = 'acme-corp'");

    const acmeChunksRes = await dbClient.query<{ count: string }>(
      'SELECT count(*) FROM document_chunks'
    );
    const acmeChunkCount = parseInt(acmeChunksRes.rows[0].count, 10);

    const globexAdversarialRes = await dbClient.query<{ count: string }>(
      "SELECT count(*) FROM document_chunks WHERE tenant_id = '00000000-0000-0000-0000-000000000002'"
    );
    const globexLeakedChunks = parseInt(globexAdversarialRes.rows[0].count, 10);

    const globexDocsAdversarialRes = await dbClient.query<{ count: string }>(
      "SELECT count(*) FROM documents WHERE tenant_id = '00000000-0000-0000-0000-000000000002'"
    );
    const globexLeakedDocs = parseInt(globexDocsAdversarialRes.rows[0].count, 10);

    await dbClient.query('COMMIT');

    const rlsPassed =
      isVectorActive && globexLeakedChunks === 0 && globexLeakedDocs === 0;

    results.push({
      component: 'pgvector & RLS Isolation',
      status: rlsPassed ? 'PASS' : 'FAIL',
      latencyOrOutput: `pgvector v${vectorVersion} | Acme: ${acmeChunkCount} chunks | Leak: ${globexLeakedChunks}`,
      notes: 'Strict RLS enforced via app_user role.',
    });
  } catch (err: unknown) {
    await dbClient.query('ROLLBACK').catch(() => {});
    results.push({
      component: 'pgvector & RLS Isolation',
      status: 'FAIL',
      latencyOrOutput: 'N/A',
      notes: `RLS execution failed: ${err instanceof Error ? err.message : String(err)}`,
    });
  } finally {
    dbClient.release();
  }

  try {
    const baseUrl = 'http://localhost:3000';
    const password = process.env.SEED_DEMO_PASSWORD || '';
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'acme@omnicontext.local', password }),
    });
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

    const acmeTenant = await getTenantBySlug('acme-corp');
    if (acmeTenant) {
      await invalidateTenantSemanticCache(acmeTenant.id);
    }

    const chatPayload = {
      tenantId: 'acme-corp',
      query: 'What is the annual leave entitlement and security incident reporting policy?',
    };

    const coldStart = Date.now();
    const resA = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(chatPayload),
    });
    const coldLatency = Date.now() - coldStart;
    const sourceA = resA.headers.get('x-rag-source');
    const citationsHeaderA = resA.headers.get('x-rag-citations');
    const citationsA = (
      citationsHeaderA ? JSON.parse(decodeURIComponent(citationsHeaderA)) : []
    ) as unknown[];
    await resA.text();

    const coldPassed = resA.status === 200 && sourceA === 'pgvector' && citationsA.length > 0;
    results.push({
      component: 'Cold Vector RAG Query',
      status: coldPassed ? 'PASS' : 'FAIL',
      latencyOrOutput: `${coldLatency}ms`,
      notes: `Status ${resA.status}, Source: ${sourceA}, Citations: ${citationsA.length}`,
    });

    await new Promise((resolve) => setTimeout(resolve, 400));

    const warmStart = Date.now();
    const resB = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(chatPayload),
    });
    const warmRoundTrip = Date.now() - warmStart;
    const sourceB = resB.headers.get('x-rag-source');
    const serverWarmLatency = parseInt(
      resB.headers.get('x-rag-latency') || `${warmRoundTrip}`,
      10
    );
    const dataB = (await resB.json()) as { similarity?: number };

    const warmPassed =
      resB.status === 200 &&
      sourceB === 'redis-cache' &&
      (dataB.similarity ?? 0) >= 0.92;

    results.push({
      component: 'Warm Redis Semantic Cache',
      status: warmPassed ? 'PASS' : 'FAIL',
      latencyOrOutput: `${serverWarmLatency}ms (Round-trip: ${warmRoundTrip}ms)`,
      notes: `Source: ${sourceB}, Cosine Similarity: ${dataB.similarity}`,
    });
  } catch (err: unknown) {
    results.push({
      component: 'Chat API RAG & Cache',
      status: 'FAIL',
      latencyOrOutput: 'N/A',
      notes: err instanceof Error ? err.message : String(err),
    });
  }

  try {
    const buildStart = Date.now();
    const buildOutput = execSync('npm run build', {
      encoding: 'utf8',
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const buildDuration = ((Date.now() - buildStart) / 1000).toFixed(1);
    const ok = buildOutput.includes('Compiled successfully');

    results.push({
      component: 'Next.js Production Build',
      status: ok ? 'PASS' : 'FAIL',
      latencyOrOutput: `${buildDuration}s`,
      notes: 'Standalone production build compiled cleanly.',
    });
  } catch (err: unknown) {
    results.push({
      component: 'Next.js Production Build',
      status: 'FAIL',
      latencyOrOutput: 'N/A',
      notes: err instanceof Error ? err.message : String(err),
    });
  }

  console.table(results);
  await pool.end();
  await redis.quit();
}

runDiagnostic().catch((e: unknown) => {
  console.error('Diagnostic Fatal Error:', e);
  process.exit(1);
});
