import { readFile } from "node:fs/promises";
import { canonicalJson, sha256, sha256Json, signCanonical, verifyCanonical } from "./canonical.mjs";
import { AUTO_RISKS, HELD_RISKS, KEY_ID_RE, MAX_CAPSULE_BYTES, MAX_ENVELOPE_BYTES, MESSAGE_ID_RE, PROTOCOL, ROOTS, SHA256_RE, TASK_ID_RE } from "./constants.mjs";
import { assertExactKeys, assertIsoUtc, assertSafeText, parseStrictJson, secretFindings } from "./security.mjs";

const SIGNATURE_KEYS = ["algorithm", "keyId", "publicKeySha256", "value"];

export function validateContextCapsule(capsule) {
  assertExactKeys(capsule, ["schemaVersion", "documentClass", "layer", "createdAtUtc", "producerRoot", "contentType", "content"], ["baseCapsuleSha256", "redactions"], "Context capsule");
  if (capsule.schemaVersion !== "1.0" || capsule.documentClass !== "SECTOR9_CONTEXT_CAPSULE") throw new Error("CAPSULE_IDENTITY_INVALID");
  if (!["L0", "L1", "L2", "L3", "L4"].includes(capsule.layer)) throw new Error("CAPSULE_LAYER_INVALID");
  assertIsoUtc(capsule.createdAtUtc, "capsule.createdAtUtc");
  if (!ROOTS.includes(capsule.producerRoot)) throw new Error("CAPSULE_ROOT_INVALID");
  if (!["application/json", "text/plain"].includes(capsule.contentType)) throw new Error("CAPSULE_CONTENT_TYPE_INVALID");
  if (capsule.baseCapsuleSha256 !== undefined && !SHA256_RE.test(capsule.baseCapsuleSha256)) throw new Error("CAPSULE_BASE_DIGEST_INVALID");
  if (capsule.redactions !== undefined && (!Array.isArray(capsule.redactions) || capsule.redactions.length > 32 || capsule.redactions.some((item) => typeof item !== "string" || item.length > 80))) throw new Error("CAPSULE_REDACTIONS_INVALID");
  const bytes = Buffer.from(canonicalJson(capsule));
  if (bytes.length > MAX_CAPSULE_BYTES) throw new Error("CAPSULE_TOO_LARGE");
  const findings = secretFindings(bytes.toString("utf8"));
  if (findings.length) throw new Error(`CAPSULE_SECRET_LIKE_CONTENT:${findings.join(",")}`);
  return capsule;
}

