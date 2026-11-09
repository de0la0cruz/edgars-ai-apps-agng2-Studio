import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const ROOTS = ["A0", "C0", "CUR0", "G0"];
export const SHA = /^[0-9a-f]{64}$/;
export const PRIORITIES = ["P0_SAFETY_OR_UNKNOWN_RECONCILIATION", "P1_CRITICAL_PATH_TO_PUBLIC_LIVE", "P2_BLOCKING_PREDECESSOR_OR_REPLY", "P3_NORMAL_AUTHORIZED_WORKFLOW", "P4_MAINTENANCE"];
export const MESSAGE_EFFECTS = ["TRANSPORT_ONLY", "READ_ONLY_AUDIT_OR_QUERY", "AUTHORIZED_WORKFLOW_PACKAGE", "RESULT_OR_REPLY_REFERENCE", "LEDGER_ANCHOR_REQUEST"];
export const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bxprv[0-9A-Za-z]+/,
  /"(?:mnemonic|seedPhrase|seed_phrase|privateKey|private_key|priv_key|password|keyPassword|recoveryPhrase|unlockSecret|accessToken|refreshToken)"\s*:\s*"[^"]+"/,
  /\b(?:NETLIFY_AUTH_TOKEN|SUPABASE_SERVICE_ROLE_KEY|DATABASE_PASSWORD|KEYRING_PASSWORD|OPENAI_API_KEY)\s*=/
];

export const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
export const shaFile = (file) => sha256(fs.readFileSync(file));
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
export const stable = (value) => JSON.stringify(canonical(value));
export function fail(message, prefix = "PEACH_WATCHER_FAIL") { throw new Error(`${prefix}: ${message}`); }

class StrictJsonParser {
  constructor(text, label) { this.text = text; this.label = label; this.index = 0; }
  error(message) { throw new Error(`${this.label}: ${message} at byte ${this.index}`); }
  ws() { while (/\s/.test(this.text[this.index] || "")) this.index += 1; }
  parse() { this.ws(); const value = this.value(); this.ws(); if (this.index !== this.text.length) this.error("trailing content"); return value; }
  value() {
    this.ws(); const char = this.text[this.index];
    if (char === "{") return this.object(); if (char === "[") return this.array(); if (char === '"') return this.string();
    for (const [token, value] of [["true", true], ["false", false], ["null", null]]) if (this.text.slice(this.index, this.index + token.length) === token) { this.index += token.length; return value; }
    const match = this.text.slice(this.index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/); if (!match) this.error("invalid value"); this.index += match[0].length; return Number(match[0]);
  }
  string() { const start = this.index++; let escaped = false; while (this.index < this.text.length) { const char = this.text[this.index]; if (!escaped && char === '"') { this.index += 1; return JSON.parse(this.text.slice(start, this.index)); } escaped = !escaped && char === "\\"; if (char.charCodeAt(0) < 32) this.error("control character"); this.index += 1; } this.error("unterminated string"); }
  object() { const result = {}; const keys = new Set(); this.index += 1; this.ws(); if (this.text[this.index] === "}") { this.index += 1; return result; } while (true) { this.ws(); if (this.text[this.index] !== '"') this.error("object key expected"); const key = this.string(); if (keys.has(key)) this.error(`duplicate key ${key}`); keys.add(key); this.ws(); if (this.text[this.index++] !== ":") this.error("colon expected"); result[key] = this.value(); this.ws(); const char = this.text[this.index++]; if (char === "}") return result; if (char !== ",") this.error("comma expected"); } }
  array() { const result = []; this.index += 1; this.ws(); if (this.text[this.index] === "]") { this.index += 1; return result; } while (true) { result.push(this.value()); this.ws(); const char = this.text[this.index++]; if (char === "]") return result; if (char !== ",") this.error("comma expected"); } }
}

