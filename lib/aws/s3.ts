import {
  createSignedUploadUrl,
  downloadDocumentFromStorage,
  deleteDocumentFromStorage,
  SUPABASE_STORAGE_BUCKET,
} from '@/lib/supabase/storage';
import crypto from 'crypto';

export const BUCKET_NAME = SUPABASE_STORAGE_BUCKET;

export interface PresignedUrlResult {
  uploadUrl: string;
  s3Key: string;
  documentId: string;
  expiresInSeconds: number;
}

/**
 * Generates an authenticated signed upload URL via Supabase Storage.
 * Retains function interface for complete backwards compatibility.
 */
export async function generatePresignedUploadUrl(
  tenantId: string,
  fileName: string,
  mimeType: string,
  fileSize: number
): Promise<PresignedUrlResult> {
  const documentId = crypto.randomUUID();
  const sanitizedFileName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
  const s3Key = `tenants/${tenantId}/${documentId}/${sanitizedFileName}`;

  const { signedUrl } = await createSignedUploadUrl(s3Key, 900);

  return {
    uploadUrl: signedUrl,
    s3Key,
    documentId,
    expiresInSeconds: 900,
  };
}

/**
 * Retrieve document binary buffer from Supabase Storage.
 */
export async function getObjectBuffer(s3Key: string): Promise<Buffer> {
  return downloadDocumentFromStorage(s3Key);
}

/**
 * Delete a document from Supabase Storage.
 */
export async function deleteS3Object(s3Key: string): Promise<void> {
  return deleteDocumentFromStorage(s3Key);
}

