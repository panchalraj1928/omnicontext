'use client';

import * as React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Sparkles,
  User,
  Copy,
  Check,
  RotateCcw,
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
  model?: string;
  citations?: Citation[];
  timestamp?: string;
  error?: boolean;
  retryQuery?: string;
}

export interface MessageBubbleProps {
  message: ChatMessage;
  onSelectCitation?: (citation: Citation, index: number) => void;
  onRetry?: (query: string) => void;
}

function injectCitationLinks(markdown: string, citations?: Citation[]): string {
  if (!citations || citations.length === 0 || !markdown) return markdown;

  // Split by fenced code blocks or inline code spans so [1] inside code stays untouched
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, idx) => {
      if (idx % 2 === 1) return segment;
      return segment.replace(/\[(\d+)\](?!\()/g, (fullMatch, numStr: string) => {
        const num = parseInt(numStr, 10);
        if (num >= 1 && num <= citations.length) {
          return `[${num}](#citation-${num})`;
        }
        return fullMatch;
      });
    })
    .join('');
}

export const MessageBubble = React.memo(function MessageBubble({
  message,
  onSelectCitation,
  onRetry,
}: MessageBubbleProps) {
  const [copied, setCopied] = React.useState(false);
  const isAssistant = message.role === 'assistant';

  function handleCopy() {
    navigator.clipboard.writeText(message.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const processedMarkdown = React.useMemo(
    () => (isAssistant ? injectCitationLinks(message.content, message.citations) : message.content),
    [isAssistant, message.content, message.citations]
  );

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
          isAssistant ? 'flex-1 max-w-3xl min-w-0' : 'max-w-xl'
        )}
      >
        {isAssistant && message.source && message.latencyMs !== undefined && !message.error && (
          <div className="flex items-center gap-2">
            <CacheMetricPill
              source={message.source}
              latencyMs={message.latencyMs}
              similarity={message.similarity}
              model={message.model}
            />
          </div>
        )}

        <div
          className={cn(
            'p-4 rounded-2xl relative group select-text overflow-hidden',
            isAssistant
              ? message.error
                ? 'border border-red-500/30 bg-red-950/20 text-red-200 shadow-xl'
                : 'border border-white/10 bg-zinc-900/70 text-zinc-100 shadow-xl'
              : 'bg-blue-600 text-white shadow-lg shadow-blue-600/20'
          )}
        >
          {isAssistant ? (
            <div className="text-xs sm:text-sm space-y-2.5 leading-relaxed break-words">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  p: ({ children }) => <p className="leading-relaxed last:mb-0">{children}</p>,
                  h1: ({ children }) => (
                    <h1 className="text-base font-bold text-white mt-3 mb-1.5">{children}</h1>
                  ),
                  h2: ({ children }) => (
                    <h2 className="text-sm font-bold text-white mt-2.5 mb-1">{children}</h2>
                  ),
                  h3: ({ children }) => (
                    <h3 className="text-xs sm:text-sm font-semibold text-blue-200 mt-2 mb-1">
                      {children}
                    </h3>
                  ),
                  ul: ({ children }) => (
                    <ul className="list-disc pl-5 space-y-1 text-zinc-200">{children}</ul>
                  ),
                  ol: ({ children }) => (
                    <ol className="list-decimal pl-5 space-y-1 text-zinc-200">{children}</ol>
                  ),
                  li: ({ children }) => <li className="leading-relaxed">{children}</li>,
                  blockquote: ({ children }) => (
                    <blockquote className="border-l-2 border-blue-500/60 pl-3 py-0.5 text-zinc-300 italic bg-zinc-950/40 rounded-r">
                      {children}
                    </blockquote>
                  ),
                  table: ({ children }) => (
                    <div className="overflow-x-auto my-2 rounded-lg border border-white/10">
                      <table className="w-full text-left text-xs border-collapse">
                        {children}
                      </table>
                    </div>
                  ),
                  thead: ({ children }) => (
                    <thead className="bg-zinc-950/80 text-zinc-300 font-mono text-[11px] uppercase">
                      {children}
                    </thead>
                  ),
                  th: ({ children }) => (
                    <th className="py-2 px-3 border-b border-white/10 font-semibold">{children}</th>
                  ),
                  td: ({ children }) => (
                    <td className="py-2 px-3 border-b border-white/5 text-zinc-200">{children}</td>
                  ),
                  pre: ({ children }) => (
                    <pre className="p-3 rounded-xl bg-zinc-950 border border-white/10 overflow-x-auto text-xs font-mono text-zinc-200 my-2">
                      {children}
                    </pre>
                  ),
                  code: ({ className, children, ...props }) => {
                    const isBlock = Boolean(className?.includes('language-'));
                    if (isBlock) {
                      return (
                        <code className={cn('font-mono text-xs', className)} {...props}>
                          {children}
                        </code>
                      );
                    }
                    return (
                      <code
                        className="px-1.5 py-0.5 rounded bg-zinc-800/90 text-blue-300 font-mono text-[11px]"
                        {...props}
                      >
                        {children}
                      </code>
                    );
                  },
                  a: ({ href, children }) => {
                    if (href?.startsWith('#citation-') && message.citations) {
                      const citationNum = parseInt(href.replace('#citation-', ''), 10);
                      const citationObj = message.citations[citationNum - 1];
                      if (citationObj) {
                        return (
                          <button
                            type="button"
                            onClick={() => onSelectCitation?.(citationObj, citationNum)}
                            className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded text-[11px] font-mono font-bold bg-blue-500/20 hover:bg-blue-500/35 text-blue-300 border border-blue-500/40 transition-colors cursor-pointer select-none align-baseline"
                            title={`View citation ${citationNum}: ${citationObj.documentTitle} (Page ${citationObj.pageNumber ?? 1})`}
                          >
                            [{citationNum}]
                          </button>
                        );
                      }
                    }
                    return (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-blue-400 underline hover:text-blue-300"
                      >
                        {children}
                      </a>
                    );
                  },
                }}
              >
                {processedMarkdown || (message.error ? '' : '…')}
              </ReactMarkdown>
            </div>
          ) : (
            <div className="whitespace-pre-wrap font-sans text-xs sm:text-sm">
              {message.content}
            </div>
          )}

          {isAssistant && (
            <div className="mt-3 pt-2 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
              <span className="font-mono text-[10px]">
                {message.error
                  ? 'Request Failed'
                  : message.citations && message.citations.length > 0
                    ? `${message.citations.length} Source Citation(s)`
                    : 'Grounded Response'}
              </span>

              <div className="flex items-center gap-3">
                {message.error && message.retryQuery && onRetry && (
                  <button
                    type="button"
                    onClick={() => onRetry(message.retryQuery!)}
                    className="flex items-center gap-1 text-amber-300 hover:text-white transition-colors"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Retry</span>
                  </button>
                )}

                {message.content && (
                  <button
                    type="button"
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
                )}
              </div>
            </div>
          )}
        </div>

        {isAssistant && message.citations && message.citations.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[10px] font-mono text-zinc-400 uppercase tracking-wider mr-1">
              Sources:
            </span>
            {message.citations.map((c, idx) => (
              <button
                type="button"
                key={`${c.documentId}-${c.chunkIndex}-${idx}`}
                onClick={() => onSelectCitation?.(c, idx + 1)}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border border-white/10 bg-zinc-900/90 hover:bg-zinc-800 text-[11px] text-zinc-300 transition-colors"
              >
                <span className="font-mono font-bold text-blue-400">[{idx + 1}]</span>
                <span className="truncate max-w-[140px]">{c.documentTitle}</span>
                <span className="text-zinc-400 font-mono text-[10px]">
                  p.{c.pageNumber ?? 1}
                </span>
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
});
