import {
  EMBEDDING_DIMENSION,
  AiProviderError,
  fetchWithTimeoutAndRetry,
  getAiConfig,
  hasConfiguredAiKey,
  redactSecrets,
} from './config';

export { EMBEDDING_DIMENSION };

export type EmbeddingTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY';

const GEMINI_BATCH_LIMIT = 50;
const OPENAI_BATCH_LIMIT = 64;

function normalizeVector(vec: number[]): number[] {
  if (vec.length !== EMBEDDING_DIMENSION) {
    throw new Error(
      `Embedding dimension mismatch: expected ${EMBEDDING_DIMENSION}, received ${vec.length}.`
    );
  }
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const val = vec[i];
    if (!Number.isFinite(val)) {
      throw new Error('Embedding response contained non-finite vector values.');
    }
    sumSq += val * val;
  }
  const norm = Math.sqrt(sumSq) || 1;
  return vec.map((v) => v / norm);
}

function parseProviderError(
  status: number,
  bodyText: string,
  provider: 'gemini' | 'openai'
): AiProviderError {
  let detail = bodyText;
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
    if (parsed?.error?.message) {
      detail = parsed.error.message;
    }
  } catch {
    // Keep raw text snippet
  }
  const safeDetail = redactSecrets(detail).slice(0, 260);
  return new AiProviderError(
    `${provider.toUpperCase()} embedding request failed (${status}): ${safeDetail}`,
    {
      statusCode: status,
      provider,
      retryable: status === 429 || status >= 500,
    }
  );
}

async function generateGeminiBatchEmbeddings(
  texts: string[],
  taskType: EmbeddingTaskType
): Promise<number[][]> {
  const cfg = getAiConfig();
  const modelPath = cfg.embeddingModel.startsWith('models/')
    ? cfg.embeddingModel
    : `models/${cfg.embeddingModel}`;

  const allVectors: number[][] = [];

  for (let i = 0; i < texts.length; i += GEMINI_BATCH_LIMIT) {
    const batch = texts.slice(i, i + GEMINI_BATCH_LIMIT);
    const url = `https://generativelanguage.googleapis.com/v1beta/${modelPath}:batchEmbedContents?key=${encodeURIComponent(
      cfg.apiKey
    )}`;

    const requests = batch.map((t) => ({
      model: modelPath,
      content: { parts: [{ text: t.slice(0, 8000) }] },
      taskType,
      outputDimensionality: EMBEDDING_DIMENSION,
    }));

    const response = await fetchWithTimeoutAndRetry(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests }),
      },
      { timeoutMs: 25000, maxRetries: 2 }
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw parseProviderError(response.status, errText, 'gemini');
    }

    const data = (await response.json()) as {
      embeddings?: Array<{ values?: number[] }>;
    };

    if (!data.embeddings || data.embeddings.length !== batch.length) {
      throw new AiProviderError(
        `Gemini batchEmbedContents returned ${data.embeddings?.length ?? 0} embeddings for ${batch.length} inputs.`,
        { statusCode: 502, provider: 'gemini', retryable: true }
      );
    }

    for (const item of data.embeddings) {
      if (!item.values) {
        throw new AiProviderError('Gemini embedding item missing vector values.', {
          statusCode: 502,
          provider: 'gemini',
        });
      }
      allVectors.push(normalizeVector(item.values));
    }
  }

  return allVectors;
}

async function generateOpenAiBatchEmbeddings(texts: string[]): Promise<number[][]> {
  const cfg = getAiConfig();
  const allVectors: number[][] = [];

  for (let i = 0; i < texts.length; i += OPENAI_BATCH_LIMIT) {
    const batch = texts.slice(i, i + OPENAI_BATCH_LIMIT).map((t) => t.slice(0, 8000));
    const response = await fetchWithTimeoutAndRetry(
      'https://api.openai.com/v1/embeddings',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: cfg.embeddingModel,
          input: batch,
          dimensions: EMBEDDING_DIMENSION,
        }),
      },
      { timeoutMs: 25000, maxRetries: 2 }
    );

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw parseProviderError(response.status, errText, 'openai');
    }

    const data = (await response.json()) as {
      data?: Array<{ index: number; embedding: number[] }>;
    };

    if (!data.data || data.data.length !== batch.length) {
      throw new AiProviderError('OpenAI embeddings response count mismatch.', {
        statusCode: 502,
        provider: 'openai',
      });
    }

    const sorted = [...data.data].sort((a, b) => a.index - b.index);
    for (const item of sorted) {
      allVectors.push(normalizeVector(item.embedding));
    }
  }

  return allVectors;
}

/**
 * Generate a 1,536-dimensional embedding vector for a single text string.
 * Fails explicitly when AI credentials are missing or the provider errors.
 */
export async function getEmbedding(
  text: string,
  taskType: EmbeddingTaskType = 'RETRIEVAL_QUERY'
): Promise<number[]> {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Cannot generate an embedding for empty text.');
  }
  const [vector] = await getBatchEmbeddings([trimmed], taskType);
  return vector;
}

/**
 * Generate 1,536-dimensional embedding vectors in batches.
 * Fails closed without substituting synthetic/mock vectors.
 */
export async function getBatchEmbeddings(
  texts: string[],
  taskType: EmbeddingTaskType = 'RETRIEVAL_DOCUMENT'
): Promise<number[][]> {
  if (texts.length === 0) return [];

  const cfg = getAiConfig();
  if (!hasConfiguredAiKey()) {
    throw new AiProviderError(
      `No valid AI API key configured for provider '${cfg.provider}'. Set GEMINI_API_KEY (or OPENAI_API_KEY) in .env.local.`,
      { statusCode: 401, provider: cfg.provider, retryable: false }
    );
  }

  const sanitized = texts.map((t) => {
    const clean = t.trim();
    return clean.length > 0 ? clean : ' ';
  });

  if (cfg.provider === 'openai') {
    return generateOpenAiBatchEmbeddings(sanitized);
  }
  return generateGeminiBatchEmbeddings(sanitized, taskType);
}

/**
 * Live health probe for the configured embedding provider.
 */
export async function checkEmbeddingProviderHealth(): Promise<{
  status: 'healthy' | 'unhealthy';
  provider: string;
  model: string;
  dimensions: number;
  latencyMs: number;
  error?: string;
}> {
  const cfg = getAiConfig();
  const start = Date.now();
  try {
    const vec = await getEmbedding('health check probe', 'RETRIEVAL_QUERY');
    return {
      status: vec.length === EMBEDDING_DIMENSION ? 'healthy' : 'unhealthy',
      provider: cfg.provider,
      model: cfg.embeddingModel,
      dimensions: vec.length,
      latencyMs: Date.now() - start,
    };
  } catch (err: unknown) {
    return {
      status: 'unhealthy',
      provider: cfg.provider,
      model: cfg.embeddingModel,
      dimensions: EMBEDDING_DIMENSION,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? redactSecrets(err.message) : 'Unknown embedding error',
    };
  }
}
