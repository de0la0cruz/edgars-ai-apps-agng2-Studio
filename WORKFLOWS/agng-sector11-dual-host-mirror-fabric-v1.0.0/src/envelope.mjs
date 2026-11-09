import { brotliCompressSync, brotliDecompressSync, constants as zlibConstants } from "node:zlib";
import { canonicalJson, newMessageId, sha256, signCanonical, verifyCanonical } from "./canonical.mjs";
import { counterpart, parseEndpoint, PROTOCOL, sessionFor, SHA256_RE, topologySha256, validateTopology } from "./contract.mjs";
import { assertExactKeys, assertIsoUtc, assertSafeText } from "./security.mjs";

export const KINDS = Object.freeze([
  "TASK_PROPOSAL",
  "RESULT_PROPOSAL",
  "PEACH_EXACT_BYTES_PROPOSAL",
  "PEACH_LOCAL_RECEIPT",
  "DELIVERY_RECEIPT",
  "STATUS"
]);

const ENVELOPE_KEYS = ["schemaVersion", "documentClass", "protocol", "messageId", "kind", "originEndpoint", "destinationEndpoint", "createdAtUtc", "expiresAtUtc", "sequence", "previousMessageSha256", "topologySha256", "baseCommit", "payload", "authorityAssertions", "signer", "signatureAlgorithm", "signature"];
const AUTHORITY_FALSE = Object.freeze({
  aenAuthorityEstablished: false,
  custodyTransferred: false,
  publicationGranted: false,
  approvalGranted: false,
  semanticOutcomeEstablished: false
});

export function createEnvelope({ topology, originEndpoint, destinationEndpoint, kind, payloadBytes, mediaType = "application/octet-stream", sequence = 1, previousMessageSha256 = "0".repeat(64), baseCommit = null, ttlSeconds = 3600, keyId, publicKeyPem, privateKeyPem, now = new Date() }) {
  validateTopology(topology);
  if (counterpart(originEndpoint) !== destinationEndpoint) throw new Error("ENVELOPE_DESTINATION_MUST_BE_EXACT_COUNTERPART");
  sessionFor(topology, originEndpoint);
  sessionFor(topology, destinationEndpoint);
  if (!KINDS.includes(kind)) throw new Error("ENVELOPE_KIND_INVALID");
  if (!Buffer.isBuffer(payloadBytes)) payloadBytes = Buffer.from(payloadBytes);
  if (payloadBytes.length > 4_194_304) throw new Error("ENVELOPE_PAYLOAD_TOO_LARGE");
  if (!Number.isInteger(sequence) || sequence < 1 || !SHA256_RE.test(previousMessageSha256)) throw new Error("ENVELOPE_SEQUENCE_INVALID");
  if (baseCommit !== null && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(baseCommit)) throw new Error("ENVELOPE_BASE_COMMIT_INVALID");
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > 86_400) throw new Error("ENVELOPE_TTL_INVALID");
  assertSafeText(mediaType, "payload media type", 128);
  const compressed = brotliCompressSync(payloadBytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } });
  if (compressed.length < 1 || compressed.length > 1_048_576) throw new Error("ENVELOPE_COMPRESSED_PAYLOAD_TOO_LARGE");
  const publicKeySha256 = sha256(publicKeyPem);
  const expectedKeyId = `s11-${originEndpoint.replace("/", "-")}-${publicKeySha256.slice(0, 16)}`;
  if (keyId !== expectedKeyId) throw new Error("ENVELOPE_SIGNER_KEY_ID_INVALID");
  const createdAtUtc = now.toISOString();
  const expiresAtUtc = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
  const unsigned = {
    schemaVersion: "1.0",
    documentClass: "SECTOR11_MIRROR_ENVELOPE",
    protocol: PROTOCOL,
    messageId: newMessageId(),
    kind,
    originEndpoint,
    destinationEndpoint,
    createdAtUtc,
    expiresAtUtc,
    sequence,
    previousMessageSha256,
    topologySha256: topologySha256(topology),
    baseCommit,
    payload: {
      mediaType,
      encoding: "br+base64",
      uncompressedBytes: payloadBytes.length,
      compressedBytes: compressed.length,
      sha256: sha256(payloadBytes),
      data: compressed.toString("base64")
    },
    authorityAssertions: { ...AUTHORITY_FALSE },
    signer: { endpointId: originEndpoint, keyId, publicKeySha256 },
    signatureAlgorithm: "Ed25519"
  };
  return { ...unsigned, signature: signCanonical(unsigned, privateKeyPem) };
}

