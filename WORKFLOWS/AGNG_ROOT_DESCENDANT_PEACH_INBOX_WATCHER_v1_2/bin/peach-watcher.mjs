#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  atomicWriteJson, createOnceJson, ensureDirectory, fail, parseJsonFile, priorityRank,
  prioritySortKey, regular, requireSha, resolveBeneath, scanNoSecrets, semanticFingerprint,
  sha256, shaFile, validateConfig, validateMessage, validateSidecar, writeSidecar,
  accountableRootsConnected, handshakeCustodyGateStatus, validatePeerRoute
} from "./common.mjs";
import { bridgeFlatInboxOnce } from "./flat-inbox-ingress.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const configFile = argument("--config"); const once = process.argv.includes("--once"); const daemon = process.argv.includes("--daemon");
if (!configFile || (once === daemon)) { process.stderr.write("usage: peach-watcher.mjs --config <json> (--once|--daemon)\n"); process.exit(2); }
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const nowUtc = () => new Date().toISOString();

const config = validateConfig(parseJsonFile(path.resolve(configFile)), path.resolve(configFile));
const dirs = Object.fromEntries(Object.entries(config.paths).map(([key, relative]) => [key, resolveBeneath(config.controlRoot, relative, `config.paths.${key}`)]));
for (const directory of Object.values(dirs)) ensureDirectory(directory);
for (const child of ["ready", "claimed", "completed", "held", "admitted-receipts", "local-events"]) ensureDirectory(path.join(dirs.stateRoot, child));
const cursorFile = path.join(dirs.stateRoot, "cursor.json"); const heartbeatFile = path.join(dirs.stateRoot, "heartbeat.json"); const lockDirectory = path.join(dirs.stateRoot, ".watcher.lock");
const instanceId = `${config.endpointId}-${process.pid}-${crypto.randomBytes(8).toString("hex")}`;
try { fs.mkdirSync(lockDirectory, { mode: 0o700 }); fs.writeFileSync(path.join(lockDirectory, "owner.json"), `${JSON.stringify({ instanceId, pid: process.pid, startedAtUtc: nowUtc() }, null, 2)}\n`, { flag: "wx", mode: 0o600 }); } catch (error) { process.stderr.write(`PEACH_WATCHER_LOCKED: ${error.message}\n`); process.exit(3); }
const releaseLock = () => { try { fs.unlinkSync(path.join(lockDirectory, "owner.json")); fs.rmdirSync(lockDirectory); } catch {} };
process.once("exit", releaseLock); process.once("SIGINT", () => { releaseLock(); process.exit(130); }); process.once("SIGTERM", () => { releaseLock(); process.exit(143); });

function newCursor() { return { schemaVersion: "1.0.0", documentClass: "PEACH_INBOX_CURSOR", endpointId: config.endpointId, revision: 0, processed: [], semanticKeys: [], lastLedgerEntrySha256OrNull: null, updatedAtUtc: nowUtc() }; }
let cursor = fs.existsSync(cursorFile) ? parseJsonFile(cursorFile) : newCursor();
if (!fs.existsSync(cursorFile)) atomicWriteJson(cursorFile, cursor);
if (cursor.endpointId !== config.endpointId || !Number.isInteger(cursor.revision) || !Array.isArray(cursor.processed) || !Array.isArray(cursor.semanticKeys)) fail("cursor invalid");

function handshakeGateCurrent() { return handshakeCustodyGateStatus(config).current; }
function handshakeGateCurrentWith(counterpartyAccountableRoot) { const status = handshakeCustodyGateStatus(config); return status.current && accountableRootsConnected(status.bundle, config.accountableRootId, counterpartyAccountableRoot); }

