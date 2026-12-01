import * as React from 'react';
import Link from 'next/link';
import {
  Sparkles,
  Zap,
  Layers,
  ArrowRight,
  UploadCloud,
  MessageSquareCode,
  CheckCircle,
  Building2,
  Lock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { ArchitectureSimulator } from '@/components/architecture-simulator';

export default function LandingPage() {
  const enterpriseTenants = [
    {
      slug: 'acme-corp',
      name: 'Acme Global Logistics',
      plan: 'Enterprise',
      industry: 'Supply Chain & Freight',
      rpm: 240,
      color: 'from-blue-600 to-cyan-500',
    },
    {
      slug: 'globex',
      name: 'Globex Healthcare Systems',
      plan: 'Enterprise',
      industry: 'Clinical Records & HIPAA',
      rpm: 180,
      color: 'from-emerald-600 to-teal-500',
    },
    {
      slug: 'soylent-corp',
      name: 'Soylent Financial Advisory',
      plan: 'Pro',
      industry: 'Wealth & Asset Management',
      rpm: 120,
      color: 'from-violet-600 to-purple-500',
    },
  ];

  const architecturalPillars = [
    {
      icon: Zap,
      title: 'Redis Semantic Vector Cache',
      latency: 'Warm Hit',
      badge: 'KB-Versioned Cache',
      description:
        'Intercepts semantically similar queries scoped by tenant, knowledge-base version, and active model so warm responses return in milliseconds without redundant LLM calls.',
    },
    {
      icon: Lock,
      title: 'PostgreSQL Row Level Security (RLS)',
      latency: 'Database-Level',
      badge: 'Zero Cross-Tenant Leakage',
      description:
        "Enforced at the database engine level via SET LOCAL ROLE app_user and current_setting('app.current_tenant_id'). Tenant boundaries are physically isolated inside every transaction.",
    },
    {
      icon: UploadCloud,
      title: 'Multi-Format Document Extraction',
      latency: 'Validated + OCR',
      badge: 'PDF • DOCX • MD • CSV • TXT',
      description:
        'Validates magic-byte file signatures, extracts real text and page numbers from PDFs and DOCX files, and runs multimodal OCR on scanned PDFs.',
    },
    {
      icon: Layers,
      title: 'Hybrid pgvector + Full-Text RAG',
      latency: 'Reranked Citations',
      badge: '1536-dim HNSW + GIN',
      description:
        'Combines pgvector cosine similarity with PostgreSQL full-text search, relevance thresholds, and streaming LLM synthesis with clickable page-level citations.',
    },
  ];

  return (
    <div className="min-h-screen bg-[#090a0f] text-slate-100 flex flex-col selection:bg-blue-500/30 selection:text-blue-200">
      <header className="sticky top-0 z-50 border-b border-white/[0.08] bg-zinc-950/70 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-400 flex items-center justify-center shadow-lg shadow-blue-500/20 border border-white/20">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <span className="font-bold text-lg tracking-tight text-white">OmniContext</span>
              <span className="text-[10px] font-mono ml-2 px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-400 border border-blue-500/30">
                Enterprise RAG
              </span>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-2">
            <Badge variant="outline" className="text-zinc-400 text-xs">
              Next.js 16
            </Badge>
            <Badge variant="neon" className="text-xs">
              Redis Semantic Cache
            </Badge>
            <Badge variant="success" className="text-xs">
              PostgreSQL RLS
            </Badge>
            <Badge variant="outline" className="text-zinc-400 text-xs">
              pgvector HNSW
            </Badge>
          </div>

          <div className="flex items-center gap-3">
            <Link href="/acme-corp/chat">
              <Button size="sm" variant="glass" className="text-xs">
                Launch Workspace
              </Button>
            </Link>
            <Link href="/acme-corp/documents">
              <Button
                size="sm"
                className="text-xs bg-blue-600 hover:bg-blue-500 gap-1.5 shadow-md shadow-blue-500/25"
              >
                Live Demo
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      <section className="relative pt-20 pb-16 px-6 overflow-hidden">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[700px] h-[350px] bg-gradient-to-tr from-blue-600/20 via-indigo-600/15 to-emerald-500/10 blur-[120px] rounded-full pointer-events-none" />

        <div className="max-w-5xl mx-auto text-center space-y-6 relative z-10">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full border border-white/10 bg-zinc-900/80 backdrop-blur-md shadow-inner text-xs text-zinc-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Production-Grade Architecture for Enterprise RAG</span>
            <span className="text-zinc-500">•</span>
            <span className="text-blue-400 font-mono">100% Tenant Isolation</span>
          </div>

          <h1 className="text-4xl sm:text-6xl font-extrabold tracking-tight text-white leading-[1.15]">
            Enterprise Knowledge &amp; <br />
            <span className="bg-gradient-to-r from-blue-400 via-indigo-300 to-emerald-400 bg-clip-text text-transparent">
              Document Intelligence Engine
            </span>
          </h1>

          <p className="text-base sm:text-lg text-zinc-400 max-w-3xl mx-auto leading-relaxed">
            Grounded multi-tenant RAG combining{' '}
            <span className="text-emerald-400 font-semibold">Redis Semantic Caching</span>,{' '}
            hybrid pgvector retrieval, and database-level{' '}
            <span className="text-blue-400 font-semibold">PostgreSQL Row Level Security</span>.
          </p>

          <div className="pt-4 flex flex-wrap items-center justify-center gap-4">
            <Link href="/acme-corp/chat">
              <Button
                size="lg"
                className="h-12 px-7 text-sm bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-xl shadow-blue-500/25 border border-blue-400/30 gap-2"
              >
                <MessageSquareCode className="h-4 w-4" />
                Try Live RAG Chat (Acme Corp)
              </Button>
            </Link>

            <Link href="/acme-corp/documents">
              <Button size="lg" variant="secondary" className="h-12 px-7 text-sm gap-2">
                <UploadCloud className="h-4 w-4 text-zinc-400" />
                Ingestion Dashboard
              </Button>
            </Link>
          </div>
        </div>

        <div className="max-w-6xl mx-auto mt-16">
          <ArchitectureSimulator />
        </div>
      </section>

      <section className="py-16 px-6 border-t border-white/[0.08] bg-zinc-950/40">
        <div className="max-w-6xl mx-auto">
          <div className="text-center space-y-2 mb-12">
            <Badge
              variant="outline"
              className="text-xs font-mono uppercase tracking-wider text-blue-400 border-blue-500/30"
            >
              Database Row Level Security (RLS)
            </Badge>
            <h2 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
              Isolated Tenant Environments
            </h2>
            <p className="text-sm text-zinc-400 max-w-xl mx-auto">
              Each tenant session operates inside its own database security boundary. Switch workspaces with 1 click.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {enterpriseTenants.map((t) => (
              <Card key={t.slug} className="group hover:border-white/20 transition-all duration-300">
                <CardHeader>
                  <div className="flex items-center justify-between">
                    <div
                      className={`h-10 w-10 rounded-xl bg-gradient-to-br ${t.color} flex items-center justify-center text-white shadow-md`}
                    >
                      <Building2 className="h-5 w-5" />
                    </div>
                    <Badge variant={t.plan === 'Enterprise' ? 'neon' : 'secondary'} className="text-[10px]">
                      {t.plan}
                    </Badge>
                  </div>
                  <CardTitle className="mt-4 text-base">{t.name}</CardTitle>
                  <CardDescription>{t.industry}</CardDescription>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="space-y-2 text-xs font-mono">
                    <div className="flex justify-between text-zinc-400">
                      <span>Rate Limit</span>
                      <span className="text-white">{t.rpm} RPM (Sliding Window)</span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Security Boundary</span>
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle className="h-3 w-3" /> RLS Isolated
                      </span>
                    </div>
                    <div className="flex justify-between text-zinc-400">
                      <span>Route Identifier</span>
                      <span className="text-blue-400">/{t.slug}</span>
                    </div>
                  </div>

                  <div className="pt-2 flex items-center gap-2">
                    <Link href={`/${t.slug}/chat`} className="flex-1">
                      <Button size="sm" variant="outline" className="w-full text-xs">
                        Open Chat
                      </Button>
                    </Link>
                    <Link href={`/${t.slug}`} className="flex-1">
                      <Button size="sm" className="w-full text-xs bg-zinc-800 hover:bg-zinc-700">
                        Dashboard
                      </Button>
                    </Link>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="py-20 px-6 border-t border-white/[0.08]">
        <div className="max-w-6xl mx-auto">
          <div className="text-center space-y-2 mb-16">
            <h2 className="text-2xl md:text-3xl font-bold text-white tracking-tight">
              Engineered for Accuracy, Latency &amp; Isolation
            </h2>
            <p className="text-sm text-zinc-400 max-w-2xl mx-auto">
              Addressing real production RAG bottlenecks: document parsing fidelity, semantic caching, and multi-tenant data isolation.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {architecturalPillars.map((pillar) => (
              <Card key={pillar.title} className="p-6 space-y-4 hover:border-white/20 transition-all">
                <div className="flex items-center justify-between">
                  <div className="h-10 w-10 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
                    <pillar.icon className="h-5 w-5" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-[11px]">
                      {pillar.badge}
                    </Badge>
                    <Badge variant="neon" className="font-mono text-[11px]">
                      {pillar.latency}
                    </Badge>
                  </div>
                </div>

                <div>
                  <h3 className="text-lg font-semibold text-white">{pillar.title}</h3>
                  <p className="text-sm text-zinc-400 mt-2 leading-relaxed">{pillar.description}</p>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <footer className="mt-auto border-t border-white/[0.08] bg-zinc-950/80 py-8 px-6 text-xs text-zinc-500">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-blue-400" />
            <span className="font-semibold text-zinc-300">OmniContext Engine</span>
            <span>—</span>
            <span>Distributed Multi-Tenant Knowledge Platform</span>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px]">
            <span>PostgreSQL 16 + pgvector</span>
            <span>•</span>
            <span>Redis Stack</span>
            <span>•</span>
            <span>Next.js 16 Standalone</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
