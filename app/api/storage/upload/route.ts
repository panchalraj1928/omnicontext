import { NextRequest, NextResponse } from 'next/server';
import { uploadDocumentToStorage, resolveSafeStoragePath } from '@/lib/supabase/storage';
import { resolveTenant } from '@/lib/db/client';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

export async function PUT(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const storagePath = searchParams.get('path');

    if (!storagePath) {
      return NextResponse.json({ error: 'Missing path parameter.' }, { status: 400 });
    }

    // Enforce tenant-scoped path prefix and block traversal
    try {
      resolveSafeStoragePath(storagePath);
    } catch (pathErr: unknown) {
      return NextResponse.json(
        { error: pathErr instanceof Error ? pathErr.message : 'Invalid storage path.' },
        { status: 400 }
      );
    }

    // Verify the tenant UUID referenced in the path actually exists
    const segments = storagePath.split('/');
    const tenantUuid = segments[1];
    const tenant = await resolveTenant(tenantUuid);
    if (!tenant) {
      return NextResponse.json({ error: 'Unauthorized or unknown tenant path.' }, { status: 403 });
    }

    const contentLength = Number(req.headers.get('content-length') || '0');
    if (contentLength > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'Payload exceeds 50 MB limit.' }, { status: 413 });
    }

    const arrayBuffer = await req.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length === 0) {
      return NextResponse.json({ error: 'Uploaded file is empty.' }, { status: 400 });
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: 'Payload exceeds 50 MB limit.' }, { status: 413 });
    }

    const contentType = req.headers.get('content-type') || 'application/octet-stream';
    const result = await uploadDocumentToStorage(storagePath, buffer, contentType);

    return NextResponse.json({
      success: true,
      path: result.path,
      size: result.size,
      bucket: 'documents',
    });
  } catch (err: unknown) {
    console.error('Storage upload route error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Storage upload failed.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return PUT(req);
}
