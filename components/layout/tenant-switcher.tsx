'use client';

import * as React from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { Building2, ChevronDown, Check, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface TenantOption {
  id: string;
  slug: string;
  name: string;
  plan: string;
  rateLimitRpm: number;
}

const DEFAULT_TENANTS: TenantOption[] = [
  {
    id: '00000000-0000-0000-0000-000000000001',
    slug: 'acme-corp',
    name: 'Acme Global Logistics',
    plan: 'enterprise',
    rateLimitRpm: 240,
  },
  {
    id: '00000000-0000-0000-0000-000000000002',
    slug: 'globex',
    name: 'Globex Healthcare Systems',
    plan: 'enterprise',
    rateLimitRpm: 180,
  },
  {
    id: '00000000-0000-0000-0000-000000000003',
    slug: 'soylent-corp',
    name: 'Soylent Financial Advisory',
    plan: 'pro',
    rateLimitRpm: 120,
  },
];

export function TenantSwitcher({
  currentTenantSlug,
  tenants: initialTenants = DEFAULT_TENANTS,
}: {
  currentTenantSlug: string;
  tenants?: TenantOption[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = React.useState(false);
  const [tenants, setTenants] = React.useState<TenantOption[]>(initialTenants);

  React.useEffect(() => {
    let active = true;
    fetch('/api/tenants')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { tenants?: Array<{ id: string; slug: string; name: string; plan: string; rate_limit_rpm: number }> } | null) => {
        if (active && data?.tenants && data.tenants.length > 0) {
          setTenants(
            data.tenants.map((t) => ({
              id: t.id,
              slug: t.slug,
              name: t.name,
              plan: t.plan,
              rateLimitRpm: t.rate_limit_rpm,
            }))
          );
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const activeTenant =
    tenants.find((t) => t.slug === currentTenantSlug || t.id === currentTenantSlug) || tenants[0];

  function handleSelectTenant(newSlug: string) {
    setIsOpen(false);
    if (newSlug === currentTenantSlug) return;

    const segments = pathname.split('/');
    if (segments.length >= 2) {
      segments[1] = newSlug;
      router.push(segments.join('/') || `/${newSlug}`);
    } else {
      router.push(`/${newSlug}`);
    }
  }

  return (
    <div className="relative">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between gap-3 p-2.5 rounded-xl border border-white/10 bg-zinc-900/80 hover:bg-zinc-800/80 transition-all duration-200 text-left group"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-600 to-indigo-600 flex items-center justify-center shrink-0 shadow-md shadow-blue-500/20">
            <Building2 className="h-4 w-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-white truncate">
                {activeTenant.name}
              </span>
              <ShieldCheck className="h-3 w-3 text-emerald-400 shrink-0" />
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-mono">
                {activeTenant.slug}
              </span>
              <span className="text-zinc-600">•</span>
              <span className="text-[10px] text-blue-400 capitalize font-medium">
                {activeTenant.plan}
              </span>
            </div>
          </div>
        </div>
        <ChevronDown
          className={cn(
            'h-4 w-4 text-zinc-400 transition-transform duration-200 shrink-0 group-hover:text-white',
            isOpen && 'rotate-180'
          )}
        />
      </button>

      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="absolute top-full left-0 right-0 mt-2 z-50 rounded-xl border border-white/15 bg-zinc-950/95 backdrop-blur-xl shadow-2xl p-1.5 animate-in fade-in-0 zoom-in-95">
            <div className="px-2.5 py-1.5 text-[11px] font-medium text-zinc-400 border-b border-white/10 flex items-center justify-between">
              <span>Switch Tenant Boundary</span>
              <span className="text-emerald-400 flex items-center gap-1 text-[10px]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                RLS Enforced
              </span>
            </div>

            <div className="mt-1 space-y-1">
              {tenants.map((t) => {
                const isSelected = t.slug === activeTenant.slug;
                return (
                  <button
                    key={t.id}
                    onClick={() => handleSelectTenant(t.slug)}
                    className={cn(
                      'w-full flex items-center justify-between p-2 rounded-lg text-left text-xs transition-colors',
                      isSelected
                        ? 'bg-blue-600/15 border border-blue-500/30 text-white'
                        : 'hover:bg-zinc-900 text-zinc-300'
                    )}
                  >
                    <div className="min-w-0 pr-2">
                      <p className="font-medium text-white truncate">{t.name}</p>
                      <p className="text-[10px] text-zinc-400 font-mono mt-0.5">
                        {t.rateLimitRpm} req/min limit • {t.plan}
                      </p>
                    </div>
                    {isSelected && <Check className="h-3.5 w-3.5 text-blue-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
