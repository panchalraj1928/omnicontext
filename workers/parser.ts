import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { extractPdfWithGeminiOcr } from '@/lib/ai/llm';

export interface ExtractedSection {
  text: string;
  pageNumber: number;
  sectionTitle?: string;
}

export interface ParsedDocument {
  fullText: string;
  sections: ExtractedSection[];
  totalCharacters: number;
  pageCount: number;
  detectedFormat: 'pdf' | 'docx' | 'txt' | 'markdown' | 'csv';
  extractionMethod: 'pdf-text' | 'gemini-ocr' | 'mammoth-docx' | 'utf8-text';
  ocrApplied: boolean;
}

export type ParsingErrorCode =
  | 'EMPTY_FILE'
  | 'CORRUPTED_FILE'
  | 'ENCRYPTED_PDF'
  | 'SCANNED_PDF'
  | 'UNSUPPORTED_FORMAT'
  | 'INVALID_SIGNATURE'
  | 'BINARY_CONTENT_REJECTED';

export class DocumentParsingError extends Error {
  public readonly code: ParsingErrorCode;

  constructor(code: ParsingErrorCode, message: string) {
    super(message);
    this.name = 'DocumentParsingError';
    this.code = code;
  }
}

const PDF_BINARY_LEAK_RE = /(%PDF-\d\.\d|endobj|startxref|\bxref\b|\/FlateDecode)/g;

export function normalizeExtractedText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/([A-Za-z])-\n([a-z])/g, '$1$2')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function looksLikeRawPdfBinary(text: string): boolean {
  if (!text) return false;
  if (text.trimStart().startsWith('%PDF-')) return true;
  const matches = text.match(PDF_BINARY_LEAK_RE);
  return (matches?.length ?? 0) >= 3 && text.includes('obj') && text.includes('endobj');
}

function hasPdfSignature(buffer: Buffer): boolean {
  const head = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1');
  return head.includes('%PDF-');
}

function hasZipSignature(buffer: Buffer): boolean {
  if (buffer.length < 4) return false;
  return (
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    (buffer[2] === 0x03 || buffer[2] === 0x05) &&
    (buffer[3] === 0x04 || buffer[3] === 0x06)
  );
}

function hasLegacyOleSignature(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;
  return (
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  );
}

function isLikelyBinaryTextBuffer(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(4096, buffer.length));
  if (sample.length === 0) return false;
  let suspicious = 0;
  for (let i = 0; i < sample.length; i++) {
    const b = sample[i];
    if (b === 0) return true;
    if (b < 9 || (b > 13 && b < 32)) {
      suspicious++;
    }
  }
  return suspicious / sample.length > 0.08;
}

function detectFormat(
  buffer: Buffer,
  mimeType: string,
  fileName: string
): 'pdf' | 'docx' | 'txt' | 'markdown' | 'csv' {
  const lowerName = fileName.toLowerCase();
  const lowerMime = (mimeType || '').toLowerCase().split(';')[0].trim();

  if (lowerName.endsWith('.doc') || lowerMime === 'application/msword') {
    if (!hasZipSignature(buffer)) {
      throw new DocumentParsingError(
        'UNSUPPORTED_FORMAT',
        'Legacy binary .doc files are not supported. Please convert to .docx or .pdf.'
      );
    }
  }

  if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') {
    if (!hasPdfSignature(buffer)) {
      throw new DocumentParsingError(
        'INVALID_SIGNATURE',
        `File '${fileName}' does not have a valid %PDF- file signature.`
      );
    }
    return 'pdf';
  }

  if (
    lowerName.endsWith('.docx') ||
    lowerMime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    if (!hasZipSignature(buffer)) {
      throw new DocumentParsingError(
        'INVALID_SIGNATURE',
        `File '${fileName}' is not a valid DOCX archive (missing PK signature).`
      );
    }
    return 'docx';
  }

  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown') || lowerMime === 'text/markdown') {
    if (hasPdfSignature(buffer) || hasZipSignature(buffer) || isLikelyBinaryTextBuffer(buffer)) {
      throw new DocumentParsingError(
        'INVALID_SIGNATURE',
        `File '${fileName}' contains binary data and is not valid Markdown text.`
      );
    }
    return 'markdown';
  }

  if (lowerName.endsWith('.csv') || lowerMime === 'text/csv') {
    if (hasPdfSignature(buffer) || hasZipSignature(buffer) || isLikelyBinaryTextBuffer(buffer)) {
      throw new DocumentParsingError(
        'INVALID_SIGNATURE',
        `File '${fileName}' contains binary data and is not valid CSV text.`
      );
    }
    return 'csv';
  }

  if (lowerName.endsWith('.txt') || lowerMime === 'text/plain') {
    if (hasPdfSignature(buffer) || hasZipSignature(buffer) || hasLegacyOleSignature(buffer) || isLikelyBinaryTextBuffer(buffer)) {
      throw new DocumentParsingError(
        'INVALID_SIGNATURE',
        `File '${fileName}' contains binary data and cannot be parsed as plain text.`
      );
    }
    return 'txt';
  }

  // Fallback check if MIME was application/octet-stream without recognized extension
  if (hasPdfSignature(buffer)) return 'pdf';
  if (hasZipSignature(buffer) && lowerName.endsWith('.docx')) return 'docx';

  throw new DocumentParsingError(
    'UNSUPPORTED_FORMAT',
    `Unsupported document format for '${fileName}' (${mimeType || 'unknown MIME'}). Supported formats: PDF, DOCX, TXT, MD, CSV.`
  );
}