export function validateTrustRegistry(registry, topology, { requireAll = false } = {}) {
  assertExactKeys(registry, ["schemaVersion", "documentClass", "protocol", "status", "topologySha256", "aenAdmissionPublicationId", "aenAdmissionPublicationSha256", "keys"], [], "trust registry");
  if (registry.schemaVersion !== "1.0" || registry.documentClass !== "SECTOR11_TRUST_REGISTRY" || registry.protocol !== PROTOCOL || !["DRAFT_NOT_ACTIVE", "AEN_ADMITTED"].includes(registry.status)) throw new Error("TRUST_REGISTRY_IDENTITY_INVALID");
  if (registry.topologySha256 !== topologySha256(topology)) throw new Error("TRUST_REGISTRY_TOPOLOGY_MISMATCH");
  if (registry.status === "DRAFT_NOT_ACTIVE") {
    if (registry.aenAdmissionPublicationId !== null || registry.aenAdmissionPublicationSha256 !== null) throw new Error("DRAFT_TRUST_REGISTRY_CANNOT_CLAIM_AEN_ADMISSION");
  } else {
    try { assertSafeText(registry.aenAdmissionPublicationId, "trust registry AEN publication ID", 256); } catch { throw new Error("ADMITTED_TRUST_REGISTRY_REQUIRES_AEN_PUBLICATION_PROOF"); }
    if (!SHA256_RE.test(registry.aenAdmissionPublicationSha256)) throw new Error("ADMITTED_TRUST_REGISTRY_REQUIRES_AEN_PUBLICATION_PROOF");
  }
  if (!registry.keys || typeof registry.keys !== "object" || Array.isArray(registry.keys)) throw new Error("TRUST_REGISTRY_KEYS_INVALID");
  const required = [];
  for (const host of ["MINI", "AIR"]) for (const logicalId of (requireAll ? [...topology.requiredRoots, ...topology.children] : topology.requiredRoots)) required.push(`${host}/${logicalId}`);
  for (const endpoint of required) if (!registry.keys[endpoint]) throw new Error(`TRUST_REGISTRY_REQUIRED_KEY_MISSING:${endpoint}`);
  for (const [endpoint, key] of Object.entries(registry.keys)) {
    sessionFor(topology, endpoint);
    assertExactKeys(key, ["keyId", "publicKeySha256", "publicKeyPem"], [], `trust key ${endpoint}`);
    const digest = sha256(key.publicKeyPem);
    if (key.publicKeySha256 !== digest || key.keyId !== `s11-${endpoint.replace("/", "-")}-${digest.slice(0, 16)}`) throw new Error(`TRUST_REGISTRY_KEY_BINDING_INVALID:${endpoint}`);
    if (!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n$/.test(key.publicKeyPem) || Buffer.byteLength(key.publicKeyPem) > 512) throw new Error(`TRUST_REGISTRY_PUBLIC_KEY_INVALID:${endpoint}`);
  }
  return registry;
}

