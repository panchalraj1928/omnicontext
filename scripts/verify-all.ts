import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseDocumentBuffer, DocumentParsingError } from '../workers/parser';
import { chunkSections } from '../workers/chunker';
import { resolveSafeStoragePath } from '../lib/supabase/storage';
import { hashPassword, verifyPassword, signSessionToken, verifySessionToken } from '../lib/auth/session';
import { redactSecrets } from '../lib/ai/config';
import { pool, getDbHealth, getTenantBySlug, withTenantContext } from '../lib/db/client';
import { redis } from '../lib/redis/client';
import { getTenantKbVersion, invalidateTenantSemanticCache } from '../lib/redis/semantic-cache';

function buildTestPdf(pagesText: string[]): Buffer {
  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  const pageRefs = pagesText.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [ ${pageRefs} ] /Count ${pagesText.length} >>\nendobj\n`
  );
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  pagesText.forEach((txt, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    const escaped = txt.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const streamBody = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
    const compressed = zlib.deflateSync(Buffer.from(streamBody, 'latin1'));
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n${compressed.toString('latin1')}\nendstream\nendobj\n`
    );
  });
  let pdf = '%PDF-1.4\n% ReportLab Generated PDF document\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

interface TestSummaryRow {
  category: string;
  test: string;
  status: 'PASS' | 'FAIL';
  details: string;
}

const summary: TestSummaryRow[] = [];

async function record(category: string, test: string, fn: () => Promise<string>) {
  try {
    const details = await fn();
    summary.push({ category, test, status: 'PASS', details });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    summary.push({ category, test, status: 'FAIL', details: msg });
  }
}