function splitPlainTextIntoSections(
  cleanedText: string,
  format: 'docx' | 'txt' | 'markdown' | 'csv'
): ExtractedSection[] {
  const SECTION_TARGET = 2200;
  const paragraphs = cleanedText.split(/\n{2,}/);
  const sections: ExtractedSection[] = [];

  let currentBuffer = '';
  let currentTitle: string | undefined;
  let pageCounter = 1;

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;

    const headingMatch =
      format === 'markdown'
        ? trimmed.match(/^#{1,4}\s+(.+)$/m)
        : trimmed.match(/^([A-Z0-9][A-Za-z0-9\s,&:/-]{3,70})$/);

    if (headingMatch && !currentBuffer) {
      currentTitle = headingMatch[1].trim();
    }

    if (currentBuffer.length + trimmed.length + 2 > SECTION_TARGET && currentBuffer.length > 0) {
      sections.push({
        text: currentBuffer.trim(),
        pageNumber: pageCounter++,
        sectionTitle: currentTitle,
      });
      currentBuffer = trimmed;
      currentTitle = headingMatch ? headingMatch[1].trim() : currentTitle;
    } else {
      currentBuffer = currentBuffer ? `${currentBuffer}\n\n${trimmed}` : trimmed;
    }
  }

  if (currentBuffer.trim().length > 0) {
    sections.push({
      text: currentBuffer.trim(),
      pageNumber: pageCounter,
      sectionTitle: currentTitle,
    });
  }

  return sections;
}

