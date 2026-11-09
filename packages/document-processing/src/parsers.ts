import { extname } from "node:path";

import { parse as parseCsv } from "csv-parse/sync";
import * as mammoth from "mammoth";
import { PDFParse } from "pdf-parse";

import {
  DEFAULT_PARSER_LIMITS,
  DocumentProcessingError,
  SUPPORTED_EXTENSIONS,
  type DocumentBlock,
  type ParsedDocument,
  type ParserLimits,
  type SourceDocument,
  type SupportedExtension,
} from "./types.js";

type Parser = (source: SourceDocument, limits: ParserLimits) => Promise<ParsedDocument>;

const registry: Readonly<Record<SupportedExtension, Parser>> = {
  ".txt": parsePlainText,
  ".md": parseMarkdown,
  ".markdown": parseMarkdown,
  ".json": parseJson,
  ".csv": parseCsvDocument,
  ".pdf": parsePdf,
  ".docx": parseDocx,
};

export async function parseDocument(
  source: SourceDocument,
  overrides: Partial<ParserLimits> = {},
): Promise<ParsedDocument> {
  const limits = { ...DEFAULT_PARSER_LIMITS, ...overrides };
  if (source.bytes.byteLength > limits.maxDocumentBytes) {
    throw new DocumentProcessingError(
      "file_too_large",
      `Document exceeds the ${limits.maxDocumentBytes}-byte ingestion limit.`,
      true,
    );
  }
  const extension = extname(source.path).toLocaleLowerCase("en-US") as SupportedExtension;
  if (!SUPPORTED_EXTENSIONS.includes(extension)) {
    throw new DocumentProcessingError(
      "unsupported_type",
      `Unsupported document extension: ${extension || "none"}.`,
      true,
    );
  }
  const parser = registry[extension];
  const parsed = await withTimeout(parser(source, limits), limits.extractionTimeoutMs);
  const extractedCharacters = parsed.blocks.reduce((count, block) => count + block.text.length, 0);
  if (extractedCharacters > limits.maxExtractedCharacters) {
    throw new DocumentProcessingError(
      "limit_exceeded",
      `Extracted text exceeds the ${limits.maxExtractedCharacters}-character limit.`,
      true,
    );
  }
  if (parsed.blocks.every((block) => block.text.trim().length === 0)) {
    const isPdf = extension === ".pdf";
    throw new DocumentProcessingError(
      isPdf ? "requires_ocr" : "empty_extraction",
      isPdf
        ? "PDF contains no extractable text and may require OCR."
        : "Document contains no extractable text.",
      true,
    );
  }
  return { ...parsed, extractedCharacters };
}

async function parsePlainText(
  source: SourceDocument,
  _limits: ParserLimits,
): Promise<ParsedDocument> {
  return blocksFromLines(decodeUtf8(source.bytes), ".txt", false);
}

async function parseMarkdown(
  source: SourceDocument,
  _limits: ParserLimits,
): Promise<ParsedDocument> {
  return blocksFromLines(
    decodeUtf8(source.bytes),
    extname(source.path) as ".md" | ".markdown",
    true,
  );
}

async function parseJson(source: SourceDocument, _limits: ParserLimits): Promise<ParsedDocument> {
  try {
    const parsed: unknown = JSON.parse(decodeUtf8(source.bytes));
    const text = JSON.stringify(parsed, null, 2);
    return {
      extension: ".json",
      blocks: [{ kind: "code", text, locator: { lineStart: 1, lineEnd: lineCount(text) } }],
      extractedCharacters: text.length,
      warnings: [],
    };
  } catch (error) {
    throw new DocumentProcessingError(
      "corrupt_document",
      error instanceof Error ? `Invalid JSON: ${error.message}` : "Invalid JSON document.",
      true,
    );
  }
}

