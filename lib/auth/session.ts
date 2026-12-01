import crypto from 'crypto';
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { queryAdmin, resolveTenant, Tenant } from '@/lib/db/client';

export const SESSION_COOKIE_NAME = 'omnicontext_session';
const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours

export interface SessionUser {
  userId: string;
  email: string;
  name: string;
}

export interface SessionPayload extends SessionUser {
  tenantIds: string[];
  iat: number;
  exp: number;
}

export interface AuthorizedTenantContext {
  session: SessionPayload;
  tenant: Tenant;
  role: 'admin' | 'member';
}

interface AppUserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string;
}

interface MembershipRow {
  tenant_id: string;
  role: 'admin' | 'member';
}

function getSessionSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim() || '';
  if (secret.length < 32) {
    throw new Error(
      'SESSION_SECRET must be configured in environment variables (>= 32 characters).'
    );
  }
  return secret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  if (!salt || !originalHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function signSessionToken(
  user: SessionUser,
  tenantIds: string[],
  ttlSeconds = SESSION_TTL_SECONDS
): string {
  const secret = getSessionSecret();
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    userId: user.userId,
    email: user.email,
    name: user.name,
    tenantIds,
    iat: now,
    exp: now + ttlSeconds,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  let secret: string;
  try {
    secret = getSessionSecret();
  } catch {
    return null;
  }

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig, 'utf8');
  const sigBufB = Buffer.from(expectedSig, 'utf8');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as SessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.userId || !parsed.email || !Array.isArray(parsed.tenantIds) || parsed.exp <= now) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function authenticateCredentials(
  email: string,
  password: string
): Promise<{ user: SessionUser; tenants: Array<Tenant & { role: string }> } | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password) return null;

  const userRes = await queryAdmin<AppUserRow>(
    'SELECT id, email, name, password_hash FROM app_users WHERE email = $1 LIMIT 1',
    [cleanEmail]
  );
  const userRow = userRes.rows[0];
  if (!userRow || !verifyPassword(password, userRow.password_hash)) {
    return null;
  }

  const tenantRes = await queryAdmin<Tenant & { role: string }>(
    `SELECT t.*, tm.role
     FROM tenants t
     JOIN tenant_memberships tm ON tm.tenant_id = t.id
     WHERE tm.user_id = $1
     ORDER BY t.created_at ASC`,
    [userRow.id]
  );

  return {
    user: {
      userId: userRow.id,
      email: userRow.email,
      name: userRow.name,
    },
    tenants: tenantRes.rows,
  };
}

export async function getAuthorizedTenantsForUser(
  userId: string
): Promise<Array<Tenant & { role: string }>> {
  const res = await queryAdmin<Tenant & { role: string }>(
    `SELECT t.*, tm.role
     FROM tenants t
     JOIN tenant_memberships tm ON tm.tenant_id = t.id
     WHERE tm.user_id = $1
     ORDER BY t.created_at ASC`,
    [userId]
  );
  return res.rows;
}

export async function verifyTenantMembership(
  userId: string,
  tenantId: string
): Promise<'admin' | 'member' | null> {
  const res = await queryAdmin<MembershipRow>(
    `SELECT tenant_id, role
     FROM tenant_memberships
     WHERE user_id = $1 AND tenant_id = $2
     LIMIT 1`,
    [userId, tenantId]
  );
  const row = res.rows[0];
  if (!row) return null;
  return row.role === 'admin' ? 'admin' : 'member';
}

export async function getServerSession(): Promise<SessionPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export function getSessionFromRequest(req: NextRequest): SessionPayload | null {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    const verified = verifySessionToken(bearerToken);
    if (verified) return verified;
  }

  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(cookieToken);
}

/**
 * Authorize an API request for a specific tenant parameter (UUID or slug).
 * Fails closed: returns 401 when unauthenticated, 403 when tenant access is denied.
 */
export async function authorizeTenantRequest(
  req: NextRequest,
  tenantParam: string | null | undefined
): Promise<
  | { authorized: true; context: AuthorizedTenantContext }
  | { authorized: false; response: NextResponse }
> {
  const session = getSessionFromRequest(req);
  if (!session) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: 'Authentication required. Sign in at /login or supply a valid session.' },
        { status: 401 }
      ),
    };
  }

  if (!tenantParam || typeof tenantParam !== 'string') {
    return {
      authorized: false,
      response: NextResponse.json({ error: 'Missing required tenantId.' }, { status: 400 }),
    };
  }

  const tenant = await resolveTenant(tenantParam);
  if (!tenant) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: 'Forbidden: unknown tenant or insufficient permissions.' },
        { status: 403 }
      ),
    };
  }

  // Verify live membership in PostgreSQL (and confirm token scope)
  const role = await verifyTenantMembership(session.userId, tenant.id);
  if (!role || !session.tenantIds.includes(tenant.id)) {
    return {
      authorized: false,
      response: NextResponse.json(
        { error: `Forbidden: user '${session.email}' is not authorized for tenant '${tenant.slug}'.` },
        { status: 403 }
      ),
    };
  }

  return {
    authorized: true,
    context: { session, tenant, role },
  };
}