async function main() {
  const baseUrl = process.env.TEST_BASE_URL || 'http://127.0.0.1:3005';
  const demoPassword = process.env.SEED_DEMO_PASSWORD || '';
  assert.ok(demoPassword, 'SEED_DEMO_PASSWORD must be configured in .env.local');

  // 1. UNIT TESTS
  await record('Unit: Parser', 'FlateDecode multi-page PDF extraction & page preservation', async () => {
    const pdfBuf = buildTestPdf([
      'Page one policy: Annual reimbursement limit is INR 1500.',
      'Page two security: Report incidents within 2 hours.',
    ]);
    const parsed = await parseDocumentBuffer(pdfBuf, 'application/pdf', 'sample.pdf');
    assert.equal(parsed.detectedFormat, 'pdf');
    assert.equal(parsed.extractionMethod, 'pdf-text');
    assert.equal(parsed.pageCount, 2);
    assert.ok(!parsed.fullText.includes('%PDF-1.4'));
    assert.ok(parsed.sections[0].text.includes('INR 1500'));
    assert.equal(parsed.sections[0].pageNumber, 1);
    assert.ok(parsed.sections[1].text.includes('within 2 hours'));
    assert.equal(parsed.sections[1].pageNumber, 2);
    return '2 pages extracted cleanly via pdf-text';
  });

  await record('Unit: Parser', 'DOCX extraction via mammoth', async () => {
    const docxPath =
      '.storage/documents/tenants/00000000-0000-0000-0000-000000000003/2130e221-a531-48e4-b067-c180b8225881/Zero_Bidding_Build_Plan.docx';
    const buf = fs.readFileSync(docxPath);
    const parsed = await parseDocumentBuffer(
      buf,
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'Zero_Bidding_Build_Plan.docx'
    );
    assert.equal(parsed.extractionMethod, 'mammoth-docx');
    assert.ok(parsed.fullText.includes('Zero Bidding: Build Plan'));
    return `${parsed.totalCharacters} chars across ${parsed.pageCount} sections`;
  });

  await record('Unit: Parser', 'Reject empty, corrupted, spoofed & legacy files', async () => {
    await assert.rejects(
      () => parseDocumentBuffer(Buffer.alloc(0), 'text/plain', 'empty.txt'),
      (e: unknown) => e instanceof DocumentParsingError && e.code === 'EMPTY_FILE'
    );
    await assert.rejects(
      () => parseDocumentBuffer(Buffer.from('not a pdf'), 'application/pdf', 'fake.pdf'),
      (e: unknown) => e instanceof DocumentParsingError && e.code === 'INVALID_SIGNATURE'
    );
    await assert.rejects(
      () => parseDocumentBuffer(Buffer.from('%PDF-1.4\ncorrupt bytes'), 'application/pdf', 'bad.pdf'),
      (e: unknown) => e instanceof DocumentParsingError && e.code === 'CORRUPTED_FILE'
    );
    await assert.rejects(
      () =>
        parseDocumentBuffer(
          Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
          'application/msword',
          'legacy.doc'
        ),
      (e: unknown) => e instanceof DocumentParsingError && e.code === 'UNSUPPORTED_FORMAT'
    );
    return 'All invalid/corrupt/unsupported signatures rejected cleanly';
  });

  await record('Unit: Chunker', 'Page-aware chunking preserves page numbers', async () => {
    const chunks = chunkSections([
      { text: 'First page alpha content.', pageNumber: 1, sectionTitle: 'Intro' },
      { text: 'Second page beta content.', pageNumber: 2, sectionTitle: 'Security' },
    ]);
    assert.equal(chunks.length, 2);
    assert.equal(chunks[0].metadata.page, 1);
    assert.equal(chunks[0].metadata.sectionTitle, 'Intro');
    assert.equal(chunks[1].metadata.page, 2);
    assert.equal(chunks[1].metadata.sectionTitle, 'Security');
    return 'Page numbers & section titles preserved across chunks';
  });

  await record('Unit: Security', 'Path traversal block, password hashing, session HMAC & secret redaction', async () => {
    assert.throws(() => resolveSafeStoragePath('../../etc/passwd'));
    assert.throws(() => resolveSafeStoragePath('/tenants/abc/doc/f.pdf'));
    const valid = resolveSafeStoragePath(
      'tenants/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002/doc.pdf'
    );
    assert.ok(valid.includes('.storage/documents/tenants/'));

    const hash = hashPassword('StrongPass!123');
    assert.equal(verifyPassword('StrongPass!123', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);

    const token = signSessionToken(
      { userId: 'u1', email: 'test@local', name: 'Test' },
      ['00000000-0000-0000-0000-000000000001']
    );
    const verified = verifySessionToken(token);
    assert.ok(verified && verified.userId === 'u1');
    assert.equal(verifySessionToken(`${token}tamper`), null);

    const redacted = redactSecrets('https://example.com?key=AQ.Ab8RN6SuperSecret1234567890');
    assert.ok(!redacted.includes('SuperSecret'));
    return 'Storage, scrypt, HMAC session, and log redaction verified';
  });

  // 2. POSTGRESQL & RLS ISOLATION (NON-DESTRUCTIVE)
  await record('DB: RLS', 'pgvector health & non-destructive cross-tenant RLS isolation', async () => {
    const health = await getDbHealth();
    assert.equal(health.status, 'healthy');
    assert.equal(health.rlsEnforced, true);

    const acme = await getTenantBySlug('acme-corp');
    const soylent = await getTenantBySlug('soylent-corp');
    assert.ok(acme && soylent);

    const check = await withTenantContext(acme.id, async (client) => {
      const roleRes = await client.query<{ current_user: string }>('SELECT current_user');
      const ownRes = await client.query<{ cnt: number }>('SELECT count(*)::int AS cnt FROM documents');
      const leakRes = await client.query<{ cnt: number }>(
        'SELECT count(*)::int AS cnt FROM documents WHERE tenant_id = $1',
        [soylent.id]
      );
      return {
        role: roleRes.rows[0].current_user,
        own: ownRes.rows[0].cnt,
        leak: leakRes.rows[0].cnt,
      };
    });
    assert.equal(check.role, 'app_user');
    assert.ok(check.own >= 2);
    assert.equal(check.leak, 0);
    return `role=${check.role}, acmeDocs=${check.own}, crossTenantLeak=${check.leak}`;
  });

  // 3. LIVE SERVER AUTHENTICATION & AUTHORIZATION
  await record('API: Health', 'GET /api/health?deep=1 checks DB, Redis, Storage, Embeddings & LLM', async () => {
    const res = await fetch(`${baseUrl}/api/health?deep=1`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      services: {
        database: { status: string; latencyMs: number };
        redis: { status: string; latencyMs: number };
        embeddings: { status: string; dimensions: number; latencyMs: number };
        llm: { status: string; model: string; latencyMs: number };
      };
    };
    assert.equal(body.status, 'healthy');
    assert.equal(body.services.embeddings.dimensions, 1536);
    return `DB ${body.services.database.latencyMs}ms, Redis ${body.services.redis.latencyMs}ms, Emb ${body.services.embeddings.latencyMs}ms, LLM ${body.services.llm.latencyMs}ms (${body.services.llm.model})`;
  });

  await record('API: AuthZ', 'Unauthenticated API & SSR requests fail closed', async () => {
    const [tRes, dRes, cRes, pRes, uRes, ssrRes] = await Promise.all([
      fetch(`${baseUrl}/api/tenants`),
      fetch(`${baseUrl}/api/documents?tenantId=acme-corp`),
      fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'acme-corp', query: 'hello' }),
      }),
      fetch(`${baseUrl}/api/s3/presigned`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: 'acme-corp', fileName: 'x.txt', fileSize: 10 }),
      }),
      fetch(
        `${baseUrl}/api/storage/upload?path=tenants/00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000002/a.txt`,
        { method: 'PUT', body: 'hi' }
      ),
      fetch(`${baseUrl}/acme-corp`, { redirect: 'manual' }),
    ]);

    assert.equal(tRes.status, 401);
    assert.equal(dRes.status, 401);
    assert.equal(cRes.status, 401);
    assert.equal(pRes.status, 401);
    assert.equal(uRes.status, 401);
    assert.equal(ssrRes.status, 307);
    assert.ok((ssrRes.headers.get('location') || '').includes('/login'));
    return 'All 5 API endpoints returned 401; SSR redirected 307 -> /login';
  });

  let acmeCookie = '';
  await record('API: AuthZ', 'Login as acme@omnicontext.local & verify cross-tenant 403 block', async () => {
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'acme@omnicontext.local', password: demoPassword }),
    });
    assert.equal(loginRes.status, 200);
    acmeCookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(acmeCookie.includes('omnicontext_session='));

    const tenantsRes = await fetch(`${baseUrl}/api/tenants`, {
      headers: { Cookie: acmeCookie },
    });
    assert.equal(tenantsRes.status, 200);
    const tenantsData = (await tenantsRes.json()) as { tenants: Array<{ slug: string }> };
    assert.deepEqual(
      tenantsData.tenants.map((t) => t.slug),
      ['acme-corp']
    );

    const [crossDocs, crossChat, crossSsr] = await Promise.all([
      fetch(`${baseUrl}/api/documents?tenantId=globex`, { headers: { Cookie: acmeCookie } }),
      fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
        body: JSON.stringify({ tenantId: 'globex', query: 'HIPAA' }),
      }),
      fetch(`${baseUrl}/globex`, { headers: { Cookie: acmeCookie } }),
    ]);

    assert.equal(crossDocs.status, 403);
    assert.equal(crossChat.status, 403);
    const ssrHtml = await crossSsr.text();
    assert.ok(ssrHtml.includes('403') && ssrHtml.includes('Tenant Access Denied'));
    return 'Tenant-scoped /api/tenants = [acme-corp]; Globex API=403, SSR=403 Access Denied';
  });

  // 4. LIVE RAG ACCURACY, COLD/WARM CACHE & CACHE INVALIDATION
  const acmeTenant = await getTenantBySlug('acme-corp');
  assert.ok(acmeTenant);

  const policyQuery =
    'According to Northstar Technologies Internal Handbook, how many paid annual leave days do full-time employees get, what is the internet reimbursement, training budget, and security incident reporting timeframe?';

  await record('E2E: RAG + Cache', 'Cold RAG query answers accurately with page citations & warms Redis cache', async () => {
    await invalidateTenantSemanticCache(acmeTenant.id);
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'acme-corp', query: policyQuery }),
    });
    assert.equal(res.status, 200);
    const source = res.headers.get('x-rag-source');
    const model = res.headers.get('x-rag-model');
    const citationsRaw = res.headers.get('x-rag-citations');
    const citations = JSON.parse(decodeURIComponent(citationsRaw || '[]')) as Array<{
      documentTitle: string;
      pageNumber: number;
      similarity: number;
    }>;
    const answer = await res.text();
    const coldMs = Date.now() - t0;

    assert.equal(source, 'pgvector');
    assert.ok(citations.length >= 2);
    assert.ok(citations.some((c) => c.documentTitle.includes('OmniContext_Demo_Company_Policies') && c.pageNumber === 1));
    assert.ok(citations.some((c) => c.documentTitle.includes('OmniContext_Demo_Company_Policies') && c.pageNumber === 2));
    assert.ok(answer.includes('26'), `Expected '26' in answer: ${answer}`);
    assert.ok(answer.includes('2,200') || answer.includes('2200'));
    assert.ok(answer.includes('32,000') || answer.includes('32000'));
    assert.ok(answer.includes('60'));
    return `Cold ${coldMs}ms (${model}), ${citations.length} citations (pages ${citations.map((c) => c.pageNumber).join(',')})`;
  });

  await record('E2E: RAG + Cache', 'Warm Redis Semantic Cache hit serves cached answer rapidly', async () => {
    await new Promise((r) => setTimeout(r, 400));
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'acme-corp', query: policyQuery }),
    });
    const roundTripMs = Date.now() - t0;
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-rag-source'), 'redis-cache');
    const body = (await res.json()) as {
      source: string;
      latencyMs: number;
      similarity: number;
      citations: Array<{ pageNumber: number }>;
    };
    assert.equal(body.source, 'redis-cache');
    assert.ok(body.similarity >= 0.99);
    assert.ok(body.citations.length >= 2);
    return `Warm cache hit: server=${body.latencyMs}ms, roundTrip=${roundTripMs}ms, sim=${body.similarity}`;
  });

  await record('E2E: RAG Grounding', 'Out-of-scope query acknowledges insufficient evidence without hallucinating', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({
        tenantId: 'acme-corp',
        query: 'What is the submarine fleet docking fee schedule for Antarctica?',
      }),
    });
    assert.equal(res.status, 200);
    const answer = await res.text();
    assert.ok(
      /not find|insufficient|no relevant|do not contain|not mentioned/i.test(answer),
      `Expected refusal, got: ${answer}`
    );
    return `Grounded refusal verified: "${answer.slice(0, 90)}..."`;
  });

  await record('E2E: PDF + Cache Inval', 'Upload temp PDF -> verify READY + KB version bump -> preview -> reprocess -> delete', async () => {
    const kbBefore = await getTenantKbVersion(acmeTenant.id);
    const tempPdf = buildTestPdf([
      'Temporary Verification Document Page 1: Quantum widget quota is 42 units.',
      'Temporary Verification Document Page 2: Escalation contact is duty-officer-99.',
    ]);
    const formData = new FormData();
    formData.append(
      'file',
      new Blob([new Uint8Array(tempPdf)], { type: 'application/pdf' }),
      'temp-verify-lifecycle.pdf'
    );
    formData.append('tenantId', 'acme-corp');
    formData.append('title', 'Temp Verify Lifecycle');

    const uploadRes = await fetch(`${baseUrl}/api/documents`, {
      method: 'POST',
      headers: { Cookie: acmeCookie },
      body: formData,
    });
    assert.equal(uploadRes.status, 200);
    const uploadJson = (await uploadRes.json()) as {
      documentId: string;
      status: string;
      chunksIndexed: number;
    };
    assert.equal(uploadJson.status, 'READY');
    assert.equal(uploadJson.chunksIndexed, 2);

    const kbAfterUpload = await getTenantKbVersion(acmeTenant.id);
    assert.notEqual(kbAfterUpload, kbBefore);

    // Preview chunks & page numbers
    const prevRes = await fetch(
      `${baseUrl}/api/documents/${uploadJson.documentId}?tenantId=acme-corp`,
      { headers: { Cookie: acmeCookie } }
    );
    assert.equal(prevRes.status, 200);
    const prevJson = (await prevRes.json()) as {
      chunks: Array<{ content: string; metadata: { page?: number } }>;
    };
    assert.equal(prevJson.chunks.length, 2);
    assert.equal(prevJson.chunks[0].metadata.page, 1);
    assert.equal(prevJson.chunks[1].metadata.page, 2);
    assert.ok(prevJson.chunks[0].content.includes('42 units'));

    // Previous cached query must now MISS Redis cache (invalidated by upload)
    const afterUploadChat = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: acmeCookie },
      body: JSON.stringify({ tenantId: 'acme-corp', query: policyQuery }),
    });
    assert.equal(afterUploadChat.headers.get('x-rag-source'), 'pgvector');
    await afterUploadChat.text();

    // Reprocess document
    const reprocRes = await fetch(
      `${baseUrl}/api/documents/${uploadJson.documentId}?tenantId=acme-corp`,
      { method: 'POST', headers: { Cookie: acmeCookie } }
    );
    assert.equal(reprocRes.status, 200);

    // Delete temporary document & confirm cache invalidation
    const delRes = await fetch(
      `${baseUrl}/api/documents/${uploadJson.documentId}?tenantId=acme-corp`,
      { method: 'DELETE', headers: { Cookie: acmeCookie } }
    );
    assert.equal(delRes.status, 200);
    const kbAfterDelete = await getTenantKbVersion(acmeTenant.id);
    assert.notEqual(kbAfterDelete, kbAfterUpload);

    return `Upload READY (2 chunks, p1-p2), KB v${kbBefore}->v${kbAfterUpload}->v${kbAfterDelete}, preview/reprocess/delete OK`;
  });

  console.log('\n================================================================');
  console.log('         OMNICONTEXT COMPREHENSIVE VERIFICATION REPORT');
  console.log('================================================================');
  console.table(summary);

  const failed = summary.filter((r) => r.status === 'FAIL');
  await pool.end();
  await redis.quit();

  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch(async (err: unknown) => {
  console.error('Fatal verification error:', err);
  await pool.end().catch(() => {});
  redis.disconnect();
  process.exit(1);
});
