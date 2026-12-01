'use client';

import * as React from 'react';
import {
  Send,
  Sparkles,
  Zap,
  RefreshCw,
  CornerDownLeft,
  Bot,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { MessageBubble, ChatMessage } from './message-bubble';
import { CitationDrawer } from './citation-drawer';
import { Citation } from '@/lib/redis/semantic-cache';

export interface ChatInterfaceProps {
  tenantId: string;
  tenantName?: string;
}

export function ChatInterface({
  tenantId,
  tenantName = 'Enterprise Workspace',
}: ChatInterfaceProps) {
  const [messages, setMessages] = React.useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content: `Hello! I am your AI Knowledge Assistant for **${tenantName}**.

All answers are strictly grounded in your tenant's indexed documents, with database-level isolation via **PostgreSQL Row Level Security**. Frequently asked queries are cached in our **Redis Semantic Cache** for sub-15ms responses.

What would you like to explore today?`,
    },
  ]);

  const [input, setInput] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(false);
  const [selectedCitation, setSelectedCitation] = React.useState<{
    citation: Citation;
    index: number;
  } | null>(null);

  const messagesEndRef = React.useRef<HTMLDivElement>(null);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);

  const promptSuggestions = [
    'What are our core operational guidelines and SLAs?',
    'Summarize compliance requirements from our latest documents',
    'Explain the emergency escalation protocols',
  ];

  function scrollToBottom() {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  React.useEffect(() => {
    scrollToBottom();
  }, [messages]);

  async function handleSendMessage(queryText?: string) {
    const textToSend = queryText || input;
    if (!textToSend.trim() || isLoading) return;

    const userMessageId = `user-${Date.now()}`;
    const assistantMessageId = `assistant-${Date.now()}`;

    const userMessage: ChatMessage = {
      id: userMessageId,
      role: 'user',
      content: textToSend.trim(),
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setIsLoading(true);

    const startTime = Date.now();

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          query: textToSend.trim(),
        }),
      });

      if (!response.ok) {
        const errorJson = await response.json();
        throw new Error(errorJson.error || 'Chat request failed.');
      }

      // Check if response is JSON (instant Redis semantic cache hit)
      const contentType = response.headers.get('content-type') || '';

      if (contentType.includes('application/json')) {
        const data = await response.json();
        const latencyMs = data.latencyMs || Date.now() - startTime;

        setMessages((prev) => [
          ...prev,
          {
            id: assistantMessageId,
            role: 'assistant',
            content: data.answer,
            source: data.source || 'redis-cache',
            latencyMs,
            similarity: data.similarity,
            citations: data.citations || [],
            timestamp: new Date().toISOString(),
          },
        ]);
      } else {
        // SSE or Plain Text Stream from LLM / pgvector RAG
        const headerSource = (response.headers.get('x-rag-source') as any) || 'pgvector';
        const headerLatency = parseInt(response.headers.get('x-rag-latency') || '0', 10);
        const headerCitationsRaw = response.headers.get('x-rag-citations');
        let initialCitations: Citation[] = [];

        if (headerCitationsRaw) {
          try {
            initialCitations = JSON.parse(decodeURIComponent(headerCitationsRaw));
          } catch {
            // ignore header parse error
          }
        }

        // Initialize placeholder assistant message
        setMessages((prev) => [
          ...prev,
          {
            id: assistantMessageId,
            role: 'assistant',
            content: '',
            source: headerSource,
            latencyMs: headerLatency || Date.now() - startTime,
            citations: initialCitations,
            timestamp: new Date().toISOString(),
          },
        ]);

        const reader = response.body?.getReader();
        const decoder = new TextDecoder();
        let accumulatedText = '';

        if (reader) {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            const chunk = decoder.decode(value, { stream: true });
            accumulatedText += chunk;

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? { ...m, content: accumulatedText }
                  : m
              )
            );
          }
        }
      }
    } catch (err: any) {
      console.error('Chat error:', err);
      setMessages((prev) => [
        ...prev,
        {
          id: assistantMessageId,
          role: 'assistant',
          content: `⚠️ **Request Error:** ${err.message || 'An error occurred while connecting to the RAG pipeline.'}`,
          source: 'fallback',
          latencyMs: Date.now() - startTime,
        },
      ]);
    } finally {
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
      {/* Chat Top Bar */}
      <div className="flex items-center justify-between px-6 py-3.5 border-b border-white/[0.08] bg-zinc-900/40">
        <div className="flex items-center gap-2.5">
          <div className="h-7 w-7 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-white">
              {tenantName} RAG Studio
            </h3>
            <span className="text-[10px] text-zinc-400 font-mono">
              Model: GPT-4o-mini • RediSearch Cache
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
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

      {/* Messages Stream */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {messages.map((m) => (
          <MessageBubble
            key={m.id}
            message={m}
            onSelectCitation={(citation, index) =>
              setSelectedCitation({ citation, index })
            }
          />
        ))}

        {isLoading && (
          <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 p-2">
            <span className="h-2 w-2 rounded-full bg-blue-400 animate-pulse" />
            <span>Consulting Redis Semantic Cache & pgvector index...</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Prompt Suggestions */}
      {messages.length <= 2 && (
        <div className="px-6 pb-3 flex flex-wrap gap-2">
          {promptSuggestions.map((prompt) => (
            <button
              key={prompt}
              onClick={() => handleSendMessage(prompt)}
              className="text-xs text-zinc-400 hover:text-white bg-zinc-900/80 hover:bg-zinc-800 border border-white/10 px-3 py-1.5 rounded-xl transition-all duration-150 text-left"
            >
              &ldquo;{prompt}&rdquo;
            </button>
          ))}
        </div>
      )}

      {/* Input Area */}
      <div className="p-4 border-t border-white/[0.08] bg-zinc-900/60">
        <div className="relative rounded-xl border border-white/10 bg-zinc-950/80 focus-within:border-blue-500/50 transition-colors shadow-inner">
          <textarea
            ref={textareaRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={`Ask anything about ${tenantName}'s documents (e.g. policies, logistics, contracts)...`}
            className="w-full resize-none bg-transparent px-4 py-3 text-xs sm:text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />

          <div className="flex items-center justify-between px-3 pb-2 pt-1">
            <span className="text-[11px] text-zinc-400 font-mono flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              RLS isolated to {tenantId}
            </span>

            <Button
              size="sm"
              disabled={!input.trim() || isLoading}
              onClick={() => handleSendMessage()}
              className="h-8 px-3 text-xs bg-blue-600 hover:bg-blue-500 shadow-sm"
            >
              <span>Send</span>
              <CornerDownLeft className="h-3 w-3 ml-1.5" />
            </Button>
          </div>
        </div>
      </div>

      {/* Citation Slide-Over Sheet */}
      <CitationDrawer
        isOpen={!!selectedCitation}
        citation={selectedCitation?.citation || null}
        citationIndex={selectedCitation?.index}
        onClose={() => setSelectedCitation(null)}
      />
    </div>
  );
}