async function parseCsvDocument(
  source: SourceDocument,
  limits: ParserLimits,
): Promise<ParsedDocument> {
  try {
    const records = parseCsv(decodeUtf8(source.bytes), {
      bom: true,
      max_record_size: limits.maxCsvRecordCharacters,
      relax_column_count: true,
      skip_empty_lines: false,
    }) as unknown[][];
    if (records.length > limits.maxCsvRows) {
      throw new DocumentProcessingError(
        "limit_exceeded",
        `CSV exceeds the ${limits.maxCsvRows}-row limit.`,
        true,
      );
    }
    const blocks = records.map((record, index) => ({
      kind: "table" as const,
      text: record.map((cell) => escapeTableCell(stringifyCsvCell(cell))).join(" | "),
      locator: { lineStart: index + 1, lineEnd: index + 1 },
    }));
    return {
      extension: ".csv",
      blocks,
      extractedCharacters: blocks.reduce((count, block) => count + block.text.length, 0),
      warnings: [],
    };
  } catch (error) {
    if (error instanceof DocumentProcessingError) throw error;
    throw new DocumentProcessingError(
      "corrupt_document",
      error instanceof Error ? `Invalid CSV: ${error.message}` : "Invalid CSV document.",
      true,
    );
  }
}

function stringifyCsvCell(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  if (
    typeof cell === "string" ||
    typeof cell === "number" ||
    typeof cell === "boolean" ||
    typeof cell === "bigint"
  ) {
    return String(cell);
  }
  return JSON.stringify(cell) ?? "";
}

async function parsePdf(source: SourceDocument, _limits: ParserLimits): Promise<ParsedDocument> {
  const parser = new PDFParse({ data: source.bytes });
  try {
    const result = await parser.getText();
    const pages = Array.isArray(result.pages) ? result.pages : [];
    const blocks: DocumentBlock[] = pages.flatMap((page, pageIndex) => {
      const text = typeof page.text === "string" ? page.text : "";
      return text
        .split(/\n{2,}/u)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
        .map((paragraph, paragraphIndex) => ({
          kind: "paragraph" as const,
          text: paragraph,
          locator: { page: pageIndex + 1, paragraph: paragraphIndex + 1 },
        }));
    });
    if (blocks.length === 0 && typeof result.text === "string" && result.text.trim()) {
      blocks.push({ kind: "paragraph", text: result.text.trim(), locator: { page: 1 } });
    }
    return {
      extension: ".pdf",
      blocks,
      extractedCharacters: blocks.reduce((count, block) => count + block.text.length, 0),
      warnings: [],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "PDF extraction failed.";
    const encrypted = /password|encrypt/iu.test(message);
    throw new DocumentProcessingError(
      encrypted ? "encrypted_pdf" : "corrupt_document",
      encrypted ? "Encrypted PDF requires user action." : `PDF extraction failed: ${message}`,
      true,
    );
  } finally {
    await parser.destroy();
  }
}

async function parseDocx(source: SourceDocument, _limits: ParserLimits): Promise<ParsedDocument> {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(source.bytes) });
    const parsed = blocksFromLines(result.value, ".docx", false);
    return {
      ...parsed,
      warnings: result.messages.map((message) => message.message).filter(Boolean),
    };
  } catch (error) {
    throw new DocumentProcessingError(
      "corrupt_document",
      error instanceof Error
        ? `DOCX extraction failed: ${error.message}`
        : "DOCX extraction failed.",
      true,
    );
  }
}

function blocksFromLines(
  text: string,
  extension: ".txt" | ".md" | ".markdown" | ".docx",
  markdown: boolean,
): ParsedDocument {
  const lines = normalizeLineEndings(text).split("\n");
  const blocks: DocumentBlock[] = [];
  let activeHeading: string | undefined;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.trim()) continue;
    const headingMatch = markdown ? /^(#{1,6})\s+(.+)$/u.exec(line) : null;
    if (headingMatch?.[2]) {
      activeHeading = headingMatch[2].trim();
      blocks.push({
        kind: "heading",
        text: activeHeading,
        locator: { heading: activeHeading, lineStart: index + 1, lineEnd: index + 1 },
      });
    } else {
      blocks.push({
        kind: "paragraph",
        text: line,
        locator: {
          ...(activeHeading ? { heading: activeHeading } : {}),
          lineStart: index + 1,
          lineEnd: index + 1,
        },
      });
    }
  }
  return {
    extension,
    blocks,
    extractedCharacters: blocks.reduce((count, block) => count + block.text.length, 0),
    warnings: [],
  };
}

function decodeUtf8(bytes: Uint8Array): string {
  return normalizeLineEndings(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n?/gu, "\n").normalize("NFC");
}

function lineCount(value: string): number {
  return value.length === 0 ? 1 : value.split("\n").length;
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/gu, "\\|").replace(/\s+/gu, " ").trim();
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new DocumentProcessingError(
                "extraction_timeout",
                `Extraction exceeded the ${timeoutMs}ms limit.`,
                true,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