function trustRoot(id) { const entry = config.trustRoots.find((item) => item.id === id); if (!entry) fail(`unknown trust root ${id}`); return fs.realpathSync(entry.absolutePath); }
function verifiedSubject(message) {
  const ref = message.packageReference; const root = trustRoot(ref.trustRootId); const packagePath = resolveBeneath(root, ref.packageRelativePath, "packageRelativePath"); const packageReal = fs.realpathSync(packagePath);
  if (packageReal !== root && !packageReal.startsWith(`${root}${path.sep}`)) fail("package real path escapes trust root"); const packageStat = fs.lstatSync(packageReal); if (!packageStat.isDirectory() || packageStat.isSymbolicLink()) fail("package path is not a real directory");
  const manifestPath = resolveBeneath(packageReal, ref.manifestRelativePath, "manifestRelativePath"); const entrypointPath = resolveBeneath(packageReal, ref.entrypointRelativePath, "entrypointRelativePath"); const authorityPath = resolveBeneath(packageReal, message.authorityEnvelope.authorityRelativePath, "authorityRelativePath"); const scopePath = resolveBeneath(packageReal, message.authorityEnvelope.scopeRelativePath, "scopeRelativePath");
  for (const [file, expected, label] of [[manifestPath, ref.manifestSha256, "manifest"], [entrypointPath, ref.entrypointSha256, "entrypoint"], [authorityPath, message.authorityEnvelope.ownerOrRootAuthoritySha256, "authority"], [scopePath, message.authorityEnvelope.scopeSha256, "scope"]]) { regular(file, label); const real = fs.realpathSync(file); if (!real.startsWith(`${packageReal}${path.sep}`) || shaFile(real) !== expected) fail(`${label} path/digest mismatch`); scanNoSecrets(fs.readFileSync(real, "utf8"), label); }
  return { packagePath: packageReal, manifestPath, entrypointPath, authorityPath, scopePath };
}

function dependenciesReady(message) { return message.dependencies.every((dependency) => fs.existsSync(path.join(dirs.stateRoot, "admitted-receipts", `${dependency.receiptSha256}.json`))); }
function effectAdmitted(message) {
  const auth = message.authorityEnvelope;
  if (auth.allowedExecutorEndpoint !== config.endpointId) return false;
  if (["TRANSPORT_ONLY", "READ_ONLY_AUDIT_OR_QUERY", "RESULT_OR_REPLY_REFERENCE"].includes(auth.messageEffectClass)) return true;
  if (auth.messageEffectClass === "LEDGER_ANCHOR_REQUEST") return config.chainAnchorAdapter.state === "AVAILABLE_CURRENT";
  return auth.messageEffectClass === "AUTHORIZED_WORKFLOW_PACKAGE" && config.allowedWorkflowEffectClasses.includes(auth.requestedWorkflowEffectClass);
}
function heavyDeferred(message) { return config.loadBarrier?.enabled === true && message.priority.estimatedWorkClass === "HEAVY" && priorityRank(message.priority.class) > 0 && os.loadavg()[0] >= config.loadBarrier.oneMinuteMaximumForHeavy; }

