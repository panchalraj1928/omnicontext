import { NextRequest, NextResponse } from 'next/server';
import { createTenant, getTenantBySlug, queryAdmin } from '@/lib/db/client';
import {
  getAuthorizedTenantsForUser,
  getSessionFromRequest,
} from '@/lib/auth/session';

export async function GET(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required to list workspaces.' },
      { status: 401 }
    );
  }

  try {
    const tenants = await getAuthorizedTenantsForUser(session.userId);
    return NextResponse.json({
      success: true,
      count: tenants.length,
      tenants,
    });
  } catch (error: unknown) {
    console.error('Failed to list tenants:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to list tenants' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json(
      { error: 'Authentication required to create a tenant workspace.' },
      { status: 401 }
    );
  }

  try {
    // Only existing workspace admins may provision new tenant workspaces
    const adminCheck = await queryAdmin<{ role: string }>(
      "SELECT role FROM tenant_memberships WHERE user_id = $1 AND role = 'admin' LIMIT 1",
      [session.userId]
    );
    if (adminCheck.rowCount === 0) {
      return NextResponse.json(
        { error: 'Forbidden: workspace admin role required to create tenants.' },
        { status: 403 }
      );
    }

    const body = (await req.json()) as {
      slug?: string;
      name?: string;
      plan?: string;
      rateLimitRpm?: number;
    };
    const { slug, name, plan, rateLimitRpm } = body;

    if (!slug || !name || typeof slug !== 'string' || typeof name !== 'string') {
      return NextResponse.json(
        { error: 'Missing required tenant fields: slug and name.' },
        { status: 400 }
      );
    }

    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
    if (cleanSlug.length < 2 || cleanSlug.length > 64) {
      return NextResponse.json(
        { error: 'Tenant slug must be between 2 and 64 characters.' },
        { status: 400 }
      );
    }

    const existing = await getTenantBySlug(cleanSlug);
    if (existing) {
      return NextResponse.json(
        { error: `Tenant with slug '${cleanSlug}' already exists.` },
        { status: 409 }
      );
    }

    const tenant = await createTenant({
      slug: cleanSlug,
      name: name.trim().slice(0, 120),
      plan: plan || 'enterprise',
      rateLimitRpm: typeof rateLimitRpm === 'number' && rateLimitRpm > 0 ? rateLimitRpm : 120,
    });

    // Grant creator admin membership on the newly created tenant
    await queryAdmin(
      `INSERT INTO tenant_memberships (user_id, tenant_id, role)
       VALUES ($1, $2, 'admin')
       ON CONFLICT (user_id, tenant_id) DO NOTHING`,
      [session.userId, tenant.id]
    );

    return NextResponse.json(
      {
        success: true,
        tenant,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    console.error('Failed to create tenant:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to create tenant' },
      { status: 500 }
    );
  }
}
