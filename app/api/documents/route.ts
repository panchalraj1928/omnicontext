import { NextRequest, NextResponse } from 'next/server';
import { withTenantContext, resolveTenant, isValidUuid, Document } from '@/lib/db/client';
import { processAndIngestDocument } from '@/lib/ai/ingestion';
import { DocumentParsingError } from '@/workers/parser';
import { AiProviderError } from '@/lib/ai/config';

const MAX_FILE_SIZE = 50 * 1024 * 1024;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const tenantParam = searchParams.get('tenantId');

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

    const documents = await withTenantContext<Document[]>(tenant.id, async (client) => {
      const res = await client.query<Document>(
        `SELECT id, tenant_id, title, file_name, file_size, mime_type, s3_key,
                status, error_message, total_chunks, total_tokens, metadata,
                created_at, updated_at
         FROM documents
         ORDER BY created_at DESC`
      );
      return res.rows;
    });

    return NextResponse.json({
      success: true,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      count: documents.length,
      documents,
    });
  } catch (error: unknown) {
    console.error('Error fetching documents:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to list documents.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || '';
    let tenantParam: string | null = null;
    let documentId: string | null = null;
    let title: string | null = null;
    let fileName: string | null = null;
    let fileSize = 0;
    let mimeType = 'text/plain';
    let s3Key: string | null = null;
    let textContent: string | null = null;
    let fileBuffer: Buffer | undefined = undefined;
    let metadata: Record<string, unknown> = {};

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      tenantParam = formData.get('tenantId') as string | null;
      documentId = formData.get('documentId') as string | null;
      title = formData.get('title') as string | null;
      s3Key = formData.get('s3Key') as string | null;

      if (!file || !tenantParam) {
        return NextResponse.json(
          { error: 'Missing required form fields (file, tenantId).' },
          { status: 400 }
        );
      }

      if (file.size === 0) {
        return NextResponse.json({ error: 'Uploaded file is empty (0 bytes).' }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'Uploaded file exceeds 50 MB limit.' }, { status: 413 });
      }

      fileName = file.name;
      fileSize = file.size;
      mimeType = file.type || 'application/octet-stream';
      fileBuffer = Buffer.from(await file.arrayBuffer());
    } else {
      const body = (await req.json()) as {
        tenantId?: string;
        documentId?: string;
        title?: string;
        fileName?: string;
        fileSize?: number;
        mimeType?: string;
        s3Key?: string;
        textContent?: string;
        metadata?: Record<string, unknown>;
      };
      tenantParam = body.tenantId || null;
      documentId = body.documentId || null;
      title = body.title || null;
      fileName = body.fileName || null;
      fileSize = body.fileSize || 0;
      mimeType = body.mimeType || 'text/plain';
      s3Key = body.s3Key || null;
      textContent = body.textContent || null;
      metadata = body.metadata || {};

      if (!tenantParam || (!fileName && !textContent)) {
        return NextResponse.json(
          { error: 'Missing required document fields (tenantId, and fileName or textContent).' },
          { status: 400 }
        );
      }
    }

    if (documentId && !isValidUuid(documentId)) {
      return NextResponse.json({ error: 'Invalid documentId UUID format.' }, { status: 400 });
    }

    const tenant = await resolveTenant(tenantParam);
    if (!tenant) {
      return NextResponse.json(
        { error: `Tenant '${tenantParam}' not found.` },
        { status: 404 }
      );
    }

    const effectiveFileName = fileName || 'document.txt';
    const result = await processAndIngestDocument({
      tenantId: tenant.id,
      documentId: documentId || undefined,
      title: title || undefined,
      fileName: effectiveFileName,
      fileSize: fileSize || (textContent ? Buffer.byteLength(textContent) : 0),
      mimeType,
      s3Key: s3Key || undefined,
      fileBuffer,
      textContent: textContent || undefined,
      metadata,
    });

    return NextResponse.json(
      {
        success: true,
        status: 'READY',
        deduplicated: Boolean(result.deduplicated),
        document: {
          ...result.document,
          chunks: result.chunksIndexed,
          status: 'READY',
        },
        documentId: result.document.id,
        chunksIndexed: result.chunksIndexed,
        totalTokens: result.totalTokens,
        mode: 'direct_ingest',
        message: result.deduplicated
          ? 'Identical document already indexed; reused existing READY record.'
          : 'Document extracted, chunked, and vectorized successfully.',
      },
      { status: 200 }
    );
  } catch (error: unknown) {
    console.error('Error ingesting document:', error);

    if (error instanceof DocumentParsingError) {
      return NextResponse.json(
        { error: error.message, code: error.code, status: 'FAILED' },
        { status: 422 }
      );
    }

    if (error instanceof AiProviderError) {
      return NextResponse.json(
        { error: error.message, provider: error.provider, status: 'FAILED' },
        { status: error.statusCode >= 400 ? error.statusCode : 502 }
      );
    }

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to process and index document.',
        status: 'FAILED',
      },
      { status: 500 }
    );
  }
}
