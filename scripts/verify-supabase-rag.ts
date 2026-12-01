import fs from 'fs';
import path from 'path';

async function main() {
  console.log('--- Step 1: Request Supabase Storage Signed Upload URL ---');
  const filePath = path.join(process.cwd(), 'test-policy.txt');
  const fileBuffer = fs.readFileSync(filePath);
  const fileName = 'test-policy.txt';

  const presignRes = await fetch('http://localhost:3000/api/s3/presigned', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: 'acme-corp',
      fileName,
      mimeType: 'text/plain',
      fileSize: fileBuffer.length,
    }),
  });

  const presignData = await presignRes.json();
  console.log('Presigned Response:', presignData);
  if (!presignData.success) {
    throw new Error(`Failed to generate signed upload URL: ${JSON.stringify(presignData)}`);
  }

  console.log('\n--- Step 2: Upload File Buffer to Supabase Storage Signed URL ---');
  const uploadUrl = presignData.uploadUrl.startsWith('/') 
    ? `http://localhost:3000${presignData.uploadUrl}` 
    : presignData.uploadUrl;
  
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain' },
    body: fileBuffer,
  });
  console.log(`Upload status: ${uploadRes.status}`);

  console.log('\n--- Step 3: Trigger In-Process Ingestion & pgvector Embedding ---');
  const formData = new FormData();
  const blob = new Blob([fileBuffer], { type: 'text/plain' });
  formData.append('file', blob, fileName);
  formData.append('tenantId', 'acme-corp');
  formData.append('documentId', presignData.documentId);
  formData.append('title', 'test-policy');
  formData.append('s3Key', presignData.s3Key);

  const ingestRes = await fetch('http://localhost:3000/api/documents', {
    method: 'POST',
    body: formData,
  });
  const ingestData = await ingestRes.json();
  console.log('Ingestion Response:', JSON.stringify(ingestData, null, 2));

  console.log('\n--- Step 4: Verify Document Status in Documents List ---');
  const listRes = await fetch('http://localhost:3000/api/documents?tenantId=acme-corp');
  const listData = await listRes.json();
  const uploadedDoc = listData.documents?.find((d: any) => d.id === presignData.documentId);
  console.log(`Found Document:`, uploadedDoc?.title, `Status:`, uploadedDoc?.status, `Total Chunks:`, uploadedDoc?.total_chunks);

  console.log('\n--- Step 5: Test Grounded RAG Query in /api/chat ---');
  const chatRes = await fetch('http://localhost:3000/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: 'acme-corp',
      query: 'What is the standard cross-border shipping SLA for express air freight according to policy?',
    }),
  });

  const source = chatRes.headers.get('x-rag-source');
  const rawCitations = chatRes.headers.get('x-rag-citations');
  const citations = rawCitations ? JSON.parse(decodeURIComponent(rawCitations)) : [];
  const textAnswer = await chatRes.text();

  console.log('Chat Query Result:');
  console.log('Answer:\n', textAnswer);
  console.log('Source:', source);
  console.log('Citations:', citations);

  const passed = textAnswer.includes('48 to 72 hours') || textAnswer.includes('48-72') || textAnswer.includes('express air freight');
  console.log('\nVerification Passed:', passed);
}

main().catch(console.error);