export function verifyEnvelope(envelope, topology, registry, { now = new Date(), allowExpired = false } = {}) {
  validateTopology(topology);
  validateTrustRegistry(registry, topology);
  assertExactKeys(envelope, ENVELOPE_KEYS, [], "mirror envelope");
  if (envelope.schemaVersion !== "1.0" || envelope.documentClass !== "SECTOR11_MIRROR_ENVELOPE" || envelope.protocol !== PROTOCOL || !/^s11msg_[0-9a-f]{32}$/.test(envelope.messageId) || !KINDS.includes(envelope.kind)) throw new Error("ENVELOPE_IDENTITY_INVALID");
  const origin = parseEndpoint(envelope.originEndpoint);
  const destination = parseEndpoint(envelope.destinationEndpoint);
  if (origin.host === destination.host || origin.logicalId !== destination.logicalId || counterpart(envelope.originEndpoint) !== envelope.destinationEndpoint) throw new Error("ENVELOPE_NOT_EXACT_COUNTERPART_ROUTE");
  sessionFor(topology, envelope.originEndpoint);
  sessionFor(topology, envelope.destinationEndpoint);
  assertIsoUtc(envelope.createdAtUtc, "envelope.createdAtUtc");
  assertIsoUtc(envelope.expiresAtUtc, "envelope.expiresAtUtc");
  const ttl = Date.parse(envelope.expiresAtUtc) - Date.parse(envelope.createdAtUtc);
  if (ttl < 1_000 || ttl > 86_400_000 || Date.parse(envelope.createdAtUtc) > now.getTime() + 300_000) throw new Error("ENVELOPE_TIME_WINDOW_INVALID");
  if (!allowExpired && Date.parse(envelope.expiresAtUtc) <= now.getTime()) throw new Error("ENVELOPE_EXPIRED");
  if (!Number.isInteger(envelope.sequence) || envelope.sequence < 1 || !SHA256_RE.test(envelope.previousMessageSha256) || envelope.topologySha256 !== topologySha256(topology)) throw new Error("ENVELOPE_SEQUENCE_OR_TOPOLOGY_INVALID");
  if (envelope.baseCommit !== null && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(envelope.baseCommit)) throw new Error("ENVELOPE_BASE_COMMIT_INVALID");
  assertExactKeys(envelope.payload, ["mediaType", "encoding", "uncompressedBytes", "compressedBytes", "sha256", "data"], [], "envelope payload");
  assertSafeText(envelope.payload.mediaType, "payload media type", 128);
  if (envelope.payload.encoding !== "br+base64" || !Number.isInteger(envelope.payload.uncompressedBytes) || envelope.payload.uncompressedBytes < 0 || envelope.payload.uncompressedBytes > 4_194_304 || !Number.isInteger(envelope.payload.compressedBytes) || envelope.payload.compressedBytes < 1 || envelope.payload.compressedBytes > 1_048_576 || !SHA256_RE.test(envelope.payload.sha256) || typeof envelope.payload.data !== "string") throw new Error("ENVELOPE_PAYLOAD_METADATA_INVALID");
  const compressed = Buffer.from(envelope.payload.data, "base64");
  if (compressed.toString("base64") !== envelope.payload.data || compressed.length !== envelope.payload.compressedBytes) throw new Error("ENVELOPE_PAYLOAD_ENCODING_INVALID");
  let payloadBytes;
  try { payloadBytes = brotliDecompressSync(compressed, { maxOutputLength: 4_194_304 }); } catch { throw new Error("ENVELOPE_PAYLOAD_DECOMPRESSION_FAILED"); }
  if (payloadBytes.length !== envelope.payload.uncompressedBytes || sha256(payloadBytes) !== envelope.payload.sha256) throw new Error("ENVELOPE_PAYLOAD_DIGEST_INVALID");
  if (canonicalJson(envelope.authorityAssertions) !== canonicalJson(AUTHORITY_FALSE)) throw new Error("ENVELOPE_FALSE_AUTHORITY_ASSERTION_REQUIRED");
  assertExactKeys(envelope.signer, ["endpointId", "keyId", "publicKeySha256"], [], "envelope signer");
  if (envelope.signer.endpointId !== envelope.originEndpoint || envelope.signatureAlgorithm !== "Ed25519") throw new Error("ENVELOPE_SIGNER_IDENTITY_INVALID");
  const trusted = registry.keys[envelope.originEndpoint];
  if (!trusted || envelope.signer.keyId !== trusted.keyId || envelope.signer.publicKeySha256 !== trusted.publicKeySha256) throw new Error("ENVELOPE_SIGNER_NOT_TRUSTED");
  const { signature, ...unsigned } = envelope;
  if (!verifyCanonical(unsigned, signature, trusted.publicKeyPem)) throw new Error("ENVELOPE_SIGNATURE_INVALID");
  return { envelope, payloadBytes, envelopeSha256: sha256(canonicalJson(envelope)) };
}

export function deliveryReceiptPayload(accepted) {
  return Buffer.from(canonicalJson({
    schemaVersion: "1.0",
    documentClass: "SECTOR11_DURABLE_DELIVERY_RECEIPT_PAYLOAD",
    state: accepted.duplicate ? "DUPLICATE_EXACT_BYTES_ALREADY_DURABLE" : "DURABLY_STORED",
    receivedMessageId: accepted.envelope.messageId,
    receivedEnvelopeSha256: accepted.envelopeSha256,
    receivedPayloadSha256: accepted.envelope.payload.sha256,
    receiptEstablishesSemanticOutcome: false,
    receiptEstablishesAenAuthority: false
  }));
}

export function decodeJsonPayload(verified, label = "envelope JSON payload") {
  const text = verified.payloadBytes.toString("utf8");
  if (!verified.payloadBytes.equals(Buffer.from(text, "utf8"))) throw new Error(`${label} is not UTF-8.`);
  return JSON.parse(text);
}
