import dotenv from 'dotenv';

// Ensure .env.local takes precedence over .env in standalone scripts/workers
dotenv.config({ path: '.env.local' });
dotenv.config();

export type AiProvider = 'gemini' | 'openai';

export class AiProviderError extends Error {
  public readonly statusCode: number;
  public readonly provider: AiProvider;
  public readonly retryable: boolean;

  constructor(
    message: string,
    options: { statusCode?: number; provider: AiProvider; retryable?: boolean }
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.statusCode = options.statusCode ?? 502;
    this.provider = options.provider;
    this.retryable = options.retryable ?? false;
  }
}

export interface AiRuntimeConfig {
  provider: AiProvider;
  apiKey: string;
  llmModel: string;
  fallbackModels: string[];
  embeddingModel: string;
  embeddingDimension: number;
}

export const EMBEDDING_DIMENSION = Number(
  process.env.EMBEDDING_DIMENSIONS || '1536'
);

function isLikelyPlaceholder(key: string | undefined): boolean {
  if (!key) return true;
  const trimmed = key.trim();
  if (trimmed.length < 20) return true;
  return (
    trimmed.startsWith('mock') ||
    trimmed.startsWith('sk-proj-mock') ||
    trimmed.includes('[YOUR-') ||
    trimmed === 'changeme'
  );
}

/**
 * Resolve active AI provider & model configuration from environment variables.
 * Never logs or exposes secret keys.
 */
export function getAiConfig(): AiRuntimeConfig {
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const openaiKey = process.env.OPENAI_API_KEY?.trim() || '';
  const configuredProvider = process.env.AI_PROVIDER?.trim().toLowerCase();

  let provider: AiProvider;
  if (configuredProvider === 'openai' && !isLikelyPlaceholder(openaiKey)) {
    provider = 'openai';
  } else if (configuredProvider === 'gemini') {
    provider = 'gemini';
  } else if (!isLikelyPlaceholder(geminiKey)) {
    provider = 'gemini';
  } else if (!isLikelyPlaceholder(openaiKey)) {
    provider = 'openai';
  } else {
    provider = 'gemini';
  }

  if (provider === 'openai') {
    return {
      provider: 'openai',
      apiKey: openaiKey,
      llmModel: process.env.LLM_MODEL || 'gpt-4o-mini',
      fallbackModels: (process.env.LLM_FALLBACK_MODELS || '')
        .split(',')
        .map((m) => m.trim())
        .filter(Boolean),
      embeddingModel: process.env.EMBEDDING_MODEL || 'text-embedding-3-small',
      embeddingDimension: EMBEDDING_DIMENSION,
    };
  }

  return {
    provider: 'gemini',
    apiKey: geminiKey,
    llmModel: process.env.LLM_MODEL || 'gemini-3-flash-preview',
    fallbackModels: (
      process.env.LLM_FALLBACK_MODELS ||
      'gemini-3.8-flash,gemini-3.5-flash,gemini-flash-latest'
    )
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean),
    embeddingModel: process.env.EMBEDDING_MODEL || 'gemini-embedding-001',
    embeddingDimension: EMBEDDING_DIMENSION,
  };
}

export function hasConfiguredAiKey(): boolean {
  const cfg = getAiConfig();
  return !isLikelyPlaceholder(cfg.apiKey);
}

/**
 * Redact query-string API keys from URLs or error strings before logging.
 */
export function redactSecrets(text: string): string {
  return text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,}|AQ\.[A-Za-z0-9_-]{12,}|AIza[A-Za-z0-9_-]{12,})\b/g, '[REDACTED]');
}

export interface RetryFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  signal?: AbortSignal;
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

/**
 * Execute fetch with timeout, external abort support, and bounded exponential-backoff retries.
 */
export async function fetchWithTimeoutAndRetry(
  url: string,
  init: RequestInit,
  options: RetryFetchOptions = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 20000;
  const maxRetries = options.maxRetries ?? 2;

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new DOMException('Request aborted by caller', 'AbortError');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', onExternalAbort);

      if (!RETRYABLE_STATUSES.has(response.status) || attempt === maxRetries) {
        return response;
      }

      // Drain body before retrying
      await response.text().catch(() => '');
      const delayMs = Math.min(3000, 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 150));
      await new Promise((r) => setTimeout(r, delayMs));
    } catch (err: unknown) {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', onExternalAbort);

      if (options.signal?.aborted) {
        throw err;
      }

      const message = err instanceof Error ? redactSecrets(err.message) : 'Network failure';
      lastError = new Error(message);

      if (attempt === maxRetries) {
        throw lastError;
      }

      const delayMs = Math.min(3000, 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 150));
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  throw lastError || new Error('Request failed after retries');
}
