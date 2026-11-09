import { createHash } from "node:crypto";

import { citationSchema, type Citation, type RetrievedPassage } from "./domain.js";

export function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function citationFromPassage(passage: RetrievedPassage): Citation {
  return citationSchema.parse({
    id: `citation_${passage.id}`,
    passageId: passage.id,
    document: passage.document,
    locator: passage.locator,
    excerpt: passage.excerpt,
    passageHash: passage.excerptHash,
  });
}

export function formatCitation(citation: Citation): string {
  const location: string[] = [];
  if (citation.locator.page !== undefined) location.push(`p. ${citation.locator.page}`);
  if (citation.locator.heading !== undefined) location.push(`“${citation.locator.heading}”`);
  if (citation.locator.paragraph !== undefined) {
    location.push(`para. ${citation.locator.paragraph}`);
  }
  if (citation.locator.lineStart !== undefined) {
    const range =
      citation.locator.lineEnd !== undefined &&
      citation.locator.lineEnd !== citation.locator.lineStart
        ? `${citation.locator.lineStart}–${citation.locator.lineEnd}`
        : String(citation.locator.lineStart);
    location.push(`lines ${range}`);
  }
  if (location.length === 0 && citation.locator.chunk !== undefined) {
    location.push(`chunk ${citation.locator.chunk}`);
  }

  return `[Source: ${citation.document.displayPath} · Dropbox rev ${citation.document.dropboxRevision} · ${location.join(" · ")}]`;
}

const citationMarkerPattern = /\[CIT:([A-Za-z0-9_-]+)\]/gu;

export function validateCitationMarkers(
  markdown: string,
  citations: readonly Citation[],
  authorizedRevisions: ReadonlySet<string>,
): { valid: boolean; errors: string[]; citedIds: string[] } {
  const byId = new Map(citations.map((citation) => [citation.id, citation]));
  const citedIds = [...markdown.matchAll(citationMarkerPattern)].map((match) => match[1] ?? "");
  const errors: string[] = [];

  for (const id of citedIds) {
    const citation = byId.get(id);
    if (!citation) {
      errors.push(`Unknown citation marker: ${id}`);
      continue;
    }
    const revisionKey = `${citation.document.documentId}:${citation.document.dropboxRevision}`;
    if (!authorizedRevisions.has(revisionKey)) {
      errors.push(`Citation ${id} references an unauthorized revision.`);
    }
  }

  return { valid: errors.length === 0, errors, citedIds };
}

export function renderCitationMarkers(markdown: string, citations: readonly Citation[]): string {
  const byId = new Map(citations.map((citation) => [citation.id, citation]));
  return markdown.replace(citationMarkerPattern, (marker, id: string) => {
    const citation = byId.get(id);
    return citation ? formatCitation(citation) : marker;
  });
}
