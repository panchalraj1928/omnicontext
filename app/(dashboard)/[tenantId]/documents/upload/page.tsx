import * as React from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ShieldCheck,
  Server,
  Lock,
  Layers,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { UploadClient } from '@/components/documents/upload-client';
import { requireServerTenantAccess } from '@/lib/auth/server-guard';

export const dynamic = 'force-dynamic';

export default async function DocumentUploadPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const auth = await requireServerTenantAccess(tenantId);
  if (!auth.allowed || !auth.tenant) {
    return null;
  }

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <Link
          href={`/${tenantId}/documents`}
          className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Documents
        </Link>
      </div>

      <div className="border-b border-white/[0.08] pb-6">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs text-emerald-400 border-emerald-500/30">
            Storage &amp; pgvector Ingestion
          </Badge>
          <Badge variant="success" className="text-xs">
            <ShieldCheck className="h-3 w-3 mr-1" />
            Isolated Prefix
          </Badge>
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-white mt-2">
          Direct Document Upload
        </h2>
        <p className="text-sm text-zinc-400 mt-1">
          Upload PDF, DOCX, Markdown, CSV, or TXT documents with automatic file validation, page-aware chunking, and 1,536-dim vector indexing.
        </p>
      </div>

      <Card className="p-6 bg-zinc-900/60 border-white/10">
        <UploadClient tenantId={tenantId} />
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4">
        <div className="p-4 rounded-xl border border-white/10 bg-zinc-900/40 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Server className="h-4 w-4 text-blue-400" />
            Validated Extraction
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Checks magic bytes and MIME types, parses PDF/DOCX/TXT/MD/CSV cleanly, and uses Gemini OCR for scanned PDFs.
          </p>
        </div>

        <div className="p-4 rounded-xl border border-white/10 bg-zinc-900/40 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Lock className="h-4 w-4 text-emerald-400" />
            Tenant Path Scoping
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {'Files are strictly stored under '}
            <code className="text-emerald-300 font-mono text-[11px]">{`tenants/${tenantId}/...`}</code>
            {' with path traversal protection and PostgreSQL RLS.'}
          </p>
        </div>

        <div className="p-4 rounded-xl border border-white/10 bg-zinc-900/40 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <Layers className="h-4 w-4 text-violet-400" />
            Batch Vector Indexing
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Chunks preserve page numbers and are batch-embedded into 1,536-dim pgvector records before marking READY.
          </p>
        </div>
      </div>
    </div>
  );
}
