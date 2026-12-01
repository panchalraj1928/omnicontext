import crypto from 'crypto';
import { withTenantContext, resolveTenant, Document } from '@/lib/db/client';
import { parseDocumentBuffer } from '@/workers/parser';
import { chunkSections } from '@/workers/chunker';
import { getBatchEmbeddings, EMBEDDING_DIMENSION } from '@/lib/ai/embeddings';
import { getAiConfig, redactSecrets } from '@/lib/ai/config';
import { invalidateTenantSemanticCache } from '@/lib/redis/semantic-cache';
import { uploadDocumentToStorage, downloadDocumentFromStorage } from '@/lib/supabase/storage';
import { getObjectBuffer } from '@/lib/aws/s3';

export interface IngestDocumentOptions {
  tenantId: string;
  documentId?: string;
  title?: string;
  fileName: string;
  mimeType?: string;
  fileSize?: number;
  fileBuffer?: Buffer;
  textContent?: string;
  s3Key?: string;
  metadata?: Record<string, unknown>;
  forceReprocess?: boolean;
  chunkSize?: number;
  chunkOverlap?: number;
}

export interface IngestDocumentResult {
  success: boolean;
  document: Document;
  chunksIndexed: number;
  totalTokens: number;
  status: 'READY';
  deduplicated?: boolean;
}

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

async function markDocumentFailed(
  tenantId: string,
  documentId: string,
  errorMessage: string
): Promise<void> {
  try {
    await withTenantContext(tenantId, async (client) => {
      await client.query(
        `UPDATE documents
         SET status = 'FAILED',
             error_message = $1,
             updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3`,
        [redactSecrets(errorMessage).slice(0, 1000), documentId, tenantId]
      );
    });
  } catch (err) {
    console.error('[Ingestion] Could not update document FAILED status:', err);
  }
}

/**
 * End-to-End Ingestion Service:
 * Validates file -> Stores raw file -> Parses text (PDF/DOCX/TXT/MD/CSV) ->
 * Chunks with page numbers -> Batch embeds -> Stores in pgvector inside RLS transaction ->
 * Sets status READY (or FAILED on any error) -> Invalidates tenant semantic cache.
 */
