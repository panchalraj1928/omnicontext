import fs from 'fs';
import path from 'path';
import { getSupabaseAdmin, isSupabaseConfigured } from './client';

export const SUPABASE_STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'documents';
const LOCAL_STORAGE_DIR = path.resolve(process.cwd(), '.storage', SUPABASE_STORAGE_BUCKET);
const SAFE_STORAGE_KEY_RE = /^tenants\/[0-9a-f-]{36}\/(?:documents\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/i;

/**
 * Resolve storage path safely inside LOCAL_STORAGE_DIR, preventing path traversal.
 */
export function resolveSafeStoragePath(filePath: string): string {
  if (!filePath || filePath.includes('\0') || filePath.startsWith('/') || filePath.includes('\\')) {
    throw new Error('Invalid storage path.');
  }
  const normalized = path.posix.normalize(filePath);
  if (normalized.startsWith('..') || !SAFE_STORAGE_KEY_RE.test(normalized)) {
    throw new Error('Storage path violates tenant prefix policy.');
  }
  const resolved = path.resolve(LOCAL_STORAGE_DIR, normalized);
  if (!resolved.startsWith(LOCAL_STORAGE_DIR + path.sep)) {
    throw new Error('Storage path escapes sandboxed directory.');
  }
  return resolved;
}

function ensureLocalDir(filePath: string): string {
  const fullPath = resolveSafeStoragePath(filePath);
  const dir = path.dirname(fullPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return fullPath;
}

export async function ensureStorageBucket(bucketName = SUPABASE_STORAGE_BUCKET): Promise<void> {
  if (!isSupabaseConfigured()) return;
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    const exists = buckets?.some((b) => b.name === bucketName);

    if (!exists) {
      await supabaseAdmin.storage.createBucket(bucketName, {
        public: false,
        fileSizeLimit: 50 * 1024 * 1024,
        allowedMimeTypes: [
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'text/plain',
          'text/markdown',
          'text/csv',
        ],
      });
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Bucket check skipped';
    console.warn(`[Supabase Storage] Notice: ${msg}. Using local storage.`);
  }
}

export async function createSignedUploadUrl(
  filePath: string,
  _expiresIn = 900
): Promise<{ signedUrl: string; token: string; path: string }> {
  resolveSafeStoragePath(filePath);

  if (isSupabaseConfigured()) {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin.storage
        .from(SUPABASE_STORAGE_BUCKET)
        .createSignedUploadUrl(filePath);

      if (!error && data) {
        return {
          signedUrl: data.signedUrl,
          token: data.token,
          path: data.path,
        };
      }
    } catch {
      // Fall back to local direct upload route
    }
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || '';
  return {
    signedUrl: `${appUrl}/api/storage/upload?path=${encodeURIComponent(filePath)}`,
    token: 'local-token',
    path: filePath,
  };
}

export async function uploadDocumentToStorage(
  filePath: string,
  buffer: Buffer,
  mimeType = 'application/octet-stream'
): Promise<{ path: string; size: number }> {
  const localPath = ensureLocalDir(filePath);
  fs.writeFileSync(localPath, buffer);

  if (isSupabaseConfigured()) {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin.storage
        .from(SUPABASE_STORAGE_BUCKET)
        .upload(filePath, buffer, {
          contentType: mimeType,
          upsert: true,
        });

      if (error) {
        console.warn(`[Supabase Storage] Cloud upload notice: ${error.message}. Local copy preserved.`);
      }

      return {
        path: data?.path || filePath,
        size: buffer.length,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload warning';
      console.warn(`[Supabase Storage] Direct upload notice: ${msg}. Local copy preserved.`);
    }
  }

  return {
    path: filePath,
    size: buffer.length,
  };
}

export async function downloadDocumentFromStorage(filePath: string): Promise<Buffer> {
  const localPath = resolveSafeStoragePath(filePath);

  if (fs.existsSync(localPath)) {
    return fs.readFileSync(localPath);
  }

  if (isSupabaseConfigured()) {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const { data, error } = await supabaseAdmin.storage
        .from(SUPABASE_STORAGE_BUCKET)
        .download(filePath);

      if (!error && data) {
        const arrayBuffer = await data.arrayBuffer();
        return Buffer.from(arrayBuffer);
      }
    } catch {
      // Fall through to error
    }
  }

  throw new Error(`File '${filePath}' not found in storage.`);
}

export async function deleteDocumentFromStorage(filePath: string): Promise<void> {
  try {
    const localPath = resolveSafeStoragePath(filePath);
    if (fs.existsSync(localPath)) {
      fs.unlinkSync(localPath);
    }
  } catch {
    // Non-fatal
  }

  if (isSupabaseConfigured()) {
    try {
      const supabaseAdmin = getSupabaseAdmin();
      await supabaseAdmin.storage.from(SUPABASE_STORAGE_BUCKET).remove([filePath]);
    } catch {
      // Non-fatal
    }
  }
}

export async function getStorageHealth(): Promise<{
  status: 'healthy' | 'unhealthy';
  mode: 'supabase+local' | 'local';
  writable: boolean;
  error?: string;
}> {
  try {
    if (!fs.existsSync(LOCAL_STORAGE_DIR)) {
      fs.mkdirSync(LOCAL_STORAGE_DIR, { recursive: true });
    }
    fs.accessSync(LOCAL_STORAGE_DIR, fs.constants.R_OK | fs.constants.W_OK);
    return {
      status: 'healthy',
      mode: isSupabaseConfigured() ? 'supabase+local' : 'local',
      writable: true,
    };
  } catch (err: unknown) {
    return {
      status: 'unhealthy',
      mode: isSupabaseConfigured() ? 'supabase+local' : 'local',
      writable: false,
      error: err instanceof Error ? err.message : 'Storage directory inaccessible',
    };
  }
}