export function validateTaskEnvelope(envelope, policy, options = {}) {
  assertExactKeys(envelope, ["schemaVersion", "documentClass", "protocol", "messageId", "taskId", "idempotencyKey", "createdAtUtc", "expiresAtUtc", "senderRoot", "recipientRoots", "riskClass", "effectClass", "hopCount", "aen", "task", "contextRefs", "signature"], [], "Task envelope");
  if (envelope.schemaVersion !== "1.0" || envelope.documentClass !== "SECTOR9_TASK_ENVELOPE" || envelope.protocol !== PROTOCOL) throw new Error("TASK_ENVELOPE_IDENTITY_INVALID");
  if (!MESSAGE_ID_RE.test(envelope.messageId) || !TASK_ID_RE.test(envelope.taskId) || !SHA256_RE.test(envelope.idempotencyKey)) throw new Error("TASK_IDENTIFIER_INVALID");
  assertIsoUtc(envelope.createdAtUtc, "task.createdAtUtc");
  assertIsoUtc(envelope.expiresAtUtc, "task.expiresAtUtc");
  const created = Date.parse(envelope.createdAtUtc);
  const expires = Date.parse(envelope.expiresAtUtc);
  if (expires <= created || expires - created > policy.task.maximumTtlSeconds * 1000) throw new Error("TASK_TTL_INVALID");
  const now = options.nowMs ?? Date.now();
  if (created > now + 60_000) throw new Error("TASK_CREATED_IN_FUTURE");
  if (now >= expires) throw new Error("TASK_EXPIRED");
  if (!ROOTS.includes(envelope.senderRoot) || !Array.isArray(envelope.recipientRoots) || envelope.recipientRoots.length < 1 || envelope.recipientRoots.length > 2 || new Set(envelope.recipientRoots).size !== envelope.recipientRoots.length || envelope.recipientRoots.some((root) => !ROOTS.includes(root) || root === envelope.senderRoot)) throw new Error("TASK_ROUTE_INVALID");
  for (const recipient of envelope.recipientRoots) if (!policy.routing.allowedDirectedEdges.includes(`${envelope.senderRoot}>${recipient}`)) throw new Error("TASK_EDGE_NOT_ALLOWED");
  if (!AUTO_RISKS.has(envelope.riskClass) && !HELD_RISKS.has(envelope.riskClass)) throw new Error("TASK_RISK_INVALID");
  if (!["LOCAL_PROVIDER_INVOCATION", "EXTERNAL_EFFECT_REFERENCE"].includes(envelope.effectClass)) throw new Error("TASK_EFFECT_CLASS_INVALID");
  if (envelope.riskClass !== "EXTERNAL" && envelope.effectClass !== "LOCAL_PROVIDER_INVOCATION") throw new Error("PROVIDER_INVOCATION_EFFECT_CLASS_REQUIRED");
  if (envelope.riskClass === "EXTERNAL" && envelope.effectClass !== "EXTERNAL_EFFECT_REFERENCE") throw new Error("EXTERNAL_EFFECT_CLASS_REQUIRED");
  if (envelope.riskClass !== "EXTERNAL" && envelope.effectClass === "EXTERNAL_EFFECT_REFERENCE") throw new Error("EXTERNAL_EFFECT_CLASS_MISMATCH");
  if (!Number.isInteger(envelope.hopCount) || envelope.hopCount < 0 || envelope.hopCount > policy.routing.maxHopCount) throw new Error("TASK_HOP_LIMIT_INVALID");
  validateAenBinding(envelope.aen, envelope.expiresAtUtc, options.aenReadback);
  validateTaskBody(envelope.task);
  const custodyScopes = envelope.aen.custody.map((item) => `${item.resource}:${item.mode}`).sort();
  if (JSON.stringify(custodyScopes) !== JSON.stringify([...envelope.task.scopes].sort())) throw new Error("TASK_SCOPE_NOT_EXACTLY_BOUND_TO_CUSTODY");
  validateContextRefs(envelope.contextRefs);
  const expectedIdempotency = computeIdempotencyKey(envelope);
  if (envelope.idempotencyKey !== expectedIdempotency) throw new Error("TASK_IDEMPOTENCY_BINDING_MISMATCH");
  validateSignatureShape(envelope.signature);
  const bytes = Buffer.byteLength(canonicalJson(envelope));
  if (bytes > Math.min(policy.task.maximumEnvelopeBytes, MAX_ENVELOPE_BYTES)) throw new Error("TASK_ENVELOPE_TOO_LARGE");
  return envelope;
}

function validateAenBinding(aen, envelopeExpiry, aenReadback) {
  assertExactKeys(aen, ["workflowId", "workOrderId", "aenTaskId", "epochId", "epochFence", "ledgerHeadSequence", "aenStatusSha256", "authorityState", "custody"], [], "AEN binding");
  for (const key of ["workflowId", "workOrderId", "aenTaskId", "epochId"]) assertSafeText(aen[key], `aen.${key}`, 128);
  if (!Number.isInteger(aen.epochFence) || aen.epochFence < 1 || !Number.isInteger(aen.ledgerHeadSequence) || aen.ledgerHeadSequence < 0 || !SHA256_RE.test(aen.aenStatusSha256)) throw new Error("AEN_BINDING_NUMERIC_OR_DIGEST_INVALID");
  if (aen.authorityState !== "AEN_TASK_READY_OR_RUNNING_WITH_ACCEPTED_CUSTODY") throw new Error("AEN_AUTHORITY_STATE_INVALID");
  if (!Array.isArray(aen.custody) || aen.custody.length < 1 || aen.custody.length > 32) throw new Error("AEN_CUSTODY_SET_INVALID");
  const tokens = new Set();
  for (const item of aen.custody) {
    assertExactKeys(item, ["tokenId", "tokenSha256", "resource", "mode", "fence", "revision", "expiresAtUtc"], [], "Custody reference");
    assertSafeText(item.tokenId, "custody.tokenId", 128);
    assertSafeText(item.resource, "custody.resource", 1024);
    if (tokens.has(item.tokenId)) throw new Error("DUPLICATE_CUSTODY_TOKEN");
    tokens.add(item.tokenId);
    if (!SHA256_RE.test(item.tokenSha256) || !["READ", "WRITE", "EXECUTE", "CONTROL"].includes(item.mode) || !Number.isInteger(item.fence) || item.fence < 1 || !Number.isInteger(item.revision) || item.revision < 0) throw new Error("CUSTODY_REFERENCE_INVALID");
    assertIsoUtc(item.expiresAtUtc, "custody.expiresAtUtc");
    if (Date.parse(item.expiresAtUtc) < Date.parse(envelopeExpiry)) throw new Error("CUSTODY_EXPIRES_BEFORE_TASK");
  }
  if (aenReadback === undefined || aenReadback === null) throw new Error("AEN_AUTHORITY_STALE");
  validateLiveAenReadback(aen, aenReadback);
}

