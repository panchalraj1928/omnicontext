import { NextRequest, NextResponse } from 'next/server';
import { withTenantContext, resolveTenant, isValidUuid, Document } from '@/lib/db/client';
import { deleteS3Object } from '@/lib/aws/s3';
import { invalidateTenantSemanticCache } from '@/lib/redis/semantic-cache';
import { reprocessStoredDocument } from '@/lib/ai/ingestion';
import { DocumentParsingError } from '@/workers/parser';
import { AiProviderError } from '@/lib/ai/config';

interface ChunkPreviewRow {
  id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  metadata: Record<string, unknown>;
}

/**
 * GET /api/documents/[id]?tenantId=... — Document metadata + extracted chunk preview
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const tenantParam = searchParams.get('tenantId');

    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid document ID format.' }, { status: 400 });
    }
    if (!tenantParam) {
      return NextResponse.json({ error: 'Missing tenantId query parameter.' }, { status: 400 });
    }

    const tenant = await resolveTenant(tenantParam);
    if (!tenant) {
      return NextResponse.json({ error: `Tenant '${tenantParam}' not found.` }, { status: 404 });
    }

    const preview = await withTenantContext<{
      document: Document;
      chunks: ChunkPreviewRow[];
    } | null>(tenant.id, async (client) => {
      const docRes = await client.query<Document>(
        'SELECT * FROM documents WHERE id = $1 AND tenant_id = $2 LIMIT 1',
        [id, tenant.id]
      );
      if (docRes.rowCount === 0) return null;

      const chunkRes = await client.query<ChunkPreviewRow>(
        `SELECT id, chunk_index, content, token_count, metadata
         FROM document_chunks
         WHERE document_id = $1 AND tenant_id = $2
         ORDER BY chunk_index ASC`,
        [id, tenant.id]
      );

      return {
        document: docRes.rows[0],
        chunks: chunkRes.rows,
      };
    });

    if (!preview) {
      return NextResponse.json(
        { error: 'Document not found or access denied by RLS policy.' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      document: preview.document,
      chunks: preview.chunks,
    });
  } catch (error: unknown) {
    console.error('Error loading document preview:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to load document preview.' },
      { status: 500 }
    );
  }
}

/**
 * POST /api/documents/[id]?tenantId=... — Safely reprocess stored document
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    let tenantParam = searchParams.get('tenantId');

    if (!tenantParam) {
      try {
        const body = (await req.json()) as { tenantId?: string };
        tenantParam = body.tenantId || null;
      } catch {
        // Empty body is fine when tenantId is in query string
      }
    }

    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid document ID format.' }, { status: 400 });
    }
    if (!tenantParam) {
      return NextResponse.json({ error: 'Missing tenantId parameter.' }, { status: 400 });
    }

    const result = await reprocessStoredDocument(tenantParam, id);
    return NextResponse.json({
      success: true,
      status: result.status,
      document: result.document,
      chunksIndexed: result.chunksIndexed,
      totalTokens: result.totalTokens,
      message: `Reprocessed '${result.document.title}' (${result.chunksIndexed} chunks).`,
    });
  } catch (error: unknown) {
    console.error('Error reprocessing document:', error);

    if (error instanceof DocumentParsingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: 422 });
    }
    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { error: error.message, provider: error.provider },
        { status: error.statusCode >= 400 ? error.statusCode : 502 }
      );
    }

    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to reprocess document.' },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/documents/[id]?tenantId=... — Delete document, chunks, storage object & invalidate cache
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { searchParams } = new URL(req.url);
    const tenantParam = searchParams.get('tenantId');

    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid document ID format.' }, { status: 400 });
    }
    if (!tenantParam) {
      return NextResponse.json(
        { error: 'Missing tenantId query parameter.' },
        { status: 400 }
      );
    }

    const tenant = await resolveTenant(tenantParam);
    if (!tenant) {
      return NextResponse.json(
        { error: `Tenant '${tenantParam}' not found.` },
        { status: 404 }
      );
    }

    const deletedDoc = await withTenantContext<Document | null>(tenant.id, async (client) => {
      const fetchRes = await client.query<Document>(
        'SELECT * FROM documents WHERE id = $1 AND tenant_id = $2',
        [id, tenant.id]
      );
      if (fetchRes.rowCount === 0) return null;

      await client.query('DELETE FROM documents WHERE id = $1 AND tenant_id = $2', [id, tenant.id]);
      return fetchRes.rows[0];
    });

    if (!deletedDoc) {
      return NextResponse.json(
        { error: 'Document not found or access denied by RLS policy.' },
        { status: 404 }
      );
    }

    if (deletedDoc.s3_key) {
      await deleteS3Object(deletedDoc.s3_key).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Storage cleanup warning';
        console.warn(`Storage object deletion warning for ${deletedDoc.s3_key}: ${msg}`);
      });
    }

    const invalidatedKeys = await invalidateTenantSemanticCache(tenant.id);

    return NextResponse.json({
      success: true,
      message: `Document '${deletedDoc.title}' successfully deleted.`,
      documentId: id,
      cacheKeysInvalidated: invalidatedKeys,
    });
  } catch (error: unknown) {
    console.error('Error deleting document:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to delete document.' },
      { status: 500 }
    );
  }
}
