import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { pool, withTenantContext, getTenantBySlug } from '../lib/db/client';
import { getEmbedding } from '../lib/ai/embeddings';

async function debugScores() {
  const acme = await getTenantBySlug('acme-corp');
  if (!acme) throw new Error('Acme not found');

  const query = 'ACME GLOBAL LOGISTICS — FREIGHT SLA & SERVICE LEVEL COMMITMENTS (2026)';
  const queryEmbedding = await getEmbedding(query);
  const vectorString = `[${queryEmbedding.join(',')}]`;

  await withTenantContext(acme.id, async (client) => {
    const res = await client.query(
      `SELECT dc.id, dc.chunk_index, dc.content, 
              (1 - (dc.embedding <=> $1::vector)) AS similarity, 
              d.title 
       FROM document_chunks dc 
       JOIN documents d ON d.id = dc.document_id 
       ORDER BY similarity DESC`,
      [vectorString]
    );

    console.log(`Found ${res.rowCount} chunks for Acme:`);
    res.rows.forEach((r) => {
      console.log(`Score: ${parseFloat(r.similarity).toFixed(4)} | Doc: ${r.title} | Snippet: ${r.content.slice(0, 70)}...`);
    });
  });

  await pool.end();
}

debugScores().catch(console.error);
