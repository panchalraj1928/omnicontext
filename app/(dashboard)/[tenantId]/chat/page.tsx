import * as React from 'react';
import { ChatInterface } from '@/components/chat/chat-interface';
import { getTenantById, getTenantBySlug } from '@/lib/db/client';

export const dynamic = 'force-dynamic';

export default async function ChatPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const tenant = (await getTenantById(tenantId)) || (await getTenantBySlug(tenantId));

  const tenantName = tenant ? tenant.name : tenantId;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <ChatInterface tenantId={tenantId} tenantName={tenantName} />
    </div>
  );
}
