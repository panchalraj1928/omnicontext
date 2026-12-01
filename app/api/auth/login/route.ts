import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateCredentials,
  SESSION_COOKIE_NAME,
  signSessionToken,
} from '@/lib/auth/session';
import { checkRateLimit } from '@/lib/redis/rate-limiter';

export async function POST(req: NextRequest) {
  try {
    const clientIp =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
    const rl = await checkRateLimit(`auth-login:${clientIp}`, 30, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many login attempts. Retry in ${rl.resetSeconds}s.` },
        { status: 429 }
      );
    }

    const body = (await req.json()) as { email?: string; password?: string };
    const { email, password } = body;

    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return NextResponse.json(
        { error: 'Email and password are required.' },
        { status: 400 }
      );
    }

    const authResult = await authenticateCredentials(email, password);
    if (!authResult) {
      return NextResponse.json(
        { error: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    const tenantIds = authResult.tenants.map((t) => t.id);
    const token = signSessionToken(authResult.user, tenantIds);

    const response = NextResponse.json({
      success: true,
      user: authResult.user,
      tenants: authResult.tenants.map((t) => ({
        id: t.id,
        slug: t.slug,
        name: t.name,
        plan: t.plan,
        role: t.role,
      })),
    });

    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 12,
    });

    return response;
  } catch (err: unknown) {
    console.error('Login error:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Authentication service error.' },
      { status: 500 }
    );
  }
}
