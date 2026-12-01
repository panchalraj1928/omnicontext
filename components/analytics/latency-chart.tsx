'use client';

import * as React from 'react';
import { Card, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Zap, Database, Clock } from 'lucide-react';

export interface LatencyChartProps {
  avgCachedMs: number | null;
  avgUncachedMs: number | null;
  cacheHitRatio: number | null;
  totalQueries: number;
  cacheHits: number;
  cacheMisses: number;
  activeCacheEntries: number;
  llmModel: string;
}

export function LatencyChart({
  avgCachedMs,
  avgUncachedMs,
  cacheHitRatio,
  totalQueries,
  cacheHits,
  cacheMisses,
  activeCacheEntries,
  llmModel,
}: LatencyChartProps) {
  const speedupFactor =
    avgCachedMs && avgUncachedMs && avgCachedMs > 0
      ? (avgUncachedMs / avgCachedMs).toFixed(1)
      : null;

  const maxMs = Math.max(avgUncachedMs ?? 0, avgCachedMs ?? 0, 1);
  const warmBarPct = avgCachedMs !== null ? Math.max(4, Math.round((avgCachedMs / maxMs) * 100)) : 0;
  const coldBarPct = avgUncachedMs !== null ? Math.max(8, Math.round((avgUncachedMs / maxMs) * 100)) : 0;

  return (
    <Card className="p-6 bg-zinc-900/60 border-white/10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/[0.06] pb-4">
        <div>
          <CardTitle className="text-base flex items-center gap-2">
            <Clock className="h-4 w-4 text-blue-400" />
            Measured Query Latency &amp; Cache Distribution
          </CardTitle>
          <CardDescription>
            {totalQueries > 0
              ? `Live telemetry across ${totalQueries} recorded chat queries (${cacheHits} warm hits, ${cacheMisses} cold pgvector runs).`
              : 'No queries recorded for this tenant yet. Run queries in RAG Chat to measure real cold and warm latencies.'}
          </CardDescription>
        </div>

        <Badge variant="neon" className="font-mono text-xs self-start sm:self-auto">
          {speedupFactor ? `${speedupFactor}x Speedup` : 'Awaiting Queries'}
        </Badge>
      </div>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="flex items-center gap-1.5 text-emerald-400 font-semibold">
              <Zap className="h-3.5 w-3.5" />
              Warm Redis Semantic Cache Hit
            </span>
            <span className="text-emerald-300 font-bold">
              {avgCachedMs !== null ? `${avgCachedMs} ms avg` : 'Not measured'}
            </span>
          </div>

          <div className="h-4 w-full rounded-full bg-zinc-800/80 overflow-hidden p-0.5 border border-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 glow-emerald transition-all duration-500"
              style={{ width: `${warmBarPct}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] font-mono text-zinc-400">
            <span>In-memory tenant-isolated vector lookup</span>
            <span className="text-emerald-400">{cacheHits} hit(s)</span>
          </div>
        </div>

        <div className="space-y-1.5 pt-2">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="flex items-center gap-1.5 text-violet-400 font-semibold">
              <Database className="h-3.5 w-3.5" />
              Cold Vector RAG (pgvector + {llmModel})
            </span>
            <span className="text-violet-300 font-bold">
              {avgUncachedMs !== null ? `${avgUncachedMs} ms avg` : 'Not measured'}
            </span>
          </div>

          <div className="h-4 w-full rounded-full bg-zinc-800/80 overflow-hidden p-0.5 border border-white/5">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-500 transition-all duration-500"
              style={{ width: `${coldBarPct}%` }}
            />
          </div>
          <div className="flex justify-between text-[10px] font-mono text-zinc-400">
            <span>Hybrid HNSW + FTS retrieval + streaming LLM synthesis</span>
            <span className="text-violet-300 font-mono">{cacheMisses} cold run(s)</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-xl border border-white/10 bg-zinc-950/60 text-xs font-mono">
        <div>
          <span className="text-zinc-400 text-[11px] block">Cache Hit Ratio</span>
          <span className="text-emerald-400 font-bold text-sm">
            {cacheHitRatio !== null ? `${cacheHitRatio}%` : '—'}
          </span>
        </div>
        <div>
          <span className="text-zinc-400 text-[11px] block">Total Queries Recorded</span>
          <span className="text-white font-bold text-sm">{totalQueries}</span>
        </div>
        <div>
          <span className="text-zinc-400 text-[11px] block">Active Cached Entries</span>
          <span className="text-blue-400 font-bold text-sm">{activeCacheEntries}</span>
        </div>
      </div>
    </Card>
  );
}
