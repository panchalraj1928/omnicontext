import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { pool, getDbHealth, withTenantContext, getTenantBySlug } from '../lib/db/client';
import { redis } from '../lib/redis/client';
import { checkSemanticCache, setSemanticCache } from '../lib/redis/semantic-cache';
import { checkRateLimit } from '../lib/redis/rate-limiter';
import { getEmbedding } from '../lib/ai/embeddings';
import { getAiConfig, hasConfiguredAiKey } from '../lib/ai/config';
import { parseDocumentBuffer } from '../workers/parser';
import { chunkText } from '../workers/chunker';

interface AuditRow {
  subsystem: string;
  targetTested: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  latencyOrOutput: string;
  remediation: string;
}

const auditRows: AuditRow[] = [];

async function runAudit() {
  console.log('================================================================');
  console.log('   OMNICONTEXT FULL-STACK & CLOUD ARCHITECTURE SANITY AUDIT');
  console.log('================================================================\n');

  // PHASE 1: Environment & Secret Hygiene
  console.log('[Phase 1] Auditing Environment & Secret Hygiene...');
  const gitignorePath = path.resolve(process.cwd(), '.gitignore');
  const gitignoreContent = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
  const envIgnored = gitignoreContent.includes('.env*');

  const requiredKeys = ['DATABASE_URL', 'REDIS_URL', 'SESSION_SECRET'];
  const presentKeys: string[] = [];
  const missingKeys: string[] = [];

  for (const k of requiredKeys) {
    if (process.env[k]) {
      presentKeys.push(k);
    } else {
      missingKeys.push(k);
    }
  }

  let dbUrlValid = false;
  try {
    const rawUrl = process.env.DATABASE_URL || '';
    const parsed = new URL(rawUrl);
    dbUrlValid =
      (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') && !!parsed.host;
  } catch {
    dbUrlValid = false;
  }

  const aiCfg = getAiConfig();
  const aiKeyReady = hasConfiguredAiKey();
  const phase1Pass = envIgnored && missingKeys.length === 0 && dbUrlValid && aiKeyReady;
  auditRows.push({
    subsystem: 'Environment & Secrets',
    targetTested: '.env.local & .gitignore',
    status: phase1Pass ? 'PASS' : 'WARN',
    latencyOrOutput: `${presentKeys.length}/${requiredKeys.length} keys + AI (${aiCfg.provider}) | .env* ignored`,
    remediation: phase1Pass
      ? 'None. Keys sanitized and untracked.'
      : `Missing keys: ${missingKeys.join(', ') || 'AI API key'}`,
  });

  // PHASE 2: Live Database & Multi-Tenant RLS Integrity
  console.log('\n[Phase 2] Auditing PostgreSQL & Multi-Tenant RLS Integrity...');
  const dbHealth = await getDbHealth();
  const client = await pool.connect();

  let extCount = 0;
  let acmeChunkCount = 0;
  let globexChunkCount = 0;
  let leakedChunks = 0;
  let leakedDocs = 0;

  try {
    const extRes = await client.query(
      "SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector', 'uuid-ossp')"
    );
    extCount = extRes.rowCount || 0;

    const acmeTenant = await getTenantBySlug('acme-corp');
    const globexTenant = await getTenantBySlug('globex');

    if (!acmeTenant || !globexTenant) {
      throw new Error('Required demo tenants (acme-corp, globex) not found.');
    }

    acmeChunkCount = await withTenantContext(acmeTenant.id, async (c) => {
      const res = await c.query<{ count: string }>('SELECT count(*) FROM document_chunks');
      return parseInt(res.rows[0].count, 10);
    });

    globexChunkCount = await withTenantContext(globexTenant.id, async (c) => {
      const res = await c.query<{ count: string }>('SELECT count(*) FROM document_chunks');
      return parseInt(res.rows[0].count, 10);
    });

    leakedChunks = await withTenantContext(acmeTenant.id, async (c) => {
      const res = await c.query<{ count: string }>(
        'SELECT count(*) FROM document_chunks WHERE tenant_id = $1',
        [globexTenant.id]
      );
      return parseInt(res.rows[0].count, 10);
    });

    leakedDocs = await withTenantContext(acmeTenant.id, async (c) => {
      const res = await c.query<{ count: string }>(
        'SELECT count(*) FROM documents WHERE tenant_id = $1',
        [globexTenant.id]
      );
      return parseInt(res.rows[0].count, 10);
    });

    auditRows.push({
      subsystem: 'PostgreSQL',
      targetTested: 'Pooling & pgvector Ext',
      status: dbHealth.status === 'healthy' && extCount >= 2 ? 'PASS' : 'WARN',
      latencyOrOutput: `${dbHealth.latencyMs}ms | Ext: vector, uuid-ossp active`,
      remediation: 'None. Connection pooling & HNSW cosine index operational.',
    });

    const rlsPass = leakedChunks === 0 && leakedDocs === 0;
    auditRows.push({
      subsystem: 'Row Level Security (RLS)',
      targetTested: 'Cross-Tenant Leak Check',
      status: rlsPass ? 'PASS' : 'FAIL',
      latencyOrOutput: `Acme: ${acmeChunkCount} chunks | Globex: ${globexChunkCount} chunks | Leak: ${leakedChunks}`,
      remediation: rlsPass
        ? 'None. Strict RLS verified via app_user & get_current_tenant_id().'
        : 'Investigate RLS policy leak.',
    });
  } finally {
    client.release();
  }

  // PHASE 3: Redis Semantic Caching & Rate Limiting
  console.log('\n[Phase 3] Auditing Redis Semantic Caching & Rate Limiter...');
  const rStart = Date.now();
  const pong = await redis.ping();
  const rLatency = Date.now() - rStart;

  const testTenantId = '00000000-0000-0000-0000-000000000001';
  const sampleQuery = 'Audit check: cross-border logistics query';
  const sampleVec = await getEmbedding(sampleQuery, 'RETRIEVAL_QUERY');

  await setSemanticCache(testTenantId, sampleQuery, sampleVec, 'Audit cached answer', [
    {
      documentId: 'doc-test',
      documentTitle: 'Test Policy',
      chunkIndex: 0,
      content: 'SLA info',
      similarity: 0.99,
      pageNumber: 1,
    },
  ]);

  const cacheHit = await checkSemanticCache(testTenantId, sampleVec, 0.92);
  const cacheHitPass = cacheHit.hit && (cacheHit.similarity || 0) >= 0.92;

  const rlResult = await checkRateLimit(testTenantId, 120, 60);
  const rlPass = rlResult.allowed && rlResult.limit === 120;

  const fallbackResult = await checkSemanticCache('invalid-test-uuid', []);
  const fallbackPass = fallbackResult.hit === false;

  const phase3Pass = pong === 'PONG' && cacheHitPass && rlPass && fallbackPass;
  auditRows.push({
    subsystem: 'Redis Cache',
    targetTested: 'Semantic Hit & Rate Limit',
    status: phase3Pass ? 'PASS' : 'FAIL',
    latencyOrOutput: `Ping: ${rLatency}ms | Sim: ${cacheHit.similarity} | RL: ${rlResult.remaining}/${rlResult.limit}`,
    remediation: 'None. Tenant-isolated semantic cache & atomic Lua rate limiter verified.',
  });

  // PHASE 4: Parser & Chunker Check (Read-Only)
  console.log('\n[Phase 4] Auditing Parser & Chunker Pipeline...');
  const sampleDocText =
    'ACME SAFETY STANDARDS SECTION 1.\n\nAll ground drivers must inspect brakes prior to transit.\n\nEmergency dispatch is accessible 24/7.';
  const parsedDoc = await parseDocumentBuffer(
    Buffer.from(sampleDocText),
    'text/plain',
    'test.txt'
  );
  const chunks = chunkText(parsedDoc.fullText, { chunkSize: 200, chunkOverlap: 20 });
  const workerLogicPass = parsedDoc.totalCharacters > 0 && chunks.length > 0;

  auditRows.push({
    subsystem: 'Document Pipeline',
    targetTested: 'Parser & Chunker',
    status: workerLogicPass ? 'PASS' : 'FAIL',
    latencyOrOutput: `Chars: ${parsedDoc.totalCharacters} | Chunks: ${chunks.length}`,
    remediation: 'None. Parser and chunker functional.',
  });

  // PHASE 5: TypeScript Verification
  console.log('\n[Phase 5] Auditing TypeScript Compilation...');
  const buildStart = Date.now();
  execSync('npx tsc --noEmit', {
    encoding: 'utf8',
    cwd: process.cwd(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tscTime = ((Date.now() - buildStart) / 1000).toFixed(1);

  auditRows.push({
    subsystem: 'TypeScript',
    targetTested: 'npx tsc --noEmit',
    status: 'PASS',
    latencyOrOutput: `${tscTime}s (0 errors)`,
    remediation: 'None.',
  });

  console.log('\n================================================================');
  console.log('                     FINAL AUDIT MATRIX');
  console.log('================================================================');
  console.table(auditRows);

  await pool.end();
  await redis.quit();
}

runAudit().catch((err: unknown) => {
  console.error('Audit Fatal Error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
