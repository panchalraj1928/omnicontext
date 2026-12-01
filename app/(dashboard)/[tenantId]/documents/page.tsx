import * as React from 'react';
import Link from 'next/link';
import {
  Files,
  CheckCircle2,
  Clock,
  Layers,
  ShieldCheck,
  Plus,
  AlertTriangle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { DocumentTable } from '@/components/documents/document-table';
import { withTenantContext, Document } from '@/lib/db/client';
import { requireServerTenantAccess } from '@/lib/auth/server-guard';

export const dynamic = 'force-dynamic';

export default async function DocumentsPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const auth = await requireServerTenantAccess(tenantId);
  if (!auth.allowed || !auth.tenant) {
    return null;
  }
  const tenant = auth.tenant;

  const initialDocuments = await withTenantContext<Document[]>(tenant.id, async (client) => {
    const res = await client.query<Document>(
      'SELECT * FROM documents ORDER BY created_at DESC'
    );
    return res.rows;
  });

  const totalDocs = initialDocuments.length;
  const readyDocs = initialDocuments.filter(
    (d) => d.status === 'READY' || d.status === 'COMPLETED'
  ).length;
  const inProgressDocs = initialDocuments.filter(
    (d) => d.status === 'PROCESSING' || d.status === 'QUEUED'
  ).length;
  const failedDocs = initialDocuments.filter((d) => d.status === 'FAILED').length;
  const totalChunks = initialDocuments.reduce((sum, d) => sum + (d.total_chunks || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="outline" className="font-mono text-xs text-blue-400 border-blue-500/30">
              Tenant Knowledge Base
            </Badge>
            <Badge variant="success" className="text-xs">
              <ShieldCheck className="h-3 w-3 mr-1" />
              PostgreSQL RLS
            </Badge>
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white mt-2">
            Knowledge Base Documents
          </h2>
          <p className="text-sm text-zinc-400 mt-1">
            Documents uploaded here are parsed, chunked with page references, embedded at 1,536 dimensions, and isolated via PostgreSQL RLS.
          </p>
        </div>

        <Link href={`/${tenantId}/documents/upload`}>
          <Button className="bg-blue-600 hover:bg-blue-500 gap-1.5 shadow-md shadow-blue-500/25">
            <Plus className="h-4 w-4" />
            Upload Document
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <Card className="p-4 bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Total Documents</span>
            <Files className="h-4 w-4 text-blue-400" />
          </div>
          <p className="text-2xl font-bold font-mono text-white mt-2">{totalDocs}</p>
          <p className="text-[11px] text-zinc-400 mt-0.5">Stored records</p>
        </Card>

        <Card className="p-4 bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Indexed &amp; Ready</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="text-2xl font-bold font-mono text-emerald-400 mt-2">{readyDocs}</p>
          <p className="text-[11px] text-zinc-400 mt-0.5">Searchable in RAG</p>
        </Card>

        <Card className="p-4 bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Processing</span>
            <Clock className="h-4 w-4 text-amber-400" />
          </div>
          <p className="text-2xl font-bold font-mono text-amber-400 mt-2">{inProgressDocs}</p>
          <p className="text-[11px] text-zinc-400 mt-0.5">Queued / in flight</p>
        </Card>

        <Card className="p-4 bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Failed</span>
            <AlertTriangle className="h-4 w-4 text-red-400" />
          </div>
          <p className="text-2xl font-bold font-mono text-red-400 mt-2">{failedDocs}</p>
          <p className="text-[11px] text-zinc-400 mt-0.5">Needs attention</p>
        </Card>

        <Card className="p-4 bg-zinc-900/60 col-span-2 md:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-zinc-400">Vector Chunks</span>
            <Layers className="h-4 w-4 text-violet-400" />
          </div>
          <p className="text-2xl font-bold font-mono text-violet-300 mt-2">{totalChunks}</p>
          <p className="text-[11px] text-zinc-400 mt-0.5">HNSW cosine items</p>
        </Card>
      </div>

      <DocumentTable tenantId={tenantId} initialDocuments={initialDocuments} />
    </div>
  );
}