export const parseJsonText = (text, label = "JSON") => new StrictJsonParser(text, label).parse();
export const parseJsonFile = (file) => parseJsonText(fs.readFileSync(file, "utf8"), file);
export function regular(file, label = file) { const stat = fs.lstatSync(file, { throwIfNoEntry: false }); if (!stat?.isFile() || stat.isSymbolicLink()) fail(`${label} is missing, not regular, or a symlink`); return stat; }
export function scanNoSecrets(text, label) { for (const pattern of SECRET_PATTERNS) if (pattern.test(text)) fail(`secret-like material in ${label}`); }
export function isSafeRelative(value) { return typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !value.includes("\\") && !value.split("/").includes(".."); }
export function resolveBeneath(root, relative, label) { if (!isSafeRelative(relative)) fail(`${label} is not a safe relative path`); const base = path.resolve(root); const resolved = path.resolve(base, relative); if (resolved !== base && !resolved.startsWith(`${base}${path.sep}`)) fail(`${label} escapes trust root`); return resolved; }
export function requireSha(value, label) { if (!SHA.test(value || "")) fail(`${label} must be 64 lowercase hex`); }
export function requireUtc(value, label) { if (typeof value !== "string" || !value.endsWith("Z") || !Number.isFinite(Date.parse(value))) fail(`${label} must be RFC3339 UTC`); }
export function requireExactKeys(value, keys, label) { if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be object`); const actual = Object.keys(value).sort(); const expected = [...keys].sort(); if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) fail(`${label} fields differ from closed schema: expected ${expected.join(",")}`); }
export function ensureDirectory(directory) { fs.mkdirSync(directory, { recursive: true, mode: 0o700 }); const stat = fs.lstatSync(directory); if (!stat.isDirectory() || stat.isSymbolicLink()) fail(`${directory} is not a real directory`); }
export function atomicWriteJson(file, value, mode = 0o600) { ensureDirectory(path.dirname(file)); const bytes = `${JSON.stringify(value, null, 2)}\n`; const temporary = `${file}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`; fs.writeFileSync(temporary, bytes, { flag: "wx", mode }); fs.renameSync(temporary, file); return sha256(bytes); }
export function createOnceBytes(file, bytes, mode = 0o600) { ensureDirectory(path.dirname(file)); try { fs.writeFileSync(file, bytes, { flag: "wx", mode }); return { created: true, sha256: sha256(bytes) }; } catch (error) { if (error.code !== "EEXIST") throw error; const existing = fs.readFileSync(file); if (!existing.equals(Buffer.from(bytes))) fail(`create-once collision at ${file}`); return { created: false, sha256: sha256(existing) }; } }
export function createOnceJson(file, value, mode = 0o600) { return createOnceBytes(file, `${JSON.stringify(value, null, 2)}\n`, mode); }
export function writeSidecar(file, digest) { const sidecar = `${file}.sha256`; createOnceBytes(sidecar, `${digest}  ${path.basename(file)}\n`); return sidecar; }
export function validateSidecar(file, sidecar) { regular(file); regular(sidecar); const digest = shaFile(file); if (fs.readFileSync(sidecar, "utf8") !== `${digest}  ${path.basename(file)}\n`) fail(`sidecar mismatch for ${file}`); return digest; }

export function validateMessage(message) {
  requireExactKeys(message, ["schemaVersion", "documentClass", "specversion", "id", "source", "type", "subject", "messageId", "senderRoot", "recipientRoot", "senderEpoch", "recipientEpoch", "correlationId", "causationIdOrNull", "semanticIdempotencyKey", "issuedAtUtc", "expiresAtUtc", "priority", "dependencies", "packageReference", "authorityEnvelope", "replyRoute", "bodyEmbedded", "secretMaterialIncluded"], "message");
  const requiredStrings = ["id", "subject", "messageId", "correlationId", "semanticIdempotencyKey", "issuedAtUtc", "expiresAtUtc"];
  if (message?.schemaVersion !== "1.0.0" || message?.documentClass !== "PEACH_REFERENTIAL_INBOX_MESSAGE" || message?.specversion !== "1.0" || message?.type !== "org.agng.peach.workflow.reference.v1") fail("message class/version/type mismatch");
  for (const field of requiredStrings) if (typeof message[field] !== "string" || message[field].length < 1) fail(`message.${field} missing`);
  if (!ROOTS.includes(message.senderRoot) || !ROOTS.includes(message.recipientRoot) || message.source !== `agng-root://${message.senderRoot}` || message.senderRoot === message.recipientRoot) fail("sender/recipient/source invalid");
  requireSha(message.senderEpoch, "message.senderEpoch"); requireSha(message.recipientEpoch, "message.recipientEpoch"); requireSha(message.semanticIdempotencyKey, "message.semanticIdempotencyKey"); requireUtc(message.issuedAtUtc, "message.issuedAtUtc"); requireUtc(message.expiresAtUtc, "message.expiresAtUtc"); if (Date.parse(message.expiresAtUtc) <= Date.parse(message.issuedAtUtc)) fail("message expiry not after issue");
  requireExactKeys(message.priority, ["class", "criticalPathOrdinal", "deadlineUtcOrNull", "estimatedWorkClass"], "message.priority"); if (!PRIORITIES.includes(message.priority?.class) || !Number.isInteger(message.priority?.criticalPathOrdinal) || !["LIGHT", "MEDIUM", "HEAVY"].includes(message.priority?.estimatedWorkClass)) fail("message priority invalid");
  if (message.priority.deadlineUtcOrNull !== null) requireUtc(message.priority.deadlineUtcOrNull, "message.priority.deadlineUtcOrNull");
  if (!Array.isArray(message.dependencies) || message.dependencies.length > 64) fail("message dependencies invalid"); for (const dependency of message.dependencies) { requireExactKeys(dependency, ["receiptSha256", "requiredStatus"], "message dependency"); requireSha(dependency?.receiptSha256, "dependency.receiptSha256"); }
  const ref = message.packageReference; requireExactKeys(ref, ["trustRootId", "packageRelativePath", "manifestRelativePath", "manifestSha256", "entrypointRelativePath", "entrypointSha256", "workflowClass", "requestedTerminal"], "message.packageReference"); if (!isSafeRelative(ref.packageRelativePath) || !isSafeRelative(ref.manifestRelativePath) || !isSafeRelative(ref.entrypointRelativePath)) fail("message package paths invalid"); requireSha(ref.manifestSha256, "packageReference.manifestSha256"); requireSha(ref.entrypointSha256, "packageReference.entrypointSha256");
  const auth = message.authorityEnvelope; requireExactKeys(auth, ["messageEffectClass", "requestedWorkflowEffectClass", "authorityRelativePath", "ownerOrRootAuthoritySha256", "scopeRelativePath", "scopeSha256", "allowedExecutorRoot", "handshakeCustodyRequired", "maximumExternalEffectCount"], "message.authorityEnvelope"); if (!MESSAGE_EFFECTS.includes(auth.messageEffectClass) || !isSafeRelative(auth.authorityRelativePath) || !isSafeRelative(auth.scopeRelativePath) || !ROOTS.includes(auth.allowedExecutorRoot) || auth.handshakeCustodyRequired !== true || !Number.isInteger(auth.maximumExternalEffectCount) || auth.maximumExternalEffectCount < 0) fail("message authority envelope invalid"); requireSha(auth.ownerOrRootAuthoritySha256, "authority.ownerOrRootAuthoritySha256"); requireSha(auth.scopeSha256, "authority.scopeSha256");
  requireExactKeys(message.replyRoute, ["recipientRoot", "correlationId"], "message.replyRoute");
  if (message.replyRoute?.recipientRoot !== message.senderRoot || message.replyRoute?.correlationId !== message.correlationId || message.bodyEmbedded !== false || message.secretMaterialIncluded !== false) fail("message reply/body/secret boundary invalid");
  if (message.semanticIdempotencyKey !== deriveSemanticIdempotencyKey(message)) fail("message semantic idempotency key mismatch");
  scanNoSecrets(JSON.stringify(message), "message"); return message;
}