function resolveReceiptPath(messageId, digest) { return path.join(dirs.inboxReceipts, `${messageId}.${digest.slice(0, 12)}.receipt.json`); }
function writeDisposition(message, messageDigest, disposition, subjectVerified, gateCurrent, authorityClassification, readyDigest = null, priorReceiptDigest = null) {
  const receipt = { schemaVersion: "1.0.0", documentClass: "PEACH_RECEIVER_DISPOSITION", receiverEndpoint: config.endpointId, messageId: message.messageId, messageSha256: messageDigest, semanticIdempotencyKey: message.semanticIdempotencyKey, disposition, exactBytesVerified: true, recipientEpochMatched: message.recipientEpoch === config.endpointEpoch, subjectPackageVerified: subjectVerified, handshakeCustodyGateCurrent: gateCurrent, authorityClassification, readyItemSha256OrNull: readyDigest, priorReceiptSha256OrNull: priorReceiptDigest, transportEffectCount: 0, semanticOutcomeEstablished: false, secretMaterialIncluded: false, emittedAtUtc: nowUtc() };
  const receiptPath = resolveReceiptPath(message.messageId, messageDigest); const receiptWrite = createOnceJson(receiptPath, receipt); writeSidecar(receiptPath, receiptWrite.sha256);
  const outboxReceipt = path.join(dirs.outboxPending, path.basename(receiptPath)); createOnceJson(outboxReceipt, receipt); writeSidecar(outboxReceipt, receiptWrite.sha256); return { receipt, receiptPath, receiptSha256: receiptWrite.sha256 };
}
function writeHold(messageDigest, messageId, reason) { const file = path.join(dirs.stateRoot, "held", `${messageDigest}.json`); atomicWriteJson(file, { schemaVersion: "1.0.0", documentClass: "PEACH_HELD_ITEM", endpointId: config.endpointId, messageId, messageSha256: messageDigest, reason, lastCheckedAtUtc: nowUtc(), retryAutomatically: true }); }
function resolveHeld(messageDigest) { const source = path.join(dirs.stateRoot, "held", `${messageDigest}.json`); if (fs.existsSync(source)) { const destination = path.join(dirs.stateRoot, "completed", `held-resolved.${messageDigest}.json`); try { fs.renameSync(source, destination); } catch {} } }
function writeQuarantineRaw(messageDigest, filename, reason) { const file = path.join(dirs.inboxQuarantine, `${messageDigest}.${path.basename(filename)}.quarantine.json`); const record = { schemaVersion: "1.0.0", documentClass: "PEACH_QUARANTINE_RECORD", endpointId: config.endpointId, messageSha256: messageDigest, sourceFilename: path.basename(filename), reason, semanticEffectCount: 0, secretMaterialIncluded: false, quarantinedAtUtc: nowUtc() }; const written = createOnceJson(file, record); writeSidecar(file, written.sha256); return written.sha256; }

