'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { DocumentUploader } from '@/components/documents/document-uploader';

export interface UploadClientProps {
  tenantId: string;
}

export function UploadClient({ tenantId }: UploadClientProps) {
  const router = useRouter();

  const handleSuccess = React.useCallback(() => {
    try {
      router.refresh();
      router.push(`/${tenantId}/documents`);
    } catch (err) {
      console.warn('Non-fatal error in onUploadSuccess callback:', err);
    }
  }, [router, tenantId]);

  return (
    <DocumentUploader
      tenantId={tenantId}
      onUploadSuccess={handleSuccess}
    />
  );
}
