import { NextRequest, NextResponse } from 'next/server';
import {
  getAuthorizedTenantsForUser,
  getSessionFromRequest,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ authenticated: false }, { status: 401 });
  }

  try {
    const tenants = await getAuthorizedTenantsForUser(session.userId);
    return NextResponse.json({
      authenticated: true,
      user: {
        userId: session.userId,
        email: session.email,
        name: session.name,
      },
      tenants: tenants.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        plan: t.plan,
        rate_limit_rpm: t.rate_limit_rpm,
        role: t.role,
      })),
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Session lookup failed.' },
      { status: 500 }
    );
  }
}
