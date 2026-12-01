import * as React from 'react';
import Link from 'next/link';
import { ShieldAlert, ArrowLeft } from 'lucide-react';
import { DashboardShell } from '@/components/layout/dashboard-shell';
import { requireServerTenantAccess } from '@/lib/auth/server-guard';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

export const dynamic = 'force-dynamic';

export default async function TenantDashboardLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const auth = await requireServerTenantAccess(tenantId);

  if (!auth.allowed || !auth.tenant) {
    return (
      <div className="min-h-screen bg-[#090a0f] text-slate-100 flex items-center justify-center p-6">
        <Card className="max-w-md w-full p-6 border-red-500/30 bg-zinc-950/90 space-y-4 text-center">
          <div className="mx-auto h-12 w-12 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-lg font-bold text-white">403 — Tenant Access Denied</h1>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Signed-in account <span className="text-zinc-200 font-mono">{auth.session.email}</span>{' '}
            does not have membership authorization for workspace{' '}
            <span className="text-zinc-200 font-mono">{tenantId}</span>.
          </p>
          <div className="pt-2 flex items-center justify-center gap-3">
            <Link href="/login">
              <Button size="sm" variant="outline" className="text-xs gap-1.5">
                <ArrowLeft className="h-3.5 w-3.5" />
                Switch Account
              </Button>
            </Link>
            <Link href="/">
              <Button size="sm" className="text-xs bg-blue-600 hover:bg-blue-500">
                Home
              </Button>
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <DashboardShell
      tenantId={tenantId}
      userEmail={auth.session.email}
      userName={auth.session.name}
      userRole={auth.role || 'member'}
    >
      {children}
    </DashboardShell>
  );
}
