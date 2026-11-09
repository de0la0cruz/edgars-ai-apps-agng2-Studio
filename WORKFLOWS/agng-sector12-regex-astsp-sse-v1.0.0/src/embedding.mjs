import { sha256 } from "./canonical.mjs";
import { assertLoopbackUrl, assertSafeText, assertSha256 } from "./security.mjs";

export function normalizeVector(values) {
  if (!Array.isArray(values) || values.length === 0 || values.some((value) => typeof value !== "number" || !Number.isFinite(value))) throw new Error("EMBEDDING_VECTOR_INVALID");
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(norm) || norm === 0) throw new Error("EMBEDDING_ZERO_NORM");
  return values.map((value) => value / norm);
}

export function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length || left.length === 0) throw new Error("VECTOR_DIMENSION_MISMATCH");
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }
  if (leftNorm === 0 || rightNorm === 0) throw new Error("VECTOR_ZERO_NORM");
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function float32Bytes(values) {
  const array = new Float32Array(values);
  return Buffer.from(array.buffer, array.byteOffset, array.byteLength);
}

export function vectorFromFloat32Bytes(bytes, dimensions) {
  const buffer = Buffer.from(bytes);
  if (buffer.byteLength !== dimensions * 4) throw new Error("VECTOR_BLOB_DIMENSION_MISMATCH");
  const copy = Uint8Array.from(buffer);
  return [...new Float32Array(copy.buffer)];
}

export function createDeterministicTestEmbedder(dimensions = 32) {
  if (!Number.isInteger(dimensions) || dimensions < 8 || dimensions > 256) throw new Error("TEST_EMBEDDING_DIMENSIONS_INVALID");
  return {
    profile: {
      profileId: `TEST_ONLY_SHA256_${dimensions}`,
      provider: "DETERMINISTIC_TEST_ONLY",
      model: "sha256-feature-hash",
      modelDigest: sha256(`sha256-feature-hash:${dimensions}`),
      dimensions,
      normalization: "L2",
      productionEligible: false
    },
    async embed(inputs) {
      return inputs.map((input) => {
        const vector = new Array(dimensions).fill(0);
        const tokens = String(input).normalize("NFKC").toLocaleLowerCase("und").match(/[\p{L}\p{N}_-]+/gu) ?? [];
        for (const token of tokens) {
          const digest = Buffer.from(sha256(token), "hex");
          for (let index = 0; index < digest.length; index += 2) {
            const slot = digest[index] % dimensions;
            vector[slot] += digest[index + 1] < 128 ? -1 : 1;
          }
        }
        if (tokens.length === 0) vector[0] = 1;
        return normalizeVector(vector);
      });
    }
  };
}

export function createOllamaEmbedder(profile, options = {}) {
  const endpoint = assertLoopbackUrl(profile.endpoint ?? "http://127.0.0.1:11434", "Ollama endpoint");
  const model = assertSafeText(profile.model, "embedding model", 256);
  const modelDigest = assertSha256(profile.modelDigest, "embedding model digest");
  const dimensions = profile.dimensions;
  if (!Number.isInteger(dimensions) || dimensions < 32 || dimensions > 8192) throw new Error("EMBEDDING_PROFILE_DIMENSIONS_INVALID");
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 120000;
  return {
    profile: {
      profileId: profile.profileId,
      provider: "OLLAMA_LOOPBACK",
      endpoint: endpoint.origin,
      model,
      modelDigest,
      dimensions,
      normalization: "L2",
      productionEligible: true
    },
    async verifyModelIdentity() {
      const response = await fetchImpl(new URL("/api/tags", endpoint), { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`OLLAMA_TAGS_FAILED:${response.status}`);
      const payload = await response.json();
      const record = payload.models?.find((item) => item.name === model || item.model === model);
      if (!record) throw new Error(`OLLAMA_MODEL_NOT_FOUND:${model}`);
      if (record.digest !== modelDigest) throw new Error(`OLLAMA_MODEL_DIGEST_MISMATCH:expected=${modelDigest}:observed=${record.digest}`);
      return { model, digest: record.digest, size: record.size, details: record.details };
    },
    async embed(inputs) {
      if (!Array.isArray(inputs) || inputs.length === 0 || inputs.length > 128) throw new Error("EMBEDDING_BATCH_INVALID");
      const response = await fetchImpl(new URL("/api/embed", endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model, input: inputs, truncate: false, dimensions }),
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!response.ok) throw new Error(`OLLAMA_EMBED_FAILED:${response.status}`);
      const payload = await response.json();
      if (payload.model !== model || !Array.isArray(payload.embeddings) || payload.embeddings.length !== inputs.length) throw new Error("OLLAMA_EMBED_RESPONSE_INVALID");
      return payload.embeddings.map((vector) => {
        if (vector.length !== dimensions) throw new Error(`OLLAMA_EMBED_DIMENSION_MISMATCH:expected=${dimensions}:observed=${vector.length}`);
        return normalizeVector(vector);
      });
    }
  };
}
