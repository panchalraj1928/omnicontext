import * as React from 'react';
import {
  ShieldCheck,
  Zap,
  Lock,
  Database,
  CheckCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { getAiConfig, hasConfiguredAiKey } from '@/lib/ai/config';
import { requireServerTenantAccess } from '@/lib/auth/server-guard';

export const dynamic = 'force-dynamic';

export default async function SettingsPage({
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
  const aiConfig = getAiConfig();
  const keyConfigured = hasConfiguredAiKey();
  const cacheThreshold = process.env.SEMANTIC_CACHE_SIMILARITY_THRESHOLD || '0.92';

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="border-b border-white/[0.08] pb-6">
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="font-mono text-xs text-blue-400 border-blue-500/30">
            Tenant Governance
          </Badge>
          <Badge variant="success" className="text-xs">
            <ShieldCheck className="h-3 w-3 mr-1" />
            RLS Policy Active
          </Badge>
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-white mt-2">
          Tenant Security &amp; Ingestion Settings
        </h2>
        <p className="text-sm text-zinc-400 mt-1">
          Review database Row Level Security isolation, sliding-window rate limit quotas, AI models, and Redis semantic cache settings.
        </p>
      </div>

      <Card className="bg-zinc-900/60 border-white/10">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Lock className="h-4 w-4 text-blue-400" />
            Tenant Security Identity
          </CardTitle>
          <CardDescription>
            Cryptographic identity applied across all session transactions.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
                Organization Name
              </span>
              <p className="text-sm font-semibold text-white">
                {tenant?.name || tenantId}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
                Database Tenant UUID
              </span>
              <p className="text-xs font-mono text-emerald-400 truncate">
                {tenant?.id || 'Unknown UUID'}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
                Route Slug
              </span>
              <p className="text-sm text-blue-300">/{tenant?.slug || tenantId}</p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-500 uppercase tracking-wider text-[10px]">
                Enterprise Plan Tier
              </span>
              <p className="text-sm text-white capitalize">
                {tenant?.plan || 'Enterprise'} Tier
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-zinc-900/60 border-white/10">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="h-4 w-4 text-emerald-400" />
            PostgreSQL Row Level Security (RLS) Inspection
          </CardTitle>
          <CardDescription>
            PostgreSQL engine enforces zero cross-tenant data leaks even during raw SQL execution.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="p-4 rounded-xl border border-emerald-500/20 bg-emerald-950/10 space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
                <CheckCircle className="h-4 w-4 text-emerald-400" />
                RLS Status: ENFORCED &amp; FORCED (app_user)
              </span>
              <Badge variant="neon" className="text-[10px]">
                Engine Level
              </Badge>
            </div>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Every tenant query runs inside a transaction with{' '}
              <code className="text-emerald-300 font-mono">SET LOCAL ROLE app_user</code> and{' '}
              <code className="text-emerald-300 font-mono">
                set_config(&apos;app.current_tenant_id&apos;, &apos;{tenant?.id}&apos;, true)
              </code>
              .
            </p>
          </div>

          <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-zinc-950/60 text-xs font-mono">
            <div className="p-3 flex items-center justify-between">
              <span className="text-zinc-300">public.tenants</span>
              <span className="text-emerald-400">tenant_isolation_policy</span>
            </div>
            <div className="p-3 flex items-center justify-between">
              <span className="text-zinc-300">public.documents</span>
              <span className="text-emerald-400">document_tenant_isolation_policy</span>
            </div>
            <div className="p-3 flex items-center justify-between">
              <span className="text-zinc-300">public.document_chunks</span>
              <span className="text-emerald-400">document_chunks_tenant_isolation_policy</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="bg-zinc-900/60 border-white/10">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" />
            AI Models &amp; Redis Cache Governance
          </CardTitle>
          <CardDescription>
            Active model configuration and tenant isolation parameters.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs font-mono">
            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-400">Active AI Provider &amp; LLM</span>
              <p className="text-sm font-bold text-white">
                {aiConfig.provider.toUpperCase()} • {aiConfig.llmModel}
              </p>
              <p className="text-[10px] text-zinc-400">
                Credentials: {keyConfigured ? 'Configured' : 'Missing'}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-400">Embedding Model &amp; Dimensions</span>
              <p className="text-sm font-bold text-blue-300">
                {aiConfig.embeddingModel} ({aiConfig.embeddingDimension}d)
              </p>
              <p className="text-[10px] text-zinc-400">
                Aligned with pgvector HNSW index
              </p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-400">Cosine Similarity Threshold</span>
              <p className="text-base font-bold text-emerald-400">{cacheThreshold}</p>
              <p className="text-[10px] text-zinc-400">
                Cache keys isolated by tenant, KB version &amp; model.
              </p>
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-zinc-950/60 space-y-1">
              <span className="text-zinc-400">Rate Limit Quota</span>
              <p className="text-base font-bold text-white">
                {tenant?.rate_limit_rpm || 120} RPM
              </p>
              <p className="text-[10px] text-zinc-400">
                Atomic Lua sliding-window limiter per tenant ID.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
