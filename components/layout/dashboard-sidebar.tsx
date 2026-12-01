'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Files,
  UploadCloud,
  MessageSquareCode,
  Settings,
  Database,
  Cpu,
  Layers,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Zap,
  X,
  LogOut,
} from 'lucide-react';
import { TenantSwitcher } from './tenant-switcher';
import { cn } from '@/lib/utils';

export function DashboardSidebar({
  tenantId,
  userEmail,
  userName,
  userRole,
  mobileOpen = false,
  onCloseMobile,
}: {
  tenantId: string;
  userEmail?: string;
  userName?: string;
  userRole?: string;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [isCollapsed, setIsCollapsed] = React.useState(false);

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    router.push('/login');
    router.refresh();
  }

  const navItems = [
    {
      title: 'Overview & Metrics',
      href: `/${tenantId}`,
      icon: LayoutDashboard,
      exact: true,
    },
    {
      title: 'Knowledge Base',
      href: `/${tenantId}/documents`,
      icon: Files,
      badge: 'RLS',
    },
    {
      title: 'Upload Documents',
      href: `/${tenantId}/documents/upload`,
      icon: UploadCloud,
    },
    {
      title: 'RAG Chat Studio',
      href: `/${tenantId}/chat`,
      icon: MessageSquareCode,
      badge: 'Stream',
      badgeColor: 'emerald',
    },
    {
      title: 'Tenant Security',
      href: `/${tenantId}/settings`,
      icon: Settings,
    },
  ];

  const sidebarContent = (
    <aside
      className={cn(
        'relative flex flex-col border-r border-white/10 bg-zinc-950/95 backdrop-blur-xl transition-all duration-300 z-30 select-none h-screen',
        isCollapsed ? 'w-20' : 'w-72'
      )}
    >
      <div className="flex items-center justify-between p-4 border-b border-white/[0.08]">
        <Link href={`/${tenantId}`} className="flex items-center gap-3 overflow-hidden" onClick={onCloseMobile}>
          <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-blue-600 via-indigo-600 to-cyan-400 flex items-center justify-center shrink-0 shadow-lg shadow-blue-500/20 border border-white/20">
            <Sparkles className="h-5 w-5 text-white" />
          </div>
          {!isCollapsed && (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-base tracking-tight text-white">OmniContext</span>
                <span className="text-[10px] bg-blue-500/20 text-blue-400 font-mono px-1.5 py-0.2 rounded border border-blue-400/30">
                  v2.0
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 truncate">Multi-Tenant Intelligence</p>
            </div>
          )}
        </Link>

        {onCloseMobile ? (
          <button
            onClick={onCloseMobile}
            className="md:hidden p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-white hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}

        <button
          onClick={() => setIsCollapsed(!isCollapsed)}
          className="hidden md:inline-flex p-1.5 rounded-lg border border-white/10 text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
          title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
        >
          {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      {!isCollapsed && (
        <div className="p-3 border-b border-white/[0.06]">
          <TenantSwitcher currentTenantSlug={tenantId} />
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-1.5">
        <div className="px-3 pb-2">
          {!isCollapsed && (
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 font-mono">
              Platform Modules
            </span>
          )}
        </div>

        {navItems.map((item) => {
          const isActive = item.exact
            ? pathname === item.href
            : pathname.startsWith(item.href);

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onCloseMobile}
              className={cn(
                'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-150 group relative',
                isActive
                  ? 'bg-blue-600/15 text-blue-300 border border-blue-500/30 shadow-sm shadow-blue-500/10'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/80 border border-transparent'
              )}
            >
              <item.icon
                className={cn(
                  'h-4 w-4 shrink-0 transition-colors',
                  isActive ? 'text-blue-400' : 'text-zinc-400 group-hover:text-zinc-200'
                )}
              />

              {!isCollapsed && (
                <div className="flex-1 flex items-center justify-between min-w-0">
                  <span className="truncate">{item.title}</span>
                  {item.badge && (
                    <span
                      className={cn(
                        'text-[10px] font-mono px-2 py-0.5 rounded-full border shrink-0',
                        item.badgeColor === 'emerald'
                          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                          : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                      )}
                    >
                      {item.badge}
                    </span>
                  )}
                </div>
              )}

              {isActive && (
                <div className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-blue-500" />
              )}
            </Link>
          );
        })}
      </div>

      {!isCollapsed && (
        <div className="p-3 m-3 rounded-xl border border-white/10 bg-zinc-900/60 backdrop-blur-md space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold text-zinc-300">
            <span className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              Runtime Architecture
            </span>
          </div>

          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between text-zinc-400">
              <span className="flex items-center gap-1">
                <Database className="h-3 w-3 text-blue-400" />
                PostgreSQL RLS
              </span>
              <span className="text-emerald-400 font-mono">Enforced</span>
            </div>

            <div className="flex items-center justify-between text-zinc-400">
              <span className="flex items-center gap-1">
                <Cpu className="h-3 w-3 text-red-400" />
                Redis Semantic Cache
              </span>
              <span className="text-emerald-400 font-mono">Versioned</span>
            </div>

            <div className="flex items-center justify-between text-zinc-400">
              <span className="flex items-center gap-1">
                <Layers className="h-3 w-3 text-violet-400" />
                Hybrid Retrieval
              </span>
              <span className="text-blue-400 font-mono">HNSW + FTS</span>
            </div>
          </div>
        </div>
      )}

      <div className="p-3 border-t border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-full bg-zinc-800 border border-white/10 flex items-center justify-center text-xs font-semibold text-zinc-200 shrink-0">
            {(userName || tenantId).slice(0, 2).toUpperCase()}
          </div>
          {!isCollapsed && (
            <div className="min-w-0">
              <p className="text-xs font-medium text-white truncate">
                {userName || 'Authenticated User'}
              </p>
              <p className="text-[10px] text-zinc-400 truncate font-mono">
                {userEmail || tenantId}
                {userRole ? ` • ${userRole}` : ''}
              </p>
            </div>
          )}
        </div>
        <button
          onClick={handleLogout}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-red-300 hover:bg-red-500/10 transition-colors shrink-0"
          title="Sign out"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden md:block sticky top-0 h-screen">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={onCloseMobile} />
          <div className="relative z-10">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
