'use client';

import * as React from 'react';
import {
  X,
  FileText,
  ShieldCheck,
  CheckCircle,
  BookOpen,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Citation } from '@/lib/redis/semantic-cache';

export interface CitationDrawerProps {
  citation: Citation | null;
  citationIndex?: number;
  isOpen: boolean;
  onClose: () => void;
}

export function CitationDrawer({
  citation,
  citationIndex = 1,
  isOpen,
  onClose,
}: CitationDrawerProps) {
  if (!isOpen || !citation) return null;

  const pageNumber = citation.pageNumber ?? 1;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-md bg-zinc-950 border-l border-white/10 shadow-2xl flex flex-col h-full animate-in slide-in-from-right duration-200">
        <div className="flex items-center justify-between p-5 border-b border-white/[0.08]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400 shrink-0">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono font-bold text-blue-400">
                  CITATION [{citationIndex}]
                </span>
                <Badge variant="neon" className="text-[10px]">
                  {(citation.similarity * 100).toFixed(1)}% Match
                </Badge>
                <Badge variant="outline" className="text-[10px] font-mono">
                  <BookOpen className="h-2.5 w-2.5 mr-1 text-blue-400" />
                  Page {pageNumber}
                </Badge>
              </div>
              <h3 className="text-sm font-semibold text-white truncate max-w-[260px] mt-1">
                {citation.documentTitle}
              </h3>
              {citation.fileName && citation.fileName !== citation.documentTitle && (
                <p className="text-[11px] font-mono text-zinc-400 truncate max-w-[260px]">
                  {citation.fileName}
                </p>
              )}
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors shrink-0"
            aria-label="Close citation drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="p-3.5 rounded-xl border border-white/10 bg-zinc-900/60 space-y-2 text-xs font-mono">
            <div className="flex items-center justify-between text-zinc-400">
              <span>Page Reference</span>
              <span className="text-blue-300 font-bold">Page {pageNumber}</span>
            </div>
            {citation.sectionTitle && (
              <div className="flex items-center justify-between text-zinc-400 gap-2">
                <span>Section</span>
                <span className="text-white truncate max-w-[220px]">{citation.sectionTitle}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-zinc-400">
              <span>Vector Similarity</span>
              <span className="text-emerald-400 font-bold">
                Cosine: {citation.similarity.toFixed(4)}
              </span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>Chunk Index</span>
              <span className="text-white">Chunk #{citation.chunkIndex + 1}</span>
            </div>
            <div className="flex items-center justify-between text-zinc-400">
              <span>Security Isolation</span>
              <span className="text-emerald-400 flex items-center gap-1">
                <ShieldCheck className="h-3 w-3" /> PostgreSQL RLS
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400 font-mono">
                Extracted Text Chunk
              </span>
              <span className="text-[10px] text-zinc-400 font-mono">
                {citation.content.length} characters
              </span>
            </div>

            <div className="p-4 rounded-xl border border-blue-500/30 bg-blue-950/20 text-xs text-zinc-200 leading-relaxed font-sans whitespace-pre-wrap select-text">
              {citation.content}
            </div>
          </div>

          <div className="p-3 rounded-lg border border-white/5 bg-zinc-900/40 text-[11px] text-zinc-400 flex items-start gap-2">
            <CheckCircle className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Retrieved from PostgreSQL <code className="text-blue-300 font-mono">document_chunks</code>{' '}
              (Page {pageNumber}, Chunk #{citation.chunkIndex + 1}) under active tenant RLS isolation.
            </span>
          </div>
        </div>

        <div className="p-4 border-t border-white/[0.08]">
          <Button variant="outline" size="sm" onClick={onClose} className="w-full text-xs">
            Close Citation Inspector
          </Button>
        </div>
      </div>
    </div>
  );
}
