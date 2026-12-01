import crypto from 'crypto';
import { processAndIngestDocument } from '@/lib/ai/ingestion';
import type { Document } from '@/lib/db/client';

export interface IngestionJobPayload {
  jobId?: string;
  tenantId: string;
  documentId: string;
  title: string;
  fileName: string;
  s3Key: string;
  mimeType: string;
  fileSize: number;
  timestamp?: string;
  fileBuffer?: Buffer;
  textContent?: string;
  forceReprocess?: boolean;
}

export interface IngestionJobResult {
  success: boolean;
  fallback: boolean;
  mode: string;
  messageId: string;
  status: 'READY' | 'FAILED';
  document?: Document;
  error?: string;
}

/**
 * Direct in-process ingestion into PostgreSQL (pgvector).
 * Propagates real failures rather than synthesizing fake content.
 */
export async function enqueueIngestionJob(
  payload: IngestionJobPayload
): Promise<IngestionJobResult> {
  const jobId = payload.jobId || crypto.randomUUID();

  try {
    const result = await processAndIngestDocument({
      tenantId: payload.tenantId,
      documentId: payload.documentId,
      title: payload.title,
      fileName: payload.fileName,
      fileSize: payload.fileSize,
      mimeType: payload.mimeType,
      s3Key: payload.s3Key,
      fileBuffer: payload.fileBuffer,
      textContent: payload.textContent,
      forceReprocess: payload.forceReprocess,
    });

    return {
      success: true,
      fallback: true,
      mode: 'direct_ingest',
      messageId: `direct-${jobId}`,
      status: 'READY',
      document: result.document,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Document ingestion failed.';
    console.error(`[Ingestion Error] Direct ingestion failed for document ${payload.documentId}: ${message}`);
    return {
      success: false,
      fallback: true,
      mode: 'direct_ingest',
      messageId: `failed-${jobId}`,
      status: 'FAILED',
      error: message,
    };
  }
}
