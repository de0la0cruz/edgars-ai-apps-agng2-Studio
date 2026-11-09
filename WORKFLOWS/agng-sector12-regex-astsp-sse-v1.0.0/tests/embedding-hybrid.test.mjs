import assert from "node:assert/strict";
import test from "node:test";
import {
  cosineSimilarity,
  createDeterministicTestEmbedder,
  createOllamaEmbedder,
  float32Bytes,
  vectorFromFloat32Bytes,
} from "../src/embedding.mjs";
import { reciprocalRankFusion } from "../src/hybrid.mjs";

test("deterministic embeddings round-trip through Float32 storage", async () => {
  const embedder = createDeterministicTestEmbedder(32);
  const [left, again, right] = await embedder.embed([
    "archive custody",
    "archive custody",
    "different phrase",
  ]);
  assert.deepEqual(left, again);
  assert.ok(cosineSimilarity(left, again) > 0.9999);
  const restored = vectorFromFloat32Bytes(float32Bytes(left), 32);
  assert.ok(cosineSimilarity(left, restored) > 0.9999);
  assert.notEqual(cosineSimilarity(left, right), 1);
  assert.equal(embedder.profile.productionEligible, false);
});

test("Ollama adapter pins loopback, digest, dimensions, and truncate=false", async () => {
  const digest = "a".repeat(64);
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith("/api/tags"))
      return new Response(JSON.stringify({ models: [{ name: "model:tag", digest }] }), {
        status: 200,
      });
    const body = JSON.parse(init.body);
    assert.equal(body.truncate, false);
    assert.equal(body.dimensions, 32);
    return new Response(
      JSON.stringify({ model: "model:tag", embeddings: [new Array(32).fill(1)] }),
      { status: 200 },
    );
  };
  const embedder = createOllamaEmbedder(
    {
      profileId: "p1",
      endpoint: "http://127.0.0.1:11434",
      model: "model:tag",
      modelDigest: digest,
      dimensions: 32,
    },
    { fetchImpl },
  );
  await embedder.verifyModelIdentity();
  const [vector] = await embedder.embed(["hello"]);
  assert.equal(vector.length, 32);
  assert.equal(calls.length, 2);
  assert.throws(
    () =>
      createOllamaEmbedder({
        profileId: "bad",
        endpoint: "https://remote.example",
        model: "m",
        modelDigest: digest,
        dimensions: 32,
      }),
    /loopback/u,
  );
});

test("reciprocal rank fusion exposes every tier contribution", () => {
  const result = reciprocalRankFusion(
    [
      { name: "EXACT", items: [{ id: "a" }, { id: "b" }] },
      { name: "AST", items: [{ id: "b" }, { id: "c" }] },
      { name: "SEMANTIC", items: [{ id: "c" }, { id: "b" }] },
    ],
    { k: 60, limit: 3 },
  );
  assert.equal(result[0].id, "b");
  assert.equal(result[0].contributions.length, 3);
});
