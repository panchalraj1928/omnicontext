import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import fs from 'fs';
import path from 'path';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  plan: string;
  rate_limit_rpm: number;
  created_at: Date;
  updated_at: Date;
}

export interface Document {
  id: string;
  tenant_id: string;
  title: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  s3_key: string;
  status: 'QUEUED' | 'PROCESSING' | 'COMPLETED' | 'READY' | 'FAILED';
  error_message?: string | null;
  total_chunks: number;
  total_tokens: number;
  metadata: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
}

export interface DocumentChunk {
  id: string;
  tenant_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  token_count: number;
  metadata: Record<string, unknown>;
  similarity?: number;
  created_at: Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidUuid(value: string): boolean {
  return UUID_RE.test(value);
}

declare global {
  var __dbPool: Pool | undefined;
}

function createPool(): Pool {
  const connectionString =
    process.env.DATABASE_URL ||
    `postgresql://${process.env.POSTGRES_USER || 'postgres'}:${process.env.POSTGRES_PASSWORD || 'postgres'}@localhost:${process.env.POSTGRES_PORT || '5433'}/${process.env.POSTGRES_DB || 'knowledge_db'}`;

  const isCloudOrSsl =
    process.env.DATABASE_SSL === 'true' ||
    connectionString.includes('supabase.co') ||
    connectionString.includes('pooler.supabase.com') ||
    connectionString.includes('sslmode=require') ||
    connectionString.includes('amazonaws.com');

  return new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX || '20'),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    statement_timeout: 30000,
    ssl: isCloudOrSsl ? { rejectUnauthorized: false } : false,
  });
}

export const pool: Pool = global.__dbPool || createPool();

if (process.env.NODE_ENV !== 'production') {
  global.__dbPool = pool;
}

/**
 * Execute a unit of work strictly inside a tenant-isolated RLS transaction.
 * Fails closed if the tenant identifier is invalid or if RLS cannot be enforced.
 */
export async function withTenantContext<T>(
  tenantId: string,
  callback: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (!tenantId || (!UUID_RE.test(tenantId) && !SLUG_RE.test(tenantId))) {
    throw new Error('Valid tenant identifier is required for tenant-scoped database operations.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    try {
      await client.query('SET LOCAL ROLE app_user');
    } catch (roleErr: unknown) {
      // Fail closed if running as a role that bypasses RLS
      const checkRes = await client.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user'
      );
      const roleInfo = checkRes.rows[0];
      if (!roleInfo || roleInfo.rolsuper || roleInfo.rolbypassrls) {
        const reason = roleErr instanceof Error ? roleErr.message : 'SET LOCAL ROLE failed';
        throw new Error(`Security error: cannot enforce RLS isolation (${reason}).`);
      }
    }

    await client.query("SELECT set_config('app.bypass_rls', 'off', true)");
    await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);

    const result = await callback(client);

    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      console.error('Error during transaction rollback:', rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Execute a query with tenant isolation enforced by PostgreSQL RLS.
 */
export async function queryTenant<R extends QueryResultRow = QueryResultRow>(
  tenantId: string,
  text: string,
  params: unknown[] = []
): Promise<QueryResult<R>> {
  return withTenantContext(tenantId, async (client) => {
    return client.query<R>(text, params);
  });
}

/**
 * Execute an administrative query bypassing RLS (strictly for tenant resolution, health probes, or migrations).
 */
export async function queryAdmin<R extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<R>> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      await client.query('RESET ROLE');
    } catch {
      // Role reset not required
    }
    await client.query("SELECT set_config('app.bypass_rls', 'on', true)");
    const result = await client.query<R>(text, params);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function getTenantBySlug(slug: string): Promise<Tenant | null> {
  if (!slug || !SLUG_RE.test(slug)) return null;
  const result = await queryAdmin<Tenant>(
    'SELECT * FROM tenants WHERE slug = $1 LIMIT 1',
    [slug]
  );
  return result.rows[0] || null;
}

export async function getTenantById(id: string): Promise<Tenant | null> {
  if (!UUID_RE.test(id)) return null;
  const result = await queryAdmin<Tenant>(
    'SELECT * FROM tenants WHERE id = $1 LIMIT 1',
    [id]
  );
  return result.rows[0] || null;
}

export async function resolveTenant(identifier: string): Promise<Tenant | null> {
  if (!identifier) return null;
  if (UUID_RE.test(identifier)) {
    const byId = await getTenantById(identifier);
    if (byId) return byId;
  }
  return getTenantBySlug(identifier);
}

export async function listTenants(): Promise<Tenant[]> {
  const result = await queryAdmin<Tenant>(
    'SELECT * FROM tenants ORDER BY created_at ASC'
  );
  return result.rows;
}

export async function createTenant(data: {
  slug: string;
  name: string;
  plan?: string;
  rateLimitRpm?: number;
}): Promise<Tenant> {
  const result = await queryAdmin<Tenant>(
    `INSERT INTO tenants (slug, name, plan, rate_limit_rpm)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [
      data.slug.trim().toLowerCase(),
      data.name.trim(),
      data.plan || 'enterprise',
      data.rateLimitRpm || 120,
    ]
  );
  return result.rows[0];
}

export async function getDbHealth(): Promise<{
  status: 'healthy' | 'unhealthy';
  latencyMs: number;
  activeConnections?: number;
  pgvectorVersion?: string;
  rlsEnforced?: boolean;
  error?: string;
}> {
  const start = Date.now();
  try {
    const res = await pool.query<{ extversion: string }>(
      "SELECT extversion FROM pg_extension WHERE extname = 'vector' LIMIT 1"
    );
    const rlsRes = await pool.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      "SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'document_chunks' LIMIT 1"
    );
    const latencyMs = Date.now() - start;
    const rlsRow = rlsRes.rows[0];
    return {
      status: 'healthy',
      latencyMs,
      activeConnections: pool.totalCount,
      pgvectorVersion: res.rows[0]?.extversion || 'unknown',
      rlsEnforced: Boolean(rlsRow?.relrowsecurity && rlsRow?.relforcerowsecurity),
    };
  } catch (err: unknown) {
    return {
      status: 'unhealthy',
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : 'Database connection error',
    };
  }
}

export async function initializeDatabase(): Promise<void> {
  const schemaPath = path.resolve(process.cwd(), 'lib/db/schema.sql');
  if (!fs.existsSync(schemaPath)) {
    throw new Error(`Schema file not found at: ${schemaPath}`);
  }

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.bypass_rls', 'on', true)");
    await client.query(schemaSql);
    await client.query('COMMIT');
    console.log('PostgreSQL schema and RLS policies successfully initialized.');
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Failed to initialize database schema:', error);
    throw error;
  } finally {
    client.release();
  }
}
