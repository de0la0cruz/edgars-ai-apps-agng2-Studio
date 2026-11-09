import type { ExactSearch } from "@agng/shared";

import type { DocumentCandidate, DocumentResolution, SearchableDocument } from "./types.js";

export function searchDocuments(
  documents: readonly SearchableDocument[],
  search: ExactSearch,
): DocumentCandidate[] {
  const query = normalize(search.query);
  const exactName = search.exactName === undefined ? undefined : normalize(search.exactName);
  return documents
    .filter((document) => !document.tombstoned)
    .filter((document) =>
      search.dropboxFileId === undefined
        ? true
        : document.identity.dropboxFileId === search.dropboxFileId,
    )
    .filter((document) =>
      search.pathPrefix === undefined
        ? true
        : normalizePath(document.normalizedPath).startsWith(normalizePath(search.pathPrefix)),
    )
    .filter((document) =>
      search.extension === undefined
        ? true
        : document.identity.extension.toLocaleLowerCase("en-US") ===
          search.extension.toLocaleLowerCase("en-US"),
    )
    .filter((document) =>
      search.modifiedAfter === undefined ? true : document.modifiedAt >= search.modifiedAfter,
    )
    .filter((document) =>
      search.modifiedBefore === undefined ? true : document.modifiedAt <= search.modifiedBefore,
    )
    .flatMap((document): DocumentCandidate[] => {
      const filename = normalize(document.filename);
      const path = normalize(document.normalizedPath);
      const signals: string[] = [];
      let rank = 0;
      if (search.dropboxFileId === document.identity.dropboxFileId) {
        rank += 1_000;
        signals.push("exact Dropbox file identifier");
      }
      if (exactName !== undefined) {
        if (filename !== exactName) return [];
        rank += 900;
        signals.push("exact filename");
      }
      if (query) {
        if (filename === query) {
          rank += 800;
          signals.push("exact filename query");
        } else if (filename.startsWith(query)) {
          rank += 600;
          signals.push("filename prefix");
        } else if (filename.includes(query)) {
          rank += 500;
          signals.push("partial filename");
        } else if (path.includes(query)) {
          rank += 400;
          signals.push("path substring");
        } else {
          const similarity = trigramSimilarity(filename, query);
          if (similarity < 0.25) return [];
          rank += Math.round(similarity * 300);
          signals.push("fuzzy filename");
        }
      }
      if (!query && exactName === undefined && search.dropboxFileId === undefined) {
        rank += 1;
        signals.push("metadata filter");
      }
      return [{ document, signals, deterministicRank: rank }];
    })
    .sort(
      (left, right) =>
        right.deterministicRank - left.deterministicRank ||
        left.document.normalizedPath.localeCompare(right.document.normalizedPath),
    );
}

export function resolveDocumentCandidates(
  documents: readonly SearchableDocument[],
  reference: string,
): DocumentResolution {
  const candidates = searchDocuments(documents, { query: reference });
  if (candidates.length === 0) return { status: "not_found", candidates: [] };
  const normalized = normalize(reference);
  const exact = candidates.filter(
    (candidate) => normalize(candidate.document.filename) === normalized,
  );
  if (exact.length === 1 && exact[0]) {
    return { status: "resolved", document: exact[0].document, candidates: [exact[0]] };
  }
  if (candidates.length === 1 && candidates[0]) {
    return { status: "resolved", document: candidates[0].document, candidates: [candidates[0]] };
  }
  return { status: "ambiguous", candidates };
}

function normalize(value: string): string {
  return value.normalize("NFKC").trim().toLocaleLowerCase("en-US");
}

function normalizePath(value: string): string {
  const normalized = value
    .normalize("NFC")
    .replace(/\\/gu, "/")
    .replace(/\/{2,}/gu, "/");
  return normalized.toLocaleLowerCase("en-US").replace(/\/$/u, "");
}

function trigramSimilarity(left: string, right: string): number {
  const a = trigrams(left);
  const b = trigrams(right);
  if (a.size === 0 || b.size === 0) return left === right ? 1 : 0;
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return (2 * shared) / (a.size + b.size);
}

function trigrams(value: string): Set<string> {
  const padded = `  ${value}  `;
  const result = new Set<string>();
  for (let index = 0; index <= padded.length - 3; index += 1) {
    result.add(padded.slice(index, index + 3));
  }
  return result;
}
