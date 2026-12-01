import * as React from 'react';
import Link from 'next/link';
import {
  Files,
  Zap,
  Clock,
  ShieldCheck,
  Upload,
  MessageSquare,
  ArrowRight,
  Layers,
  Database,
  CheckCircle2,
  AlertTriangle,
  Cpu,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { MetricCard } from '@/components/analytics/metric-card';
import { LatencyChart } from '@/components/analytics/latency-chart';
import { ProcessingBadge } from '@/components/documents/processing-badge';
import {
  withTenantContext,
  resolveTenant,
  getDbHealth,
  Document,
} from '@/lib/db/client';
import { redis } from '@/lib/redis/client';
import { getTenantTelemetry } from '@/lib/redis/telemetry';
import { getStorageHealth } from '@/lib/supabase/storage';
import { getAiConfig, hasConfiguredAiKey } from '@/lib/ai/config';
import { formatBytes, formatDate } from '@/lib/utils';

export const dynamic = 'force-dynamic';

interface AggregateStats {
  total_docs: string;
  ready_docs: string;
  processing_docs: string;
  failed_docs: string;
  total_chunks: string;
  total_tokens: string;
  total_bytes: string;
}

export default async function TenantOverviewPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const tenant = await resolveTenant(tenantId);

  let recentDocuments: Document[] = [];
  let stats: AggregateStats = {
    total_docs: '0',
    ready_docs: '0',
    processing_docs: '0',
    failed_docs: '0',
    total_chunks: '0',
    total_tokens: '0',
    total_bytes: '0',
  };

  if (tenant) {
    const data = await withTenantContext(tenant.id, async (client) => {
      const [recentRes, aggRes] = await Promise.all([
        client.query<Document>(
          'SELECT * FROM documents ORDER BY created_at DESC LIMIT 6'
        ),
        client.query<AggregateStats>(
          `SELECT
             COUNT(*)::text AS total_docs,
             COUNT(*) FILTER (WHERE status IN ('READY', 'COMPLETED'))::text AS ready_docs,
             COUNT(*) FILTER (WHERE status IN ('PROCESSING', 'QUEUED'))::text AS processing_docs,
             COUNT(*) FILTER (WHERE status = 'FAILED')::text AS failed_docs,
             COALESCE(SUM(total_chunks), 0)::text AS total_chunks,
             COALESCE(SUM(total_tokens), 0)::text AS total_tokens,
             COALESCE(SUM(file_size), 0)::text AS total_bytes
           FROM documents`
        ),
      ]);
      return {
        recent: recentRes.rows,
        agg: aggRes.rows[0] || stats,
      };
    });
    recentDocuments = data.recent;
    stats = data.agg;
  }

  const totalDocs = Number(stats.total_docs);
  const readyDocs = Number(stats.ready_docs);
  const processingDocs = Number(stats.processing_docs);
  const failedDocs = Number(stats.failed_docs);
  const totalChunks = Number(stats.total_chunks);
  const totalTokens = Number(stats.total_tokens);
  const totalBytes = Number(stats.total_bytes);

  const redisStart = Date.now();
  let redisStatus: { healthy: boolean; latencyMs: number; error?: string };
  try {
    const pong = await redis.ping();
    redisStatus = { healthy: pong === 'PONG', latencyMs: Date.now() - redisStart };
  } catch (err: unknown) {
    redisStatus = {
      healthy: false,
      latencyMs: Date.now() - redisStart,
      error: err instanceof Error ? err.message : 'Disconnected',
    };
  }

  const [dbHealth, storageHealth, telemetry] = await Promise.all([
    getDbHealth(),
    getStorageHealth(),
    tenant ? getTenantTelemetry(tenant.id) : getTenantTelemetry(tenantId),
  ]);

  const aiConfig = getAiConfig();
  const aiConfigured = hasConfiguredAiKey();

  return (
    <div className="space-y-8">
      {/* Tenant Workspace Banner */}
      <div className="relative rounded-2xl border border-white/10 bg-gradient-to-r from-blue-950/40 via-zinc-900/60 to-zinc-900/40 p-6 md:p-8 backdrop-blur-xl overflow-hidden shadow-xl">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-gradient-to-l from-blue-500/10 to-transparent pointer-events-none" />

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neon" className="font-mono text-xs">
                {(tenant?.plan || 'enterprise').toUpperCase()} TIER
              </Badge>
              <Badge variant={dbHealth.rlsEnforced ? 'success' : 'destructive'} className="text-xs">
                <ShieldCheck className="h-3 w-3 mr-1" />
                {dbHealth.rlsEnforced ? 'RLS Enforced' : 'RLS Unverified'}
              </Badge>
              <Badge variant="outline" className="font-mono text-xs text-zinc-300">
                KB v{telemetry.kbVersion}
              </Badge>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              {tenant ? tenant.name : `Unknown Tenant (${tenantId})`}
            </h1>
            <p className="text-sm text-zinc-400 max-w-2xl">
              Multi-tenant RAG workspace powered by PostgreSQL pgvector (1,536-dim HNSW + FTS hybrid search), Redis semantic caching, and {aiConfig.provider.toUpperCase()} ({aiConfig.llmModel}).
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <Link href={`/${tenantId}/documents/upload`}>
              <Button variant="outline" size="sm" className="gap-1.5 text-xs">
                <Upload className="h-3.5 w-3.5 text-blue-400" />
                Upload Doc
              </Button>
            </Link>
            <Link href={`/${tenantId}/chat`}>
              <Button size="sm" className="gap-1.5 text-xs bg-blue-600 hover:bg-blue-500 shadow-md shadow-blue-500/20">
                <MessageSquare className="h-3.5 w-3.5" />
                Open RAG Chat
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Real KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="Documents (Ready / Total)"
          value={`${readyDocs} / ${totalDocs}`}
          description={`${formatBytes(totalBytes)} stored • ${processingDocs} processing • ${failedDocs} failed`}
          trend={failedDocs > 0 ? 'down' : 'neutral'}
          change={failedDocs > 0 ? `${failedDocs} failed` : undefined}
          icon={Files}
          iconColor="text-blue-400"
        />

        <MetricCard
          title="Vector Chunks Indexed"
          value={totalChunks.toLocaleString()}
          description={`${totalTokens.toLocaleString()} total tokens in pgvector`}
          icon={Layers}
          iconColor="text-violet-400"
        />

        <MetricCard
          title="Redis Cache Hit Ratio"
          value={telemetry.cacheHitRatio !== null ? `${telemetry.cacheHitRatio}%` : '—'}
          description={
            telemetry.totalQueries > 0
              ? `${telemetry.cacheHits} hits / ${telemetry.totalQueries} queries • ${telemetry.activeCacheEntries} cached`
              : 'No queries recorded yet'
          }
          icon={Zap}
          iconColor="text-emerald-400"
        />

        <MetricCard
          title="Avg Query Latency"
          value={
            telemetry.avgWarmLatencyMs !== null
              ? `${telemetry.avgWarmLatencyMs} ms`
              : telemetry.avgColdLatencyMs !== null
                ? `${telemetry.avgColdLatencyMs} ms`
                : '—'
          }
          description={
            telemetry.avgColdLatencyMs !== null
              ? `Cold RAG avg: ${telemetry.avgColdLatencyMs} ms`
              : 'Measured on live chat requests'
          }
          icon={Clock}
          iconColor="text-amber-400"
        />
      </div>

      {/* Live Infrastructure Connectivity */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 bg-zinc-900/60 border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
              <Database className="h-3.5 w-3.5 text-blue-400" />
              PostgreSQL + pgvector
            </span>
            {dbHealth.status === 'healthy' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            )}
          </div>
          <p className="text-xs font-mono text-zinc-400">
            {dbHealth.status === 'healthy'
              ? `Connected (${dbHealth.latencyMs}ms) • v${dbHealth.pgvectorVersion}`
              : dbHealth.error || 'Disconnected'}
          </p>
        </Card>

        <Card className="p-4 bg-zinc-900/60 border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
              <Zap className="h-3.5 w-3.5 text-emerald-400" />
              Redis Stack Cache
            </span>
            {redisStatus.healthy ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            )}
          </div>
          <p className="text-xs font-mono text-zinc-400">
            {redisStatus.healthy
              ? `Connected (${redisStatus.latencyMs}ms) • ${telemetry.activeCacheEntries} entries`
              : redisStatus.error || 'Disconnected'}
          </p>
        </Card>

        <Card className="p-4 bg-zinc-900/60 border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
              <Files className="h-3.5 w-3.5 text-violet-400" />
              Document Storage
            </span>
            {storageHealth.status === 'healthy' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            )}
          </div>
          <p className="text-xs font-mono text-zinc-400">
            {storageHealth.status === 'healthy'
              ? `Healthy (${storageHealth.mode})`
              : storageHealth.error || 'Unavailable'}
          </p>
        </Card>

        <Card className="p-4 bg-zinc-900/60 border-white/10 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-zinc-300 font-medium">
              <Cpu className="h-3.5 w-3.5 text-amber-400" />
              AI Provider ({aiConfig.provider})
            </span>
            {aiConfigured ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-red-400" />
            )}
          </div>
          <p className="text-xs font-mono text-zinc-400 truncate">
            {aiConfigured
              ? `${aiConfig.llmModel} • ${aiConfig.embeddingModel}`
              : 'API key missing'}
          </p>
        </Card>
      </div>

      {/* Measured Latency Distribution */}
      <LatencyChart
        avgCachedMs={telemetry.avgWarmLatencyMs}
        avgUncachedMs={telemetry.avgColdLatencyMs}
        cacheHitRatio={telemetry.cacheHitRatio}
        totalQueries={telemetry.totalQueries}
        cacheHits={telemetry.cacheHits}
        cacheMisses={telemetry.cacheMisses}
        activeCacheEntries={telemetry.activeCacheEntries}
        llmModel={aiConfig.llmModel}
      />

      {/* Recent Knowledge Ingestion */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-white">Recent Knowledge Ingestion</h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Latest documents stored and indexed for this tenant.
            </p>
          </div>

          <Link href={`/${tenantId}/documents`}>
            <Button variant="ghost" size="sm" className="text-xs text-blue-400 hover:text-blue-300">
              View All ({totalDocs})
              <ArrowRight className="h-3.5 w-3.5 ml-1" />
            </Button>
          </Link>
        </div>

        <div className="rounded-xl border border-white/10 bg-zinc-900/60 overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-zinc-950/80 text-zinc-400 font-mono border-b border-white/10 uppercase tracking-wider text-[10px]">
              <tr>
                <th className="py-3 px-4">Title</th>
                <th className="py-3 px-4">Size</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Chunks</th>
                <th className="py-3 px-4 text-right">Added</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {recentDocuments.length > 0 ? (
                recentDocuments.map((doc) => (
                  <tr key={doc.id} className="hover:bg-zinc-800/40 transition-colors">
                    <td className="py-3 px-4 font-medium text-white truncate max-w-xs">
                      {doc.title}
                    </td>
                    <td className="py-3 px-4 font-mono text-zinc-300">
                      {formatBytes(doc.file_size)}
                    </td>
                    <td className="py-3 px-4">
                      <ProcessingBadge status={doc.status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-zinc-300">{doc.total_chunks}</td>
                    <td className="py-3 px-4 text-right font-mono text-zinc-400">
                      {formatDate(doc.created_at)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-zinc-400">
                    No documents uploaded yet. Upload a document to start querying.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
