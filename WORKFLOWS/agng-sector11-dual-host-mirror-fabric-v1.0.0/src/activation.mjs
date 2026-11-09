import { canonicalJson, signCanonical, verifyCanonical } from "./canonical.mjs";
import { PROTOCOL, ROOTS, topologySha256 } from "./contract.mjs";
import { validateTrustRegistry } from "./envelope.mjs";
import { assertExactKeys, assertIsoUtc, assertSafeText } from "./security.mjs";

const RECORD_KEYS = ["schemaVersion", "documentClass", "protocol", "status", "topologySha256", "phase", "issuedAtUtc", "expiresAtUtc", "aenActivationPublicationId", "aenActivationPublicationSha256", "ownerAuthorizationSha256", "permittedKinds", "maximumConcurrentWakePerEndpoint", "modelKeepalivePromptsAllowed", "signatures"];
const UNSIGNED_KEYS = RECORD_KEYS.filter((key) => key !== "signatures");
const PERMITTED_KINDS = ["TASK_PROPOSAL", "RESULT_PROPOSAL", "PEACH_EXACT_BYTES_PROPOSAL", "PEACH_LOCAL_RECEIPT"];

export function validateUnsignedActivation(record, topology, { now = new Date() } = {}) {
  assertExactKeys(record, UNSIGNED_KEYS, [], "unsigned activation record");
  if (record.schemaVersion !== "1.0" || record.documentClass !== "SECTOR11_ACTIVATION_RECORD" || record.protocol !== PROTOCOL || record.status !== "AEN_ADMITTED_ACTIVE" || record.topologySha256 !== topologySha256(topology)) throw new Error("ACTIVATION_RECORD_IDENTITY_INVALID");
  if (!['ROOTS_ONLY', 'ALL_ENDPOINTS'].includes(record.phase)) throw new Error("ACTIVATION_PHASE_INVALID");
  assertIsoUtc(record.issuedAtUtc, "activation.issuedAtUtc");
  assertIsoUtc(record.expiresAtUtc, "activation.expiresAtUtc");
  const lifetime = Date.parse(record.expiresAtUtc) - Date.parse(record.issuedAtUtc);
  if (lifetime < 60_000 || lifetime > 31 * 86_400_000 || Date.parse(record.issuedAtUtc) > now.getTime() + 300_000 || Date.parse(record.expiresAtUtc) <= now.getTime()) throw new Error("ACTIVATION_TIME_WINDOW_INVALID");
  assertSafeText(record.aenActivationPublicationId, "AEN activation publication ID", 256);
  if (!/^[0-9a-f]{64}$/.test(record.aenActivationPublicationSha256) || !/^[0-9a-f]{64}$/.test(record.ownerAuthorizationSha256) || canonicalJson(record.permittedKinds) !== canonicalJson(PERMITTED_KINDS) || record.maximumConcurrentWakePerEndpoint !== 1 || record.modelKeepalivePromptsAllowed !== false) throw new Error("ACTIVATION_POLICY_INVALID");
  return record;
}

export function createUnsignedActivation({ topology, phase, aenActivationPublicationId, aenActivationPublicationSha256, ownerAuthorizationSha256, ttlSeconds = 86_400, now = new Date() }) {
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > 31 * 86_400) throw new Error("ACTIVATION_TTL_INVALID");
  const record = { schemaVersion: "1.0", documentClass: "SECTOR11_ACTIVATION_RECORD", protocol: PROTOCOL, status: "AEN_ADMITTED_ACTIVE", topologySha256: topologySha256(topology), phase, issuedAtUtc: now.toISOString(), expiresAtUtc: new Date(now.getTime() + ttlSeconds * 1000).toISOString(), aenActivationPublicationId, aenActivationPublicationSha256, ownerAuthorizationSha256, permittedKinds: [...PERMITTED_KINDS], maximumConcurrentWakePerEndpoint: 1, modelKeepalivePromptsAllowed: false };
  return validateUnsignedActivation(record, topology, { now });
}

export function signActivation(unsigned, endpointId, key, topology, { now = new Date() } = {}) {
  validateUnsignedActivation(unsigned, topology, { now });
  if (!ROOTS.map((root) => `MINI/${root}`).includes(endpointId) || key.endpointId !== endpointId) throw new Error("ACTIVATION_SIGNER_MUST_BE_MINI_ROOT");
  return { endpointId, keyId: key.keyId, signatureAlgorithm: "Ed25519", signature: signCanonical(unsigned, key.privateKeyPem) };
}

export function validateActivationRecord(record, topology, registry, { now = new Date() } = {}) {
  validateTrustRegistry(registry, topology);
  if (registry.status !== "AEN_ADMITTED") throw new Error("ACTIVATION_REQUIRES_AEN_ADMITTED_TRUST_REGISTRY");
  assertExactKeys(record, RECORD_KEYS, [], "activation record");
  if (!Array.isArray(record.signatures) || record.signatures.length !== 3) throw new Error("ACTIVATION_REQUIRES_THREE_MINI_ROOT_SIGNATURES");
  const { signatures, ...unsigned } = record;
  validateUnsignedActivation(unsigned, topology, { now });
  const seen = new Set();
  for (const item of signatures) {
    assertExactKeys(item, ["endpointId", "keyId", "signatureAlgorithm", "signature"], [], "activation signature");
    if (!ROOTS.map((root) => `MINI/${root}`).includes(item.endpointId) || seen.has(item.endpointId) || item.signatureAlgorithm !== "Ed25519") throw new Error("ACTIVATION_SIGNATURE_ENDPOINT_INVALID");
    const key = registry.keys[item.endpointId];
    if (!key || item.keyId !== key.keyId || !verifyCanonical(unsigned, item.signature, key.publicKeyPem)) throw new Error(`ACTIVATION_SIGNATURE_INVALID:${item.endpointId}`);
    seen.add(item.endpointId);
  }
  return record;
}

export function activationAllowsEndpoint(record, endpoint) {
  const logicalId = endpoint.split("/")[1];
  return record.phase === "ALL_ENDPOINTS" || ROOTS.includes(logicalId);
}
