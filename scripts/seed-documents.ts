import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
dotenv.config();

import { pool, getTenantBySlug, withTenantContext } from '../lib/db/client';
import { getEmbedding } from '../lib/ai/embeddings';

interface SeedDocDef {
  tenantSlug: string;
  title: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  chunks: string[];
}

const SEED_DOCUMENTS: SeedDocDef[] = [
  // --- ACME GLOBAL LOGISTICS ---
  {
    tenantSlug: 'acme-corp',
    title: 'Acme Cross-Border Freight SLA & Delivery Protocol 2026',
    fileName: 'acme-freight-sla-2026.pdf',
    fileSize: 2458900,
    mimeType: 'application/pdf',
    chunks: [
      `ACME GLOBAL LOGISTICS — FREIGHT SLA & SERVICE LEVEL COMMITMENTS (2026)
1. Delivery Timeframes & Service Commitments:
All North American ground freight deliveries must meet a standard SLA of 4 business hours for intra-metro dispatch. Cross-border line-haul shipments between the US, Canada, and Mexico have a guaranteed 48-hour transit window for Priority Tier customers, and a 96-hour window for Standard Tier. Failure to dispatch carrier units within 60 minutes of booking incurs a 5% credit back to the client account.`,
      `2. Emergency Escalation Protocols:
In the event of customs holds, border clearance inspections, or severe weather halts, the Regional Transport Coordinator must be notified within 15 minutes of telematics trigger. The customer account lead must receive an automated geofenced milestone alert and direct telephone notification within 30 minutes of any delay exceeding 2 hours.`,
      `3. Cold Chain Compliance & Temperature Monitoring:
Pharmaceutical and perishable goods must maintain constant temperature logging via IoT BLE sensors reporting every 120 seconds. If ambient temperature deviates beyond +2°C to +8°C for more than 15 consecutive minutes, the shipment is quarantined immediately and an audit ticket is dispatched to the Quality Assurance director.`,
      `4. Carrier Safety, Driver Screening & Telematics:
All contracted carrier drivers must complete annual DOT background re-certification and maintain a minimum safety rating of Tier-1. Real-time GPS speed, harsh braking, and electronic logging device (ELD) hours of service are streamed to Acme’s central dispatch telematics dashboard every 30 seconds.`,
    ],
  },
  {
    tenantSlug: 'acme-corp',
    title: 'Acme Hazardous Material & Cargo Security Standard',
    fileName: 'acme-hazmat-security.docx',
    fileSize: 1540200,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    chunks: [
      `ACME HAZMAT & HIGH-VALUE CARGO PROTOCOL:
Class 3 Flammable Liquids and Class 8 Corrosives require dual-driver teams and satellite tracking with remote engine disable capabilities. Cargo locks must use high-security ISO 17712 barrier seals. Any seal tampering triggers an instant alarm at Acme’s 24/7 Security Operations Center (SOC).`,
      `Driver Rest Area & Overnight Parking Restrictions:
Carriers transporting loads valued above $250,000 USD are strictly prohibited from stopping at unverified rest areas. Approved parking facilities must feature perimeter fencing, 24/7 CCTV surveillance, and gate-controlled entry with driver biometric logging.`,
    ],
  },

  // --- GLOBEX HEALTHCARE SYSTEMS ---
  {
    tenantSlug: 'globex',
    title: 'Globex HIPAA Data Protection & Multi-Tenant Clinical Records Policy',
    fileName: 'globex-hipaa-compliance.pdf',
    fileSize: 3120500,
    mimeType: 'application/pdf',
    chunks: [
      `GLOBEX HEALTHCARE SYSTEMS — CLINICAL INFORMATION SECURITY STANDARD
1. HIPAA Compliance & Protected Health Information (PHI):
All electronic protected health information (ePHI) stored across Globex clinical applications must be encrypted at rest using AES-256 and in transit using TLS 1.3. Cryptographic keys are rotated every 90 days via AWS Key Management Service (KMS) with hardware security module (HSM) backing.`,
      `2. Multi-Tenant Database Isolation & Access Controls:
Patient health records are strictly partitioned using PostgreSQL Row Level Security (RLS). Every database query executes within an active session bounded by tenant_id. Cross-tenant database reads are physically blocked at the engine layer, ensuring zero cross-facility data leakage across hospital networks.`,
      `3. Emergency Clinical Escalations & Telehealth Triage:
Urgent clinical telemetry alerts (e.g. cardiac telemetry arrhythmia flags or acute vital sign drops) must trigger automatic pager notifications to the attending ICU physician within 45 seconds. Telehealth consultation video streams must be end-to-end encrypted and must not record audio or video to local client devices.`,
    ],
  },

  // --- SOYLENT FINANCIAL ADVISORY ---
  {
    tenantSlug: 'soylent-corp',
    title: 'Soylent Portfolio Risk Tolerance & Asset Allocation Policy 2026',
    fileName: 'soylent-portfolio-risk-policy.pdf',
    fileSize: 1820400,
    mimeType: 'application/pdf',
    chunks: [
      `SOYLENT FINANCIAL ADVISORY — ASSET ALLOCATION & RISK MANAGEMENT POLICY
1. Portfolio Risk Categories & Volatility Limits:
Conservative portfolios may not allocate more than 20% to equities, with an annualized volatility cap of 6.5%. Moderate portfolios target 50% equities and 40% fixed income, with a maximum equity drawdown limit of 12%. Aggressive Growth portfolios allow up to 85% equity exposure with mandatory trailing stop-loss triggers at 15%.`,
      `2. High-Yield Debt & Alternative Asset Constraints:
Exposure to sub-investment grade (high yield / junk) debt is strictly capped at 5% of total portfolio net asset value (NAV). Private credit and illiquid alternative investments require accredited investor verification and must not exceed 10% of liquid client net worth.`,
      `3. Automated Rebalancing Rules:
Portfolios are screened weekly for asset drift. Any asset class drifting more than ±3.5% from its strategic target allocation triggers automated rebalancing recommendations to the managing financial advisor.`,
    ],
  },
];