function appendLedger(message, messageDigest, receiptDigest, manifestDigest, eventClass) {
  const sequence = cursor.revision + 1; const entry = { schemaVersion: "1.0.0", documentClass: "PEACH_LEDGER_BACKLOG_ENTRY", endpointId: config.endpointId, sequence, previousEntrySha256OrNull: cursor.lastLedgerEntrySha256OrNull, eventClass, messageSha256: messageDigest, subjectManifestSha256OrNull: manifestDigest, receiptSha256: receiptDigest, semanticEffectCount: 0, externalEffectCount: 0, anchorState: "PENDING_CHAIN_ANCHOR", chainAnchorIdempotencyKey: sha256(Buffer.from(`AGNG_PEACH_CHAIN_ANCHOR_V1\n${config.endpointId}\n${sequence}\n${messageDigest}\n${receiptDigest}\n`)), secretMaterialIncluded: false, recordedAtUtc: nowUtc() };
  const file = path.join(dirs.ledgerBacklog, `${String(sequence).padStart(12, "0")}.${receiptDigest.slice(0, 12)}.json`); const written = createOnceJson(file, entry); writeSidecar(file, written.sha256); return written.sha256;
}
function advanceCursor(message, messageDigest, fingerprint, disposition, receiptDigest, ledgerDigest) {
  cursor = { ...cursor, revision: cursor.revision + 1, processed: [...cursor.processed, { messageSha256: messageDigest, semanticIdempotencyKey: message.semanticIdempotencyKey, disposition, receiptSha256: receiptDigest }], semanticKeys: cursor.semanticKeys.some((item) => item.semanticIdempotencyKey === message.semanticIdempotencyKey) ? cursor.semanticKeys : [...cursor.semanticKeys, { semanticIdempotencyKey: message.semanticIdempotencyKey, semanticFingerprintSha256: fingerprint, firstMessageSha256: messageDigest, receiptSha256: receiptDigest }], lastLedgerEntrySha256OrNull: ledgerDigest, updatedAtUtc: nowUtc() };
  atomicWriteJson(cursorFile, cursor);
}
function processLocalEvents(report) {
  const directory = path.join(dirs.stateRoot, "local-events"); const events = fs.readdirSync(directory).filter((name) => name.endsWith(".json")).sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  for (const name of events) {
    const file = path.join(directory, name); const event = parseJsonFile(file); if (event.documentClass !== "PEACH_LOCAL_EXECUTION_EVENT" || event.endpointId !== config.endpointId) fail(`invalid local event ${name}`); for (const field of ["messageSha256", "receiptSha256"]) requireSha(event[field], `localEvent.${field}`); if (event.subjectManifestSha256OrNull !== null) requireSha(event.subjectManifestSha256OrNull, "localEvent.subjectManifestSha256OrNull"); if (!Number.isInteger(event.semanticEffectCount) || event.semanticEffectCount < 0 || !Number.isInteger(event.externalEffectCount) || event.externalEffectCount < 0 || event.secretMaterialIncluded !== false) fail(`invalid local event counts ${name}`);
    const sequence = cursor.revision + 1; const entry = { schemaVersion: "1.0.0", documentClass: "PEACH_LEDGER_BACKLOG_ENTRY", endpointId: config.endpointId, sequence, previousEntrySha256OrNull: cursor.lastLedgerEntrySha256OrNull, eventClass: event.eventClass, messageSha256: event.messageSha256, subjectManifestSha256OrNull: event.subjectManifestSha256OrNull, receiptSha256: event.receiptSha256, semanticEffectCount: event.semanticEffectCount, externalEffectCount: event.externalEffectCount, anchorState: "PENDING_CHAIN_ANCHOR", chainAnchorIdempotencyKey: sha256(Buffer.from(`AGNG_PEACH_CHAIN_ANCHOR_V1\n${config.endpointId}\n${sequence}\n${event.messageSha256}\n${event.receiptSha256}\n`)), secretMaterialIncluded: false, recordedAtUtc: nowUtc() };
    const ledgerFile = path.join(dirs.ledgerBacklog, `${String(sequence).padStart(12, "0")}.${event.receiptSha256.slice(0, 12)}.json`); const written = createOnceJson(ledgerFile, entry); writeSidecar(ledgerFile, written.sha256); cursor = { ...cursor, revision: cursor.revision + 1, lastLedgerEntrySha256OrNull: written.sha256, updatedAtUtc: nowUtc() }; atomicWriteJson(cursorFile, cursor); fs.renameSync(file, path.join(dirs.stateRoot, "completed", `local-event.${name}`)); report.localExecutionEventsRecorded += 1;
  }
}
function readyItem(message, messageDigest, subject) {
  const item = { schemaVersion: "1.0.0", documentClass: "PEACH_READY_WORK_ITEM", status: "READY_UNCLAIMED", endpointId: config.endpointId, messageId: message.messageId, messageSha256: messageDigest, semanticIdempotencyKey: message.semanticIdempotencyKey, correlationId: message.correlationId, priorityRank: priorityRank(message.priority.class), sortKey: prioritySortKey(message), resolvedPackagePath: subject.packagePath, resolvedManifestPath: subject.manifestPath, manifestSha256: message.packageReference.manifestSha256, resolvedEntrypointPath: subject.entrypointPath, entrypointSha256: message.packageReference.entrypointSha256, resolvedAuthorityPath: subject.authorityPath, resolvedScopePath: subject.scopePath, workflowClass: message.packageReference.workflowClass, requestedTerminal: message.packageReference.requestedTerminal, requestedWorkflowEffectClass: message.authorityEnvelope.requestedWorkflowEffectClass, authoritySha256: message.authorityEnvelope.ownerOrRootAuthoritySha256, scopeSha256: message.authorityEnvelope.scopeSha256, maximumExternalEffectCount: message.authorityEnvelope.maximumExternalEffectCount, createdAtUtc: nowUtc() };
  const file = path.join(dirs.stateRoot, "ready", `${messageDigest}.json`); const written = createOnceJson(file, item); writeSidecar(file, written.sha256); return { item, file, sha256: written.sha256 };
}

async function stableMessage(base) {
  const messageFile = path.join(dirs.inboxIncoming, `${base}.json`); const sidecarFile = `${messageFile}.sha256`; const readyFile = path.join(dirs.inboxIncoming, `${base}.ready`);
  for (const file of [messageFile, sidecarFile, readyFile]) regular(file);
  const newest = Math.max(...[messageFile, sidecarFile, readyFile].map((file) => fs.statSync(file).mtimeMs)); if (Date.now() - newest < config.polling.stabilityWindowMs) return null;
  const digest1 = validateSidecar(messageFile, sidecarFile); if (fs.readFileSync(readyFile, "utf8") !== `${digest1}  ${path.basename(messageFile)}\n`) fail("ready marker mismatch"); const stat1 = fs.statSync(messageFile); await sleep(Math.min(250, config.polling.stabilityWindowMs)); const stat2 = fs.statSync(messageFile); const digest2 = shaFile(messageFile); if (stat1.size !== stat2.size || stat1.mtimeMs !== stat2.mtimeMs || digest1 !== digest2) fail("message changed during stability observation"); return { messageFile, digest: digest2 };
}