export function semanticFingerprint(message) { return sha256(Buffer.from(stable({ recipientRoot: message.recipientRoot, semanticIdempotencyKey: message.semanticIdempotencyKey, packageReference: message.packageReference, authorityEnvelope: message.authorityEnvelope, dependencies: message.dependencies, requestedTerminal: message.packageReference.requestedTerminal }))); }
export function deriveSemanticIdempotencyKey(message) { return sha256(Buffer.from(`AGNG_PEACH_SEMANTIC_IDEMPOTENCY_V1\n${stable({ senderRoot: message.senderRoot, recipientRoot: message.recipientRoot, correlationId: message.correlationId, packageReference: message.packageReference, authorityEnvelope: message.authorityEnvelope, dependencies: message.dependencies })}\n`)); }
export function priorityRank(priorityClass) { return PRIORITIES.indexOf(priorityClass); }
export function prioritySortKey(message) { const rank = `${priorityRank(message.priority.class)}`; const deadline = message.priority.deadlineUtcOrNull || "9999-12-31T23:59:59.999Z"; const ordinal = `${message.priority.criticalPathOrdinal}`.padStart(7, "0"); return `${rank}|${deadline}|${ordinal}|${message.issuedAtUtc}|${message.messageId}`; }

export function validateConfig(config, configFile) {
  requireExactKeys(config, ["schemaVersion", "documentClass", "status", "protocolId", "rootId", "rootEpoch", "controlRoot", "paths", "flatInboxIngress", "trustRoots", "peerInboxRoutes", "handshakeCustodyGate", "allowedWorkflowEffectClasses", "polling", "loadBarrier", "executorBridge", "chainAnchorAdapter", "secretMaterialIncluded"], "config");
  if (config?.schemaVersion !== "1.1.0" || config?.documentClass !== "PEACH_WATCHER_ROOT_CONFIG" || !ROOTS.includes(config.rootId) || config.protocolId !== "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1") fail("config class/root/protocol invalid");
  requireSha(config.rootEpoch, "config.rootEpoch"); if (!path.isAbsolute(config.controlRoot)) fail("config.controlRoot must be absolute"); regular(configFile, "config");
  const paths = config.paths || {}; requireExactKeys(paths, ["inboxFlat", "inboxIncoming", "inboxReceipts", "inboxQuarantine", "outboxPending", "outboxDelivered", "stateRoot", "ledgerBacklog"], "config.paths"); for (const field of ["inboxFlat", "inboxIncoming", "inboxReceipts", "inboxQuarantine", "outboxPending", "outboxDelivered", "stateRoot", "ledgerBacklog"]) if (!isSafeRelative(paths[field])) fail(`config.paths.${field} invalid`);
  const flatAbsolute = resolveBeneath(config.controlRoot, paths.inboxFlat, "config.paths.inboxFlat"); const incomingAbsolute = resolveBeneath(config.controlRoot, paths.inboxIncoming, "config.paths.inboxIncoming"); if (path.dirname(incomingAbsolute) !== flatAbsolute || path.basename(incomingAbsolute) !== "incoming") fail("config inboxIncoming must be the incoming/ child of inboxFlat");
  const flat = config.flatInboxIngress || {}; requireExactKeys(flat, ["mode", "baselineRequiredBeforeWatcherStart", "autoPublishNewReferentialMessages", "requireExactSidecar", "retainFlatSource", "maximumEntriesPerDrain", "nonReferentialAutoExecutionAllowed"], "config.flatInboxIngress");
  if (flat.mode !== "BASELINE_EXISTING_THEN_AUTOPUBLISH_NEW_REFERENTIAL_ONLY" || flat.baselineRequiredBeforeWatcherStart !== true || flat.autoPublishNewReferentialMessages !== true || flat.requireExactSidecar !== true || flat.retainFlatSource !== true || flat.nonReferentialAutoExecutionAllowed !== false || !Number.isInteger(flat.maximumEntriesPerDrain) || flat.maximumEntriesPerDrain < 1 || flat.maximumEntriesPerDrain > 1024) fail("config flat inbox ingress law invalid");
  if (!Array.isArray(config.trustRoots) || !config.trustRoots.length) fail("config.trustRoots empty"); const ids = new Set(); for (const item of config.trustRoots) { requireExactKeys(item, ["id", "absolutePath"], "config trust root"); if (!item?.id || !path.isAbsolute(item.absolutePath) || ids.has(item.id)) fail("config trust root invalid/duplicate"); ids.add(item.id); }
  if (!Array.isArray(config.peerInboxRoutes) || !config.peerInboxRoutes.length) fail("config peerInboxRoutes empty"); const peerIds = new Set(); for (const item of config.peerInboxRoutes) { requireExactKeys(item, ["rootId", "incomingAbsolutePath"], "config peer inbox route"); if (!ROOTS.includes(item.rootId) || item.rootId === config.rootId || !path.isAbsolute(item.incomingAbsolutePath) || path.basename(path.normalize(item.incomingAbsolutePath)) !== "incoming" || peerIds.has(item.rootId)) fail("config peer inbox route invalid/duplicate or is not an incoming/ route"); peerIds.add(item.rootId); }
  const gate = config.handshakeCustodyGate || {}; requireExactKeys(gate, ["state", "proofBundlePath", "proofBundleSha256", "currentFenceSha256", "expiresAtUtc"], "config.handshakeCustodyGate"); if (!["CURRENT_VERIFIED_DUAL_END", "DORMANT_NOT_CURRENT"].includes(gate.state) || typeof gate.proofBundlePath !== "string") fail("config handshake gate state/path invalid"); for (const field of ["proofBundleSha256", "currentFenceSha256"]) requireSha(gate[field], `config.handshakeCustodyGate.${field}`); requireUtc(gate.expiresAtUtc, "config.handshakeCustodyGate.expiresAtUtc");
  requireExactKeys(config.polling, ["activeIntervalMs", "maximumIdleIntervalMs", "stabilityWindowMs"], "config.polling"); requireExactKeys(config.loadBarrier, ["enabled", "oneMinuteMaximumForHeavy", "safetyAndTransportExempt"], "config.loadBarrier"); requireExactKeys(config.executorBridge, ["mode", "messageSuppliedCommandAllowed"], "config.executorBridge"); requireExactKeys(config.chainAnchorAdapter, ["state", "typedTransactionRequired", "memoTransferFallbackAllowed"], "config.chainAnchorAdapter");
  if (!Array.isArray(config.allowedWorkflowEffectClasses) || !config.allowedWorkflowEffectClasses.length || new Set(config.allowedWorkflowEffectClasses).size !== config.allowedWorkflowEffectClasses.length) fail("config allowedWorkflowEffectClasses empty/duplicate");
  if (!["ACTIVE_CURRENT", "DORMANT_AWAITING_CURRENT_HANDSHAKE_CUSTODY"].includes(config.status) || (config.status === "ACTIVE_CURRENT") !== (gate.state === "CURRENT_VERIFIED_DUAL_END")) fail("config status and handshake gate state disagree");
  if (![config.polling.activeIntervalMs, config.polling.maximumIdleIntervalMs, config.polling.stabilityWindowMs].every(Number.isInteger) || config.polling.activeIntervalMs < 1000 || config.polling.maximumIdleIntervalMs < config.polling.activeIntervalMs || config.polling.stabilityWindowMs < 100) fail("config polling values invalid");
  if (config.loadBarrier.safetyAndTransportExempt !== true || typeof config.loadBarrier.enabled !== "boolean" || typeof config.loadBarrier.oneMinuteMaximumForHeavy !== "number" || config.loadBarrier.oneMinuteMaximumForHeavy <= 0) fail("config load barrier invalid");
  if (config.executorBridge?.mode !== "ROOT_AGENT_READY_QUEUE" || config.executorBridge?.messageSuppliedCommandAllowed !== false) fail("config executor bridge invalid");
  if (!['PENDING_IMPLEMENTATION', 'AVAILABLE_CURRENT'].includes(config.chainAnchorAdapter.state) || config.chainAnchorAdapter.typedTransactionRequired !== true || config.chainAnchorAdapter.memoTransferFallbackAllowed !== false || config.secretMaterialIncluded !== false) fail("config chain adapter or secret boundary invalid"); return config;
}

