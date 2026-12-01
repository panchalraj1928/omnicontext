'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ShieldCheck,
  Zap,
  Upload,
  MessageSquare,
  AlertTriangle,
  Menu,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export function DashboardHeader({
  tenantId,
  onOpenMobileMenu,
}: {
  tenantId: string;
  onOpenMobileMenu?: () => void;
}) {
  const pathname = usePathname();
  const [healthState, setHealthState] = React.useState<'checking' | 'healthy' | 'degraded'>('checking');

  React.useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => (res.ok ? 'healthy' : 'degraded'))
      .catch(() => 'degraded' as const)
      .then((status) => {
        if (active) setHealthState(status);
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  const segments = pathname.split('/').filter(Boolean);
  const currentSection = segments[1] || 'overview';

  const sectionTitles: Record<string, string> = {
    overview: 'Telemetry & Analytics',
    documents: 'Knowledge Base Documents',
    upload: 'Document Ingestion',
    chat: 'RAG Chat Studio',
    settings: 'Tenant Security & RLS Policy',
  };

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-white/[0.08] bg-zinc-950/80 px-4 md:px-6 backdrop-blur-xl">
      <div className="flex items-center gap-2.5 min-w-0">
        {onOpenMobileMenu && (
          <button
            onClick={onOpenMobileMenu}
            className="md:hidden p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-white hover:bg-zinc-800"
            aria-label="Open navigation menu"
          >
            <Menu className="h-4 w-4" />
          </button>
        )}
        <Link
          href={`/${tenantId}`}
          className="text-xs font-mono text-zinc-400 hover:text-white transition-colors truncate"
        >
          {tenantId}
        </Link>
        <span className="text-zinc-600 text-xs">/</span>
        <h1 className="text-sm font-semibold text-white tracking-tight truncate">
          {sectionTitles[currentSection] || currentSection}
        </h1>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        <Badge variant="success" className="hidden sm:inline-flex gap-1.5 py-1 px-2.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
          <span className="font-mono text-[11px]">RLS Enforced</span>
        </Badge>

        <Badge
          variant={healthState === 'degraded' ? 'destructive' : 'neon'}
          className="hidden md:inline-flex gap-1.5 py-1 px-2.5"
        >
          {healthState === 'degraded' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
          ) : (
            <Zap className="h-3.5 w-3.5 text-emerald-400" />
          )}
          <span className="font-mono text-[11px]">
            {healthState === 'checking'
              ? 'Checking Health...'
              : healthState === 'healthy'
                ? 'System Healthy'
                : 'System Degraded'}
          </span>
        </Badge>

        <div className="h-4 w-[1px] bg-white/10 hidden sm:block" />

        <div className="flex items-center gap-2">
          <Link href={`/${tenantId}/documents/upload`}>
            <Button size="sm" variant="outline" className="gap-1.5 text-xs">
              <Upload className="h-3.5 w-3.5 text-blue-400" />
              <span className="hidden sm:inline">Upload</span>
            </Button>
          </Link>
          <Link href={`/${tenantId}/chat`}>
            <Button
              size="sm"
              className="gap-1.5 text-xs bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 shadow-md shadow-blue-500/20"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">RAG Chat</span>
            </Button>
          </Link>
        </div>
      </div>
    </header>
  );
}
