import { PoolClient } from 'pg';
import { ChunkResult } from './chunker';
import { getBatchEmbeddings, EMBEDDING_DIMENSION } from '../lib/ai/embeddings';

export { EMBEDDING_DIMENSION };

/**
 * Batch-embeds chunks and inserts them into PostgreSQL under active tenant RLS context.
 * Updates document status to READY only after all chunks and vectors are committed.
 */
export async function embedAndStoreChunks(
  client: PoolClient,
  tenantId: string,
  documentId: string,
  chunks: ChunkResult[]
): Promise<{ totalChunks: number; totalTokens: number }> {
  if (chunks.length === 0) {
    throw new Error('Cannot embed and store zero chunks.');
  }

  const embeddings = await getBatchEmbeddings(
    chunks.map((c) => c.content),
    'RETRIEVAL_DOCUMENT'
  );

  await client.query(
    'DELETE FROM document_chunks WHERE document_id = $1 AND tenant_id = $2',
    [documentId, tenantId]
  );

  let totalTokens = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const vector = embeddings[i];
    const vectorString = `[${vector.join(',')}]`;
    totalTokens += chunk.tokenCount;

    await client.query(
      `INSERT INTO document_chunks (
        tenant_id, document_id, chunk_index, content, token_count, embedding, metadata
      ) VALUES ($1, $2, $3, $4, $5, $6::vector, $7)`,
      [
        tenantId,
        documentId,
        chunk.chunkIndex,
        chunk.content,
        chunk.tokenCount,
        vectorString,
        JSON.stringify(chunk.metadata),
      ]
    );
  }

  await client.query(
    `UPDATE documents
     SET status = 'READY',
         total_chunks = $1,
         total_tokens = $2,
         error_message = NULL,
         updated_at = NOW()
     WHERE id = $3 AND tenant_id = $4`,
    [chunks.length, totalTokens, documentId, tenantId]
  );

  return {
    totalChunks: chunks.length,
    totalTokens,
  };
}