export function resolveConfiguredPath(config, value, label) {
  if (typeof value !== "string" || value.length < 1) fail(`${label} missing`);
  return path.isAbsolute(value) ? path.resolve(value) : resolveBeneath(config.controlRoot, value, label);
}

export function validateHandshakeCustodyProofBundle(bundle, config) {
  requireExactKeys(bundle, ["schemaVersion", "documentClass", "rootId", "rootEpoch", "currentFenceSha256", "issuedAtUtc", "expiresAtUtc", "currentPairs", "secretMaterialIncluded"], "handshake/custody proof bundle");
  if (bundle?.schemaVersion !== "1.0.0" || bundle?.documentClass !== "PEACH_ROOT_HANDSHAKE_CUSTODY_PROOF_BUNDLE") fail("handshake/custody proof class invalid");
  if (bundle.rootId !== config.rootId || bundle.rootEpoch !== config.rootEpoch || bundle.currentFenceSha256 !== config.handshakeCustodyGate.currentFenceSha256) fail("handshake/custody proof root, epoch, or fence mismatch");
  requireUtc(bundle.issuedAtUtc, "proof.issuedAtUtc"); requireUtc(bundle.expiresAtUtc, "proof.expiresAtUtc");
  if (Date.parse(bundle.expiresAtUtc) <= Date.parse(bundle.issuedAtUtc)) fail("proof expiry not after issue");
  if (!Array.isArray(bundle.currentPairs) || bundle.currentPairs.length < 1) fail("proof has no current pair");
  const pairIds = new Set();
  for (const pair of bundle.currentPairs) {
    requireExactKeys(pair, ["pairId", "counterpartyRoot", "rootHandshakeSubjectSha256", "rootCustodyAllocationSubjectSha256", "localEndpointReadbackSha256", "counterpartyEndpointReadbackSha256", "endpointEquality", "currentAtProofTime", "handshakeIncludesCustodyAllocation", "independentVerifierRoot", "independentVerifierAttestationPath", "independentVerifierAttestationSha256", "selfVerified"], "handshake/custody proof pair");
    if (typeof pair?.pairId !== "string" || pairIds.has(pair.pairId) || !ROOTS.includes(pair.counterpartyRoot) || pair.counterpartyRoot === config.rootId) fail("proof pair identity invalid/duplicate");
    pairIds.add(pair.pairId);
    for (const field of ["rootHandshakeSubjectSha256", "rootCustodyAllocationSubjectSha256", "localEndpointReadbackSha256", "counterpartyEndpointReadbackSha256", "independentVerifierAttestationSha256"]) requireSha(pair[field], `proof pair ${field}`);
    if (pair.endpointEquality !== true || pair.currentAtProofTime !== true || pair.handshakeIncludesCustodyAllocation !== true || pair.selfVerified !== false) fail("proof pair is not dual-end current custody or is self-verified");
    if (!ROOTS.includes(pair.independentVerifierRoot) || [config.rootId, pair.counterpartyRoot].includes(pair.independentVerifierRoot)) fail("proof independent verifier is a party");
  }
  if (bundle.secretMaterialIncluded !== false) fail("proof bundle secret boundary invalid");
  return bundle;
}

