import { withTenantContext } from '@/lib/db/client';
import type { Citation } from '@/lib/redis/semantic-cache';

export interface RetrieveChunksOptions {
  tenantId: string;
  query: string;
  queryEmbedding: number[];
  topK?: number;
  minSimilarity?: number;
  maxContextChars?: number;
  filterDocumentId?: string;
}

export interface RetrievedChunkRow {
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  metadata: {
    page?: number;
    sectionTitle?: string;
    [key: string]: unknown;
  };
  document_title: string;
  file_name: string;
  cosine_similarity: number;
  fts_rank: number;
}

const DEFAULT_MIN_SIMILARITY = Number(process.env.RAG_MIN_SIMILARITY || '0.45');

function extractQueryKeywords(query: string): string[] {
  const stopWords = new Set([
    'what', 'when', 'where', 'which', 'who', 'whom', 'whose', 'why', 'how',
    'is', 'are', 'was', 'were', 'do', 'does', 'did', 'the', 'a', 'an',
    'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'and', 'or',
    'our', 'we', 'my', 'your', 'their', 'about', 'according', 'tell', 'me', 'please',
  ]);
  const tokens = query.toLowerCase().match(/[a-z0-9]+/g) || [];
  return Array.from(new Set(tokens.filter((t) => t.length >= 2 && !stopWords.has(t))));
}

function computeKeywordCoverage(content: string, keywords: string[]): number {
  if (keywords.length === 0) return 0;
  const lower = content.toLowerCase();
  let matched = 0;
  for (const kw of keywords) {
    if (lower.includes(kw)) matched++;
  }
  return matched / keywords.length;
}

/**
 * Tenant-scoped hybrid retrieval (pgvector cosine + PostgreSQL FTS + keyword reranking)
 * executed strictly inside PostgreSQL RLS context.
 * Only retrieves from documents with status READY or COMPLETED.
 * Returns real cosine similarity scores (never artificially inflated).
 */
export async function retrieveRelevantCitations({
  tenantId,
  query,
  queryEmbedding,
  topK = 5,
  minSimilarity = DEFAULT_MIN_SIMILARITY,
  maxContextChars = 8500,
  filterDocumentId,
}: RetrieveChunksOptions): Promise<{ citations: Citation[]; retrievalLatencyMs: number }> {
  const start = Date.now();
  const vectorParam = `[${queryEmbedding.join(',')}]`;
  const keywords = extractQueryKeywords(query);

  const rows = await withTenantContext<RetrievedChunkRow[]>(tenantId, async (client) => {
    const candidateLimit = Math.max(topK * 4, 20);
    const sql = `
      WITH vector_candidates AS (
        SELECT
          dc.id AS chunk_id,
          dc.document_id,
          dc.chunk_index,
          dc.content,
          dc.metadata,
          d.title AS document_title,
          d.file_name,
          (1 - (dc.embedding <=> $1::vector))::float AS cosine_similarity,
          ts_rank_cd(
            to_tsvector('english', dc.content),
            plainto_tsquery('english', $2)
          )::float AS fts_rank
        FROM document_chunks dc
        JOIN documents d ON d.id = dc.document_id
        WHERE d.status IN ('READY', 'COMPLETED')
          AND dc.embedding IS NOT NULL
          AND ($4::uuid IS NULL OR dc.document_id = $4::uuid)
        ORDER BY dc.embedding <=> $1::vector ASC
        LIMIT $3
      ),
      fts_candidates AS (
        SELECT
          dc.id AS chunk_id,
          dc.document_id,
          dc.chunk_index,
          dc.content,
          dc.metadata,
          d.title AS document_title,
          d.file_name,
          (1 - (dc.embedding <=> $1::vector))::float AS cosine_similarity,
          ts_rank_cd(
            to_tsvector('english', dc.content),
            plainto_tsquery('english', $2)
          )::float AS fts_rank
        FROM document_chunks dc
        JOIN documents d ON d.id = dc.document_id
        WHERE d.status IN ('READY', 'COMPLETED')
          AND dc.embedding IS NOT NULL
          AND ($4::uuid IS NULL OR dc.document_id = $4::uuid)
          AND to_tsvector('english', dc.content) @@ plainto_tsquery('english', $2)
        ORDER BY fts_rank DESC
        LIMIT $3
      )
      SELECT DISTINCT ON (chunk_id)
        chunk_id,
        document_id,
        chunk_index,
        content,
        metadata,
        document_title,
        file_name,
        cosine_similarity,
        fts_rank
      FROM (
        SELECT * FROM vector_candidates
        UNION ALL
        SELECT * FROM fts_candidates
      ) combined
      ORDER BY chunk_id, cosine_similarity DESC;
    `;

    const res = await client.query<RetrievedChunkRow>(sql, [
      vectorParam,
      query,
      candidateLimit,
      filterDocumentId || null,
    ]);
    return res.rows;
  });

  // Rerank with hybrid semantic + lexical score and apply relevance threshold
  const maxFts = rows.reduce((m, r) => Math.max(m, Number(r.fts_rank) || 0), 0) || 1;

  const scored = rows
    .map((row) => {
      const cos = Math.max(0, Math.min(1, Number(row.cosine_similarity) || 0));
      const ftsNorm = (Number(row.fts_rank) || 0) / maxFts;
      const kwCoverage = computeKeywordCoverage(row.content, keywords);
      const lexicalBoost = Math.max(ftsNorm, kwCoverage);
      const hybridScore = 0.78 * cos + 0.22 * lexicalBoost;

      return {
        row,
        cos,
        lexicalBoost,
        hybridScore,
      };
    })
    // Allow chunks meeting cosine threshold, OR strong lexical match (>=0.5) with moderate cosine (>=0.35)
    .filter(
      (item) =>
        item.cos >= minSimilarity ||
        (item.lexicalBoost >= 0.5 && item.cos >= Math.max(0.32, minSimilarity - 0.12))
    )
    .sort((a, b) => b.hybridScore - a.hybridScore);

  const citations: Citation[] = [];
  let charBudget = 0;

  for (const item of scored) {
    if (citations.length >= topK) break;
    const content = item.row.content;
    if (citations.length > 0 && charBudget + content.length > maxContextChars) {
      break;
    }

    citations.push({
      documentId: item.row.document_id,
      documentTitle: item.row.document_title || item.row.file_name || 'Untitled Document',
      fileName: item.row.file_name,
      chunkIndex: item.row.chunk_index,
      content,
      similarity: parseFloat(item.cos.toFixed(4)),
      pageNumber: Number(item.row.metadata?.page) || 1,
      sectionTitle:
        typeof item.row.metadata?.sectionTitle === 'string'
          ? item.row.metadata.sectionTitle
          : undefined,
    });
    charBudget += content.length;
  }

  return {
    citations,
    retrievalLatencyMs: Date.now() - start,
  };
}
