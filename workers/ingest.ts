import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'fs';
import path from 'path';
import os from 'os';
import { processAndIngestDocument } from '../lib/ai/ingestion';

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 2) {
    console.log('Usage: npx tsx workers/ingest.ts <filePath> <tenantSlugOrId>');
    console.log('Example: npx tsx workers/ingest.ts ./test-policy.txt acme-corp');
    process.exit(1);
  }

  const [rawFilePath, tenantParam] = args;
  let resolvedInput = rawFilePath.trim().replace(/^['"]|['"]$/g, '');
  if (resolvedInput.startsWith('~/') || resolvedInput === '~') {
    resolvedInput = path.join(os.homedir(), resolvedInput.slice(resolvedInput === '~' ? 1 : 2));
  }
  const filePath = path.isAbsolute(resolvedInput) ? resolvedInput : path.resolve(process.cwd(), resolvedInput);

  if (!fs.existsSync(filePath)) {
    console.error(`File not found: ${filePath}`);
    process.exit(1);
  }

  const fileName = path.basename(filePath);
  const fileBuffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();

  const mimeMap: Record<string, string> = {
    '.pdf': 'application/pdf',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.csv': 'text/csv',
  };

  const mimeType = mimeMap[ext] || 'application/octet-stream';

  console.log(`Ingesting '${fileName}' for tenant '${tenantParam}'...`);
  const result = await processAndIngestDocument({
    tenantId: tenantParam,
    fileName,
    mimeType,
    fileSize: fileBuffer.length,
    fileBuffer,
  });

  console.log('Ingestion Successful:');
  console.log(`  Document ID: ${result.document.id}`);
  console.log(`  Title: ${result.document.title}`);
  console.log(`  Status: ${result.document.status}`);
  console.log(`  Chunks: ${result.chunksIndexed}`);
  console.log(`  Tokens: ${result.totalTokens}`);
}

main().catch((err) => {
  console.error('Ingestion failed:', err);
  process.exit(1);
});