export function validateIndependentPairAttestation(attestation, pair, bundle, config) {
  requireExactKeys(attestation, ["schemaVersion", "documentClass", "verifierRoot", "subjectRoot", "counterpartyRoot", "pairId", "rootEpoch", "currentFenceSha256", "rootHandshakeSubjectSha256", "rootCustodyAllocationSubjectSha256", "localEndpointReadbackSha256", "counterpartyEndpointReadbackSha256", "endpointEquality", "currentAtAttestationTime", "verdict", "selfVerified", "issuedAtUtc", "expiresAtUtc", "secretMaterialIncluded"], "independent pair attestation");
  if (attestation.schemaVersion !== "1.0.0" || attestation.documentClass !== "PEACH_INDEPENDENT_PAIR_CURRENTNESS_ATTESTATION" || attestation.verifierRoot !== pair.independentVerifierRoot || attestation.subjectRoot !== config.rootId || attestation.counterpartyRoot !== pair.counterpartyRoot || attestation.pairId !== pair.pairId || attestation.rootEpoch !== bundle.rootEpoch || attestation.currentFenceSha256 !== bundle.currentFenceSha256) fail("independent attestation identity/epoch/fence mismatch");
  for (const field of ["rootHandshakeSubjectSha256", "rootCustodyAllocationSubjectSha256", "localEndpointReadbackSha256", "counterpartyEndpointReadbackSha256"]) if (attestation[field] !== pair[field]) fail(`independent attestation ${field} mismatch`);
  if (attestation.endpointEquality !== true || attestation.currentAtAttestationTime !== true || attestation.verdict !== "VERIFIED_CURRENT_MATCH" || attestation.selfVerified !== false || attestation.secretMaterialIncluded !== false) fail("independent attestation is not a current non-self verified match");
  requireUtc(attestation.issuedAtUtc, "attestation.issuedAtUtc"); requireUtc(attestation.expiresAtUtc, "attestation.expiresAtUtc"); if (Date.parse(attestation.expiresAtUtc) <= Date.parse(attestation.issuedAtUtc)) fail("attestation expiry not after issue"); return attestation;
}

