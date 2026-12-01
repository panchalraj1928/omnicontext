'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  UploadCloud,
  FileText,
  CheckCircle2,
  AlertCircle,
  X,
  FileCode,
  FileSpreadsheet,
  FileType,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { formatBytes, cn } from '@/lib/utils';

export interface UploadedDocPayload {
  id: string;
  title: string;
  file_name: string;
  file_size: number;
  s3_key: string;
  status: string;
}

export interface DocumentUploaderProps {
  tenantId: string;
  onUploadSuccess?: (doc?: UploadedDocPayload) => void | Promise<void>;
  className?: string;
}

export function DocumentUploader({
  tenantId,
  onUploadSuccess,
  className,
}: DocumentUploaderProps) {
  const [isDragging, setIsDragging] = React.useState(false);
  const [file, setFile] = React.useState<File | null>(null);
  const [status, setStatus] = React.useState<
    'idle' | 'presigning' | 'uploading' | 'registering' | 'success' | 'error'
  >('idle');
  const [progress, setProgress] = React.useState(0);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const isMountedRef = React.useRef(true);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const safeSetStatus = React.useCallback(
    (s: 'idle' | 'presigning' | 'uploading' | 'registering' | 'success' | 'error') => {
      if (isMountedRef.current) setStatus(s);
    },
    []
  );

  const safeSetProgress = React.useCallback(
    (p: number | ((prev: number) => number)) => {
      if (isMountedRef.current) setProgress(p);
    },
    []
  );

  const safeSetErrorMessage = React.useCallback((msg: string | null) => {
    if (isMountedRef.current) setErrorMessage(msg);
  }, []);

  function getFileIcon(fileName: string) {
    if (fileName.endsWith('.pdf')) return <FileText className="h-8 w-8 text-red-400" />;
    if (fileName.endsWith('.docx') || fileName.endsWith('.doc'))
      return <FileType className="h-8 w-8 text-blue-400" />;
    if (fileName.endsWith('.csv'))
      return <FileSpreadsheet className="h-8 w-8 text-emerald-400" />;
    return <FileCode className="h-8 w-8 text-violet-400" />;
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleSelectedFile(e.dataTransfer.files[0]);
    }
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    if (e.target.files && e.target.files[0]) {
      handleSelectedFile(e.target.files[0]);
    }
  }

  function handleSelectedFile(selectedFile: File) {
    setFile(selectedFile);
    setStatus('idle');
    setProgress(0);
    setErrorMessage(null);
  }

  async function executeDirectUpload() {
    if (!file) return;

    let uploadCompleted = false;
    let uploadedDocument: UploadedDocPayload | undefined;

    try {
      safeSetStatus('presigning');
      safeSetProgress(10);

      const presignRes = await fetch('/api/s3/presigned', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          fileName: file.name,
          mimeType: file.type || 'application/octet-stream',
          fileSize: file.size,
        }),
      });

      const presignData = (await presignRes.json().catch(() => null)) as {
        uploadUrl?: string;
        s3Key?: string;
        documentId?: string;
        error?: string;
      } | null;

      if (!presignRes.ok) {
        throw new Error(presignData?.error || 'Failed to obtain storage upload URL.');
      }

      const { uploadUrl, s3Key, documentId } = presignData || {};
      safeSetProgress(25);

      safeSetStatus('uploading');
      if (uploadUrl) {
        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', uploadUrl, true);
          xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
              const percentComplete = Math.round(25 + (e.loaded / e.total) * 50);
              safeSetProgress(percentComplete);
            }
          };

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
            } else {
              reject(new Error(`Storage upload failed with HTTP ${xhr.status}.`));
            }
          };

          xhr.onerror = () => {
            reject(new Error('Network error during storage upload.'));
          };

          xhr.send(file);
        });
      }

      safeSetStatus('registering');
      safeSetProgress(80);

      const formData = new FormData();
      formData.append('file', file);
      formData.append('tenantId', tenantId);
      if (documentId) formData.append('documentId', documentId);
      formData.append('title', file.name.replace(/\.[^/.]+$/, ''));
      if (s3Key) formData.append('s3Key', s3Key);

      const ingestRes = await fetch('/api/documents', {
        method: 'POST',
        body: formData,
      });

      const ingestData = (await ingestRes.json().catch(() => null)) as {
        document?: UploadedDocPayload;
        error?: string;
      } | null;

      if (!ingestRes.ok) {
        throw new Error(ingestData?.error || 'Failed to parse and index document.');
      }

      safeSetProgress(100);
      safeSetStatus('success');
      uploadCompleted = true;
      uploadedDocument = ingestData?.document || {
        id: documentId || '',
        title: file.name.replace(/\.[^/.]+$/, ''),
        file_name: file.name,
        file_size: file.size,
        s3_key: s3Key || '',
        status: 'READY',
      };
    } catch (err: unknown) {
      console.error('Upload flow failed:', err);
      safeSetStatus('error');
      safeSetErrorMessage(err instanceof Error ? err.message : 'An error occurred during upload.');
    }

    if (uploadCompleted && typeof onUploadSuccess === 'function') {
      try {
        const callbackResult = onUploadSuccess(uploadedDocument);
        if (callbackResult && typeof (callbackResult as Promise<void>).catch === 'function') {
          (callbackResult as Promise<void>).catch((cbErr) => {
            console.warn('Non-fatal error in onUploadSuccess callback:', cbErr);
          });
        }
      } catch (err) {
        console.warn('Non-fatal error in onUploadSuccess callback:', err);
      }
    }
  }

  function resetUploader() {
    if (isMountedRef.current) {
      setFile(null);
      safeSetStatus('idle');
      safeSetProgress(0);
      safeSetErrorMessage(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  return (
    <div className={cn('w-full', className)}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.txt,.md,.csv"
        onChange={handleFileInputChange}
        className="hidden"
      />

      {!file ? (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={cn(
            'group cursor-pointer rounded-2xl border-2 border-dashed p-8 md:p-12 text-center transition-all duration-200 relative overflow-hidden',
            isDragging
              ? 'border-blue-500 bg-blue-500/10 scale-[1.01]'
              : 'border-white/15 bg-zinc-900/40 hover:border-white/30 hover:bg-zinc-900/60'
          )}
        >
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 group-hover:scale-110 transition-transform">
            <UploadCloud className="h-8 w-8" />
          </div>

          <h3 className="mt-4 text-base font-semibold text-white">
            Click to upload or drag and drop
          </h3>
          <p className="mt-1 text-xs text-zinc-400 max-w-sm mx-auto">
            Validates file signatures, extracts text (with scanned PDF OCR), chunks by page, and stores 1,536-dim vectors in pgvector.
          </p>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Badge variant="outline" className="text-[10px] font-mono text-zinc-400">
              PDF
            </Badge>
            <Badge variant="outline" className="text-[10px] font-mono text-zinc-400">
              DOCX
            </Badge>
            <Badge variant="outline" className="text-[10px] font-mono text-zinc-400">
              TXT / MD
            </Badge>
            <Badge variant="outline" className="text-[10px] font-mono text-zinc-400">
              CSV (Max 50MB)
            </Badge>
          </div>

          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-emerald-400 font-mono">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>Scoped to tenant: {tenantId}</span>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl border border-white/10 bg-zinc-900/70 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3 min-w-0">
              {getFileIcon(file.name)}
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">{file.name}</p>
                <p className="text-xs text-zinc-400 font-mono">
                  {formatBytes(file.size)} • {file.type || 'Document'}
                </p>
              </div>
            </div>

            {status !== 'uploading' && status !== 'registering' && (
              <button
                onClick={resetUploader}
                className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {status !== 'idle' && (
            <div className="space-y-2">
              <Progress value={progress} showLabel />
              <div className="flex items-center justify-between text-xs font-mono text-zinc-400">
                <span>
                  {status === 'presigning' && 'Generating signed storage upload URL...'}
                  {status === 'uploading' && 'Uploading document to tenant storage...'}
                  {status === 'registering' && 'Extracting text, chunking & generating embeddings...'}
                  {status === 'success' && 'Document indexed & marked READY.'}
                  {status === 'error' && 'Ingestion failed.'}
                </span>
                <span>{progress}%</span>
              </div>
            </div>
          )}

          {status === 'error' && errorMessage && (
            <div className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-300 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {status === 'success' && (
            <div className="p-3.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                <span>Document successfully ingested &amp; indexed (Status: READY)</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link href={`/${tenantId}/documents`}>
                  <Button
                    size="sm"
                    variant="outline"
                    className="text-xs h-7 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20"
                  >
                    View in Documents
                  </Button>
                </Link>
                <Button size="sm" variant="glass" onClick={resetUploader} className="text-xs h-7">
                  Upload Another
                </Button>
              </div>
            </div>
          )}

          {status === 'idle' && (
            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={resetUploader}>
                Cancel
              </Button>
              <Button size="sm" onClick={executeDirectUpload} className="bg-blue-600 hover:bg-blue-500">
                Upload &amp; Index
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
