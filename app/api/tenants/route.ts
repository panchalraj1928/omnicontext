import { NextRequest, NextResponse } from 'next/server';
import { listTenants, createTenant, getTenantBySlug } from '@/lib/db/client';

export async function GET() {
  try {
    const tenants = await listTenants();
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
  try {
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
        { error: `Tenant with slug '${cleanSlug}' already exists.`, tenant: existing },
        { status: 409 }
      );
    }

    const tenant = await createTenant({
      slug: cleanSlug,
      name: name.trim().slice(0, 120),
      plan: plan || 'enterprise',
      rateLimitRpm: typeof rateLimitRpm === 'number' && rateLimitRpm > 0 ? rateLimitRpm : 120,
    });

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
