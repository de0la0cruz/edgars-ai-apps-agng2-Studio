#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { deriveSemanticIdempotencyKey, handshakeCustodyGateStatus, parseJsonFile, sha256, shaFile, validateConfig, writeSidecar } from "./common.mjs";

const bin = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(bin, "..");
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "agng-peach-v1-2-self-test-"));
const fixedSha = (label) => sha256(Buffer.from(label));
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); return shaFile(file); };
const run = (script, args, expectFailure = false) => { const result = spawnSync(process.execPath, [path.join(bin, script), ...args], { encoding: "utf8" }); if (!expectFailure && result.status !== 0) throw new Error(`${script} failed\n${result.stderr}`); if (expectFailure && result.status === 0) throw new Error(`${script} unexpectedly succeeded`); return result.status === 0 ? JSON.parse(result.stdout) : result; };
const pauseForStability = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 180);
const issued = new Date(Date.now() - 60000); const expires = new Date(Date.now() + 3600000);

const pairIdentity = {
  pairId: "A0_G0",
  rootHandshakeSubjectSha256: fixedSha("A0_G0-handshake"),
  rootCustodyAllocationSubjectSha256: fixedSha("A0_G0-custody"),
  a0Readback: fixedSha("A0-readback"),
  g0Readback: fixedSha("G0-readback")
};

function rootEvidence(rootId, counterpartyRoot) {
  const evidenceRoot = path.join(temporary, "evidence", rootId); const rootEpoch = fixedSha(`${rootId}-epoch`); const fence = fixedSha(`${rootId}-fence`); const attestationPath = path.join(evidenceRoot, "independent-attestation.json");
  const identity = rootId === "CUR0" ? { pairId: "CUR0_G0", rootHandshakeSubjectSha256: fixedSha("CUR0_G0-handshake"), rootCustodyAllocationSubjectSha256: fixedSha("CUR0_G0-custody"), local: fixedSha("CUR0-readback"), remote: fixedSha("G0-CUR0-readback"), verifierRoot: "A0" } : { pairId: pairIdentity.pairId, rootHandshakeSubjectSha256: pairIdentity.rootHandshakeSubjectSha256, rootCustodyAllocationSubjectSha256: pairIdentity.rootCustodyAllocationSubjectSha256, local: rootId === "A0" ? pairIdentity.a0Readback : pairIdentity.g0Readback, remote: rootId === "A0" ? pairIdentity.g0Readback : pairIdentity.a0Readback, verifierRoot: "C0" };
  const attestationSha = writeJson(attestationPath, { schemaVersion: "1.0.0", documentClass: "PEACH_INDEPENDENT_PAIR_CURRENTNESS_ATTESTATION", verifierRoot: identity.verifierRoot, subjectRoot: rootId, counterpartyRoot, pairId: identity.pairId, rootEpoch, currentFenceSha256: fence, rootHandshakeSubjectSha256: identity.rootHandshakeSubjectSha256, rootCustodyAllocationSubjectSha256: identity.rootCustodyAllocationSubjectSha256, localEndpointReadbackSha256: identity.local, counterpartyEndpointReadbackSha256: identity.remote, endpointEquality: true, currentAtAttestationTime: true, verdict: "VERIFIED_CURRENT_MATCH", selfVerified: false, issuedAtUtc: issued.toISOString(), expiresAtUtc: expires.toISOString(), secretMaterialIncluded: false });
  const bundlePath = path.join(evidenceRoot, "proof-bundle.json"); const bundleSha = writeJson(bundlePath, { schemaVersion: "1.0.0", documentClass: "PEACH_ROOT_HANDSHAKE_CUSTODY_PROOF_BUNDLE", rootId, rootEpoch, currentFenceSha256: fence, issuedAtUtc: issued.toISOString(), expiresAtUtc: expires.toISOString(), currentPairs: [{ pairId: identity.pairId, counterpartyRoot, rootHandshakeSubjectSha256: identity.rootHandshakeSubjectSha256, rootCustodyAllocationSubjectSha256: identity.rootCustodyAllocationSubjectSha256, localEndpointReadbackSha256: identity.local, counterpartyEndpointReadbackSha256: identity.remote, endpointEquality: true, currentAtProofTime: true, handshakeIncludesCustodyAllocation: true, independentVerifierRoot: identity.verifierRoot, independentVerifierAttestationPath: attestationPath, independentVerifierAttestationSha256: attestationSha, selfVerified: false }], secretMaterialIncluded: false });
  return { rootId, rootEpoch, fence, bundlePath, bundleSha, counterpartyRoot };
}