export async function processAndIngestDocument(
  options: IngestDocumentOptions
): Promise<IngestDocumentResult> {
  const {
    tenantId: tenantParam,
    fileName,
    mimeType = 'text/plain',
    fileSize = 0,
    title,
    metadata = {},
    forceReprocess = false,
    chunkSize = 2000,
    chunkOverlap = 300,
  } = options;

  const tenant = await resolveTenant(tenantParam);
  if (!tenant) {
    throw new Error(`Tenant '${tenantParam}' not found.`);
  }

  const documentId = options.documentId || crypto.randomUUID();
  const safeFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const s3Key = options.s3Key || `tenants/${tenant.id}/${documentId}/${safeFileName}`;
  const docTitle = title?.trim() || fileName.replace(/\.[^/.]+$/, '');

  // 1. Obtain Raw File Buffer
  let buffer: Buffer;
  if (options.fileBuffer && options.fileBuffer.length > 0) {
    buffer = options.fileBuffer;
  } else if (options.textContent && options.textContent.length > 0) {
    buffer = Buffer.from(options.textContent, 'utf-8');
  } else if (options.s3Key) {
    try {
      buffer = await downloadDocumentFromStorage(options.s3Key);
    } catch {
      buffer = await getObjectBuffer(options.s3Key);
    }
  } else {
    throw new Error('No document content, buffer, or storage key provided for ingestion.');
  }

  if (buffer.length === 0) {
    throw new Error(`Document '${fileName}' is empty (0 bytes).`);
  }

  if (buffer.length > MAX_FILE_SIZE_BYTES) {
    throw new Error(`Document '${fileName}' exceeds the 50 MB size limit.`);
  }

  const effectiveFileSize = fileSize || buffer.length;
  const contentHash = crypto.createHash('sha256').update(buffer).digest('hex');

  // 2. Duplicate prevention check (same tenant, same file hash & READY status)
  if (!forceReprocess) {
    const existingReady = await withTenantContext<Document | null>(tenant.id, async (client) => {
      const res = await client.query<Document>(
        `SELECT * FROM documents
         WHERE tenant_id = $1
           AND status IN ('READY', 'COMPLETED')
           AND metadata->>'contentHash' = $2
           AND id <> $3
         LIMIT 1`,
        [tenant.id, contentHash, documentId]
      );
      return res.rows[0] || null;
    });

    if (existingReady) {
      return {
        success: true,
        document: existingReady,
        chunksIndexed: existingReady.total_chunks,
        totalTokens: existingReady.total_tokens,
        status: 'READY',
        deduplicated: true,
      };
    }
  }

  // 3. Persist original raw file before indexing
  await uploadDocumentToStorage(s3Key, buffer, mimeType);

  // 4. Create / update document record in PROCESSING state inside RLS transaction
  await withTenantContext(tenant.id, async (client) => {
    await client.query(
      `INSERT INTO documents (
        id, tenant_id, title, file_name, file_size, mime_type, s3_key, status,
        error_message, total_chunks, total_tokens, metadata, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'PROCESSING', NULL, 0, 0, $8, NOW())
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        file_name = EXCLUDED.file_name,
        file_size = EXCLUDED.file_size,
        mime_type = EXCLUDED.mime_type,
        s3_key = EXCLUDED.s3_key,
        status = 'PROCESSING',
        error_message = NULL,
        metadata = EXCLUDED.metadata,
        updated_at = NOW()`,
      [
        documentId,
        tenant.id,
        docTitle,
        fileName,
        effectiveFileSize,
        mimeType,
        s3Key,
        JSON.stringify({ ...metadata, contentHash }),
      ]
    );
  });

  try {
    // 5. Parse & Validate Document (PDF, DOCX, TXT, MD, CSV)
    const parsed = await parseDocumentBuffer(buffer, mimeType, fileName);

    // 6. Page-aware chunking
    const chunks = chunkSections(parsed.sections, {
      chunkSize,
      chunkOverlap,
    });

    if (chunks.length === 0) {
      throw new Error(`No indexable chunks created from document '${fileName}'.`);
    }

    // 7. Batch-generate embeddings (fails closed if AI provider fails)
    const embeddings = await getBatchEmbeddings(
      chunks.map((c) => c.content),
      'RETRIEVAL_DOCUMENT'
    );

    const cfg = getAiConfig();
    const enrichedMetadata = {
      ...metadata,
      contentHash,
      detectedFormat: parsed.detectedFormat,
      extractionMethod: parsed.extractionMethod,
      ocrApplied: parsed.ocrApplied,
      pageCount: parsed.pageCount,
      totalCharacters: parsed.totalCharacters,
      embeddingProvider: cfg.provider,
      embeddingModel: cfg.embeddingModel,
      embeddingDimension: EMBEDDING_DIMENSION,
      indexedAt: new Date().toISOString(),
    };

    // 8. Persist chunks + mark READY atomically inside tenant RLS transaction
    const document = await withTenantContext<Document>(tenant.id, async (client) => {
      await client.query(
        'DELETE FROM document_chunks WHERE document_id = $1 AND tenant_id = $2',
        [documentId, tenant.id]
      );

      let totalTokens = 0;
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i];
        const vectorLiteral = `[${embeddings[i].join(',')}]`;
        totalTokens += chunk.tokenCount;

        await client.query(
          `INSERT INTO document_chunks (
            tenant_id, document_id, chunk_index, content, token_count, embedding, metadata
          ) VALUES ($1, $2, $3, $4, $5, $6::vector, $7)`,
          [
            tenant.id,
            documentId,
            chunk.chunkIndex,
            chunk.content,
            chunk.tokenCount,
            vectorLiteral,
            JSON.stringify(chunk.metadata),
          ]
        );
      }

      const finalDocRes = await client.query<Document>(
        `UPDATE documents
         SET status = 'READY',
             total_chunks = $1,
             total_tokens = $2,
             error_message = NULL,
             metadata = $3,
             updated_at = NOW()
         WHERE id = $4 AND tenant_id = $5
         RETURNING *`,
        [chunks.length, totalTokens, JSON.stringify(enrichedMetadata), documentId, tenant.id]
      );

      return finalDocRes.rows[0];
    });

    // 9. Invalidate Tenant's Semantic Cache & bump KB version
    await invalidateTenantSemanticCache(tenant.id).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Cache invalidation warning';
      console.warn(`[Ingestion] Redis cache invalidation warning: ${msg}`);
    });

    return {
      success: true,
      document,
      chunksIndexed: chunks.length,
      totalTokens: document.total_tokens,
      status: 'READY',
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown ingestion failure';
    await markDocumentFailed(tenant.id, documentId, message);
    throw err;
  }
}

/**
 * Safely reprocess an existing stored document without destroying the original file.
 */
export async function reprocessStoredDocument(
  tenantParam: string,
  documentId: string
): Promise<IngestDocumentResult> {
  const tenant = await resolveTenant(tenantParam);
  if (!tenant) {
    throw new Error(`Tenant '${tenantParam}' not found.`);
  }

  const existing = await withTenantContext<Document | null>(tenant.id, async (client) => {
    const res = await client.query<Document>(
      'SELECT * FROM documents WHERE id = $1 AND tenant_id = $2 LIMIT 1',
      [documentId, tenant.id]
    );
    return res.rows[0] || null;
  });

  if (!existing) {
    throw new Error('Document not found or access denied.');
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = await downloadDocumentFromStorage(existing.s3_key);
  } catch {
    throw new Error(
      `Original file for '${existing.file_name}' is not available in storage (${existing.s3_key}). Please re-upload the original file.`
    );
  }

  return processAndIngestDocument({
    tenantId: tenant.id,
    documentId: existing.id,
    title: existing.title,
    fileName: existing.file_name,
    mimeType: existing.mime_type,
    fileSize: fileBuffer.length,
    fileBuffer,
    s3Key: existing.s3_key,
    metadata: existing.metadata || {},
    forceReprocess: true,
  });
}
