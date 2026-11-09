import { CURRENT_INGESTION_VERSION, sha256 } from "@agng/shared";

import type {
  DocumentBlock,
  DocumentChunk,
  NormalizedDocument,
  ParsedDocument,
  SourceDocument,
} from "./types.js";

export const INGESTION_VERSION = CURRENT_INGESTION_VERSION;

export function normalizeDocument(
  source: SourceDocument,
  parsed: ParsedDocument,
): NormalizedDocument {
  const header = marker("AGNG_SOURCE", {
    document_id: source.documentId,
    dropbox_file_id: source.dropboxFileId,
    dropbox_revision: source.dropboxRevision,
    ingestion_version: INGESTION_VERSION,
  });
  const body = parsed.blocks.map(renderBlock).join("\n\n");
  const markdown = `${header}\n\n${body}\n`;
  return {
    documentId: source.documentId,
    sourceChecksum: sha256(source.bytes),
    normalizedChecksum: sha256(markdown),
    markdown,
    blocks: parsed.blocks,
    extractedCharacters: parsed.extractedCharacters,
    warnings: parsed.warnings,
    ingestionVersion: INGESTION_VERSION,
  };
}

export function chunkNormalizedDocument(
  normalized: NormalizedDocument,
  maxCharacters = 4_000,
  maxChunks = 2_000,
): DocumentChunk[] {
  if (maxCharacters < 500) throw new RangeError("Chunk size must be at least 500 characters.");
  const chunks: DocumentChunk[] = [];
  const renderedLocations = new Map<DocumentBlock, { start: number; text: string }>();
  let searchOffset = 0;
  for (const block of normalized.blocks) {
    const text = renderBlock(block);
    const start = normalized.markdown.indexOf(text, searchOffset);
    if (start < 0) throw new Error("Normalized block locator could not be reconstructed.");
    renderedLocations.set(block, { start, text });
    searchOffset = start + text.length;
  }
  let active: DocumentBlock[] = [];
  let activeLength = 0;
  const flush = (): void => {
    if (active.length === 0) return;
    const text = active.map(renderBlock).join("\n\n");
    const first = active[0];
    const last = active.at(-1);
    if (!first || !last) return;
    const firstLocation = renderedLocations.get(first);
    if (!firstLocation) throw new Error("Normalized block location is unavailable.");
    const characterStart = firstLocation.start;
    const chunkIndex = chunks.length;
    chunks.push({
      index: chunkIndex,
      text,
      checksum: sha256(text),
      locator: mergeLocators(first, last, chunkIndex),
      characterStart,
      characterEnd: characterStart + text.length,
    });
    active = [];
    activeLength = 0;
  };

  for (const block of normalized.blocks) {
    const rendered = renderBlock(block);
    const renderedLocation = renderedLocations.get(block);
    if (!renderedLocation) throw new Error("Normalized block location is unavailable.");
    if (rendered.length > maxCharacters) {
      flush();
      for (let start = 0; start < rendered.length; start += maxCharacters) {
        const text = rendered.slice(start, start + maxCharacters);
        const chunkIndex = chunks.length;
        chunks.push({
          index: chunkIndex,
          text,
          checksum: sha256(text),
          locator: { ...block.locator, chunk: chunkIndex },
          characterStart: renderedLocation.start + start,
          characterEnd: renderedLocation.start + start + text.length,
        });
      }
    } else if (activeLength > 0 && activeLength + rendered.length + 2 > maxCharacters) {
      flush();
      active.push(block);
      activeLength = rendered.length;
    } else {
      active.push(block);
      activeLength += rendered.length + (activeLength > 0 ? 2 : 0);
    }
    if (chunks.length > maxChunks)
      throw new RangeError(`Chunk count exceeds limit of ${maxChunks}.`);
  }
  flush();
  if (chunks.length > maxChunks) throw new RangeError(`Chunk count exceeds limit of ${maxChunks}.`);
  return chunks;
}

function renderBlock(block: DocumentBlock): string {
  const locator = marker("AGNG_LOCATOR", block.locator);
  const text = escapeReservedMarkerPrefixes(block.text);
  if (block.kind === "heading") return `${locator}\n## ${text.replace(/^#+\s*/u, "")}`;
  if (block.kind === "table") return `${locator}\n| ${text} |`;
  if (block.kind === "code") return `${locator}\n\`\`\`json\n${text}\n\`\`\``;
  return `${locator}\n${text}`;
}

function escapeReservedMarkerPrefixes(text: string): string {
  return text.replace(/<!-- AGNG_(SOURCE|LOCATOR)\b/gu, "<!\u200b-- AGNG_$1");
}

function marker(name: string, value: object): string {
  const safeJson = JSON.stringify(value).replace(/--/gu, "\\u002d\\u002d");
  return `<!-- ${name} ${safeJson} -->`;
}

function mergeLocators(
  first: DocumentBlock,
  last: DocumentBlock,
  chunk: number,
): DocumentBlock["locator"] {
  return {
    ...(first.locator.page === undefined ? {} : { page: first.locator.page }),
    ...(first.locator.heading === undefined ? {} : { heading: first.locator.heading }),
    ...(first.locator.paragraph === undefined ? {} : { paragraph: first.locator.paragraph }),
    ...(first.locator.lineStart === undefined ? {} : { lineStart: first.locator.lineStart }),
    ...(last.locator.lineEnd === undefined ? {} : { lineEnd: last.locator.lineEnd }),
    chunk,
  };
}