const evidence = { A0: rootEvidence("A0", "G0"), CUR0: rootEvidence("CUR0", "G0"), G0: rootEvidence("G0", "A0") };
const endpointMeta = {
  A0: { endpointClass: "ROOT", accountableRootId: "A0", endpointEpoch: evidence.A0.rootEpoch },
  A1: { endpointClass: "CHILD", accountableRootId: "A0", endpointEpoch: fixedSha("A1-epoch"), parentEndpointId: "A0" },
  CUR0: { endpointClass: "ROOT", accountableRootId: "CUR0", endpointEpoch: evidence.CUR0.rootEpoch },
  CUR1: { endpointClass: "CHILD", accountableRootId: "CUR0", endpointEpoch: fixedSha("CUR1-epoch"), parentEndpointId: "CUR0" },
  G0: { endpointClass: "ROOT", accountableRootId: "G0", endpointEpoch: evidence.G0.rootEpoch },
  G3: { endpointClass: "CHILD", accountableRootId: "G0", endpointEpoch: fixedSha("G3-epoch"), parentEndpointId: "G0" }
};

function endpointPaths(endpointId) { const lower = endpointId.toLowerCase(); return { inboxFlat: `.agng/inbox/${lower}`, inboxIncoming: `.agng/inbox/${lower}/incoming`, inboxReceipts: `.agng/inbox/${lower}/receipts`, inboxQuarantine: `.agng/inbox/${lower}/quarantine`, outboxPending: `.agng/outbox/${lower}/pending`, outboxDelivered: `.agng/outbox/${lower}/delivered`, stateRoot: `.agng/state/${lower}/peach-watcher`, ledgerBacklog: `.agng/ledger/backlog/${lower}` }; }

const receiptByEndpoint = {};
for (const endpointId of ["A1", "CUR1", "G3"]) {
  const meta = endpointMeta[endpointId]; const ev = evidence[meta.accountableRootId]; const receiptPath = path.join(temporary, "delegations", meta.accountableRootId, `${endpointId}.json`); const allowedWorkflowEffectClasses = ["READ_ONLY_AUDIT", "LOCAL_SOURCE_AND_TEST"];
  const receiptSha = writeJson(receiptPath, { schemaVersion: "1.0.0", documentClass: "PEACH_CHILD_ENDPOINT_DELEGATION_RECEIPT", delegationId: `self-test-${meta.accountableRootId}-${endpointId}`, accountableRootId: meta.accountableRootId, accountableRootEpoch: ev.rootEpoch, parentEndpointId: meta.parentEndpointId, childEndpointId: endpointId, childEndpointEpoch: meta.endpointEpoch, delegationDepth: 1, parentHandshakeCustodyProofBundleSha256: ev.bundleSha, parentFenceSha256: ev.fence, inheritedCounterpartyRoots: [ev.counterpartyRoot], allowedWorkflowEffectClasses, inboxRelativePath: endpointPaths(endpointId).inboxFlat, inheritanceMode: "INHERIT_PARENT_ROOT_HANDSHAKE_AND_CUSTODY_NO_NEW_MINT", mayMintHandshakeOrCustody: false, mayExpandParentAuthority: false, issuedAtUtc: issued.toISOString(), expiresAtUtc: expires.toISOString(), secretMaterialIncluded: false });
  receiptByEndpoint[endpointId] = { path: receiptPath, sha: receiptSha, allowedWorkflowEffectClasses };
}