async function processBase(base, report) {
  const rawTerminal = path.join(dirs.stateRoot, "completed", `raw-quarantine.${sha256(Buffer.from(base))}.json`); if (fs.existsSync(rawTerminal)) { report.alreadyProcessed += 1; return; }
  let observed; try { observed = await stableMessage(base); if (!observed) { report.notYetStable += 1; return; } } catch (error) { const candidate = path.join(dirs.inboxIncoming, `${base}.json`); const digest = fs.existsSync(candidate) ? shaFile(candidate) : sha256(Buffer.from(base)); writeQuarantineRaw(digest, candidate, error.message); createOnceJson(rawTerminal, { schemaVersion: "1.0.0", documentClass: "PEACH_RAW_QUARANTINE_TERMINAL", endpointId: config.endpointId, baseName: base, observedSha256: digest, reason: error.message, semanticEffectCount: 0, quarantinedAtUtc: nowUtc() }); report.quarantined += 1; return; }
  if (cursor.processed.some((item) => item.messageSha256 === observed.digest)) { report.alreadyProcessed += 1; return; }
  let message; try { const text = fs.readFileSync(observed.messageFile, "utf8"); scanNoSecrets(text, observed.messageFile); message = validateMessage(parseJsonFile(observed.messageFile)); } catch (error) { writeQuarantineRaw(observed.digest, observed.messageFile, error.message); createOnceJson(rawTerminal, { schemaVersion: "1.0.0", documentClass: "PEACH_RAW_QUARANTINE_TERMINAL", endpointId: config.endpointId, baseName: base, observedSha256: observed.digest, reason: error.message, semanticEffectCount: 0, quarantinedAtUtc: nowUtc() }); report.quarantined += 1; return; }
  const fingerprint = semanticFingerprint(message); const priorSemantic = cursor.semanticKeys.find((item) => item.semanticIdempotencyKey === message.semanticIdempotencyKey);
  if (priorSemantic && priorSemantic.semanticFingerprintSha256 !== fingerprint) { const receipt = writeDisposition(message, observed.digest, "QUARANTINED", false, handshakeGateCurrent(), "IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_SEMANTICS", null, priorSemantic.receiptSha256); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "QUARANTINED_IDEMPOTENCY_CONFLICT"); advanceCursor(message, observed.digest, fingerprint, "QUARANTINED", receipt.receiptSha256, ledger); writeQuarantineRaw(observed.digest, observed.messageFile, "idempotency key conflict"); report.quarantined += 1; return; }
  if (priorSemantic) { const receipt = writeDisposition(message, observed.digest, "DUPLICATE_IDENTICAL_NO_REEXECUTION", true, handshakeGateCurrent(), "IDENTICAL_SEMANTIC_REDELIVERY", null, priorSemantic.receiptSha256); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "DUPLICATE_IDENTICAL_NO_REEXECUTION"); advanceCursor(message, observed.digest, fingerprint, "DUPLICATE_IDENTICAL_NO_REEXECUTION", receipt.receiptSha256, ledger); report.duplicates += 1; return; }
  if (message.recipientEndpoint !== config.endpointId || message.recipientEndpointClass !== config.endpointClass || message.recipientAccountableRoot !== config.accountableRootId || message.recipientEpoch !== config.endpointEpoch || Date.now() >= Date.parse(message.expiresAtUtc)) { const receipt = writeDisposition(message, observed.digest, "QUARANTINED", false, handshakeGateCurrent(), "RECIPIENT_ENDPOINT_METADATA_OR_EXPIRY_MISMATCH"); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "QUARANTINED_RECIPIENT_ENDPOINT_OR_EXPIRY"); advanceCursor(message, observed.digest, fingerprint, "QUARANTINED", receipt.receiptSha256, ledger); writeQuarantineRaw(observed.digest, observed.messageFile, "recipient endpoint metadata, epoch, or expiry mismatch"); report.quarantined += 1; return; }
  let senderRoute; try { senderRoute = validatePeerRoute(config, config.peerInboxRoutes.find((route) => route.endpointId === message.senderEndpoint), message.senderEndpoint).route; if (message.senderEndpointClass !== senderRoute.endpointClass || message.senderAccountableRoot !== senderRoute.accountableRootId || message.senderEpoch !== senderRoute.endpointEpoch) fail("sender endpoint metadata differs from configured route"); } catch (error) { const receipt = writeDisposition(message, observed.digest, "QUARANTINED", false, handshakeGateCurrent(), `SENDER_ROUTE_OR_DELEGATION_INVALID:${error.message}`); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "QUARANTINED_SENDER_ROUTE"); advanceCursor(message, observed.digest, fingerprint, "QUARANTINED", receipt.receiptSha256, ledger); writeQuarantineRaw(observed.digest, observed.messageFile, error.message); report.quarantined += 1; return; }
  const gateCurrent = handshakeGateCurrentWith(message.senderAccountableRoot); if (!gateCurrent) { writeHold(observed.digest, message.messageId, "DORMANT_AWAITING_CURRENT_ACCOUNTABLE_ROOT_HANDSHAKE_CUSTODY"); report.held += 1; return; }
  let subject; try { subject = verifiedSubject(message); } catch (error) { const receipt = writeDisposition(message, observed.digest, "QUARANTINED", false, gateCurrent, `SUBJECT_VERIFICATION_FAILED:${error.message}`); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "QUARANTINED_SUBJECT_VERIFICATION"); advanceCursor(message, observed.digest, fingerprint, "QUARANTINED", receipt.receiptSha256, ledger); writeQuarantineRaw(observed.digest, observed.messageFile, error.message); report.quarantined += 1; return; }
  if (!effectAdmitted(message)) { if (message.authorityEnvelope.messageEffectClass === "LEDGER_ANCHOR_REQUEST") { writeHold(observed.digest, message.messageId, "CHAIN_ANCHOR_ADAPTER_NOT_CURRENT"); report.held += 1; return; } const receipt = writeDisposition(message, observed.digest, "QUARANTINED", true, gateCurrent, "EFFECT_CLASS_OR_EXECUTOR_NOT_ADMITTED"); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "QUARANTINED_AUTHORITY"); advanceCursor(message, observed.digest, fingerprint, "QUARANTINED", receipt.receiptSha256, ledger); report.quarantined += 1; return; }
  if (!dependenciesReady(message)) { writeHold(observed.digest, message.messageId, "WAITING_FOR_EXACT_DEPENDENCY_RECEIPT"); report.held += 1; return; }
  if (heavyDeferred(message)) { writeHold(observed.digest, message.messageId, "HEAVY_WORK_DEFERRED_BY_LOAD_BARRIER"); report.held += 1; return; }
  resolveHeld(observed.digest);
  if (message.authorityEnvelope.messageEffectClass === "TRANSPORT_ONLY") { const receipt = writeDisposition(message, observed.digest, "TRANSPORT_ACCEPTED", true, gateCurrent, "TRANSPORT_ONLY_ZERO_EFFECT"); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "PEACH_TRANSPORT_ACCEPTED"); advanceCursor(message, observed.digest, fingerprint, "TRANSPORT_ACCEPTED", receipt.receiptSha256, ledger); report.transportAccepted += 1; return; }
  const ready = readyItem(message, observed.digest, subject); const receipt = writeDisposition(message, observed.digest, "READY_FOR_ENDPOINT_AGENT", true, gateCurrent, "AUTHORITY_AND_DEPENDENCIES_CURRENT_ENDPOINT_READY_QUEUE_ONLY", ready.sha256); const ledger = appendLedger(message, observed.digest, receipt.receiptSha256, message.packageReference.manifestSha256, "PEACH_READY_FOR_ENDPOINT_AGENT"); advanceCursor(message, observed.digest, fingerprint, "READY_FOR_ENDPOINT_AGENT", receipt.receiptSha256, ledger); report.ready += 1;
}