export function handshakeCustodyGateStatus(config) {
  const gate = config.handshakeCustodyGate;
  if (config.status !== "ACTIVE_CURRENT" || gate.state !== "CURRENT_VERIFIED_DUAL_END") return { current: false, reason: "CONFIG_DORMANT" };
  if (Date.now() >= Date.parse(gate.expiresAtUtc)) return { current: false, reason: "CONFIG_GATE_EXPIRED" };
  try {
    const bundlePath = resolveConfiguredPath(config, gate.proofBundlePath, "handshake proof path");
    regular(bundlePath, "handshake proof bundle");
    if (shaFile(bundlePath) !== gate.proofBundleSha256) return { current: false, reason: "PROOF_BUNDLE_DIGEST_MISMATCH" };
    const bundle = validateHandshakeCustodyProofBundle(parseJsonFile(bundlePath), config);
    if (Date.now() >= Date.parse(bundle.expiresAtUtc) || Date.parse(gate.expiresAtUtc) > Date.parse(bundle.expiresAtUtc)) return { current: false, reason: "PROOF_EXPIRED_OR_CONFIG_OUTLIVES_PROOF" };
    for (const pair of bundle.currentPairs) { const verifierPath = resolveConfiguredPath(config, pair.independentVerifierAttestationPath, `verifier attestation path for ${pair.pairId}`); regular(verifierPath, `verifier attestation for ${pair.pairId}`); if (shaFile(verifierPath) !== pair.independentVerifierAttestationSha256) return { current: false, reason: `ATTESTATION_DIGEST_MISMATCH:${pair.pairId}` }; const attestation = validateIndependentPairAttestation(parseJsonFile(verifierPath), pair, bundle, config); if (Date.now() >= Date.parse(attestation.expiresAtUtc) || Date.parse(gate.expiresAtUtc) > Date.parse(attestation.expiresAtUtc)) return { current: false, reason: `ATTESTATION_EXPIRED_OR_CONFIG_OUTLIVES_ATTESTATION:${pair.pairId}` }; }
    return { current: true, reason: "CURRENT_VERIFIED_DUAL_END", bundlePath, bundle };
  } catch (error) { return { current: false, reason: `PROOF_INVALID:${error.message}` }; }
}

