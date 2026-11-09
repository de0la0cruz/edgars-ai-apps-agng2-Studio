import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { writeSynthesisCandidate } from "../src/candidate.mjs";
import { createDeterministicTestEmbedder } from "../src/embedding.mjs";
import { embedInBatches, indexCorpus } from "../src/indexer.mjs";
import { hybridQuery } from "../src/query.mjs";
import { Sector12Store } from "../src/store.mjs";

async function projection() {
  return JSON.parse(
    await readFile(
      new URL("../knowledge/regular-exchange/base-projection.v1.json", import.meta.url),
      "utf8",
    ),
  );
}

test("indexer batches embedding requests at the provider limit", async () => {
  const calls = [];
  const embedder = {
    async embed(inputs) {
      calls.push(inputs.length);
      if (inputs.length > 2) throw new Error("PROVIDER_BATCH_LIMIT");
      return inputs.map((input) => input.length);
    },
  };
  assert.deepEqual(
    await embedInBatches(embedder, ["a", "bb", "ccc", "dddd", "eeeee"], 2),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(calls, [2, 2, 1]);
});

test("real three-tier index and query are incremental, cited, and source-safe", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector12-test-"));
  const corpus = resolve(root, "corpus");
  const runtime = resolve(root, "runtime");
  const output = resolve(root, "output");
  await mkdir(corpus);
  await mkdir(runtime);
  await writeFile(
    resolve(corpus, "one.md"),
    "# Archive\n\nPREMISE: AG:NG keeps an archive trace.\n\nThe factual register constrains projection.\n",
  );
  await writeFile(
    resolve(corpus, "two.md"),
    "# Counterpoint\n\nOBJECTION: An archive is not total presence.\n\nREMAINDER: structural incompletion remains.\n",
  );
  const beforeOne = await readFile(resolve(corpus, "one.md"));
  const store = new Sector12Store(resolve(runtime, "registry.sqlite3"));
  const exchange = await projection();
  const embedder = createDeterministicTestEmbedder(32);
  try {
    const first = await indexCorpus({
      store,
      projection: exchange,
      corpusRoot: corpus,
      embedder,
      maxChunkChars: 300,
    });
    assert.equal(first.stats.indexed, 2);
    assert.ok(first.stats.occurrences >= 4);
    assert.equal(first.sourceMutationPerformed, false);
    const second = await indexCorpus({
      store,
      projection: exchange,
      corpusRoot: corpus,
      embedder,
      maxChunkChars: 300,
    });
    assert.equal(second.stats.unchanged, 2);
    assert.equal(second.stats.embeddings, 0);
    const receipt = await hybridQuery({
      store,
      projection: exchange,
      query: "AG:NG archive and structural incompletion",
      embedder,
      limit: 6,
    });
    assert.ok(receipt.results.length >= 2);
    assert.ok(receipt.tierCounts.regularExchangeExact > 0);
    assert.ok(receipt.tierCounts.astspStructural > 0);
    assert.ok(receipt.tierCounts.sseSemantic > 0);
    assert.ok(
      receipt.results.every(
        (result) => result.citation.sourcePath && result.semanticClaims.provesTruth === false,
      ),
    );
    const candidate = await writeSynthesisCandidate({
      store,
      queryId: receipt.queryId,
      content: "The archive can be treated as a constrained trace rather than total presence.",
      corpusRoot: corpus,
      outputRoot: output,
      outputPath: resolve(output, "spark.json"),
      evidenceChunkIds: receipt.results.slice(0, 2).map((result) => result.chunkId),
    });
    assert.equal(candidate.status, "PROPOSED_NOT_CANONICAL_NOT_APPROVED");
    assert.equal(candidate.boundaries.sourceCorpusMutated, false);
    assert.deepEqual(await readFile(resolve(corpus, "one.md")), beforeOne);
    assert.equal(store.verifyIntegrity().state, "RUNTIME_VERIFIED");
  } finally {
    store.close();
  }
});

test("candidate writer refuses any output tree overlapping the source corpus", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector12-overlap-"));
  const store = new Sector12Store(resolve(root, "db.sqlite3"));
  try {
    await assert.rejects(
      () =>
        writeSynthesisCandidate({
          store,
          queryId: "missing",
          content: "x",
          corpusRoot: root,
          outputRoot: resolve(root, "out"),
          outputPath: resolve(root, "out", "x.json"),
        }),
      /QUERY_RECEIPT|DISJOINT/u,
    );
  } finally {
    store.close();
  }
});
