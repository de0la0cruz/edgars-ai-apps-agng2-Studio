import { fixture, id, list, objectKeys, ref } from "./common.mjs";
import { payloadDigest } from "../canonical.mjs";
import { requireThat } from "../errors.mjs";
function vector(v, dim) {
  requireThat(
    Array.isArray(v) &&
      v.length === dim &&
      v.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 1e6),
    "VECTOR_DIMENSION_OR_VALUE_DRIFT",
  );
  requireThat(
    v.some((n) => n !== 0),
    "ZERO_VECTOR",
  );
  return v;
}
function cosine(a, b) {
  return a.reduce((s, x, i) => s + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
}
export function voyage(f, request) {
  fixture(f, "VOYAGE", [
    "model",
    "dimension",
    "query",
    "documents",
    "relevant_ids",
    "baseline_ids",
    "k",
  ]);
  requireThat(f.model === "synthetic-unit-model", "MODEL_DRIFT");
  requireThat(
    Number.isInteger(f.dimension) && f.dimension > 0 && f.dimension <= 64,
    "DIMENSION_BUDGET",
  );
  const q = vector(f.query, f.dimension),
    docs = list(f.documents),
    ids = new Set();
  for (const d of docs) {
    objectKeys(d, ["id", "vector", "chunk_sha256"]);
    id(d.id);
    vector(d.vector, f.dimension);
    requireThat(!ids.has(d.id) && /^[0-9a-f]{64}$/.test(d.chunk_sha256), "CHUNK_BINDING_INVALID");
    ids.add(d.id);
  }
  requireThat(Number.isInteger(f.k) && f.k >= 1 && f.k <= docs.length, "K_INVALID");
  for (const a of [f.relevant_ids, f.baseline_ids]) {
    list(a);
    requireThat(
      new Set(a).size === a.length && a.every((x) => ids.has(x)),
      "JUDGMENT_SET_MISMATCH",
    );
  }
  requireThat(f.baseline_ids.length >= f.k, "BASELINE_TOO_SHORT");
  const ranked = docs
    .map((d) => ({ id: d.id, score: cosine(q, d.vector) }))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const relevant = new Set(f.relevant_ids),
    recall = (a) => a.slice(0, f.k).filter((x) => relevant.has(x)).length / relevant.size;
  return {
    record: {
      schema: "cerg.voyage-shadow-binding.v1",
      evaluation_id: request.request_id,
      model: f.model,
      endpoint: "https://example.invalid/fixture-only",
      input_type: "query",
      output_dimension: f.dimension,
      output_dtype: "float",
      truncation: false,
      chunking_mode: "synthetic-frozen-chunks",
      chunking_sha256: payloadDigest(docs.map((d) => d.chunk_sha256)),
      evaluation_set_ref: ref("documents", docs),
      query_set_ref: ref("query", q),
      judgments_ref: ref("judgments", f.relevant_ids),
      baseline_ref: ref("baseline", f.baseline_ids),
      provider_response_ref: ref("synthetic-vectors", docs),
      provider_model_identity: "SYNTHETIC_NOT_VOYAGE_PROVIDER",
      provider_weight_digest: null,
      usage: { tokens: null, cost_usd: null, measurement: "UNKNOWN" },
      credential_ref: "NONE_OFFLINE",
      cache_authority: "REBUILDABLE_SHADOW_CACHE_ONLY",
      data_class: "PUBLIC_APPROVED",
      selected_for_runtime: false,
    },
    details: {
      ranked,
      metrics: {
        k: f.k,
        shadow_recall: recall(ranked.map((x) => x.id)),
        baseline_recall: recall(f.baseline_ids),
      },
      latency: null,
      citation_quality: null,
      semantic_quality: null,
      provider_comparison: false,
    },
  };
}
