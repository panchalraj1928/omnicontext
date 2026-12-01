'use client';

import * as React from 'react';
import { DashboardSidebar } from './dashboard-sidebar';
import { DashboardHeader } from './dashboard-header';

export function DashboardShell({
  tenantId,
  userEmail,
  userName,
  userRole,
  children,
}: {
  tenantId: string;
  userEmail?: string;
  userName?: string;
  userRole?: string;
  children: React.ReactNode;
}) {
  const [mobileOpen, setMobileOpen] = React.useState(false);

  return (
    <div className="min-h-screen bg-[#090a0f] text-slate-100 flex">
      <DashboardSidebar
        tenantId={tenantId}
        userEmail={userEmail}
        userName={userName}
        userRole={userRole}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="flex-1 flex flex-col min-w-0">
        <DashboardHeader
          tenantId={tenantId}
          onOpenMobileMenu={() => setMobileOpen(true)}
        />
        <main className="flex-1 p-4 sm:p-6 md:p-8 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