export function validateExecutionResult(result) {
  requireExactKeys(result, ["schemaVersion", "documentClass", "rootId", "messageId", "messageSha256", "semanticIdempotencyKey", "correlationId", "executionId", "status", "resultPath", "resultSha256", "authoritativeReadbackPath", "authoritativeReadbackSha256", "committedExternalEffectCount", "unknownExternalEffectCount", "requestedTerminalReached", "secretMaterialIncluded", "completedAtUtc"], "execution result");
  if (result?.schemaVersion !== "1.0.0" || result?.documentClass !== "PEACH_EXECUTION_RESULT_REFERENCE" || !ROOTS.includes(result.rootId)) fail("execution result class/root invalid");
  for (const field of ["messageId", "correlationId", "executionId", "resultPath", "authoritativeReadbackPath", "completedAtUtc"]) if (typeof result[field] !== "string" || result[field].length < 1) fail(`execution result ${field} missing`);
  for (const field of ["messageSha256", "semanticIdempotencyKey", "resultSha256", "authoritativeReadbackSha256"]) requireSha(result[field], `execution result ${field}`);
  requireUtc(result.completedAtUtc, "execution result completedAtUtc");
  if (!["COMMITTED_TERMINAL", "NOT_COMMITTED", "WAITING_FOR_REPLY", "BLOCKED_EXTERNAL_CONFIRMATION", "UNKNOWN_QUARANTINED"].includes(result.status)) fail("execution result status invalid");
  if (!Number.isInteger(result.committedExternalEffectCount) || result.committedExternalEffectCount < 0 || !Number.isInteger(result.unknownExternalEffectCount) || result.unknownExternalEffectCount < 0 || result.secretMaterialIncluded !== false) fail("execution result counts/secret boundary invalid");
  if (result.status === "COMMITTED_TERMINAL" && (result.requestedTerminalReached !== true || result.unknownExternalEffectCount !== 0)) fail("committed terminal lacks exact terminal or has unknown effect");
  if (result.status !== "COMMITTED_TERMINAL" && result.requestedTerminalReached !== false) fail("nonterminal result claims requested terminal");
  if (result.status === "UNKNOWN_QUARANTINED" && result.unknownExternalEffectCount < 1) fail("unknown result must reserve at least one unknown effect");
  if (result.status !== "UNKNOWN_QUARANTINED" && result.unknownExternalEffectCount !== 0) fail("known result has unknown effect count");
  scanNoSecrets(JSON.stringify(result), "execution result"); return result;
}
