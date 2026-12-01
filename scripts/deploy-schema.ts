import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import fs from 'fs';
import path from 'path';
import { pool } from '../lib/db/client';

async function deploySchema() {
  console.log('--- Deploying OmniContext Schema to Database ---');
  const connStr = process.env.DATABASE_URL || '';
  console.log('Target Database:', connStr.replace(/:[^:@]+@/, ':****@'));

  const schemaPath = path.join(process.cwd(), 'lib/db/schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf-8');

  const client = await pool.connect();
  try {
    console.log('Executing lib/db/schema.sql...');
    await client.query(sql);
    console.log('✅ Schema & RLS policies deployed successfully!');

    // Verify tenants table
    const res = await client.query('SELECT count(*) FROM tenants');
    console.log(`Current tenants in database: ${res.rows[0].count}`);
  } catch (err: unknown) {
    console.error('❌ Schema deployment failed:', err instanceof Error ? err.message : err);
  } finally {
    client.release();
    await pool.end();
  }
}

deploySchema().catch(console.error);
