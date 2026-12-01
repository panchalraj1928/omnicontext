import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { pool, withTenantContext, resolveTenant } from '../lib/db/client';

async function runStabilizationTest() {
  console.log('===========================================================');
  console.log('   OmniContext Full-Stack Resolution & Stabilization Test  ');
  console.log('===========================================================\n');

  const baseUrl = 'http://localhost:3000';
  const tenantSlug = 'acme-corp';
  const password = process.env.SEED_DEMO_PASSWORD || '';
  if (!password) {
    throw new Error('SEED_DEMO_PASSWORD must be configured in .env.local.');
  }

  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'acme@omnicontext.local', password }),
  });
  if (!loginRes.ok) throw new Error(`Login failed: HTTP ${loginRes.status}`);
  const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

  const tenant = await resolveTenant(tenantSlug);
  if (!tenant) throw new Error(`Tenant '${tenantSlug}' not found.`);

  const testFileName = `stabilization-policy-${Date.now()}.txt`;
  const testContent = `Acme Enterprise Stabilization Standard 2026:
1. Cross-border express deliveries must reach delivery hubs within 48 to 72 hours.
2. Cold-chain biomedical supplies mandate active temperature logging between +2C and +8C.
3. Every document uploaded via the unified endpoint is indexed into pgvector with status READY.`;

  const testBuffer = Buffer.from(testContent, 'utf-8');

  // Step 1: Upload via /api/documents
  const formData = new FormData();
  const blob = new Blob([testBuffer], { type: 'text/plain' });
  formData.append('file', blob, testFileName);
  formData.append('tenantId', tenantSlug);
  formData.append('title', 'Stabilization Policy 2026');

  const uploadRes = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: formData,
  });

  const uploadStatus = uploadRes.status;
  const uploadData = (await uploadRes.json()) as {
    success?: boolean;
    status?: string;
    document?: { id: string; status: string };
  };

  const uploadPassed =
    (uploadStatus === 200 || uploadStatus === 201) &&
    uploadData.success === true &&
    uploadData.status === 'READY' &&
    Boolean(uploadData.document?.id) &&
    uploadData.document?.status === 'READY';

  // Step 2: Verify DB records
  const dbResult = await withTenantContext(tenant.id, async (client) => {
    const docQuery = await client.query<{
      id: string;
      status: string;
      total_chunks: number;
    }>(
      'SELECT id, status, total_chunks FROM documents WHERE id = $1 AND tenant_id = $2',
      [uploadData.document!.id, tenant.id]
    );

    const chunkQuery = await client.query<{ emb_dim: number }>(
      "SELECT array_length(string_to_array(trim(both '[]' from embedding::text), ','), 1) AS emb_dim FROM document_chunks WHERE document_id = $1 AND tenant_id = $2",
      [uploadData.document!.id, tenant.id]
    );

    return { doc: docQuery.rows[0], chunks: chunkQuery.rows };
  });

  const dbPassed =
    dbResult.doc?.status === 'READY' &&
    dbResult.chunks.length > 0 &&
    Number(dbResult.chunks[0]?.emb_dim) === 1536;

  // Step 3: Cold Query
  const queryText =
    'What is the standard delivery timeframe for cross-border express deliveries according to the Stabilization Policy 2026?';
  const chatColdRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ tenantId: tenantSlug, query: queryText }),
  });

  const coldSource = chatColdRes.headers.get('x-rag-source');
  const coldAnswer = await chatColdRes.text();
  const chatPassed =
    coldSource === 'pgvector' &&
    coldAnswer.includes('[1]') &&
    (coldAnswer.includes('48 to 72 hours') || coldAnswer.includes('48-72'));

  // Step 4: Warm Cache Hit
  await new Promise((r) => setTimeout(r, 400));

  const tStart = Date.now();
  const chatWarmRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ tenantId: tenantSlug, query: queryText }),
  });
  const tElapsed = Date.now() - tStart;

  const warmSource = chatWarmRes.headers.get('x-rag-source');
  const warmLatencyHeader = Number(chatWarmRes.headers.get('x-rag-latency')) || tElapsed;
  const warmJson = (await chatWarmRes.json()) as { source?: string };
  const cachePassed =
    (warmSource === 'redis-cache' || warmJson.source === 'redis-cache') &&
    warmLatencyHeader < 200;

  console.table([
    {
      Deliverable: 'Authenticated upload saves with status READY',
      Status: uploadPassed ? 'VERIFIED' : 'FAILED',
      Details: `status=${uploadStatus}, id=${uploadData.document?.id}`,
    },
    {
      Deliverable: 'Chunks & 1536-dim embeddings stored in pgvector',
      Status: dbPassed ? 'VERIFIED' : 'FAILED',
      Details: `${dbResult.chunks.length} chunks, dim=${dbResult.chunks[0]?.emb_dim}`,
    },
    {
      Deliverable: 'Cold query returns grounded citations ([1])',
      Status: chatPassed ? 'VERIFIED' : 'FAILED',
      Details: `source=${coldSource}`,
    },
    {
      Deliverable: 'Second identical query hits Redis Semantic Cache',
      Status: cachePassed ? 'VERIFIED' : 'FAILED',
      Details: `source=${warmSource}, latency=${warmLatencyHeader}ms`,
    },
  ]);

  await pool.end();
}

runStabilizationTest().catch((err) => {
  console.error('Stabilization Test Error:', err);
  process.exit(1);
});
