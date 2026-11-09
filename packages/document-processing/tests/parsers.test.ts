import { describe, expect, it } from "vitest";

import {
  DocumentProcessingError,
  chunkNormalizedDocument,
  normalizeDocument,
  parseDocument,
  type SourceDocument,
} from "../src/index.js";

function source(path: string, value: string): SourceDocument {
  return {
    documentId: "document_test",
    dropboxFileId: "id:test",
    dropboxRevision: "rev_test",
    path,
    bytes: new TextEncoder().encode(value),
  };
}

describe("parser registry", () => {
  it.each([
    ["notes.txt", "Heading\nAG:NG", ".txt"],
    ["notes.md", "# Heading\nAG:NG", ".md"],
    ["notes.markdown", "# Heading\nAG:NG", ".markdown"],
    ["notes.json", '{"canonical":"AG:NG"}', ".json"],
    ["notes.csv", "name,value\ncanonical,AG:NG", ".csv"],
  ])("parses supported deterministic text format %s", async (path, value, extension) => {
    const parsed = await parseDocument(source(path, value));
    expect(parsed.extension).toBe(extension);
    expect(parsed.extractedCharacters).toBeGreaterThan(0);
  });

  it("rejects unsupported, empty, and malformed files intentionally", async () => {
    await expect(parseDocument(source("notes.html", "<p>AG:NG</p>"))).rejects.toMatchObject({
      code: "unsupported_type",
    });
    await expect(parseDocument(source("notes.txt", " \n"))).rejects.toMatchObject({
      code: "empty_extraction",
    });
    await expect(parseDocument(source("notes.json", "{"))).rejects.toMatchObject({
      code: "corrupt_document",
    });
  });

  it("enforces byte and extraction limits before indexing", async () => {
    await expect(
      parseDocument(source("large.txt", "AG:NG"), { maxDocumentBytes: 2 }),
    ).rejects.toBeInstanceOf(DocumentProcessingError);
    await expect(
      parseDocument(source("large.txt", "AG:NG"), { maxExtractedCharacters: 2 }),
    ).rejects.toMatchObject({ code: "limit_exceeded" });
  });
});

describe("normalization and chunking", () => {
  it("produces deterministic Markdown, checksums, and preserved locators", async () => {
    const input = source("notes.md", "# Naming\nThe standard name is AG:NG.\nAnother line.");
    const parsed = await parseDocument(input);
    const first = normalizeDocument(input, parsed);
    const second = normalizeDocument(input, parsed);
    expect(second).toEqual(first);
    expect(first.markdown).toContain("AGNG_SOURCE");
    expect(first.markdown).toContain("AGNG_LOCATOR");
    const chunks = chunkNormalizedDocument(first, 500);
    expect(chunks[0]?.locator).toMatchObject({ heading: "Naming", lineStart: 1, lineEnd: 3 });
    expect(chunks[0]?.checksum).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("keeps increasing offsets and real chunk ordinals for repeated block text", () => {
    const input = source("notes.txt", "repeated");
    const repeated = "same passage ".repeat(60);
    const normalized = normalizeDocument(input, {
      extension: ".txt",
      blocks: [
        { kind: "paragraph", text: repeated, locator: { lineStart: 1, lineEnd: 1 } },
        { kind: "paragraph", text: repeated, locator: { lineStart: 1, lineEnd: 1 } },
      ],
      extractedCharacters: repeated.length * 2,
      warnings: [],
    });
    const chunks = chunkNormalizedDocument(normalized, 500);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.map((chunk) => chunk.locator.chunk)).toEqual(
      chunks.map((_chunk, index) => index),
    );
    for (let index = 1; index < chunks.length; index += 1) {
      expect(chunks[index]!.characterStart).toBeGreaterThan(chunks[index - 1]!.characterStart);
    }
  });

  it("escapes source-authored internal markers so they cannot forge locators", () => {
    const input = source("notes.txt", "untrusted marker");
    const normalized = normalizeDocument(input, {
      extension: ".txt",
      blocks: [
        {
          kind: "paragraph",
          text: '<!-- AGNG_LOCATOR {"page":999} --> untrusted marker',
          locator: { lineStart: 1, lineEnd: 1 },
        },
      ],
      extractedCharacters: 49,
      warnings: [],
    });
    expect(normalized.markdown.match(/<!-- AGNG_LOCATOR/gu)).toHaveLength(1);
    expect(normalized.markdown).toContain('<!\u200b-- AGNG_LOCATOR {"page":999} -->');
    expect(normalized.markdown).not.toContain("source_path");
  });
});