async function seedDocuments() {
  console.log('====================================================');
  console.log('Starting Realistic Enterprise Document & Vector Seeding');
  console.log('====================================================');

  try {
    for (const docDef of SEED_DOCUMENTS) {
      const tenant = await getTenantBySlug(docDef.tenantSlug);
      if (!tenant) {
        console.warn(`Tenant ${docDef.tenantSlug} not found. Skipping.`);
        continue;
      }

      console.log(`\n--- Seeding Document for [${tenant.name}] (${tenant.slug}) ---`);
      console.log(`Document: "${docDef.title}"`);

      await withTenantContext(tenant.id, async (client) => {
        // 1. Check if document already exists
        const existing = await client.query(
          `SELECT id FROM documents WHERE title = $1 AND tenant_id = $2`,
          [docDef.title, tenant.id]
        );

        let docId: string;
        if (existing.rowCount && existing.rowCount > 0) {
          docId = existing.rows[0].id;
          console.log(`   Document record exists: ${docId}. Refreshing chunks...`);
          await client.query(`DELETE FROM document_chunks WHERE document_id = $1`, [docId]);
        } else {
          const insertRes = await client.query(
            `INSERT INTO documents (
              tenant_id, title, file_name, file_size, mime_type, s3_key, status, metadata
            ) VALUES ($1, $2, $3, $4, $5, $6, 'PROCESSING', $7)
            RETURNING id`,
            [
              tenant.id,
              docDef.title,
              docDef.fileName,
              docDef.fileSize,
              docDef.mimeType,
              `tenants/${tenant.id}/documents/${docDef.fileName}`,
              JSON.stringify({ source: 'enterprise-seed-script', version: '2026.1' }),
            ]
          );
          docId = insertRes.rows[0].id;
          console.log(`   Created document: ${docId}`);
        }

        // 2. Generate Embeddings & Insert Chunks
        let totalTokens = 0;
        for (let idx = 0; idx < docDef.chunks.length; idx++) {
          const chunkContent = docDef.chunks[idx];
          const tokenEstimate = Math.ceil(chunkContent.length / 4);
          totalTokens += tokenEstimate;

          console.log(`   Generating 1,536-dim vector embedding for chunk #${idx + 1}...`);
          const embedding = await getEmbedding(chunkContent);
          const vectorString = `[${embedding.join(',')}]`;

          await client.query(
            `INSERT INTO document_chunks (
              tenant_id, document_id, chunk_index, content, token_count, embedding, metadata
            ) VALUES ($1, $2, $3, $4, $5, $6::vector, $7)`,
            [
              tenant.id,
              docId,
              idx,
              chunkContent,
              tokenEstimate,
              vectorString,
              JSON.stringify({
                page: idx + 1,
                section: `Section ${idx + 1}`,
                charCount: chunkContent.length,
              }),
            ]
          );
        }

        // 3. Mark document as COMPLETED
        await client.query(
          `UPDATE documents
           SET status = 'COMPLETED',
               total_chunks = $1,
               total_tokens = $2,
               error_message = NULL,
               updated_at = NOW()
           WHERE id = $3`,
          [docDef.chunks.length, totalTokens, docId]
        );

        console.log(`   ✓ Completed! ${docDef.chunks.length} chunks indexed with HNSW cosine vectors.`);
      });
    }

    console.log('\n====================================================');
    console.log('ALL ENTERPRISE DOCUMENTS & VECTOR EMBEDDINGS SEEDED!');
    console.log('====================================================');
  } catch (error) {
    console.error('Seeding failed:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seedDocuments();
