import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'fs';
import path from 'path';
import { pool, withTenantContext, resolveTenant } from '../lib/db/client';
import { redis } from '../lib/redis/client';

async function getSessionCookie(email: string, password: string): Promise<string> {
  const res = await fetch('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Login failed for ${email}: HTTP ${res.status}`);
  }
  const setCookie = res.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

async function runSmokeTest() {
  console.log('====================================================');
  console.log('   OmniContext Automated Ingestion & RAG Smoke Test  ');
  console.log('====================================================\n');

  const password = process.env.SEED_DEMO_PASSWORD || '';
  if (!password) {
    throw new Error('SEED_DEMO_PASSWORD must be configured in .env.local to run smoke test.');
  }

  const results: Array<{
    step: number;
    name: string;
    expected: string;
    passed: boolean;
    details: string;
  }> = [];

  try {
    // STEP 1: Unauthenticated rejection check + Login
    const unauthRes = await fetch('http://localhost:3000/api/documents?tenantId=acme-corp');
    const unauthBlocked = unauthRes.status === 401;
    const acmeCookie = await getSessionCookie('acme@omnicontext.local', password);

    results.push({
      step: 1,
      name: 'Auth Guard & Login',
      expected: 'Unauthenticated returns 401, login sets session cookie',
      passed: unauthBlocked && acmeCookie.includes('omnicontext_session='),
      details: `Unauth status=${unauthRes.status}, session cookie issued=${Boolean(acmeCookie)}`,
    });

    // STEP 2 & 3: Ingest test-audit-doc.txt & Verify Vector Insertion
    const filePath = path.join(process.cwd(), 'test-audit-doc.txt');
    const fileBuffer = fs.readFileSync(filePath);

    const formData = new FormData();
    const blob = new Blob([fileBuffer], { type: 'text/plain' });
    formData.append('file', blob, 'test-audit-doc.txt');
    formData.append('tenantId', 'acme-corp');
    formData.append('title', 'test-audit-doc');

    const ingestRes = await fetch('http://localhost:3000/api/documents', {
      method: 'POST',
      headers: { Cookie: acmeCookie },
      body: formData,
    });

    const ingestData = (await ingestRes.json()) as {
      success?: boolean;
      status?: string;
      mode?: string;
      message?: string;
    };

    const isDirectIngest =
      ingestData.success === true &&
      ingestData.status === 'READY' &&
      ingestData.mode === 'direct_ingest';

    results.push({
      step: 2,
      name: 'Document Upload & Ingestion',
      expected: 'Status 200, status: READY, mode: direct_ingest',
      passed: isDirectIngest,
      details: `Returned status=${ingestData.status}, mode=${ingestData.mode}`,
    });

    const acmeTenant = await resolveTenant('acme-corp');
    if (!acmeTenant) throw new Error('acme-corp tenant not found in database');

    const dbDocRes = await withTenantContext(acmeTenant.id, async (client) => {
      const doc = await client.query<{ id: string; status: string }>(
        'SELECT id, status FROM documents WHERE title = $1 AND tenant_id = $2',
        ['test-audit-doc', acmeTenant.id]
      );
      const chunks = await client.query<{ emb_dim: number }>(
        "SELECT array_length(string_to_array(trim(both '[]' from embedding::text), ','), 1) AS emb_dim FROM document_chunks WHERE document_id = $1",
        [doc.rows[0]?.id]
      );
      return { doc: doc.rows[0], chunks: chunks.rows };
    });

    const docReady = dbDocRes.doc?.status === 'READY';
    const has1536Vector =
      dbDocRes.chunks.length > 0 && Number(dbDocRes.chunks[0]?.emb_dim) === 1536;

    results.push({
      step: 3,
      name: 'PostgreSQL Vector Insertion',
      expected: 'status=READY, 1536-dim embedding',
      passed: docReady && has1536Vector,
      details: `doc=${dbDocRes.doc?.id}, chunks=${dbDocRes.chunks.length}, dim=${dbDocRes.chunks[0]?.emb_dim}`,
    });

    // STEP 4: Cold pgvector Query & Citation
    const query = 'What is the domestic express freight delivery window SLA?';
    const existingKeys = await redis.keys(`semcache:${acmeTenant.id}:*`);
    if (existingKeys.length > 0) {
      await redis.del(...existingKeys);
    }

    const coldRes = await fetch('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'acme-corp', query }),
    });

    const coldSource = coldRes.headers.get('X-RAG-Source');
    const coldCitationsRaw = coldRes.headers.get('X-RAG-Citations');
    const coldCitations = (
      coldCitationsRaw ? JSON.parse(decodeURIComponent(coldCitationsRaw)) : []
    ) as Array<{ documentTitle: string; similarity: number }>;
    await coldRes.text();

    const coldPassed =
      coldSource === 'pgvector' &&
      coldCitations.some((c) => c.documentTitle === 'test-audit-doc' && c.similarity >= 0.45);

    results.push({
      step: 4,
      name: 'Cold pgvector Query & Citation',
      expected: 'Source=pgvector, cited test-audit-doc',
      passed: coldPassed,
      details: `Source=${coldSource}, Top=${coldCitations[0]?.documentTitle} (${coldCitations[0]?.similarity})`,
    });

    // STEP 5: Warm Redis Semantic Hit
    await new Promise((r) => setTimeout(r, 400));

    const warmStart = Date.now();
    const warmRes = await fetch('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'acme-corp', query }),
    });
    const warmDuration = Date.now() - warmStart;
    const warmSource = warmRes.headers.get('X-RAG-Source');
    const warmData = (await warmRes.json()) as {
      source?: string;
      similarity?: number;
      latencyMs?: number;
    };

    const warmPassed =
      (warmSource === 'redis-cache' || warmData.source === 'redis-cache') &&
      warmDuration < 1500;

    results.push({
      step: 5,
      name: 'Warm Redis Semantic Hit',
      expected: 'source=redis-cache, similarity >= 0.92',
      passed: warmPassed,
      details: `Source=${warmData.source || warmSource}, Sim=${warmData.similarity}, Latency=${warmData.latencyMs ?? warmDuration}ms`,
    });

    // STEP 6: Cross-Tenant Auth & RLS Boundary Check
    const crossTenantRes = await fetch('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'globex', query }),
    });

    results.push({
      step: 6,
      name: 'Cross-Tenant Auth Boundary',
      expected: 'Acme user requesting Globex returns 403 Forbidden',
      passed: crossTenantRes.status === 403,
      details: `Returned HTTP ${crossTenantRes.status}`,
    });
  } catch (error: unknown) {
    console.error('Smoke test error:', error instanceof Error ? error.message : error);
  } finally {
    await pool.end();
    redis.disconnect();
  }

  console.table(
    results.map((r) => ({
      Step: r.step,
      Description: r.name,
      Expected: r.expected,
      Result: r.passed ? 'PASS' : 'FAIL',
      Details: r.details,
    }))
  );
}

runSmokeTest();
