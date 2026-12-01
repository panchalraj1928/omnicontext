import { NextRequest, NextResponse } from 'next/server';
import { processAndIngestDocument } from '@/lib/ai/ingestion';
import { DocumentParsingError } from '@/workers/parser';
import { AiProviderError } from '@/lib/ai/config';
import { authorizeTenantRequest, getSessionFromRequest } from '@/lib/auth/session';

const MAX_FILE_SIZE = 50 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const contentType = req.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      const file = formData.get('file') as File | null;
      const tenantId = formData.get('tenantId') as string | null;
      const documentId = formData.get('documentId') as string | null;
      const title = formData.get('title') as string | null;
      const s3Key = formData.get('s3Key') as string | null;

      if (!file || !tenantId) {
        return NextResponse.json(
          { error: 'Missing required form fields: file and tenantId are required.' },
          { status: 400 }
        );
      }

      const auth = await authorizeTenantRequest(req, tenantId);
      if (!auth.authorized) {
        return auth.response;
      }

      if (file.size === 0) {
        return NextResponse.json({ error: 'Uploaded file is empty (0 bytes).' }, { status: 400 });
      }
      if (file.size > MAX_FILE_SIZE) {
        return NextResponse.json({ error: 'Uploaded file exceeds 50 MB limit.' }, { status: 413 });
      }

      const fileBuffer = Buffer.from(await file.arrayBuffer());

      const result = await processAndIngestDocument({
        tenantId: auth.context.tenant.id,
        documentId: documentId || undefined,
        title: title || file.name.replace(/\.[^/.]+$/, ''),
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSize: file.size,
        fileBuffer,
        s3Key: s3Key || undefined,
      });

      return NextResponse.json(
        {
          success: true,
          status: 'READY',
          deduplicated: Boolean(result.deduplicated),
          documentId: result.document.id,
          mode: 'direct_ingest',
          message: 'Document ingested successfully (direct worker mode)',
          document: {
            ...result.document,
            chunks: result.chunksIndexed,
            status: 'READY',
          },
          chunksIndexed: result.chunksIndexed,
          totalTokens: result.totalTokens,
        },
        { status: 200 }
      );
    }

    if (contentType.includes('application/json')) {
      const body = (await req.json()) as {
        tenantId?: string;
        documentId?: string;
        title?: string;
        fileName?: string;
        mimeType?: string;
        fileSize?: number;
        textContent?: string;
        s3Key?: string;
        metadata?: Record<string, unknown>;
        forceReprocess?: boolean;
      };

      const {
        tenantId,
        documentId,
        title,
        fileName,
        mimeType,
        fileSize,
        textContent,
        s3Key,
        metadata,
        forceReprocess,
      } = body;

      if (!tenantId || (!fileName && !textContent)) {
        return NextResponse.json(
          { error: 'Missing required JSON fields: tenantId, and fileName or textContent.' },
          { status: 400 }
        );
      }

      const auth = await authorizeTenantRequest(req, tenantId);
      if (!auth.authorized) {
        return auth.response;
      }

      const result = await processAndIngestDocument({
        tenantId: auth.context.tenant.id,
        documentId,
        title,
        fileName: fileName || 'uploaded-document.txt',
        mimeType: mimeType || 'text/plain',
        fileSize: fileSize || (textContent ? Buffer.byteLength(textContent) : 0),
        textContent,
        s3Key,
        metadata,
        forceReprocess,
      });

      return NextResponse.json(
        {
          success: true,
          status: 'READY',
          deduplicated: Boolean(result.deduplicated),
          documentId: result.document.id,
          mode: 'direct_ingest',
          message: 'Document ingested successfully (direct worker mode)',
          document: {
            ...result.document,
            chunks: result.chunksIndexed,
            status: 'READY',
          },
          chunksIndexed: result.chunksIndexed,
          totalTokens: result.totalTokens,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      { error: 'Unsupported Content-Type. Use multipart/form-data or application/json.' },
      { status: 415 }
    );
  } catch (err: unknown) {
    console.error('Ingestion error in /api/documents/ingest:', err);

    if (err instanceof DocumentParsingError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: 422 });
    }
    if (err instanceof AiProviderError) {
      return NextResponse.json(
        { error: err.message, provider: err.provider },
        { status: err.statusCode >= 400 ? err.statusCode : 502 }
      );
    }

    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to process and ingest document.' },
      { status: 500 }
    );
  }
}
