'use client';

import * as React from 'react';
import {
  Zap,
  RefreshCw,
  CornerDownLeft,
  Bot,
  ShieldCheck,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { MessageBubble, ChatMessage } from './message-bubble';
import { CitationDrawer } from './citation-drawer';
import { Citation } from '@/lib/redis/semantic-cache';

export interface ChatInterfaceProps {
  tenantId: string;
  tenantName?: string;
  aiProvider?: string;
  llmModel?: string;
}

async function performChatRequest(params: {
  tenantId: string;
  query: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  signal: AbortSignal;
  onModelMeta: (provider: string, model: string) => void;
  onJsonHit: (msg: Omit<ChatMessage, 'id' | 'role'>) => void;
  onStreamInit: (msg: Omit<ChatMessage, 'id' | 'role'>) => void;
  onStreamChunk: (content: string) => void;
}) {
  const startTime = Date.now();
  const response = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: params.tenantId,
      query: params.query,
      history: params.history,
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const errorJson = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(errorJson.error || `Chat request failed (HTTP ${response.status}).`);
  }

  const contentType = response.headers.get('content-type') || '';

  if (contentType.includes('application/json')) {
    const data = (await response.json()) as {
      answer: string;
      source?: 'redis-cache' | 'pgvector';
      latencyMs?: number;
      similarity?: number;
      citations?: Citation[];
      model?: string;
      provider?: string;
    };
    const latencyMs = data.latencyMs ?? Date.now() - startTime;
    if (data.provider && data.model) {
      params.onModelMeta(data.provider, data.model);
    }

    params.onJsonHit({
      content: data.answer,
      source: data.source || 'redis-cache',
      latencyMs,
      similarity: data.similarity,
      model: data.model,
      citations: data.citations || [],
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const rawSource = response.headers.get('x-rag-source');
  const headerSource: ChatMessage['source'] =
    rawSource === 'redis-cache' || rawSource === 'pgvector' ? rawSource : 'pgvector';
  const headerLatency = parseInt(response.headers.get('x-rag-latency') || '0', 10);
  const headerModel = response.headers.get('x-rag-model') || '';
  const headerProvider = response.headers.get('x-rag-provider') || '';
  if (headerProvider && headerModel) {
    params.onModelMeta(headerProvider, headerModel);
  }

  const headerCitationsRaw = response.headers.get('x-rag-citations');
  let initialCitations: Citation[] = [];
  if (headerCitationsRaw) {
    try {
      initialCitations = JSON.parse(decodeURIComponent(headerCitationsRaw)) as Citation[];
    } catch {
      initialCitations = [];
    }
  }

  params.onStreamInit({
    content: '',
    source: headerSource,
    latencyMs: headerLatency || Date.now() - startTime,
    model: headerModel || undefined,
    citations: initialCitations,
    timestamp: new Date().toISOString(),
  });

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let bufferText = '';

  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      bufferText = bufferText + chunk;
      const snapshot = bufferText;
      params.onStreamChunk(snapshot);
    }
  }
}

export function ChatInterface({
  tenantId,
  tenantName = 'Enterprise Workspace',
  aiProvider = 'gemini',
  llmModel = 'gemini-3-flash-preview',
}: ChatInterfaceProps) {
  const [messages, setMessages] = React.useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hello! I am your AI Knowledge Assistant for **${tenantName}**.

All answers are strictly grounded in your tenant's indexed documents, isolated via **PostgreSQL Row Level Security**, with recurring queries accelerated by the **Redis Semantic Cache**.

What would you like to explore today?`,
    },
  ]);

  const [input, setInput] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(false);
  const [activeModelLabel, setActiveModelLabel] = React.useState(
    `${aiProvider.toUpperCase()} (${llmModel})`
  );
  const [selectedCitation, setSelectedCitation] = React.useState<{
    citation: Citation;
    index: number;
  } | null>(null);

  const messagesEndRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = React.useRef<AbortController | null>(null);
  const idCounterRef = React.useRef(0);

  const promptSuggestions = [
    'What is the annual leave entitlement and remote work policy?',
    'What are the internet reimbursement and training budget limits?',
    'How quickly must security incidents be reported?',
  ];

  React.useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isLoading]);

  function handleStopGeneration() {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsLoading(false);
  }

  async function handleSendMessage(queryText?: string) {
    const textToSend = (queryText ?? input).trim();
    if (!textToSend || isLoading) return;

    idCounterRef.current += 1;
    const seq = idCounterRef.current;
    const userMessageId = `user-${seq}`;
    const assistantMessageId = `assistant-${seq}`;

    const historyPayload = messages
      .filter((m) => m.id !== 'welcome' && !m.error && m.content.trim().length > 0)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    const userMessage: ChatMessage = {
      id: userMessageId,
      role: 'user',
      content: textToSend,
    };

    setMessages((prev) => [...prev, userMessage]);
    if (!queryText) setInput('');
    setIsLoading(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await performChatRequest({
        tenantId,
        query: textToSend,
        history: historyPayload,
        signal: controller.signal,
        onModelMeta: (provider, model) => {
          setActiveModelLabel(`${provider.toUpperCase()} (${model})`);
        },
        onJsonHit: (payload) => {
          setMessages((prev) => [
            ...prev,
            { id: assistantMessageId, role: 'assistant', ...payload },
          ]);
        },
        onStreamInit: (payload) => {
          setMessages((prev) => [
            ...prev,
            { id: assistantMessageId, role: 'assistant', ...payload },
          ]);
        },
        onStreamChunk: (snapshot) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessageId ? { ...m, content: snapshot } : m
            )
          );
        },
      });
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMessageId && !m.content
              ? { ...m, content: '*Generation stopped by user.*' }
              : m
          )
        );
      } else {
        const msg =
          err instanceof Error
            ? err.message
            : 'An error occurred while connecting to the RAG pipeline.';
        setMessages((prev) => [
          ...prev,
          {
            id: assistantMessageId,
            role: 'assistant',
            content: `**Request Error:** ${msg}`,
            source: 'fallback',
            error: true,
            retryQuery: textToSend,
          },
        ]);
      }
    } finally {
      abortControllerRef.current = null;
      setIsLoading(false);
      textareaRef.current?.focus();
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  }

  function handleResetChat() {
    abortControllerRef.current?.abort();
    setIsLoading(false);
    setMessages([
      {
        id: 'welcome',
        role: 'assistant',
        content: `Chat session reset. All queries remain strictly isolated under **${tenantName}**'s security policy.`,
      },
    ]);
  }

  return (
    <div className="flex flex-col h-[calc(100vh-10rem)] rounded-2xl border border-white/10 bg-zinc-950/70 backdrop-blur-xl overflow-hidden shadow-2xl relative">
      <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-white/[0.08] bg-zinc-900/40">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 shrink-0">
            <Bot className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-white truncate">
              {tenantName} RAG Studio
            </h3>
            <span className="text-[10px] text-zinc-400 font-mono block truncate">
              {activeModelLabel} • Redis Semantic Cache
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="neon" className="hidden sm:inline-flex text-[10px]">
            <Zap className="h-2.5 w-2.5 mr-1" />
            Semantic Cache Active
          </Badge>

          <Button
            size="sm"
            variant="ghost"
            onClick={handleResetChat}
            className="h-7 px-2 text-xs text-zinc-400 hover:text-white"
            title="Reset conversation"
          >
            <RefreshCw className="h-3 w-3 mr-1" />
            Reset
          </Button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            onSelectCitation={(citation, index) => setSelectedCitation({ citation, index })}
            onRetry={(q) => handleSendMessage(q)}
          />
        ))}

        {isLoading && (
          <div className="flex items-center justify-between gap-2 text-xs font-mono text-zinc-400 p-2">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-blue-400 animate-pulse" />
              <span>Consulting Redis Semantic Cache &amp; pgvector index...</span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={handleStopGeneration}
              className="h-7 px-2.5 text-[11px] border-red-500/30 text-red-300 hover:bg-red-500/10 gap-1"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </Button>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {messages.length <= 2 && (
        <div className="px-4 sm:px-6 pb-3 flex flex-wrap gap-2">
          {promptSuggestions.map((prompt) => (
            <button
              type="button"
              key={prompt}
              onClick={() => handleSendMessage(prompt)}
              className="text-xs text-zinc-400 hover:text-white bg-zinc-900/80 hover:bg-zinc-800 border border-white/10 px-3 py-1.5 rounded-xl transition-all duration-150 text-left"
            >
              &ldquo;{prompt}&rdquo;
            </button>
          ))}
        </div>
      )}

      <div className="p-4 border-t border-white/[0.08] bg-zinc-900/60">
        <div className="relative rounded-xl border border-white/10 bg-zinc-950/80 focus-within:border-blue-500/50 transition-colors shadow-inner">
          <textarea
            ref={textareaRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Ask anything about ${tenantName}'s documents...`}
            className="w-full resize-none bg-transparent px-4 py-3 text-xs sm:text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div className="flex items-center justify-between px-3 pb-2 pt-1">
            <span className="text-[11px] text-zinc-400 font-mono flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              RLS isolated to {tenantId}
            </span>

            {isLoading ? (
              <Button
                size="sm"
                variant="destructive"
                onClick={handleStopGeneration}
                className="h-8 px-3 text-xs gap-1.5"
              >
                <Square className="h-3 w-3 fill-current" />
                <span>Stop</span>
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!input.trim()}
                onClick={() => handleSendMessage()}
                className="h-8 px-3 text-xs bg-blue-600 hover:bg-blue-500 shadow-sm"
              >
                <span>Send</span>
                <CornerDownLeft className="h-3 w-3 ml-1.5" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <CitationDrawer
        isOpen={!!selectedCitation}
        citation={selectedCitation?.citation || null}
        citationIndex={selectedCitation?.index}
        onClose={() => setSelectedCitation(null)}
      />
    </div>
  );
}
