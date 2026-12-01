import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import {
  SQSClient,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from '@aws-sdk/client-sqs';
import { Pool } from 'pg';
import { parseDocumentBuffer } from './parser';
import { chunkSections } from './chunker';
import { embedAndStoreChunks } from './embedder';
import { getObjectBuffer } from '../lib/aws/s3';
import { redactSecrets } from '../lib/ai/config';
import { invalidateTenantSemanticCache } from '../lib/redis/semantic-cache';

const QUEUE_URL =
  process.env.AWS_SQS_QUEUE_URL ||
  process.env.AWS_SQS_INGESTION_QUEUE_URL ||
  'http://localhost:4566/000000000000/document-ingestion-queue';

const sqs = new SQSClient({
  region: process.env.AWS_REGION || 'us-east-1',
  endpoint: process.env.AWS_ENDPOINT_URL || undefined,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || 'mock-access-key',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || 'mock-secret-key',
  },
});

const workerConnStr =
  process.env.DATABASE_URL ||
  `postgresql://${process.env.POSTGRES_USER || 'postgres'}:${process.env.POSTGRES_PASSWORD || 'postgres'}@localhost:${process.env.POSTGRES_PORT || '5433'}/${process.env.POSTGRES_DB || 'knowledge_db'}`;

const isWorkerCloudOrSsl =
  process.env.DATABASE_SSL === 'true' ||
  workerConnStr.includes('supabase.co') ||
  workerConnStr.includes('pooler.supabase.com') ||
  workerConnStr.includes('sslmode=require') ||
  workerConnStr.includes('amazonaws.com');

const pool = new Pool({
  connectionString: workerConnStr,
  ssl: isWorkerCloudOrSsl ? { rejectUnauthorized: false } : false,
});

interface WorkerJobPayload {
  tenantId: string;
  documentId: string;
  s3Key: string;
  fileName: string;
  mimeType: string;
  title?: string;
}

let isRunning = true;

async function processMessage(body: WorkerJobPayload): Promise<void> {
  const { tenantId, documentId, s3Key, fileName, mimeType } = body;

  if (!tenantId || !documentId || !s3Key || !fileName) {
    throw new Error('Malformed worker payload: missing tenantId, documentId, s3Key, or fileName.');
  }

  console.log(`[Worker] Starting processing for Doc: ${documentId} (${fileName}) Tenant: ${tenantId}`);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE app_user');
    await client.query("SELECT set_config('app.bypass_rls', 'off', true)");
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);

    await client.query(
      `UPDATE documents SET status = 'PROCESSING', error_message = NULL, updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
      [documentId, tenantId]
    );

    // Fetch raw file from storage — fail cleanly if missing rather than synthesizing fake content
    const fileBuffer = await getObjectBuffer(s3Key);

    const parsed = await parseDocumentBuffer(fileBuffer, mimeType, fileName);
    console.log(
      `[Worker] Extracted ${parsed.totalCharacters} chars across ${parsed.pageCount} pages (${parsed.extractionMethod})`
    );

    const chunks = chunkSections(parsed.sections, {
      chunkSize: 2000,
      chunkOverlap: 300,
    });
    console.log(`[Worker] Partitioned into ${chunks.length} page-aware chunks`);

    const stats = await embedAndStoreChunks(client, tenantId, documentId, chunks);

    await client.query('COMMIT');
    await invalidateTenantSemanticCache(tenantId).catch(() => 0);
    console.log(
      `[Worker] Successfully indexed Doc ${documentId}: ${stats.totalChunks} chunks, ${stats.totalTokens} tokens.`
    );
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => { });
    const safeMsg = err instanceof Error ? redactSecrets(err.message) : 'Worker parsing error';
    console.error(`[Worker Error] Ingestion failed for Doc ${documentId}: ${safeMsg}`);

    try {
      const errClient = await pool.connect();
      try {
        await errClient.query('BEGIN');
        await errClient.query('SET LOCAL ROLE app_user');
        await errClient.query("SELECT set_config('app.bypass_rls', 'off', true)");
        await errClient.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
        await errClient.query(
          `UPDATE documents SET status = 'FAILED', error_message = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
          [safeMsg, documentId, tenantId]
        );
        await errClient.query('COMMIT');
      } finally {
        errClient.release();
      }
    } catch (updateErr) {
      console.error('[Worker Error] Could not record failure status:', updateErr);
    }
  } finally {
    client.release();
  }
}

async function startWorkerLoop() {
  console.log('====================================================');
  console.log('Enterprise RAG Ingestion Worker Daemon Initialized');
  console.log(`Queue URL: ${QUEUE_URL}`);
  console.log('Listening for SQS document ingestion messages...');
  console.log('====================================================');

  while (isRunning) {
    try {
      const command = new ReceiveMessageCommand({
        QueueUrl: QUEUE_URL,
        MaxNumberOfMessages: 5,
        WaitTimeSeconds: 10,
        VisibilityTimeout: 120,
      });

      const response = await sqs.send(command);

      if (response.Messages && response.Messages.length > 0) {
        for (const message of response.Messages) {
          if (!message.Body) continue;

          try {
            const payload = JSON.parse(message.Body) as WorkerJobPayload;
            await processMessage(payload);

            if (message.ReceiptHandle) {
              await sqs.send(
                new DeleteMessageCommand({
                  QueueUrl: QUEUE_URL,
                  ReceiptHandle: message.ReceiptHandle,
                })
              );
            }
          } catch (msgErr: unknown) {
            console.error('[Worker] Error processing message payload:', msgErr);
          }
        }
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }

  console.log('[Worker] Graceful shutdown completed.');
}

process.on('SIGINT', () => {
  console.log('\n[Worker] Caught SIGINT. Exiting...');
  isRunning = false;
});

process.on('SIGTERM', () => {
  console.log('\n[Worker] Caught SIGTERM. Exiting...');
  isRunning = false;
});

startWorkerLoop();
