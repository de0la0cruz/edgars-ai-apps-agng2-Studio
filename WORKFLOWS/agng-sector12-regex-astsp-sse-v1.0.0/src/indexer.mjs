import { lstat, readFile, readdir } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { canonicalJson, nowIsoUtc, sha256, stableId } from "./canonical.mjs";
import { chunksFromAst } from "./chunker.mjs";
import { flattenAst, parseMarkdownStructuralAst, STRUCTURAL_PARSER_ID } from "./markdown-ast.mjs";
import { findExchangeOccurrences } from "./matcher.mjs";
import { projectionDigest } from "./registry.mjs";
import { revisionId } from "./store.mjs";

const ALLOWED_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);

export async function embedInBatches(embedder, inputs, batchSize) {
  if (!embedder || typeof embedder.embed !== "function") throw new Error("EMBEDDER_REQUIRED");
  if (!Array.isArray(inputs)) throw new Error("EMBED_INPUTS_INVALID");
  if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error("EMBED_BATCH_SIZE_INVALID");
  const output = [];
  for (let offset = 0; offset < inputs.length; offset += batchSize) {
    const batch = inputs.slice(offset, offset + batchSize);
    const vectors = await embedder.embed(batch);
    if (!Array.isArray(vectors) || vectors.length !== batch.length) throw new Error("EMBED_BATCH_LENGTH_MISMATCH");
    output.push(...vectors);
  }
  return output;
}

async function collectCorpusFiles(root) {
  const output = [];
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolute = resolve(directory, entry.name);
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink()) throw new Error(`CORPUS_SYMLINK_FORBIDDEN:${absolute}`);
      if (stat.isDirectory()) {
        if (![".git", "node_modules", ".sector12", "WORKFLOWS"].includes(entry.name)) await walk(absolute);
      } else if (stat.isFile() && ALLOWED_EXTENSIONS.has(extname(entry.name).toLocaleLowerCase("und"))) {
        output.push({ absolute, size: stat.size });
      }
    }
  }
  await walk(root);
  return output;
}

function attachParents(root) {
  const output = [];
  function visit(current, parentNodeId = null, headingPath = []) {
    const nextPath = current.type === "heading" ? [...headingPath, current.value] : headingPath;
    output.push({ ...current, parentNodeId, headingPath: nextPath, children: undefined });
    for (const child of current.children ?? []) visit(child, current.nodeId, nextPath);
  }
  visit(root);
  return output;
}

export async function indexCorpus(options) {
  const startedAtUtc = nowIsoUtc();
  const corpusRoot = resolve(options.corpusRoot);
  const projectionSha256 = projectionDigest(options.projection);
  if (options.store.bindProjection(options.projection) !== projectionSha256) throw new Error("PROJECTION_BIND_FAILED");
  const files = await collectCorpusFiles(corpusRoot);
  const maxDocumentBytes = options.maxDocumentBytes ?? 8 * 1024 * 1024;
  const stats = { discovered: files.length, indexed: 0, revised: 0, unchanged: 0, chunks: 0, occurrences: 0, embeddings: 0 };
  const documentReceipts = [];
  if (options.embedder?.profile?.productionEligible) await options.embedder.verifyModelIdentity();

  for (const file of files) {
    if (file.size > maxDocumentBytes) throw new Error(`CORPUS_FILE_TOO_LARGE:${file.absolute}`);
    const bytes = await readFile(file.absolute);
    const text = bytes.toString("utf8");
    if (Buffer.from(text, "utf8").compare(bytes) !== 0) throw new Error(`CORPUS_UTF8_REQUIRED:${file.absolute}`);
    const sourcePath = relative(corpusRoot, file.absolute).split(sep).join("/");
    const contentSha256 = sha256(bytes);
    const existing = options.store.activeRevision(sourcePath);
    if (existing?.content_sha256 === contentSha256) {
      stats.unchanged += 1;
      documentReceipts.push({ sourcePath, state: "UNCHANGED", revisionId: existing.revision_id, contentSha256 });
      continue;
    }
    const revId = revisionId(sourcePath, contentSha256);
    const ast = parseMarkdownStructuralAst(text, { sourcePath, sourceRevisionId: revId, maxBytes: maxDocumentBytes });
    const chunks = chunksFromAst(ast, { maxChars: options.maxChunkChars ?? 2400 });
    let vectors = null;
    if (options.embedder && chunks.length) {
      const texts = chunks.map((chunk) => chunk.text);
      const batchSize = options.embedBatchSize ?? texts.length;
      vectors = await embedInBatches(options.embedder, texts, batchSize);
    }
    chunks.forEach((chunk, index) => {
      chunk.occurrences = findExchangeOccurrences(chunk.text, options.projection, {
        sourceRevisionId: revId,
        sourcePath,
        chunkId: chunk.chunkId,
        baseOffset: chunk.sourceRange.startOffset
      });
      if (vectors) chunk.embedding = { profile: options.embedder.profile, vector: vectors[index] };
    });
    const result = options.store.indexDocument({
      sourcePath,
      revisionId: revId,
      contentSha256,
      mediaType: extname(sourcePath).toLowerCase() === ".txt" ? "text/plain" : "text/markdown",
      sizeBytes: bytes.length,
      parserId: STRUCTURAL_PARSER_ID,
      astNodes: attachParents(ast.root),
      explicitRelations: ast.explicitRelations,
      chunks
    });
    if (result.state === "INDEXED") stats.indexed += 1;
    else if (result.state === "REVISED") stats.revised += 1;
    stats.chunks += chunks.length;
    stats.occurrences += chunks.reduce((sum, chunk) => sum + chunk.occurrences.length, 0);
    if (vectors) stats.embeddings += vectors.length;
    documentReceipts.push({ sourcePath, state: result.state, revisionId: revId, contentSha256, chunks: chunks.length });
  }

  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_INDEX_RUN_RECEIPT",
    runId: stableId("idxrun", startedAtUtc, corpusRoot, projectionSha256, canonicalJson(documentReceipts)),
    startedAtUtc,
    completedAtUtc: nowIsoUtc(),
    corpusRoot,
    projectionSha256,
    sourceRegistrySha256: options.projection.sourceRegistry.sha256,
    parserId: STRUCTURAL_PARSER_ID,
    embeddingProfile: options.embedder?.profile ?? null,
    stats,
    documents: documentReceipts,
    sourceMutationPerformed: false,
    tombstoneReconciliationPerformed: false,
    status: "DERIVED_INDEX_UPDATED_WRITE_FORWARD"
  };
  receipt.receiptSha256 = options.store.recordIndexRun(receipt);
  return receipt;
}
