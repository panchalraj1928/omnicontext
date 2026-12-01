import { redirect } from 'next/navigation';
import { resolveTenant, Tenant } from '@/lib/db/client';
import {
  getServerSession,
  SessionPayload,
  verifyTenantMembership,
} from './session';

export interface ServerPageAuthResult {
  allowed: boolean;
  session: SessionPayload;
  tenant: Tenant | null;
  role: 'admin' | 'member' | null;
}

/**
 * Enforce authentication and tenant membership on Server Component pages.
 * Unauthenticated requests redirect to /login; unauthorized tenant requests fail closed.
 */
export async function requireServerTenantAccess(
  tenantParam: string
): Promise<ServerPageAuthResult> {
  const session = await getServerSession();
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(`/${tenantParam}`)}`);
  }

  const tenant = await resolveTenant(tenantParam);
  if (!tenant) {
    return { allowed: false, session, tenant: null, role: null };
  }

  const role = await verifyTenantMembership(session.userId, tenant.id);
  if (!role || !session.tenantIds.includes(tenant.id)) {
    return { allowed: false, session, tenant: null, role: null };
  }

  return { allowed: true, session, tenant, role };
}