function heartbeat(status) {
  const count = (directory) => fs.readdirSync(directory).filter((name) => name.endsWith(".json") || name.endsWith(".claim")).length; const observed = new Date(); const expires = new Date(observed.getTime() + Math.max(30000, config.polling.activeIntervalMs * 3));
  atomicWriteJson(heartbeatFile, { schemaVersion: "1.0.0", documentClass: "PEACH_WATCHER_HEARTBEAT", endpointId: config.endpointId, watcherInstanceId: instanceId, watcherStatus: status, executionSlotState: count(path.join(dirs.stateRoot, "claimed")) ? "BUSY_SELF_REPORTED" : count(path.join(dirs.stateRoot, "ready")) ? "IDLE_SELF_REPORTED" : "IDLE_SELF_REPORTED", cursorRevision: cursor.revision, readyCount: count(path.join(dirs.stateRoot, "ready")), claimedCount: count(path.join(dirs.stateRoot, "claimed")), waitingCount: count(path.join(dirs.stateRoot, "held")), quarantineCount: count(dirs.inboxQuarantine), oneMinuteLoad: os.loadavg()[0], observedAtUtc: observed.toISOString(), expiresAtUtc: expires.toISOString(), semanticAuthorityClaimed: false });
}

async function drain() {
  const flatIngress = bridgeFlatInboxOnce(config);
  const report = { schemaVersion: "1.2.0", documentClass: "PEACH_INBOX_DRAIN_REPORT", endpointId: config.endpointId, endpointClass: config.endpointClass, accountableRootId: config.accountableRootId, cursorRevisionBefore: cursor.revision, flatIngressBaselineSha256: flatIngress.baselineSha256, flatIngressScanned: flatIngress.scanned, flatIngressBaselineSkipped: flatIngress.baselineSkipped, flatIngressPublished: flatIngress.published, flatIngressPendingIncomplete: flatIngress.pendingIncomplete, flatIngressQuarantined: flatIngress.quarantined, readyMarkers: 0, ready: 0, transportAccepted: 0, held: 0, quarantined: 0, duplicates: 0, alreadyProcessed: 0, notYetStable: 0, localExecutionEventsRecorded: 0, semanticEffectCount: 0, externalEffectCount: 0, startedAtUtc: nowUtc() };
  processLocalEvents(report);
  const bases = fs.readdirSync(dirs.inboxIncoming).filter((name) => name.endsWith(".ready")).map((name) => name.slice(0, -6)).sort((a, b) => Buffer.from(a).compare(Buffer.from(b))); report.readyMarkers = bases.length;
  for (const base of bases) await processBase(base, report);
  report.cursorRevisionAfter = cursor.revision; report.completedAtUtc = nowUtc(); const reportFile = path.join(dirs.stateRoot, `drain-report.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.json`); const written = createOnceJson(reportFile, report); writeSidecar(reportFile, written.sha256); heartbeat(handshakeGateCurrent() ? "ACTIVE" : "DORMANT_HANDSHAKE_GATE"); return report;
}

try {
  if (once) { const report = await drain(); process.stdout.write(`${JSON.stringify(report, null, 2)}\n`); }
  else { let interval = config.polling.activeIntervalMs; while (true) { const report = await drain(); const activity = report.flatIngressPublished + report.flatIngressQuarantined + report.ready + report.transportAccepted + report.quarantined + report.duplicates; interval = activity ? config.polling.activeIntervalMs : Math.min(config.polling.maximumIdleIntervalMs, Math.max(config.polling.activeIntervalMs, interval * 2)); const jitter = Math.floor(interval * (0.9 + Math.random() * 0.2)); await sleep(jitter); } }
} catch (error) { heartbeat("FROZEN_UNKNOWN"); process.stderr.write(`${error.stack || error.message}\n`); process.exitCode = 1; } finally { if (once) releaseLock(); }
