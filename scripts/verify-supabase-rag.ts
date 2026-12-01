import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'fs';
import path from 'path';

async function main() {
  const password = process.env.SEED_DEMO_PASSWORD || '';
  if (!password) {
    throw new Error('SEED_DEMO_PASSWORD must be configured in .env.local.');
  }

  const loginRes = await fetch('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'acme@omnicontext.local', password }),
  });
  if (!loginRes.ok) {
    throw new Error(`Login failed: HTTP ${loginRes.status}`);
  }
  const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];

  console.log('--- Step 1: Request Signed Upload URL ---');
  const filePath = path.join(process.cwd(), 'test-policy.txt');
  const fileBuffer = fs.readFileSync(filePath);
  const fileName = 'test-policy.txt';

  const presignRes = await fetch('http://localhost:3000/api/s3/presigned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      tenantId: 'acme-corp',
      fileName,
      mimeType: 'text/plain',
      fileSize: fileBuffer.length,
    }),
  });

  const presignData = (await presignRes.json()) as {
    success?: boolean;
    uploadUrl: string;
    documentId: string;
    s3Key: string;
  };
  if (!presignData.success) {
    throw new Error(`Failed to generate signed upload URL: ${JSON.stringify(presignData)}`);
  }

  console.log('\n--- Step 2: Upload File Buffer to Storage URL ---');
  const uploadUrl = presignData.uploadUrl.startsWith('/')
    ? `http://localhost:3000${presignData.uploadUrl}`
    : presignData.uploadUrl;

  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain', Cookie: cookie },
    body: fileBuffer,
  });
  console.log(`Upload status: ${uploadRes.status}`);

  console.log('\n--- Step 3: Trigger Ingestion & pgvector Embedding ---');
  const formData = new FormData();
  const blob = new Blob([fileBuffer], { type: 'text/plain' });
  formData.append('file', blob, fileName);
  formData.append('tenantId', 'acme-corp');
  formData.append('documentId', presignData.documentId);
  formData.append('title', 'test-policy');
  formData.append('s3Key', presignData.s3Key);

  const ingestRes = await fetch('http://localhost:3000/api/documents', {
    method: 'POST',
    headers: { Cookie: cookie },
    body: formData,
  });
  console.log('Ingestion status:', ingestRes.status);

  console.log('\n--- Step 4: Verify Document Status in Documents List ---');
  const listRes = await fetch('http://localhost:3000/api/documents?tenantId=acme-corp', {
    headers: { Cookie: cookie },
  });
  const listData = (await listRes.json()) as {
    documents?: Array<{ id: string; title: string; status: string; total_chunks: number }>;
  };
  const uploadedDoc = listData.documents?.find((d) => d.id === presignData.documentId);
  console.log(
    'Found Document:',
    uploadedDoc?.title,
    'Status:',
    uploadedDoc?.status,
    'Total Chunks:',
    uploadedDoc?.total_chunks
  );

  console.log('\n--- Step 5: Test Grounded RAG Query in /api/chat ---');
  const chatRes = await fetch('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({
      tenantId: 'acme-corp',
      query: 'What is the standard cross-border shipping SLA for express air freight according to policy?',
    }),
  });

  const source = chatRes.headers.get('x-rag-source');
  const textAnswer = await chatRes.text();
  console.log('Source:', source);
  console.log('Answer:\n', textAnswer);

  const passed =
    textAnswer.includes('48 to 72 hours') ||
    textAnswer.includes('48-72') ||
    textAnswer.includes('express air freight');
  console.log('\nVerification Passed:', passed);
}

main().catch(console.error);
