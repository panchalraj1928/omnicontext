import * as React from 'react';
import { ChatInterface } from '@/components/chat/chat-interface';
import { getAiConfig } from '@/lib/ai/config';
import { requireServerTenantAccess } from '@/lib/auth/server-guard';

export const dynamic = 'force-dynamic';

export default async function ChatPage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const auth = await requireServerTenantAccess(tenantId);
  if (!auth.allowed || !auth.tenant) {
    return null;
  }

  const aiConfig = getAiConfig();

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      <ChatInterface
        tenantId={tenantId}
        tenantName={auth.tenant.name}
        aiProvider={aiConfig.provider}
        llmModel={aiConfig.llmModel}
      />
    </div>
  );
}