function validateLiveAenReadback(aen, readback) {
  if (!readback || readback.epochId !== aen.epochId || readback.epochFence !== aen.epochFence || !Array.isArray(readback.acceptedCustody)) throw new Error("AEN_EPOCH_LIVE_READBACK_MISMATCH");
  if (readback.aenTaskId !== undefined && readback.aenTaskId !== aen.aenTaskId) throw new Error("AEN_TASK_LIVE_READBACK_MISMATCH");
  const liveByToken = new Map(readback.acceptedCustody.map((item) => [item.tokenId, item]));
  for (const bound of aen.custody) {
    const live = liveByToken.get(bound.tokenId);
    if (!live || live.state !== "ACCEPTED" || live.fence !== bound.fence || live.resource !== bound.resource || live.mode !== bound.mode || live.revision !== bound.revision || live.expiresAtUtc !== bound.expiresAtUtc) throw new Error("AEN_CUSTODY_LIVE_READBACK_MISMATCH");
  }
}

function validateTaskBody(task) {
  assertExactKeys(task, ["summary", "objectiveSha256", "scopeSha256", "scopes", "dependsOn", "concurrencyKeys", "expectedTerminal", "receiptQuorum"], [], "Task body");
  assertSafeText(task.summary, "task.summary", 160);
  if (!SHA256_RE.test(task.objectiveSha256) || !SHA256_RE.test(task.scopeSha256)) throw new Error("TASK_BODY_DIGEST_INVALID");
  if (!Array.isArray(task.scopes) || task.scopes.length < 1 || task.scopes.length > 32 || new Set(task.scopes).size !== task.scopes.length) throw new Error("TASK_SCOPES_INVALID");
  task.scopes.forEach((scope) => assertSafeText(scope, "task.scope", 1024));
  if (task.scopeSha256 !== sha256Json([...task.scopes].sort())) throw new Error("TASK_SCOPE_DIGEST_MISMATCH");
  for (const [key, max] of [["dependsOn", 64], ["concurrencyKeys", 32]]) {
    if (!Array.isArray(task[key]) || task[key].length > max || new Set(task[key]).size !== task[key].length) throw new Error(`TASK_${key.toUpperCase()}_INVALID`);
    task[key].forEach((item) => assertSafeText(item, `task.${key}`, 256));
  }
  if (!/^[A-Z][A-Z0-9_]{2,127}$/.test(task.expectedTerminal) || ![1, 2].includes(task.receiptQuorum)) throw new Error("TASK_TERMINAL_OR_QUORUM_INVALID");
}

function validateContextRefs(refs) {
  if (!Array.isArray(refs) || refs.length < 2 || refs.length > 32) throw new Error("CONTEXT_REFS_INVALID");
  const digests = new Set();
  for (const ref of refs) {
    assertExactKeys(ref, ["layer", "sha256", "uncompressedBytes", "codec", "required"], [], "Context reference");
    if (!["L0", "L1", "L2", "L3", "L4"].includes(ref.layer) || !SHA256_RE.test(ref.sha256) || !Number.isInteger(ref.uncompressedBytes) || ref.uncompressedBytes < 1 || ref.uncompressedBytes > MAX_CAPSULE_BYTES || ref.codec !== "br" || typeof ref.required !== "boolean" || digests.has(ref.sha256)) throw new Error("CONTEXT_REFERENCE_INVALID");
    digests.add(ref.sha256);
  }
  for (const layer of ["L0", "L1"]) if (!refs.some((ref) => ref.layer === layer && ref.required === true)) throw new Error(`REQUIRED_CONTEXT_LAYER_MISSING:${layer}`);
}

export function computeIdempotencyKey(envelope) {
  return sha256Json({
    senderRoot: envelope.senderRoot,
    recipientRoots: [...envelope.recipientRoots].sort(),
    aenTaskId: envelope.aen.aenTaskId,
    epochId: envelope.aen.epochId,
    epochFence: envelope.aen.epochFence,
    objectiveSha256: envelope.task.objectiveSha256,
    scopeSha256: envelope.task.scopeSha256,
  });
}