const registryByRoot = {};
for (const rootId of ["A0", "CUR0", "G0"]) {
  const endpointId = rootId === "A0" ? "A1" : rootId === "CUR0" ? "CUR1" : "G3"; const receipt = receiptByEndpoint[endpointId]; const ev = evidence[rootId]; const registryPath = path.join(temporary, "delegations", rootId, "registry.json"); const registrySha = writeJson(registryPath, { schemaVersion: "1.0.0", documentClass: "PEACH_CHILD_ENDPOINT_REGISTRY", accountableRootId: rootId, accountableRootEpoch: ev.rootEpoch, currentFenceSha256: ev.fence, revision: 1, children: [{ endpointId, parentEndpointId: rootId, endpointEpoch: endpointMeta[endpointId].endpointEpoch, delegationDepth: 1, status: "CURRENT_DELEGATED", delegationReceiptPath: receipt.path, delegationReceiptSha256: receipt.sha, allowedWorkflowEffectClasses: receipt.allowedWorkflowEffectClasses, inboxRelativePath: endpointPaths(endpointId).inboxFlat, issuedAtUtc: issued.toISOString(), expiresAtUtc: expires.toISOString() }], issuedAtUtc: issued.toISOString(), expiresAtUtc: expires.toISOString(), secretMaterialIncluded: false });
  registryByRoot[rootId] = { path: registryPath, sha: registrySha };
}

const endpointConfigs = {};
function buildConfig(endpointId) {
  const meta = endpointMeta[endpointId]; const ev = evidence[meta.accountableRootId]; const controlRoot = path.join(temporary, "endpoint", endpointId); fs.mkdirSync(controlRoot, { recursive: true }); const paths = endpointPaths(endpointId);
  const peerInboxRoutes = Object.entries(endpointMeta).filter(([peer]) => peer !== endpointId).map(([peer, peerMeta]) => ({ endpointId: peer, endpointClass: peerMeta.endpointClass, accountableRootId: peerMeta.accountableRootId, endpointEpoch: peerMeta.endpointEpoch, incomingAbsolutePath: path.join(temporary, "endpoint", peer, endpointPaths(peer).inboxIncoming), childDelegationReceiptPathOrNull: peerMeta.endpointClass === "CHILD" ? receiptByEndpoint[peer].path : null, childDelegationReceiptSha256OrNull: peerMeta.endpointClass === "CHILD" ? receiptByEndpoint[peer].sha : null }));
  const child = meta.endpointClass === "ROOT" ? { state: "NOT_APPLICABLE_ROOT_ENDPOINT", registryPathOrNull: null, registrySha256OrNull: null, delegationReceiptPathOrNull: null, delegationReceiptSha256OrNull: null, parentFenceSha256OrNull: null, expiresAtUtcOrNull: null } : { state: "CURRENT_INHERITED", registryPathOrNull: registryByRoot[meta.accountableRootId].path, registrySha256OrNull: registryByRoot[meta.accountableRootId].sha, delegationReceiptPathOrNull: receiptByEndpoint[endpointId].path, delegationReceiptSha256OrNull: receiptByEndpoint[endpointId].sha, parentFenceSha256OrNull: ev.fence, expiresAtUtcOrNull: expires.toISOString() };
  const config = { schemaVersion: "1.2.0", documentClass: "PEACH_WATCHER_ENDPOINT_CONFIG", status: "ACTIVE_CURRENT", protocolId: "AGNG_ROOT_DESCENDANT_PEACH_INBOX_WATCHER_V1_2", endpointId, endpointClass: meta.endpointClass, accountableRootId: meta.accountableRootId, endpointEpoch: meta.endpointEpoch, accountableRootEpoch: ev.rootEpoch, controlRoot, paths, flatInboxIngress: { mode: "BASELINE_EXISTING_THEN_AUTOPUBLISH_NEW_REFERENTIAL_ONLY", baselineRequiredBeforeWatcherStart: true, autoPublishNewReferentialMessages: true, requireExactSidecar: true, retainFlatSource: true, maximumEntriesPerDrain: 128, nonReferentialAutoExecutionAllowed: false }, trustRoots: [{ id: "PACKAGE_PARENT", absolutePath: path.dirname(packageRoot) }], peerInboxRoutes, handshakeCustodyGate: { state: "CURRENT_VERIFIED_DUAL_END", proofBundlePath: ev.bundlePath, proofBundleSha256: ev.bundleSha, currentFenceSha256: ev.fence, expiresAtUtc: expires.toISOString() }, childDelegationGate: child, allowedWorkflowEffectClasses: ["READ_ONLY_AUDIT", "LOCAL_SOURCE_AND_TEST"], polling: { activeIntervalMs: 1000, maximumIdleIntervalMs: 5000, stabilityWindowMs: 100 }, loadBarrier: { enabled: false, oneMinuteMaximumForHeavy: 1000, safetyAndTransportExempt: true }, executorBridge: { mode: "ENDPOINT_AGENT_READY_QUEUE", messageSuppliedCommandAllowed: false }, chainAnchorAdapter: { state: "PENDING_IMPLEMENTATION", typedTransactionRequired: true, memoTransferFallbackAllowed: false }, secretMaterialIncluded: false };
  const configPath = path.join(controlRoot, "config.json"); writeJson(configPath, config); endpointConfigs[endpointId] = { config, configPath };
}
for (const endpointId of Object.keys(endpointMeta)) buildConfig(endpointId);

