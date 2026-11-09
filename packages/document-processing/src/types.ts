import type { SourceLocator } from "@agng/shared";

export const SUPPORTED_EXTENSIONS = [
  ".txt",
  ".md",
  ".markdown",
  ".json",
  ".csv",
  ".pdf",
  ".docx",
] as const;
export type SupportedExtension = (typeof SUPPORTED_EXTENSIONS)[number];

export interface SourceDocument {
  documentId: string;
  dropboxFileId: string;
  dropboxRevision: string;
  path: string;
  bytes: Uint8Array;
  mimeType?: string;
}

export interface DocumentBlock {
  kind: "heading" | "paragraph" | "table" | "code";
  text: string;
  locator: SourceLocator;
}

export interface ParsedDocument {
  extension: SupportedExtension;
  blocks: DocumentBlock[];
  extractedCharacters: number;
  warnings: string[];
}

export interface NormalizedDocument {
  documentId: string;
  sourceChecksum: string;
  normalizedChecksum: string;
  markdown: string;
  blocks: DocumentBlock[];
  extractedCharacters: number;
  warnings: string[];
  ingestionVersion: string;
}

export interface DocumentChunk {
  index: number;
  text: string;
  checksum: string;
  locator: SourceLocator;
  characterStart: number;
  characterEnd: number;
}

export type ProcessingErrorCode =
  | "unsupported_type"
  | "file_too_large"
  | "empty_extraction"
  | "requires_ocr"
  | "encrypted_pdf"
  | "corrupt_document"
  | "extraction_timeout"
  | "limit_exceeded";

export class DocumentProcessingError extends Error {
  constructor(
    readonly code: ProcessingErrorCode,
    message: string,
    readonly recoverable: boolean,
  ) {
    super(message);
    this.name = "DocumentProcessingError";
  }
}

export interface ParserLimits {
  maxDocumentBytes: number;
  maxExtractedCharacters: number;
  maxCsvRecordCharacters: number;
  maxCsvRows: number;
  extractionTimeoutMs: number;
}

export const DEFAULT_PARSER_LIMITS: ParserLimits = {
  maxDocumentBytes: 50 * 1024 * 1024,
  maxExtractedCharacters: 5_000_000,
  maxCsvRecordCharacters: 256_000,
  maxCsvRows: 100_000,
  extractionTimeoutMs: 30_000,
};
