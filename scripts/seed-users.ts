import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { pool, queryAdmin, initializeDatabase } from '../lib/db/client';
import { hashPassword } from '../lib/auth/session';

interface DemoAccountDef {
  email: string;
  name: string;
  tenantSlugs: Array<{ slug: string; role: 'admin' | 'member' }>;
}

const DEMO_ACCOUNTS: DemoAccountDef[] = [
  {
    email: 'acme@omnicontext.local',
    name: 'Acme Workspace Admin',
    tenantSlugs: [{ slug: 'acme-corp', role: 'admin' }],
  },
  {
    email: 'globex@omnicontext.local',
    name: 'Globex Clinical Admin',
    tenantSlugs: [{ slug: 'globex', role: 'admin' }],
  },
  {
    email: 'soylent@omnicontext.local',
    name: 'Soylent Advisory Admin',
    tenantSlugs: [{ slug: 'soylent-corp', role: 'admin' }],
  },
  {
    email: 'auditor@omnicontext.local',
    name: 'Platform Security Auditor',
    tenantSlugs: [
      { slug: 'acme-corp', role: 'admin' },
      { slug: 'globex', role: 'admin' },
      { slug: 'soylent-corp', role: 'admin' },
    ],
  },
];

async function seedUsers() {
  const seedPassword = process.env.SEED_DEMO_PASSWORD?.trim();
  if (!seedPassword || seedPassword.length < 8) {
    throw new Error(
      'SEED_DEMO_PASSWORD (>= 8 chars) must be set in .env.local before running seed-users.'
    );
  }

  await initializeDatabase();

  const tenantRows = await queryAdmin<{ id: string; slug: string }>(
    'SELECT id, slug FROM tenants'
  );
  const slugToId = new Map(tenantRows.rows.map((r) => [r.slug, r.id]));

  for (const acct of DEMO_ACCOUNTS) {
    const passwordHash = hashPassword(seedPassword);
    const userRes = await queryAdmin<{ id: string }>(
      `INSERT INTO app_users (email, name, password_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         password_hash = EXCLUDED.password_hash,
         updated_at = NOW()
       RETURNING id`,
      [acct.email, acct.name, passwordHash]
    );
    const userId = userRes.rows[0].id;

    for (const membership of acct.tenantSlugs) {
      const tenantId = slugToId.get(membership.slug);
      if (!tenantId) continue;
      await queryAdmin(
        `INSERT INTO tenant_memberships (user_id, tenant_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id, tenant_id) DO UPDATE SET role = EXCLUDED.role`,
        [userId, tenantId, membership.role]
      );
    }

    console.log(
      `Seeded user '${acct.email}' -> tenants: ${acct.tenantSlugs.map((t) => t.slug).join(', ')}`
    );
  }
}

seedUsers()
  .then(async () => {
    await pool.end();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Failed to seed users:', err);
    await pool.end();
    process.exit(1);
  });