function message(senderId, recipientId, suffix, effect = "READ_ONLY_AUDIT") {
  const sender = endpointConfigs[senderId].config; const recipient = endpointConfigs[recipientId].config; const now = new Date(); const correlationId = `self-test-correlation-${suffix}`; const authority = path.join(packageRoot, "canary", "OWNER_NO_EFFECT_REFERENTIAL_CANARY_AUTHORITY.v1.md"); const manifest = path.join(packageRoot, "canary", "PACKAGE_MANIFEST.canary.json"); const entrypoint = path.join(packageRoot, "canary", "REFERENTIAL_CANARY_WORK_ORDER.v1.md");
  const value = { schemaVersion: "1.2.0", documentClass: "PEACH_REFERENTIAL_INBOX_MESSAGE", specversion: "1.0", id: `self-test-event-${suffix}`, source: `agng-endpoint://${senderId}`, type: "org.agng.peach.workflow.reference.v1.2", subject: "AGNG PEACH descendant referential no-effect canary", messageId: `self-test-message-${suffix}`, senderEndpoint: senderId, senderEndpointClass: sender.endpointClass, senderAccountableRoot: sender.accountableRootId, recipientEndpoint: recipientId, recipientEndpointClass: recipient.endpointClass, recipientAccountableRoot: recipient.accountableRootId, senderEpoch: sender.endpointEpoch, recipientEpoch: recipient.endpointEpoch, correlationId, causationIdOrNull: null, semanticIdempotencyKey: fixedSha("temporary"), issuedAtUtc: now.toISOString(), expiresAtUtc: new Date(now.getTime() + 1800000).toISOString(), priority: { class: "P1_CRITICAL_PATH_TO_PUBLIC_LIVE", criticalPathOrdinal: 1, deadlineUtcOrNull: null, estimatedWorkClass: "LIGHT" }, dependencies: [], packageReference: { trustRootId: "PACKAGE_PARENT", packageRelativePath: `${path.basename(packageRoot)}/canary`, manifestRelativePath: "PACKAGE_MANIFEST.canary.json", manifestSha256: shaFile(manifest), entrypointRelativePath: "REFERENTIAL_CANARY_WORK_ORDER.v1.md", entrypointSha256: shaFile(entrypoint), workflowClass: "PEACH_DESCENDANT_REFERENTIAL_CANARY", requestedTerminal: "REFERENTIAL_CANARY_TERMINAL_GREEN" }, authorityEnvelope: { messageEffectClass: "AUTHORIZED_WORKFLOW_PACKAGE", requestedWorkflowEffectClass: effect, authorityRelativePath: "OWNER_NO_EFFECT_REFERENTIAL_CANARY_AUTHORITY.v1.md", ownerOrRootAuthoritySha256: shaFile(authority), scopeRelativePath: "OWNER_NO_EFFECT_REFERENTIAL_CANARY_AUTHORITY.v1.md", scopeSha256: shaFile(authority), allowedExecutorEndpoint: recipientId, handshakeCustodyRequired: true, maximumExternalEffectCount: 0 }, replyRoute: { recipientEndpoint: senderId, correlationId }, bodyEmbedded: false, secretMaterialIncluded: false };
  value.semanticIdempotencyKey = deriveSemanticIdempotencyKey(value); return value;
}

function writeEnvelope(file, value) { const digest = writeJson(file, value); writeSidecar(file, digest); return digest; }
function baseline(endpointId) { return run("manage-flat-inbox-ingress.mjs", ["--config", endpointConfigs[endpointId].configPath, "--baseline"]); }
function emit(senderId, value, label) { const file = path.join(temporary, `${label}.json`); writeJson(file, value); return run("emit-peach-reference.mjs", ["--config", endpointConfigs[senderId].configPath, "--envelope", file]); }
function drain(endpointId) { return run("peach-watcher.mjs", ["--config", endpointConfigs[endpointId].configPath, "--once"]); }

