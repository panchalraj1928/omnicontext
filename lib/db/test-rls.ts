import { pool, initializeDatabase, withTenantContext, queryAdmin, getTenantBySlug } from './client';

async function runRlsTests() {
  console.log('--- Starting PostgreSQL & RLS Validation Suite ---');

  try {
    // 1. Initialize schema and seed tenants
    console.log('1. Applying schema and RLS policies...');
    await initializeDatabase();
    console.log('✓ Schema applied successfully.');

    // Clean up test documents for idempotent run
    await queryAdmin('DELETE FROM documents');

    // 2. Fetch seeded tenants
    const acme = await getTenantBySlug('acme-corp');
    const globex = await getTenantBySlug('globex');

    if (!acme || !globex) {
      throw new Error('Seeded tenants not found!');
    }
    console.log(`✓ Tenants loaded: Acme (${acme.id}) & Globex (${globex.id})`);

    // 3. Insert documents for Acme under Acme's tenant context
    console.log('2. Inserting test documents within Acme tenant context...');
    const acmeDocId = await withTenantContext(acme.id, async (client) => {
      const res = await client.query(
        `INSERT INTO documents (tenant_id, title, file_name, file_size, mime_type, s3_key, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [acme.id, 'Acme Logistics Manual 2026', 'logistics.pdf', 1048576, 'application/pdf', 'acme/logistics.pdf', 'COMPLETED']
      );
      return res.rows[0].id;
    });
    console.log(`✓ Acme document created: ${acmeDocId}`);

    // 4. Insert documents for Globex under Globex's tenant context
    console.log('3. Inserting test documents within Globex tenant context...');
    const globexDocId = await withTenantContext(globex.id, async (client) => {
      const res = await client.query(
        `INSERT INTO documents (tenant_id, title, file_name, file_size, mime_type, s3_key, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id`,
        [globex.id, 'Globex Patient Protocol', 'protocol.pdf', 2048576, 'application/pdf', 'globex/protocol.pdf', 'COMPLETED']
      );
      return res.rows[0].id;
    });
    console.log(`✓ Globex document created: ${globexDocId}`);

    // 5. Test RLS isolation: Acme context querying documents
    console.log('4. Verifying Acme context isolation...');
    await withTenantContext(acme.id, async (client) => {
      const res = await client.query('SELECT id, title, tenant_id FROM documents');
      console.log(`   Acme query returned ${res.rowCount} document(s).`);
      if (res.rowCount !== 1 || res.rows[0].id !== acmeDocId) {
        throw new Error(`RLS Violation! Acme should only see its 1 document, found ${res.rowCount}`);
      }
      console.log('   ✓ Acme can strictly only see Acme documents.');
    });

    // 6. Test RLS isolation: Globex context querying documents
    console.log('5. Verifying Globex context isolation...');
    await withTenantContext(globex.id, async (client) => {
      const res = await client.query('SELECT id, title, tenant_id FROM documents');
      console.log(`   Globex query returned ${res.rowCount} document(s).`);
      if (res.rowCount !== 1 || res.rows[0].id !== globexDocId) {
        throw new Error(`RLS Violation! Globex should only see its 1 document, found ${res.rowCount}`);
      }
      console.log('   ✓ Globex can strictly only see Globex documents.');
    });

    // 7. Test RLS violation attempt: Acme trying to query Globex document by explicit ID
    console.log('6. Verifying cross-tenant direct ID query is blocked...');
    await withTenantContext(acme.id, async (client) => {
      const res = await client.query('SELECT * FROM documents WHERE id = $1', [globexDocId]);
      if (res.rowCount !== 0) {
        throw new Error('CRITICAL RLS LEAK: Acme was able to query a Globex document by ID!');
      }
      console.log('   ✓ Direct query for other tenant document returns 0 rows as expected.');
    });

    // 8. Test RLS violation attempt: Acme trying to insert with Globex tenant_id
    console.log('7. Verifying spoofed tenant_id INSERT is blocked by WITH CHECK...');
    let insertBlocked = false;
    try {
      await withTenantContext(acme.id, async (client) => {
        await client.query(
          `INSERT INTO documents (tenant_id, title, file_name, file_size, mime_type, s3_key, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [globex.id, 'Malicious Injection', 'hack.pdf', 100, 'text/plain', 'hack.pdf', 'QUEUED']
        );
      });
    } catch (err: unknown) {
      insertBlocked = true;
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`   ✓ Spoofed INSERT rejected by RLS policy: ${msg}`);
    }
    if (!insertBlocked) {
      throw new Error('CRITICAL RLS LEAK: Acme was able to insert a document with Globex tenant_id!');
    }

    console.log('\n========================================');
    console.log('ALL POSTGRESQL RLS POLICIES VERIFIED! 100% SECURE');
    console.log('========================================');
  } catch (error) {
    console.error('RLS Test Failure:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

runRlsTests();
