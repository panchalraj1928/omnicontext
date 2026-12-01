import fs from 'fs';
import path from 'path';
import { withTenantContext, resolveTenant } from '../lib/db/client';

async function runStabilizationTest() {
  console.log('===========================================================');
  console.log('   OmniContext Full-Stack Resolution & Stabilization Test  ');
  console.log('===========================================================\n');

  const baseUrl = 'http://localhost:3000';
  const tenantSlug = 'acme-corp';

  // 1. Resolve tenant
  const tenant = await resolveTenant(tenantSlug);
  if (!tenant) throw new Error(`Tenant '${tenantSlug}' not found.`);

  // 2. Prepare test file
  const testFileName = `stabilization-policy-${Date.now()}.txt`;
  const testContent = `Acme Enterprise Stabilization Standard 2026:
1. Cross-border express deliveries must reach delivery hubs within 48 to 72 hours.
2. Cold-chain biomedical supplies mandate active temperature logging between +2C and +8C.
3. Every document uploaded via the unified endpoint is indexed into Supabase pgvector with status READY.`;
  
  const testBuffer = Buffer.from(testContent, 'utf-8');

  // Test Step 1: Upload via Unified /api/documents endpoint (multipart/form-data)
  console.log('[Test 1] Testing unified file upload (multipart/form-data) to /api/documents...');
  const formData = new FormData();
  const blob = new Blob([testBuffer], { type: 'text/plain' });
  formData.append('file', blob, testFileName);
  formData.append('tenantId', tenantSlug);
  formData.append('title', 'Stabilization Policy 2026');

  const uploadRes = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    body: formData,
  });

  const uploadStatus = uploadRes.status;
  const uploadData = await uploadRes.json();
  console.log(`  Upload HTTP status: ${uploadStatus}`);
  console.log(`  Upload JSON payload:`, JSON.stringify(uploadData, null, 2));

  const uploadPassed = (uploadStatus === 200 || uploadStatus === 201) &&
    uploadData.success === true &&
    uploadData.status === 'READY' &&
    uploadData.document?.id &&
    uploadData.document?.status === 'READY';

  console.log(`  -> Step 1 Passed: ${uploadPassed}\n`);

  // Test Step 2: Query Supabase documents & document_chunks in PostgreSQL
  console.log('[Test 2] Verifying Supabase documents & document_chunks tables in PostgreSQL...');
  const dbResult = await withTenantContext(tenant.id, async (client) => {
    const docQuery = await client.query(
      `SELECT id, tenant_id, title, status, total_chunks, total_tokens 
       FROM documents WHERE id = $1 AND tenant_id = $2`,
      [uploadData.document.id, tenant.id]
    );

    const chunkQuery = await client.query(
      `SELECT id, chunk_index, token_count, 
              array_length(string_to_array(trim(both '[]' from embedding::text), ','), 1) as emb_dim,
              content
       FROM document_chunks 
       WHERE document_id = $1 AND tenant_id = $2`,
      [uploadData.document.id, tenant.id]
    );

    return {
      doc: docQuery.rows[0],
      chunks: chunkQuery.rows,
    };
  });

  const docInDb = dbResult.doc;
  const chunksInDb = dbResult.chunks;
  console.log(`  Document in DB: id=${docInDb?.id}, status=${docInDb?.status}, chunksCount=${docInDb?.total_chunks}`);
  console.log(`  Chunks count: ${chunksInDb.length}, Embedding dimension: ${chunksInDb[0]?.emb_dim}`);

  const dbPassed = docInDb?.status === 'READY' &&
    chunksInDb.length > 0 &&
    Number(chunksInDb[0]?.emb_dim) === 1536;

  console.log(`  -> Step 2 Passed: ${dbPassed}\n`);

  // Test Step 3: Cold Query to /api/chat verifying pgvector retrieval & citation badges
  console.log('[Test 3] Testing cold query to /api/chat with inline citations ([1])...');
  const queryText = 'What is the standard delivery timeframe for cross-border express deliveries according to the Stabilization Policy 2026?';
  const chatColdRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: tenantSlug,
      query: queryText,
    }),
  });

  const coldSource = chatColdRes.headers.get('x-rag-source');
  const coldCitationsRaw = chatColdRes.headers.get('x-rag-citations');
  const coldCitations = coldCitationsRaw ? JSON.parse(decodeURIComponent(coldCitationsRaw)) : [];
  const coldAnswer = await chatColdRes.text();

  console.log(`  Cold Source Header: ${coldSource}`);
  console.log(`  Cold Citations Count: ${coldCitations.length}`);
  console.log(`  Cold Citations Top Match: ${coldCitations[0]?.documentTitle} (similarity: ${coldCitations[0]?.similarity})`);
  console.log(`  Cold Answer Snippet:\n    ${coldAnswer.replace(/\n/g, '\n    ')}`);

  const hasCitationBadge = coldAnswer.includes('[1]');
  const hasExpectedAnswer = coldAnswer.includes('48 to 72 hours') || coldAnswer.includes('48-72');
  const chatPassed = coldSource === 'pgvector' && hasCitationBadge && hasExpectedAnswer;

  console.log(`  -> Step 3 Passed: ${chatPassed} (Source=pgvector, Has Badge [1]=${hasCitationBadge})\n`);

  // Test Step 4: Second identical query returns from Redis Semantic Cache (<15ms)
  console.log('[Test 4] Testing second query for Redis Semantic Cache hit (<15ms)...');
  // Brief delay to allow background cache writeback to conclude
  await new Promise((r) => setTimeout(r, 200));

  const tStart = Date.now();
  const chatWarmRes = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: tenantSlug,
      query: queryText,
    }),
  });
  const tElapsed = Date.now() - tStart;

  const warmSource = chatWarmRes.headers.get('x-rag-source');
  const warmLatencyHeader = Number(chatWarmRes.headers.get('x-rag-latency')) || tElapsed;
  const warmJson = await chatWarmRes.json();

  console.log(`  Warm Source Header: ${warmSource}`);
  console.log(`  Warm Latency: ${warmLatencyHeader} ms (Network roundtrip: ${tElapsed} ms)`);
  console.log(`  Warm Answer Snippet: ${warmJson.answer?.slice(0, 120)}...`);

  const cachePassed = (warmSource === 'redis-cache' || warmJson.source === 'redis-cache') && warmLatencyHeader < 15;
  console.log(`  -> Step 4 Passed: ${cachePassed}\n`);

  // Final summary
  console.log('===========================================================');
  console.log('                 STABILIZATION AUDIT RESULTS                ');
  console.log('===========================================================');
  console.table([
    {
      Deliverable: 'UI/API file upload saves to Supabase documents with status READY',
      Status: uploadPassed ? 'VERIFIED' : 'FAILED',
      Details: `status=200, doc.status='READY', id=${uploadData.document?.id}`,
    },
    {
      Deliverable: 'Chunks and vector embeddings appear in document_chunks',
      Status: dbPassed ? 'VERIFIED' : 'FAILED',
      Details: `${chunksInDb.length} chunks, 1536-dim vector embedding`,
    },
    {
      Deliverable: 'Chat endpoint retrieves answers with citation badges ([1], [2])',
      Status: chatPassed ? 'VERIFIED' : 'FAILED',
      Details: `pgvector cold hit, answered 48 to 72 hours with badge [1]`,
    },
    {
      Deliverable: 'Second identical question returns from Redis Semantic Cache (<15ms)',
      Status: cachePassed ? 'VERIFIED' : 'FAILED',
      Details: `source=redis-cache, latency=${warmLatencyHeader}ms (<15ms)`,
    },
  ]);
}

runStabilizationTest().catch((err) => {
  console.error('Stabilization Test Error:', err);
  process.exit(1);
});
