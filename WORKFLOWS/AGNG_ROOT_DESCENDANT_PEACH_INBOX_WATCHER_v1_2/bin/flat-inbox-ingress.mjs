import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  atomicWriteJson, createOnceBytes, createOnceJson, ensureDirectory, fail,
  parseJsonFile, regular, resolveBeneath, scanNoSecrets, sha256, shaFile,
  validateMessage, validateSidecar, writeSidecar
} from "./common.mjs";

const nowUtc = () => new Date().toISOString();
const lexical = (a, b) => Buffer.from(a).compare(Buffer.from(b));

export function flatIngressPaths(config) {
  const flat = resolveBeneath(config.controlRoot, config.paths.inboxFlat, "inboxFlat");
  const incoming = resolveBeneath(config.controlRoot, config.paths.inboxIncoming, "inboxIncoming");
  const state = resolveBeneath(config.controlRoot, config.paths.stateRoot, "stateRoot");
  return {
    flat, incoming, state,
    baseline: path.join(state, "flat-inbox-baseline.json"),
    cursor: path.join(state, "flat-inbox-ingress-cursor.json"),
    receipts: path.join(state, "flat-inbox-ingress-receipts")
  };
}

function flatJsonEntries(flat) {
  return fs.readdirSync(flat, { withFileTypes: true }).filter((entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith(".json")).sort((a, b) => lexical(a.name, b.name));
}

function snapshotEntry(flat, name) {
  const file = path.join(flat, name); regular(file, `flat inbox source ${name}`); const stat = fs.statSync(file);
  return { sourceFilename: name, sourceSha256: shaFile(file), byteCount: stat.size, mtimeMs: Math.trunc(stat.mtimeMs) };
}

function validateBaseline(value, config) {
  if (value?.schemaVersion !== "1.0.0" || value?.documentClass !== "PEACH_FLAT_INBOX_BASELINE" || value.endpointId !== config.endpointId || value.mode !== "EXISTING_FILES_RECORDED_NO_REPLAY" || !Array.isArray(value.entries) || value.secretMaterialIncluded !== false) fail("flat inbox baseline invalid");
  return value;
}

function validateCursor(value, config) {
  if (value?.schemaVersion !== "1.0.0" || value?.documentClass !== "PEACH_FLAT_INBOX_INGRESS_CURSOR" || value.endpointId !== config.endpointId || !Number.isInteger(value.revision) || !Array.isArray(value.processed) || value.secretMaterialIncluded !== false) fail("flat inbox ingress cursor invalid");
  return value;
}

export function establishFlatInboxBaseline(config) {
  const dirs = flatIngressPaths(config); for (const dir of [dirs.flat, dirs.incoming, dirs.state, dirs.receipts]) ensureDirectory(dir);
  if (fs.existsSync(dirs.baseline) || fs.existsSync(dirs.cursor)) {
    if (!fs.existsSync(dirs.baseline) || !fs.existsSync(dirs.cursor)) fail("flat ingress baseline/cursor partial state");
    const baseline = validateBaseline(parseJsonFile(dirs.baseline), config); validateSidecar(dirs.baseline, `${dirs.baseline}.sha256`); const cursor = validateCursor(parseJsonFile(dirs.cursor), config);
    return { status: "FLAT_INBOX_BASELINE_ALREADY_ESTABLISHED", endpointId: config.endpointId, baselineSha256: shaFile(dirs.baseline), baselineFileCount: baseline.entries.length, cursorRevision: cursor.revision, semanticEffectCount: 0 };
  }
  const entries = flatJsonEntries(dirs.flat).map((entry) => snapshotEntry(dirs.flat, entry.name)); const establishedAtUtc = nowUtc();
  const baseline = { schemaVersion: "1.0.0", documentClass: "PEACH_FLAT_INBOX_BASELINE", endpointId: config.endpointId, mode: "EXISTING_FILES_RECORDED_NO_REPLAY", flatInboxAbsolutePath: dirs.flat, incomingAbsolutePath: dirs.incoming, entries, existingFilesAreNotAutomaticallyPublishedOrExecuted: true, establishedAtUtc, secretMaterialIncluded: false };
  const written = createOnceJson(dirs.baseline, baseline); writeSidecar(dirs.baseline, written.sha256);
  atomicWriteJson(dirs.cursor, { schemaVersion: "1.0.0", documentClass: "PEACH_FLAT_INBOX_INGRESS_CURSOR", endpointId: config.endpointId, baselineSha256: written.sha256, revision: 0, processed: [], updatedAtUtc: establishedAtUtc, secretMaterialIncluded: false });
  return { status: "FLAT_INBOX_BASELINE_ESTABLISHED_NO_REPLAY", endpointId: config.endpointId, baselineSha256: written.sha256, baselineFileCount: entries.length, cursorRevision: 0, semanticEffectCount: 0 };
}

function publishIncoming(config, dirs, messageFile, message, digest) {
  const base = message.messageId.replace(/[^A-Za-z0-9._:-]/g, "_"); const name = `${base}.json`; const finalMessage = path.join(dirs.incoming, name); const finalSidecar = `${finalMessage}.sha256`; const finalReady = path.join(dirs.incoming, `${base}.ready`); const sidecarBytes = `${digest}  ${name}\n`;
  const existing = [finalMessage, finalSidecar, finalReady].map((file) => fs.existsSync(file));
  if (existing.some(Boolean)) {
    if (!existing[0] || shaFile(finalMessage) !== digest) fail(`incoming publication collision for ${message.messageId}`);
    if (existing[1] && fs.readFileSync(finalSidecar, "utf8") !== sidecarBytes) fail(`incoming sidecar collision for ${message.messageId}`); if (!existing[1]) createOnceBytes(finalSidecar, sidecarBytes);
    if (existing[2] && fs.readFileSync(finalReady, "utf8") !== sidecarBytes) fail(`incoming ready collision for ${message.messageId}`); if (!existing[2]) createOnceBytes(finalReady, sidecarBytes);
    return { status: "IDENTICAL_ALREADY_PUBLISHED", finalMessage };
  }
  const staging = path.join(dirs.incoming, ".staging"); ensureDirectory(staging); const token = `${process.pid}.${crypto.randomBytes(6).toString("hex")}`; const stagedMessage = path.join(staging, `${name}.${token}`); const stagedSidecar = `${stagedMessage}.sha256`; const stagedReady = `${stagedMessage}.ready`;
  fs.copyFileSync(messageFile, stagedMessage, fs.constants.COPYFILE_EXCL); fs.chmodSync(stagedMessage, 0o600); fs.writeFileSync(stagedSidecar, sidecarBytes, { flag: "wx", mode: 0o600 }); fs.writeFileSync(stagedReady, sidecarBytes, { flag: "wx", mode: 0o600 });
  fs.renameSync(stagedMessage, finalMessage); fs.renameSync(stagedSidecar, finalSidecar); fs.renameSync(stagedReady, finalReady);
  return { status: "PUBLISHED_READY_LAST", finalMessage };
}

function disposition(config, dirs, source, status, reason, messageIdOrNull, incomingPathOrNull) {
  const record = { schemaVersion: "1.0.0", documentClass: "PEACH_FLAT_INBOX_INGRESS_DISPOSITION", endpointId: config.endpointId, sourceFilename: source.sourceFilename, sourceSha256: source.sourceSha256, status, reason, messageIdOrNull, incomingPathOrNull, sourceRetained: true, semanticEffectCount: 0, recordedAtUtc: nowUtc(), secretMaterialIncluded: false };
  const file = path.join(dirs.receipts, `${source.sourceSha256}.${sha256(Buffer.from(source.sourceFilename)).slice(0, 12)}.json`); const written = createOnceJson(file, record); writeSidecar(file, written.sha256); return { record, receiptSha256: written.sha256 };
}

export function bridgeFlatInboxOnce(config) {
  const dirs = flatIngressPaths(config); for (const dir of [dirs.flat, dirs.incoming, dirs.state, dirs.receipts]) ensureDirectory(dir);
  if (!fs.existsSync(dirs.baseline) || !fs.existsSync(dirs.cursor)) fail("flat inbox baseline required before watcher start");
  const baseline = validateBaseline(parseJsonFile(dirs.baseline), config); if (validateSidecar(dirs.baseline, `${dirs.baseline}.sha256`) !== shaFile(dirs.baseline)) fail("flat baseline sidecar mismatch");
  let cursor = validateCursor(parseJsonFile(dirs.cursor), config); if (cursor.baselineSha256 !== shaFile(dirs.baseline)) fail("flat cursor baseline digest mismatch");
  const baselineByName = new Map(baseline.entries.map((entry) => [entry.sourceFilename, entry])); const processedKeys = new Set(cursor.processed.map((entry) => `${entry.sourceFilename}\0${entry.sourceSha256}`));
  const report = { schemaVersion: "1.0.0", documentClass: "PEACH_FLAT_INBOX_BRIDGE_REPORT", endpointId: config.endpointId, baselineSha256: cursor.baselineSha256, scanned: 0, baselineSkipped: 0, alreadyProcessed: 0, pendingIncomplete: 0, published: 0, identicalAlreadyPublished: 0, quarantined: 0, sourceDeletedCount: 0, semanticEffectCount: 0, startedAtUtc: nowUtc() };
  const entries = flatJsonEntries(dirs.flat); let newCandidateCount = 0;
  for (const entry of entries) {
    const source = snapshotEntry(dirs.flat, entry.name); const key = `${source.sourceFilename}\0${source.sourceSha256}`; report.scanned += 1;
    const old = baselineByName.get(source.sourceFilename); if (old && old.sourceSha256 === source.sourceSha256) { report.baselineSkipped += 1; continue; }
    if (processedKeys.has(key)) { report.alreadyProcessed += 1; continue; }
    if (newCandidateCount >= config.flatInboxIngress.maximumEntriesPerDrain) break; newCandidateCount += 1;
    if (old && old.sourceSha256 !== source.sourceSha256) {
      const result = disposition(config, dirs, source, "QUARANTINED", "BASELINE_FILENAME_MUTATED; REPUBLISH_WITH_NEW_CREATE_ONCE_FILENAME", null, null); cursor = { ...cursor, revision: cursor.revision + 1, processed: [...cursor.processed, { ...source, status: result.record.status, receiptSha256: result.receiptSha256 }], updatedAtUtc: nowUtc() }; atomicWriteJson(dirs.cursor, cursor); processedKeys.add(key); report.quarantined += 1; continue;
    }
    const file = path.join(dirs.flat, entry.name); const sidecar = `${file}.sha256`; const stat = fs.statSync(file); if (!fs.existsSync(sidecar) || Date.now() - Math.max(stat.mtimeMs, fs.existsSync(sidecar) ? fs.statSync(sidecar).mtimeMs : 0) < config.polling.stabilityWindowMs) { report.pendingIncomplete += 1; continue; }
    let message; try { validateSidecar(file, sidecar); const text = fs.readFileSync(file, "utf8"); scanNoSecrets(text, file); message = validateMessage(parseJsonFile(file)); if (message.recipientEndpoint !== config.endpointId || message.recipientEndpointClass !== config.endpointClass || message.recipientAccountableRoot !== config.accountableRootId) fail("flat PEACH recipient endpoint metadata differs from local endpoint"); if (message.recipientEpoch !== config.endpointEpoch) fail("flat PEACH recipientEpoch differs from local endpoint epoch"); } catch (error) {
      const result = disposition(config, dirs, source, "QUARANTINED", `NOT_EXACT_CURRENT_REFERENTIAL_PEACH:${error.message}`, null, null); cursor = { ...cursor, revision: cursor.revision + 1, processed: [...cursor.processed, { ...source, status: result.record.status, receiptSha256: result.receiptSha256 }], updatedAtUtc: nowUtc() }; atomicWriteJson(dirs.cursor, cursor); processedKeys.add(key); report.quarantined += 1; continue;
    }
    const published = publishIncoming(config, dirs, file, message, source.sourceSha256); const result = disposition(config, dirs, source, published.status, "EXACT_REFERENTIAL_PEACH_PUBLISHED_TO_INCOMING_WITH_READY_LAST", message.messageId, published.finalMessage); cursor = { ...cursor, revision: cursor.revision + 1, processed: [...cursor.processed, { ...source, status: result.record.status, receiptSha256: result.receiptSha256 }], updatedAtUtc: nowUtc() }; atomicWriteJson(dirs.cursor, cursor); processedKeys.add(key); if (published.status === "PUBLISHED_READY_LAST") report.published += 1; else report.identicalAlreadyPublished += 1;
  }
  report.cursorRevisionAfter = cursor.revision; report.completedAtUtc = nowUtc(); return report;
}
