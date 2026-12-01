import * as React from 'react';
import { Zap, Database, Clock, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface CacheMetricPillProps {
  source: 'redis-cache' | 'pgvector' | 'fallback';
  latencyMs: number;
  similarity?: number;
  className?: string;
}

export function CacheMetricPill({
  source,
  latencyMs,
  similarity,
  className,
}: CacheMetricPillProps) {
  if (source === 'redis-cache') {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-mono bg-emerald-950/80 text-emerald-300 border border-emerald-500/40 shadow-[0_0_15px_rgba(16,185,129,0.2)]',
          className
        )}
      >
        <span className="relative flex h-2 w-2">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
        </span>
        <span className="font-semibold flex items-center gap-1">
          <Zap className="h-3 w-3 text-emerald-400" />
          Redis Cache Hit
        </span>
        <span className="text-zinc-500">•</span>
        <span className="text-emerald-400 font-bold">{latencyMs < 1 ? '<1' : latencyMs}ms</span>
        {similarity !== undefined && (
          <>
            <span className="text-zinc-500">•</span>
            <span className="text-emerald-400/80">Cosine: {similarity.toFixed(2)}</span>
          </>
        )}
        <span className="text-zinc-500">•</span>
        <span className="text-emerald-300/80 text-[10px]">$0.00</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-mono bg-violet-950/60 text-violet-300 border border-violet-500/40 shadow-[0_0_15px_rgba(139,92,246,0.15)]',
        className
      )}
    >
      <Database className="h-3 w-3 text-violet-400" />
      <span className="font-semibold">pgvector RAG Retrieval</span>
      <span className="text-zinc-500">•</span>
      <span className="text-violet-300 font-bold">{latencyMs}ms</span>
      <span className="text-zinc-500">•</span>
      <span className="text-violet-400/80 text-[10px]">Cold LLM</span>
    </div>
  );
}
