'use client';

import * as React from 'react';
import {
  Sparkles,
  User,
  Copy,
  Check,
  Zap,
  Layers,
} from 'lucide-react';
import { CacheMetricPill } from './cache-metric-pill';
import { Citation } from '@/lib/redis/semantic-cache';
import { cn } from '@/lib/utils';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: 'redis-cache' | 'pgvector' | 'fallback';
  latencyMs?: number;
  similarity?: number;
  citations?: Citation[];
  timestamp?: string;
}

export interface MessageBubbleProps {
  message: ChatMessage;
  onSelectCitation?: (citation: Citation, index: number) => void;
}

export function MessageBubble({
  message,
  onSelectCitation,
}: MessageBubbleProps) {
  const [copied, setCopied] = React.useState(false);
  const isAssistant = message.role === 'assistant';

  function handleCopy() {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  // Helper to parse [1], [2] citations and render as clickable chips
  function renderFormattedContent(text: string) {
    const parts = text.split(/(\[\d+\])/g);

    return parts.map((part, i) => {
      const match = part.match(/\[(\d+)\]/);
      if (match && message.citations && message.citations.length > 0) {
        const citationNum = parseInt(match[1], 10);
        const citationObj = message.citations[citationNum - 1];

        if (citationObj) {
          return (
            <button
              key={i}
              onClick={() => onSelectCitation && onSelectCitation(citationObj, citationNum)}
              className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded text-[11px] font-mono font-bold bg-blue-500/20 hover:bg-blue-500/35 text-blue-300 border border-blue-500/40 transition-colors cursor-pointer select-none align-baseline"
              title={`View citation ${citationNum}: ${citationObj.documentTitle}`}
            >
              [{citationNum}]
            </button>
          );
        }
      }

      return <span key={i}>{part}</span>;
    });
  }

  return (
    <div
      className={cn(
        'flex gap-3 text-sm leading-relaxed max-w-4xl',
        isAssistant ? 'w-full' : 'ml-auto justify-end'
      )}
    >
      {isAssistant && (
        <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white shrink-0 shadow-md shadow-blue-500/20 border border-white/20">
          <Sparkles className="h-4 w-4" />
        </div>
      )}

      <div
        className={cn(
          'flex flex-col space-y-2',
          isAssistant ? 'flex-1 max-w-3xl' : 'max-w-xl'
        )}
      >
        {/* Assistant Header: Telemetry Pill */}
        {isAssistant && message.source && message.latencyMs !== undefined && (
          <div className="flex items-center gap-2">
            <CacheMetricPill
              source={message.source}
              latencyMs={message.latencyMs}
              similarity={message.similarity}
            />
          </div>
        )}

        {/* Message Card */}
        <div
          className={cn(
            'p-4 rounded-2xl relative group select-text',
            isAssistant
              ? 'border border-white/10 bg-zinc-900/70 text-zinc-100 shadow-xl'
              : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
          )}
        >
          <div className="whitespace-pre-wrap font-sans text-xs sm:text-sm">
            {isAssistant ? renderFormattedContent(message.content) : message.content}
          </div>

          {/* Copy Button for Bot Answers */}
          {isAssistant && (
            <div className="mt-3 pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
              <span className="font-mono text-[10px]">
                {message.citations && message.citations.length > 0
                  ? `${message.citations.length} Source Citation(s)`
                  : 'Grounded Answer'}
              </span>

              <button
                onClick={handleCopy}
                className="flex items-center gap-1 hover:text-white transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    <span className="text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Citations Preview Strip */}
        {isAssistant && message.citations && message.citations.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[10px] font-mono text-zinc-400 uppercase tracking-wider mr-1">
              Sources:
            </span>
            {message.citations.map((c, idx) => (
              <button
                key={idx}
                onClick={() => onSelectCitation && onSelectCitation(c, idx + 1)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-white/10 bg-zinc-900/90 hover:bg-zinc-800 text-[11px] text-zinc-300 transition-colors"
              >
                <span className="font-mono font-bold text-blue-400">[{idx + 1}]</span>
                <span className="truncate max-w-[140px]">{c.documentTitle}</span>
                <span className="text-emerald-400 font-mono text-[10px]">
                  {(c.similarity * 100).toFixed(0)}%
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!isAssistant && (
        <div className="h-8 w-8 rounded-full bg-zinc-800 border border-white/10 flex items-center justify-center text-zinc-300 shrink-0">
          <User className="h-4 w-4" />
        </div>
      )}
    </div>
  );
}