async function parsePdfBuffer(buffer: Buffer, fileName: string): Promise<ParsedDocument> {
  let totalPages = 0;
  let rawPageTexts: string[] = [];

  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: false });
    totalPages = result.totalPages || 0;
    rawPageTexts = Array.isArray(result.text)
      ? result.text
      : typeof result.text === 'string'
        ? [result.text]
        : [];
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const lower = message.toLowerCase();
    if (lower.includes('password') || lower.includes('encrypted') || lower.includes('need a password')) {
      throw new DocumentParsingError(
        'ENCRYPTED_PDF',
        `PDF '${fileName}' is password-protected or encrypted. Remove encryption before uploading.`
      );
    }
    throw new DocumentParsingError(
      'CORRUPTED_FILE',
      `Failed to parse PDF '${fileName}': ${message}`
    );
  }

  const sections: ExtractedSection[] = [];
  for (let i = 0; i < rawPageTexts.length; i++) {
    const normalized = normalizeExtractedText(rawPageTexts[i] || '');
    if (looksLikeRawPdfBinary(normalized)) {
      throw new DocumentParsingError(
        'BINARY_CONTENT_REJECTED',
        `PDF parser detected raw PDF structural tokens in '${fileName}'. Extraction aborted to prevent corrupt indexing.`
      );
    }
    if (normalized.length > 0) {
      sections.push({
        text: normalized,
        pageNumber: i + 1,
      });
    }
  }

  const totalExtractedChars = sections.reduce((sum, s) => sum + s.text.length, 0);

  // Detect scanned / image-only PDFs and attempt Gemini multimodal OCR
  if (totalPages > 0 && totalExtractedChars < 30) {
    const ocrResult = await extractPdfWithGeminiOcr(buffer, fileName);
    if (ocrResult && ocrResult.pages.length > 0) {
      const ocrSections: ExtractedSection[] = ocrResult.pages
        .map((p) => ({
          text: normalizeExtractedText(p.text),
          pageNumber: p.pageNumber,
        }))
        .filter((s) => s.text.length > 0 && !looksLikeRawPdfBinary(s.text));

      if (ocrSections.length > 0) {
        const fullText = ocrSections.map((s) => s.text).join('\n\n');
        return {
          fullText,
          sections: ocrSections,
          totalCharacters: fullText.length,
          pageCount: totalPages,
          detectedFormat: 'pdf',
          extractionMethod: 'gemini-ocr',
          ocrApplied: true,
        };
      }
    }

    throw new DocumentParsingError(
      'SCANNED_PDF',
      `PDF '${fileName}' (${totalPages} page${totalPages === 1 ? '' : 's'}) appears to be a scanned/image-only document with no extractable text layer.`
    );
  }

  if (sections.length === 0) {
    throw new DocumentParsingError(
      'EMPTY_FILE',
      `PDF '${fileName}' contains no readable text.`
    );
  }

  const fullText = sections.map((s) => s.text).join('\n\n');
  if (looksLikeRawPdfBinary(fullText)) {
    throw new DocumentParsingError(
      'BINARY_CONTENT_REJECTED',
      `Extracted text from '${fileName}' failed binary contamination check.`
    );
  }

  return {
    fullText,
    sections,
    totalCharacters: fullText.length,
    pageCount: totalPages || sections.length,
    detectedFormat: 'pdf',
    extractionMethod: 'pdf-text',
    ocrApplied: false,
  };
}

async function parseDocxBuffer(buffer: Buffer, fileName: string): Promise<ParsedDocument> {
  let rawText = '';
  try {
    const result = await mammoth.extractRawText({ buffer });
    rawText = result.value || '';
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new DocumentParsingError(
      'CORRUPTED_FILE',
      `Failed to extract DOCX '${fileName}': ${message}`
    );
  }

  const cleanedText = normalizeExtractedText(rawText);
  if (!cleanedText) {
    throw new DocumentParsingError(
      'EMPTY_FILE',
      `DOCX '${fileName}' contains no readable text.`
    );
  }

  const sections = splitPlainTextIntoSections(cleanedText, 'docx');
  return {
    fullText: cleanedText,
    sections,
    totalCharacters: cleanedText.length,
    pageCount: sections.length,
    detectedFormat: 'docx',
    extractionMethod: 'mammoth-docx',
    ocrApplied: false,
  };
}

/**
 * Validates file signature/MIME and extracts clean, page-aware text from PDF, DOCX, TXT, MD, and CSV.
 * Never treats raw PDF or ZIP binary bytes as document text.
 */
export async function parseDocumentBuffer(
  buffer: Buffer,
  mimeType: string,
  fileName: string
): Promise<ParsedDocument> {
  if (!buffer || buffer.length === 0) {
    throw new DocumentParsingError('EMPTY_FILE', `Document '${fileName}' is empty (0 bytes).`);
  }

  const format = detectFormat(buffer, mimeType, fileName);

  if (format === 'pdf') {
    return parsePdfBuffer(buffer, fileName);
  }

  if (format === 'docx') {
    return parseDocxBuffer(buffer, fileName);
  }

  const rawUtf8 = buffer.toString('utf-8');
  const cleanedText = normalizeExtractedText(rawUtf8);

  if (!cleanedText) {
    throw new DocumentParsingError(
      'EMPTY_FILE',
      `Document '${fileName}' contains no readable text after normalization.`
    );
  }

  if (looksLikeRawPdfBinary(cleanedText)) {
    throw new DocumentParsingError(
      'BINARY_CONTENT_REJECTED',
      `Document '${fileName}' appears to contain raw PDF binary syntax rather than plain text.`
    );
  }

  const sections = splitPlainTextIntoSections(cleanedText, format);
  return {
    fullText: cleanedText,
    sections,
    totalCharacters: cleanedText.length,
    pageCount: sections.length,
    detectedFormat: format,
    extractionMethod: 'utf8-text',
    ocrApplied: false,
  };
}