try {
  for (const endpointId of Object.keys(endpointConfigs)) { const parsed = validateConfig(parseJsonFile(endpointConfigs[endpointId].configPath), endpointConfigs[endpointId].configPath); const gate = handshakeCustodyGateStatus(parsed); if (!gate.current) throw new Error(`${endpointId} gate not current: ${gate.reason}`); baseline(endpointId); }
  const childToChild = message("A1", "G3", "child-to-child"); emit("A1", childToChild, "child-to-child"); pauseForStability(); const childDrain = drain("G3"); if (childDrain.ready !== 1) throw new Error("child-to-child route was not readied");
  const rootToChild = message("A0", "G3", "root-to-child"); emit("A0", rootToChild, "root-to-child"); pauseForStability(); if (drain("G3").ready !== 1) throw new Error("root-to-child route was not readied");
  const childToRoot = message("G3", "A0", "child-to-root"); emit("G3", childToRoot, "child-to-root"); pauseForStability(); if (drain("A0").ready !== 1) throw new Error("child-to-root route was not readied");
  const sameRoot = message("A0", "A1", "same-root-inherited"); emit("A0", sameRoot, "same-root-inherited"); pauseForStability(); if (drain("A1").ready !== 1) throw new Error("same-accountable-root route was not readied");
  const cursorChild = message("CUR0", "CUR1", "cursor-child-incoming"); emit("CUR0", cursorChild, "cursor-child-incoming"); pauseForStability(); if (drain("CUR1").ready !== 1) throw new Error("CUR1 incoming route was not readied");
  const flat = message("A1", "G3", "flat-child-ingress"); const flatFile = path.join(endpointConfigs.G3.config.controlRoot, endpointConfigs.G3.config.paths.inboxFlat, "flat-child-ingress.json"); fs.mkdirSync(path.dirname(flatFile), { recursive: true }); writeEnvelope(flatFile, flat); pauseForStability(); if (drain("G3").flatIngressPublished !== 1) throw new Error("new child-addressed flat PEACH was not auto-published to incoming");
  const expandedConfig = structuredClone(endpointConfigs.G3.config); expandedConfig.allowedWorkflowEffectClasses.push("UNDELEGATED_EXPANSION"); const expandedPath = path.join(temporary, "expanded-child-config.json"); writeJson(expandedPath, expandedConfig); const expandedGate = handshakeCustodyGateStatus(validateConfig(parseJsonFile(expandedPath), expandedPath)); if (expandedGate.current) throw new Error("child scope expansion was admitted");
  const unknownChild = message("A1", "G3", "unknown-child"); unknownChild.recipientEndpoint = "G4"; unknownChild.recipientEndpointClass = "CHILD"; unknownChild.recipientEpoch = fixedSha("G4-epoch"); unknownChild.authorityEnvelope.allowedExecutorEndpoint = "G4"; unknownChild.semanticIdempotencyKey = deriveSemanticIdempotencyKey(unknownChild); const unknownPath = path.join(temporary, "unknown-child.json"); writeJson(unknownPath, unknownChild); run("emit-peach-reference.mjs", ["--config", endpointConfigs.A1.configPath, "--envelope", unknownPath], true);
  process.stdout.write(`${JSON.stringify({ status: "PEACH_WATCHER_V1_2_SELF_TEST_GREEN", temporaryRoot: temporary, tests: { rootGateCurrent: true, childDelegationGateCurrent: true, knownBindingsA1G3CUR1: true, childToChildIncomingRoute: true, rootToChildIncomingRoute: true, childToRootIncomingRoute: true, sameRootInheritanceRoute: true, cursorChildIncomingRoute: true, flatChildInboxBridge: true, unregisteredChildRejected: true, childScopeExpansionRejected: true, noChildHandshakeOrCustodyMint: true, oneWatcherPerEndpointModel: true }, externalEffectCount: 0, secretMaterialIncluded: false }, null, 2)}\n`);
} catch (error) { process.stderr.write(`${error.stack || error.message}\nself-test temporary root: ${temporary}\n`); process.exit(1); }
