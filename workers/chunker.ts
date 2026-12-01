import type { ExtractedSection } from './parser';

export interface ChunkResult {
  chunkIndex: number;
  content: string;
  tokenCount: number;
  metadata: {
    page: number;
    sectionTitle?: string;
    startChar: number;
    endChar: number;
    length: number;
  };
}

export interface ChunkerOptions {
  chunkSize?: number; // Approximate character length (default 2000 ~ 500 tokens)
  chunkOverlap?: number; // Overlap length (default 300 ~ 75 tokens)
}

const SEPARATORS = ['\n\n', '\n', '. ', '? ', '! ', '; ', ', ', ' '];

function splitBlock(
  text: string,
  chunkSize: number,
  chunkOverlap: number,
  pageNumber: number,
  sectionTitle?: string,
  baseOffset = 0
): Omit<ChunkResult, 'chunkIndex'>[] {
  const results: Omit<ChunkResult, 'chunkIndex'>[] = [];

  function recurse(content: string, startOffset: number): void {
    const trimmed = content.trim();
    if (!trimmed) return;

    if (trimmed.length <= chunkSize) {
      results.push({
        content: trimmed,
        tokenCount: Math.max(1, Math.ceil(trimmed.length / 4)),
        metadata: {
          page: pageNumber,
          ...(sectionTitle ? { sectionTitle } : {}),
          startChar: baseOffset + startOffset,
          endChar: baseOffset + startOffset + trimmed.length,
          length: trimmed.length,
        },
      });
      return;
    }

    let splitIndex = -1;
    for (const sep of SEPARATORS) {
      const lastIndex = content.lastIndexOf(sep, chunkSize);
      if (lastIndex !== -1 && lastIndex >= chunkSize * 0.4) {
        splitIndex = lastIndex + sep.length;
        break;
      }
    }

    if (splitIndex === -1) {
      splitIndex = chunkSize;
    }

    const piece = content.slice(0, splitIndex).trim();
    if (piece.length > 0) {
      results.push({
        content: piece,
        tokenCount: Math.max(1, Math.ceil(piece.length / 4)),
        metadata: {
          page: pageNumber,
          ...(sectionTitle ? { sectionTitle } : {}),
          startChar: baseOffset + startOffset,
          endChar: baseOffset + startOffset + piece.length,
          length: piece.length,
        },
      });
    }

    const safeOverlap = Math.min(chunkOverlap, Math.floor(splitIndex / 2));
    const nextStart = Math.max(1, splitIndex - safeOverlap);
    if (nextStart < content.length) {
      const remaining = content.slice(nextStart);
      if (remaining.trim().length > 0) {
        recurse(remaining, startOffset + nextStart);
      }
    }
  }

  recurse(text, 0);
  return results;
}

/**
 * Recursive character and token boundary chunker.
 * Preserves semantic coherence by splitting hierarchically on paragraphs, sentences, and words.
 */
export function chunkText(
  text: string,
  options: ChunkerOptions = {}
): ChunkResult[] {
  const chunkSize = options.chunkSize || 2000;
  const chunkOverlap = options.chunkOverlap || 300;

  if (!text || text.trim().length === 0) {
    return [];
  }

  return splitBlock(text, chunkSize, chunkOverlap, 1).map((c, idx) => ({
    ...c,
    chunkIndex: idx,
  }));
}

/**
 * Page- and section-aware chunker that preserves real page numbers and section headings
 * in each chunk's metadata for accurate RAG citations.
 */
export function chunkSections(
  sections: ExtractedSection[],
  options: ChunkerOptions = {}
): ChunkResult[] {
  const chunkSize = options.chunkSize || 2000;
  const chunkOverlap = options.chunkOverlap || 300;

  if (!sections || sections.length === 0) {
    return [];
  }

  const allChunks: ChunkResult[] = [];
  let runningOffset = 0;

  for (const section of sections) {
    const clean = section.text?.trim();
    if (!clean) continue;

    const sectionChunks = splitBlock(
      clean,
      chunkSize,
      chunkOverlap,
      section.pageNumber || 1,
      section.sectionTitle,
      runningOffset
    );

    for (const c of sectionChunks) {
      allChunks.push({
        ...c,
        chunkIndex: allChunks.length,
      });
    }

    runningOffset += clean.length + 2;
  }

  return allChunks;
}
