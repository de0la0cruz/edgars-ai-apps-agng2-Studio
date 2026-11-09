import { mkdir } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { atomicWrite, canonicalJson, nowIsoUtc, sha256, stableId } from "./canonical.mjs";
import { assertNoSymlinkComponents, assertWithin } from "./security.mjs";

function overlaps(left, right) {
  const a = resolve(left);
  const b = resolve(right);
  const aToB = relative(a, b);
  const bToA = relative(b, a);
  const within = (value) => value === "" || (!value.startsWith(`..${sep}`) && value !== ".." && !isAbsolute(value));
  return within(aToB) || within(bToA);
}

export async function writeSynthesisCandidate(options) {
  if (overlaps(options.corpusRoot, options.outputRoot)) throw new Error("CANDIDATE_OUTPUT_MUST_BE_DISJOINT_FROM_SOURCE_CORPUS");
  const receipt = options.store.queryReceipt(options.queryId);
  const content = String(options.content ?? "").normalize("NFC").trim();
  if (!content || Buffer.byteLength(content) > (options.maxBytes ?? 128 * 1024)) throw new Error("CANDIDATE_CONTENT_INVALID");
  const evidenceChunkIds = [...new Set(options.evidenceChunkIds ?? receipt.results.slice(0, 4).map((result) => result.chunkId))];
  if (evidenceChunkIds.length < 2) throw new Error("CANDIDATE_REQUIRES_AT_LEAST_TWO_EVIDENCE_CHUNKS");
  const permitted = new Set(receipt.results.map((result) => result.chunkId));
  if (evidenceChunkIds.some((id) => !permitted.has(id))) throw new Error("CANDIDATE_EVIDENCE_NOT_IN_QUERY_RECEIPT");
  await mkdir(options.outputRoot, { recursive: true, mode: 0o700 });
  const outputPath = assertWithin(options.outputRoot, options.outputPath, "candidate output path");
  assertNoSymlinkComponents(options.outputRoot, outputPath);
  const createdAtUtc = nowIsoUtc();
  const candidate = {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_SPARK_CANDIDATE",
    candidateId: stableId("spark", options.queryId, sha256(content), createdAtUtc),
    queryId: options.queryId,
    createdAtUtc,
    status: "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
    content,
    contentSha256: sha256(content),
    evidenceChunkIds,
    provenance: receipt.results.filter((result) => evidenceChunkIds.includes(result.chunkId)).map((result) => ({
      chunkId: result.chunkId,
      citation: result.citation,
      tierContributions: result.tierContributions
    })),
    boundaries: {
      sourceCorpusMutated: false,
      sourceRegistryMutated: false,
      semanticLinksAreHypotheses: true,
      requiresSeparateAenCustodyForPromotion: true,
      requiresOwnerAuthorizedWriteGateForExternalPublication: true
    }
  };
  candidate.candidateSha256 = options.store.recordCandidate(candidate);
  await atomicWrite(outputPath, canonicalJson(candidate), 0o600);
  return { ...candidate, outputPath };
}
