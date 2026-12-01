'use client';

import * as React from 'react';
import {
  Zap,
  Database,
  ShieldCheck,
  RefreshCw,
  Sparkles,
  Server,
  Clock,
  Coins,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export function ArchitectureSimulator({
  aiProvider = 'gemini',
  llmModel = 'gemini-3-flash-preview',
}: {
  aiProvider?: string;
  llmModel?: string;
}) {
  const [activeMode, setActiveMode] = React.useState<'cached' | 'uncached'>('cached');
  const [isRunning, setIsRunning] = React.useState(false);
  const [activeStep, setActiveStep] = React.useState<number>(0);
  const similarityScore = 0.96;

  const sampleQueries = [
    'What are Acme’s cross-border logistics SLAs?',
    'Summarize Globex clinical compliance guidelines for 2026',
    'What is Soylent Corp’s portfolio risk tolerance limit?',
  ];

  const [selectedQuery, setSelectedQuery] = React.useState(sampleQueries[0]);

  function runSimulation(mode: 'cached' | 'uncached') {
    setActiveMode(mode);
    setIsRunning(true);
    setActiveStep(1);

    const stepInterval = mode === 'cached' ? 220 : 600;

    const totalSteps = mode === 'cached' ? 4 : 5;

    for (let step = 2; step <= totalSteps; step++) {
      setTimeout(() => {
        setActiveStep(step);
        if (step === totalSteps) {
          setIsRunning(false);
        }
      }, (step - 1) * stepInterval);
    }
  }

  return (
    <div className="w-full rounded-2xl border border-white/10 bg-zinc-950/80 backdrop-blur-2xl p-6 md:p-8 shadow-2xl relative overflow-hidden">
      {/* Background ambient glows */}
      <div className="absolute -top-32 -left-32 w-80 h-80 bg-blue-600/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-80 h-80 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none" />

      {/* Header and Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <Badge variant="neon" className="font-mono text-xs">
              <Zap className="h-3 w-3 mr-1" />
              Live Interactive Benchmark
            </Badge>
            <Badge variant="outline" className="text-zinc-400 font-mono text-xs">
              Redis Stack + pgvector
            </Badge>
          </div>
          <h3 className="text-xl md:text-2xl font-bold text-white mt-2">
            Redis Semantic Cache vs. Cold Vector RAG Pipeline
          </h3>
          <p className="text-sm text-zinc-400 mt-1">
            Compare sub-15ms vector cache hits against multi-second database queries and LLM generation.
          </p>
        </div>

        {/* Mode Selector Tabs */}
        <div className="flex items-center gap-2 p-1.5 rounded-xl bg-zinc-900 border border-white/10 shrink-0 self-start md:self-auto">
          <button
            onClick={() => runSimulation('cached')}
            className={cn(
              'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5',
              activeMode === 'cached'
                ? 'bg-emerald-500 text-zinc-950 shadow-md shadow-emerald-500/30'
                : 'text-zinc-400 hover:text-white'
            )}
          >
            <Zap className="h-3.5 w-3.5" />
            Warm Semantic Cache (&lt;15ms)
          </button>
          <button
            onClick={() => runSimulation('uncached')}
            className={cn(
              'px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5',
              activeMode === 'uncached'
                ? 'bg-violet-600 text-white shadow-md shadow-violet-500/30'
                : 'text-zinc-400 hover:text-white'
            )}
          >
            <Database className="h-3.5 w-3.5" />
            Cold Vector RAG (~2,800ms)
          </button>
        </div>
      </div>

      {/* Query Selector Bar */}
      <div className="my-6 p-3 rounded-xl border border-white/10 bg-zinc-900/60 flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-xs font-mono text-zinc-400 uppercase tracking-wider shrink-0">
            Incoming Query:
          </span>
          <select
            value={selectedQuery}
            onChange={(e) => {
              setSelectedQuery(e.target.value);
              runSimulation(activeMode);
            }}
            className="w-full sm:w-auto text-xs bg-zinc-950 border border-white/10 rounded-lg px-3 py-1.5 text-zinc-200 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {sampleQueries.map((q) => (
              <option key={q} value={q}>
                {q}
              </option>
            ))}
          </select>
        </div>

        <Button
          size="sm"
          variant="glass"
          disabled={isRunning}
          onClick={() => runSimulation(activeMode)}
          className="text-xs shrink-0 w-full sm:w-auto"
        >
          <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', isRunning && 'animate-spin')} />
          Run Simulation
        </Button>
      </div>

      {/* Interactive Node Flow Diagram */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 my-6">
        {/* Node 1: Rate Limiter */}
        <div
          className={cn(
            'p-4 rounded-xl border transition-all duration-300 relative',
            activeStep >= 1
              ? 'border-blue-500/60 bg-blue-950/20 shadow-lg shadow-blue-500/10'
              : 'border-white/5 bg-zinc-900/40 opacity-70'
          )}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-blue-400 uppercase tracking-wider">
              Step 1 • Gatekeeper
            </span>
            <ShieldCheck className="h-4 w-4 text-blue-400" />
          </div>
          <h4 className="text-sm font-semibold text-white">Sliding-Window Rate Limiter</h4>
          <p className="text-xs text-zinc-400 mt-1">
            Redis atomic token bucket per tenant ID.
          </p>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono text-emerald-400">
            <span>Quota: 240 RPM</span>
            <span>Passed (1ms)</span>
          </div>
        </div>

        {/* Node 2: Semantic Cache */}
        <div
          className={cn(
            'p-4 rounded-xl border transition-all duration-300 relative',
            activeStep >= 2
              ? activeMode === 'cached'
                ? 'border-emerald-500/80 bg-emerald-950/30 shadow-lg shadow-emerald-500/20 glow-emerald'
                : 'border-amber-500/60 bg-amber-950/20'
              : 'border-white/5 bg-zinc-900/40 opacity-70'
          )}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-emerald-400 uppercase tracking-wider">
              Step 2 • Redis Cache
            </span>
            <Zap className="h-4 w-4 text-emerald-400" />
          </div>
          <h4 className="text-sm font-semibold text-white">Cosine Vector Cache</h4>
          <p className="text-xs text-zinc-400 mt-1">
            Embeds query & checks cache threshold &gt; 0.92.
          </p>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono">
            {activeMode === 'cached' ? (
              <>
                <span className="text-emerald-400 font-bold">HIT (Cosine: {similarityScore})</span>
                <span className="text-emerald-300 font-bold">9ms</span>
              </>
            ) : (
              <>
                <span className="text-amber-400">MISS (Cosine: 0.61)</span>
                <span className="text-zinc-500">14ms</span>
              </>
            )}
          </div>
        </div>

        {/* Node 3: Database Search */}
        <div
          className={cn(
            'p-4 rounded-xl border transition-all duration-300 relative',
            activeMode === 'cached'
              ? 'border-white/5 bg-zinc-900/20 opacity-40 line-through-text'
              : activeStep >= 3
              ? 'border-violet-500/80 bg-violet-950/30 shadow-lg shadow-violet-500/20'
              : 'border-white/5 bg-zinc-900/40 opacity-70'
          )}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-violet-400 uppercase tracking-wider">
              Step 3 • PostgreSQL
            </span>
            <Database className="h-4 w-4 text-violet-400" />
          </div>
          <h4 className="text-sm font-semibold text-white">PostgreSQL RLS + pgvector</h4>
          <p className="text-xs text-zinc-400 mt-1">
            HNSW cosine similarity index constrained by tenant_id.
          </p>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono">
            {activeMode === 'cached' ? (
              <span className="text-zinc-500">Bypassed (0ms)</span>
            ) : (
              <>
                <span className="text-violet-300">5 Chunks Retrieved</span>
                <span className="text-violet-400">118ms</span>
              </>
            )}
          </div>
        </div>

        {/* Node 4: Synthesis & Output */}
        <div
          className={cn(
            'p-4 rounded-xl border transition-all duration-300 relative',
            (activeMode === 'cached' && activeStep >= 3) || (activeMode === 'uncached' && activeStep >= 4)
              ? 'border-cyan-500/80 bg-cyan-950/30 shadow-lg shadow-cyan-500/20'
              : 'border-white/5 bg-zinc-900/40 opacity-70'
          )}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-cyan-400 uppercase tracking-wider">
              Step 4 • Output
            </span>
            <Sparkles className="h-4 w-4 text-cyan-400" />
          </div>
          <h4 className="text-sm font-semibold text-white">
            {activeMode === 'cached' ? 'Instant Replay Stream' : 'Cold LLM Streaming'}
          </h4>
          <p className="text-xs text-zinc-400 mt-1">
            {activeMode === 'cached'
              ? 'Direct Redis in-memory answer payload.'
              : `${aiProvider.toUpperCase()} (${llmModel}) chunk synthesis.`}
          </p>
          <div className="mt-3 flex items-center justify-between text-[11px] font-mono">
            {activeMode === 'cached' ? (
              <span className="text-emerald-400 font-bold">&lt;15ms Total</span>
            ) : (
              <span className="text-amber-400 font-bold">2,820ms Total</span>
            )}
          </div>
        </div>
      </div>

      {/* Comparative Scoreboard */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 rounded-xl border border-white/10 bg-zinc-900/40">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-zinc-400 text-xs">
            <Clock className="h-3.5 w-3.5 text-blue-400" />
            End-to-End Latency
          </div>
          <p className={cn("text-xl font-bold font-mono", activeMode === 'cached' ? 'text-emerald-400' : 'text-amber-400')}>
            {activeMode === 'cached' ? '12 ms' : '2,820 ms'}
          </p>
          <p className="text-[10px] text-zinc-400 font-mono">
            {activeMode === 'cached' ? '99.5% latency reduction' : 'Cold model roundtrip'}
          </p>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-zinc-400 text-xs">
            <Coins className="h-3.5 w-3.5 text-emerald-400" />
            Incurred LLM Cost
          </div>
          <p className="text-xl font-bold font-mono text-white">
            {activeMode === 'cached' ? '$0.0000' : '$0.0315'}
          </p>
          <p className="text-[10px] text-zinc-400 font-mono">
            {activeMode === 'cached' ? 'Zero token billing' : '~850 tokens billed'}
          </p>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-zinc-400 text-xs">
            <Server className="h-3.5 w-3.5 text-violet-400" />
            Database Pressure
          </div>
          <p className="text-xl font-bold font-mono text-white">
            {activeMode === 'cached' ? '0 IOPS' : '5 Disk Reads'}
          </p>
          <p className="text-[10px] text-zinc-400 font-mono">
            {activeMode === 'cached' ? 'PostgreSQL protected' : 'HNSW Vector traversal'}
          </p>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 text-zinc-400 text-xs">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Tenant Security
          </div>
          <p className="text-xl font-bold font-mono text-emerald-400">
            RLS Isolated
          </p>
          <p className="text-[10px] text-zinc-400 font-mono">
            Tenant scope verified
          </p>
        </div>
      </div>
    </div>
  );
}