export function signTaskEnvelope(unsignedEnvelope, key) {
  if ("signature" in unsignedEnvelope) throw new Error("UNSIGNED_ENVELOPE_MUST_OMIT_SIGNATURE");
  const value = signCanonical(unsignedEnvelope, key.privatePem);
  return { ...unsignedEnvelope, signature: { algorithm: "Ed25519", keyId: key.keyId, publicKeySha256: key.publicKeySha256, value } };
}

export function verifyTaskEnvelopeSignature(envelope, publicPem) {
  const { signature, ...unsigned } = envelope;
  validateSignatureShape(signature);
  if (sha256(publicPem) !== signature.publicKeySha256) throw new Error("TASK_PUBLIC_KEY_DIGEST_MISMATCH");
  if (!verifyCanonical(unsigned, signature.value, publicPem)) throw new Error("TASK_SIGNATURE_INVALID");
  return true;
}

export function validateResultEnvelope(result, nowMs = Date.now()) {
  assertExactKeys(result, ["schemaVersion", "documentClass", "protocol", "taskId", "producerRoot", "createdAtUtc", "terminal", "resultSha256", "artifacts", "aenReceiptRequired", "semanticOutcomeEstablished", "custodyTransferred", "signature"], [], "Result envelope");
  if (result.schemaVersion !== "1.0" || result.documentClass !== "SECTOR9_RESULT_ENVELOPE" || result.protocol !== PROTOCOL || !TASK_ID_RE.test(result.taskId) || !ROOTS.includes(result.producerRoot)) throw new Error("RESULT_IDENTITY_INVALID");
  assertIsoUtc(result.createdAtUtc, "result.createdAtUtc");
  if (Date.parse(result.createdAtUtc) > nowMs + 60_000) throw new Error("RESULT_CREATED_IN_FUTURE");
  if (!/^[A-Z][A-Z0-9_]{2,127}$/.test(result.terminal) || !SHA256_RE.test(result.resultSha256) || !Array.isArray(result.artifacts) || result.artifacts.length > 64 || result.artifacts.some((digest) => !SHA256_RE.test(digest))) throw new Error("RESULT_CONTENT_INVALID");
  if (result.aenReceiptRequired !== true || result.semanticOutcomeEstablished !== false || result.custodyTransferred !== false) throw new Error("RESULT_AUTHORITY_FLAGS_INVALID");
  validateSignatureShape(result.signature);
  return result;
}

export function signResultEnvelope(unsignedResult, key) {
  if ("signature" in unsignedResult) throw new Error("UNSIGNED_RESULT_MUST_OMIT_SIGNATURE");
  const value = signCanonical(unsignedResult, key.privatePem);
  return { ...unsignedResult, signature: { algorithm: "Ed25519", keyId: key.keyId, publicKeySha256: key.publicKeySha256, value } };
}

export function verifyResultEnvelopeSignature(result, publicPem) {
  const { signature, ...unsigned } = result;
  validateSignatureShape(signature);
  if (sha256(publicPem) !== signature.publicKeySha256) throw new Error("RESULT_PUBLIC_KEY_DIGEST_MISMATCH");
  if (!verifyCanonical(unsigned, signature.value, publicPem)) throw new Error("RESULT_SIGNATURE_INVALID");
  return true;
}

export function validateSignatureShape(signature) {
  assertExactKeys(signature, SIGNATURE_KEYS, [], "Signature");
  if (signature.algorithm !== "Ed25519" || !KEY_ID_RE.test(signature.keyId) || !SHA256_RE.test(signature.publicKeySha256) || !/^[A-Za-z0-9_-]{86}$/.test(signature.value)) throw new Error("SIGNATURE_SHAPE_INVALID");
}

export async function readTaskEnvelope(path, policy, options = {}) {
  const text = await readFile(path, "utf8");
  if (Buffer.byteLength(text) > MAX_ENVELOPE_BYTES) throw new Error("TASK_ENVELOPE_TOO_LARGE");
  const parsed = parseStrictJson(text, "Task envelope");
  const aenReadback = options.aenReadback ?? options.loadAenReadback?.({ envelope: parsed });
  if (aenReadback === undefined || aenReadback === null) throw new Error("AEN_AUTHORITY_STALE");
  return validateTaskEnvelope(parsed, policy, { ...options, aenReadback });
}
