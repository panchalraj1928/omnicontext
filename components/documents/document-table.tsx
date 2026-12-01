'use client';

import * as React from 'react';
import {
  FileText,
  Trash2,
  RefreshCw,
  Search,
  Layers,
  Database,
  Eye,
  RotateCcw,
  X,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ProcessingBadge } from './processing-badge';
import { formatBytes, formatDate } from '@/lib/utils';
import type { Document } from '@/lib/db/client';

interface PreviewChunk {
  id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  metadata: {
    page?: number;
    sectionTitle?: string;
    [key: string]: unknown;
  };
}

export interface DocumentTableProps {
  tenantId: string;
  initialDocuments?: Document[];
  onRefreshNeeded?: () => void;
}

export function DocumentTable({
  tenantId,
  initialDocuments = [],
  onRefreshNeeded,
}: DocumentTableProps) {
  const [documents, setDocuments] = React.useState<Document[]>(initialDocuments);
  const [prevInitialDocuments, setPrevInitialDocuments] =
    React.useState<Document[]>(initialDocuments);
  const [searchTerm, setSearchTerm] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<string>('ALL');
  const [isLoading, setIsLoading] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [reprocessingId, setReprocessingId] = React.useState<string | null>(null);
  const [bannerError, setBannerError] = React.useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = React.useState<string | null>(null);

  const [previewDoc, setPreviewDoc] = React.useState<Document | null>(null);
  const [previewChunks, setPreviewChunks] = React.useState<PreviewChunk[]>([]);
  const [isPreviewLoading, setIsPreviewLoading] = React.useState(false);

  if (initialDocuments !== prevInitialDocuments) {
    setPrevInitialDocuments(initialDocuments);
    setDocuments(initialDocuments);
  }

  const fetchDocs = React.useCallback(async () => {
    setIsLoading(true);
    setBannerError(null);
    try {
      const res = await fetch(`/api/documents?tenantId=${encodeURIComponent(tenantId)}`);
      if (res.ok) {
        const data = (await res.json()) as { documents?: Document[] };
        setDocuments(data.documents || []);
      } else {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setBannerError(errData.error || 'Failed to refresh documents.');
      }
    } catch {
      setBannerError('Network error while refreshing documents.');
    } finally {
      setIsLoading(false);
    }
  }, [tenantId]);

  async function handlePreview(doc: Document) {
    setPreviewDoc(doc);
    setPreviewChunks([]);
    setIsPreviewLoading(true);
    try {
      const res = await fetch(
        `/api/documents/${doc.id}?tenantId=${encodeURIComponent(tenantId)}`
      );
      if (res.ok) {
        const data = (await res.json()) as { document: Document; chunks: PreviewChunk[] };
        setPreviewDoc(data.document);
        setPreviewChunks(data.chunks || []);
      }
    } finally {
      setIsPreviewLoading(false);
    }
  }

  async function handleReprocess(docId: string, title: string) {
    setReprocessingId(docId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await fetch(
        `/api/documents/${docId}?tenantId=${encodeURIComponent(tenantId)}`,
        { method: 'POST' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        document?: Document;
        chunksIndexed?: number;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `Failed to reprocess '${title}'.`);
      }
      if (data.document) {
        setDocuments((prev) => prev.map((d) => (d.id === docId ? data.document! : d)));
      } else {
        await fetchDocs();
      }
      setBannerSuccess(
        `Reprocessed "${title}" (${data.chunksIndexed ?? 0} chunks indexed).`
      );
      onRefreshNeeded?.();
    } catch (err: unknown) {
      setBannerError(err instanceof Error ? err.message : 'Reprocessing failed.');
      await fetchDocs();
    } finally {
      setReprocessingId(null);
    }
  }

  async function handleDelete(docId: string, title: string) {
    if (
      !confirm(
        `Delete "${title}"? This removes its vector chunks, stored file, and invalidates cached answers.`
      )
    ) {
      return;
    }

    setDeletingId(docId);
    setBannerError(null);
    setBannerSuccess(null);
    try {
      const res = await fetch(
        `/api/documents/${docId}?tenantId=${encodeURIComponent(tenantId)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setDocuments((prev) => prev.filter((d) => d.id !== docId));
        setBannerSuccess(`Deleted "${title}".`);
        onRefreshNeeded?.();
      } else {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        setBannerError(errData.error || 'Failed to delete document.');
      }
    } catch {
      setBannerError('Network error while deleting document.');
    } finally {
      setDeletingId(null);
    }
  }

  const filteredDocs = documents.filter((doc) => {
    const matchesSearch =
      doc.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
      doc.file_name.toLowerCase().includes(searchTerm.toLowerCase());
    const upper = doc.status.toUpperCase();
    const matchesStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'READY' && (upper === 'READY' || upper === 'COMPLETED')) ||
      (statusFilter === 'PROCESSING' && (upper === 'PROCESSING' || upper === 'QUEUED')) ||
      upper === statusFilter;
    return matchesSearch && matchesStatus;
  });

  return (
    <div className="space-y-4">
      {bannerError && (
        <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{bannerError}</span>
          </div>
          <button onClick={() => setBannerError(null)} className="text-red-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="p-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-300 flex items-center justify-between gap-2">
          <span>{bannerSuccess}</span>
          <button onClick={() => setBannerSuccess(null)} className="text-emerald-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filter Controls */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="relative w-full sm:w-80">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
          <Input
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search documents by title or filename..."
            className="pl-9 h-9 text-xs"
          />
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <div className="flex items-center rounded-lg bg-zinc-900 border border-white/10 p-0.5 text-xs">
            {['ALL', 'READY', 'PROCESSING', 'FAILED'].map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1 rounded-md transition-colors ${statusFilter === status
                  ? 'bg-blue-600 text-white font-medium'
                  : 'text-zinc-400 hover:text-white'
                  }`}
              >
                {status === 'ALL' ? 'All' : status}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            variant="outline"
            onClick={fetchDocs}
            disabled={isLoading}
            className="h-9 w-9 p-0 text-zinc-400 hover:text-white"
            title="Refresh document list"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </Button>
        </div>
      </div>

      {/* Documents Table */}
      <div className="rounded-xl border border-white/10 bg-zinc-900/60 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-950/80 text-zinc-400 font-mono border-b border-white/10 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">Document</th>
                <th className="py-3 px-4">Size</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Chunks / Tokens</th>
                <th className="py-3 px-4">Added</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredDocs.length > 0 ? (
                filteredDocs.map((doc) => {
                  const extractionMethod =
                    typeof doc.metadata?.extractionMethod === 'string'
                      ? doc.metadata.extractionMethod
                      : null;

                  return (
                    <tr key={doc.id} className="hover:bg-zinc-800/40 transition-colors group">
                      <td className="py-3 px-4">
                        <div className="flex items-start gap-3">
                          <div className="h-8 w-8 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                            <FileText className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-white truncate max-w-[240px] sm:max-w-xs">
                              {doc.title}
                            </p>
                            <p className="text-[11px] text-zinc-400 font-mono truncate">
                              {doc.file_name}
                              {extractionMethod ? ` • ${extractionMethod}` : ''}
                            </p>
                            {doc.status === 'FAILED' && doc.error_message && (
                              <p className="text-[11px] text-red-400 mt-1 max-w-md line-clamp-2">
                                {doc.error_message}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-zinc-300">
                        {formatBytes(doc.file_size)}
                      </td>
                      <td className="py-3 px-4">
                        <ProcessingBadge status={doc.status} />
                      </td>
                      <td className="py-3 px-4 font-mono text-zinc-300">
                        <div className="flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-violet-400" />
                          <span>
                            {doc.total_chunks || 0} chunks
                            {doc.total_tokens ? ` • ${doc.total_tokens.toLocaleString()} tok` : ''}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-zinc-400 font-mono">
                        {formatDate(doc.created_at)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => handlePreview(doc)}
                            className="h-8 w-8 p-0 text-zinc-400 hover:text-blue-300 hover:bg-blue-500/10"
                            title="Preview extracted text & chunks"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={reprocessingId === doc.id}
                            onClick={() => handleReprocess(doc.id, doc.title)}
                            className="h-8 w-8 p-0 text-zinc-400 hover:text-emerald-300 hover:bg-emerald-500/10"
                            title="Reprocess & re-index document"
                          >
                            {reprocessingId === doc.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="h-3.5 w-3.5" />
                            )}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={deletingId === doc.id}
                            onClick={() => handleDelete(doc.id, doc.title)}
                            className="h-8 w-8 p-0 text-zinc-500 hover:text-red-400 hover:bg-red-500/10"
                            title="Delete document"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-zinc-500">
                    <Database className="mx-auto h-8 w-8 text-zinc-600 mb-2" />
                    <p className="text-sm font-medium text-zinc-400">
                      No documents match this view.
                    </p>
                    <p className="text-xs text-zinc-400 mt-1 max-w-sm mx-auto">
                      Upload PDF, DOCX, Markdown, CSV, or TXT documents to index them into pgvector.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Document Preview Slide-Over */}
      {previewDoc && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setPreviewDoc(null)}
          />
          <div className="relative z-10 w-full max-w-2xl bg-zinc-950 border-l border-white/10 shadow-2xl flex flex-col h-full">
            <div className="flex items-center justify-between p-5 border-b border-white/[0.08]">
              <div className="min-w-0 pr-4">
                <div className="flex items-center gap-2">
                  <ProcessingBadge status={previewDoc.status} />
                  <span className="text-[11px] font-mono text-zinc-400">
                    {formatBytes(previewDoc.file_size)} • {previewDoc.mime_type}
                  </span>
                </div>
                <h3 className="text-base font-semibold text-white truncate mt-1.5">
                  {previewDoc.title}
                </h3>
                <p className="text-xs font-mono text-zinc-400 truncate">{previewDoc.file_name}</p>
              </div>
              <button
                onClick={() => setPreviewDoc(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {previewDoc.error_message && (
                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-xs text-red-300">
                  <span className="font-semibold block mb-1">Ingestion Error:</span>
                  {previewDoc.error_message}
                </div>
              )}

              <div className="grid grid-cols-3 gap-3 text-xs font-mono">
                <div className="p-3 rounded-xl border border-white/10 bg-zinc-900/60">
                  <span className="text-zinc-500 text-[10px] block uppercase">Chunks</span>
                  <span className="text-white font-bold">{previewDoc.total_chunks}</span>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-zinc-900/60">
                  <span className="text-zinc-500 text-[10px] block uppercase">Tokens</span>
                  <span className="text-white font-bold">
                    {(previewDoc.total_tokens || 0).toLocaleString()}
                  </span>
                </div>
                <div className="p-3 rounded-xl border border-white/10 bg-zinc-900/60">
                  <span className="text-zinc-500 text-[10px] block uppercase">Pages</span>
                  <span className="text-white font-bold">
                    {typeof previewDoc.metadata?.pageCount === 'number'
                      ? previewDoc.metadata.pageCount
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                  Extracted Chunks ({previewChunks.length})
                </h4>

                {isPreviewLoading ? (
                  <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading extracted chunks...
                  </div>
                ) : previewChunks.length > 0 ? (
                  previewChunks.map((chunk) => (
                    <div
                      key={chunk.id}
                      className="p-3.5 rounded-xl border border-white/10 bg-zinc-900/50 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="text-[10px]">
                            Chunk #{chunk.chunk_index + 1}
                          </Badge>
                          <span>Page {chunk.metadata?.page ?? 1}</span>
                          {chunk.metadata?.sectionTitle && (
                            <span className="text-blue-400 truncate max-w-[200px]">
                              • {chunk.metadata.sectionTitle}
                            </span>
                          )}
                        </div>
                        <span>{chunk.token_count} tok</span>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-200 leading-relaxed">
                        {chunk.content}
                      </pre>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-zinc-500 py-6 text-center">
                    No extracted chunks stored for this document.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
