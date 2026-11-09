import { nowIsoUtc, sha256, stableId } from "./canonical.mjs";
import { reciprocalRankFusion } from "./hybrid.mjs";
import { findExchangeOccurrences } from "./matcher.mjs";
import { projectionDigest } from "./registry.mjs";

export async function hybridQuery(options) {
  const query = String(options.query ?? "").normalize("NFC").trim();
  if (!query || Buffer.byteLength(query) > (options.maxQueryBytes ?? 8192)) throw new Error("QUERY_INVALID_OR_TOO_LARGE");
  const projectionSha256 = projectionDigest(options.projection);
  if (options.store.projectionSha256() !== projectionSha256) throw new Error("QUERY_PROJECTION_NOT_BOUND");
  const queryOccurrences = findExchangeOccurrences(query, options.projection, {
    sourceRevisionId: "QUERY",
    sourcePath: "QUERY",
    chunkId: "QUERY",
    maxBytes: options.maxQueryBytes ?? 8192
  });
  const exchangeIds = [...new Set(queryOccurrences.map((item) => item.exchangeId))];
  const candidateLimit = options.candidateLimit ?? 100;
  const exact = options.store.exactRanked(exchangeIds, candidateLimit);
  const lexical = options.store.lexicalRanked(query, candidateLimit);
  const structural = options.store.structuralRanked(query, [...exact, ...lexical].map((item) => item.id), candidateLimit);
  let semantic = [];
  if (options.embedder) {
    if (options.embedder.profile.productionEligible) await options.embedder.verifyModelIdentity();
    const [queryVector] = await options.embedder.embed([query]);
    semantic = options.store.semanticRanked(options.embedder.profile, queryVector, candidateLimit);
  }
  const fused = reciprocalRankFusion([
    { name: "REGULAR_EXCHANGE_EXACT", items: exact },
    { name: "LEXICAL_FTS5", items: lexical },
    { name: "ASTSP_STRUCTURAL", items: structural },
    { name: "SSE_SEMANTIC", items: semantic }
  ], { k: options.rrfK ?? 60, limit: options.limit ?? 12 });
  const chunks = options.store.chunksByIds(fused.map((item) => item.id));
  const chunkMap = new Map(chunks.map((chunk) => [chunk.chunk_id, chunk]));
  const semanticMap = new Map(semantic.map((item) => [item.id, item.similarity]));
  const results = fused.map((ranked, index) => {
    const chunk = chunkMap.get(ranked.id);
    if (!chunk) throw new Error(`FUSED_CHUNK_UNAVAILABLE:${ranked.id}`);
    return {
      rank: index + 1,
      chunkId: chunk.chunk_id,
      sourceRevisionId: chunk.revision_id,
      citation: {
        sourcePath: chunk.source_path,
        startLine: chunk.start_line,
        endLine: chunk.end_line,
        startOffset: chunk.start_offset,
        endOffset: chunk.end_offset,
        textSha256: chunk.text_sha256
      },
      headingPath: JSON.parse(chunk.heading_path_json),
      statementKinds: JSON.parse(chunk.statement_kinds_json),
      excerpt: chunk.text.slice(0, options.maxExcerptChars ?? 800),
      fusionScore: ranked.score,
      tierContributions: ranked.contributions,
      semanticSimilarity: semanticMap.get(chunk.chunk_id) ?? null,
      semanticClaims: {
        provesTruth: false,
        provesIdentity: false,
        provesImplication: false,
        provesContradiction: false,
        authorizesAction: false
      }
    };
  });
  const createdAtUtc = nowIsoUtc();
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_HYBRID_QUERY_RECEIPT",
    queryId: stableId("qry", createdAtUtc, sha256(query), projectionSha256),
    createdAtUtc,
    querySha256: sha256(query),
    queryBytes: Buffer.byteLength(query),
    queryTextPersisted: false,
    projectionSha256,
    sourceRegistrySha256: options.projection.sourceRegistry.sha256,
    embeddingProfile: options.embedder?.profile ?? null,
    fusion: { method: "RECIPROCAL_RANK_FUSION", k: options.rrfK ?? 60 },
    matchedExchangeIds: exchangeIds,
    tierCounts: {
      regularExchangeExact: exact.length,
      lexicalFts5: lexical.length,
      astspStructural: structural.length,
      sseSemantic: semantic.length
    },
    results,
    epistemicBoundary: {
      lexicalOccurrenceIsTruth: false,
      headingNestingIsEntailment: false,
      semanticSimilarityIsContradiction: false,
      semanticSimilarityIsIdentity: false,
      resultAuthorizesSourceMutation: false,
      resultAuthorizesExternalEffect: false
    }
  };
  receipt.receiptSha256 = options.store.recordQueryReceipt(receipt);
  return receipt;
}
