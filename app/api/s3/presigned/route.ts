import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createSignedUploadUrl, SUPABASE_STORAGE_BUCKET } from '@/lib/supabase/storage';
import { authorizeTenantRequest, getSessionFromRequest } from '@/lib/auth/session';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50 MB
const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md', '.markdown', '.csv'];

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      tenantId?: string;
      fileName?: string;
      mimeType?: string;
      fileSize?: number;
    };
    const { tenantId, fileName, fileSize } = body;

    if (!tenantId || !fileName || typeof fileSize !== 'number' || fileSize <= 0) {
      return NextResponse.json(
        { error: 'Missing or invalid required fields: tenantId, fileName, fileSize (> 0)' },
        { status: 400 }
      );
    }

    const auth = await authorizeTenantRequest(req, tenantId);
    if (!auth.authorized) {
      return auth.response;
    }
    const { tenant } = auth.context;

    const lowerName = fileName.toLowerCase();
    if (!ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
      return NextResponse.json(
        { error: `Unsupported file extension. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}` },
        { status: 415 }
      );
    }

    if (fileSize > MAX_FILE_SIZE) {
      return NextResponse.json(
        {
          error: `File exceeds maximum allowed size of 50MB (received ${(fileSize / 1024 / 1024).toFixed(1)}MB).`,
        },
        { status: 413 }
      );
    }

    const documentId = crypto.randomUUID();
    const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `tenants/${tenant.id}/${documentId}/${sanitizedFileName}`;

    const { signedUrl, token } = await createSignedUploadUrl(storagePath);

    return NextResponse.json({
      success: true,
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      documentId,
      uploadUrl: signedUrl,
      storagePath,
      s3Key: storagePath,
      bucket: SUPABASE_STORAGE_BUCKET,
      token,
      expiresInSeconds: 900,
    });
  } catch (error: unknown) {
    console.error('Supabase signed URL error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to generate signed upload URL' },
      { status: 500 }
    );
  }
}
