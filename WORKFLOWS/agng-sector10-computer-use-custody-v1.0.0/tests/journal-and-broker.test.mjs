import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmod, lstat, mkdtemp, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { CustodyBroker, parseCanonicalBrokerFrame, runBroker } from "../src/broker.mjs";
import { canonicalize, sha256Json } from "../src/canonical.mjs";
import { CustodyEngine } from "../src/engine.mjs";
import { CustodyError } from "../src/errors.mjs";
import { CustodyJournal, JOURNAL_ZERO_HASH, makeJournalEvent, MAX_ENGINE_CHECKPOINT_BYTES, MAX_JOURNAL_EVENT_BYTES } from "../src/journal.mjs";
import { brokerRequest, publicStatusRequest } from "../src/client.mjs";
import { accept, activeConfig, claimFor, closeWithIndependentReadback, packageConfig, submitIndependentReadback } from "./helpers.mjs";

function actuationValidation(config, lease, {
  batchIndex = 0,
  batchCount = 1,
  challengeNonce = "6".repeat(32),
  actionId = `act_${"1".repeat(32)}`,
  operationIntentSha256 = lease.operationIntentSha256
} = {}) {
  const gui = lease.resources.find(({ resourceId }) => resourceId.startsWith("GUI_SESSION:"));
  return {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "VALIDATE_ACTUATION",
    actionAuthorizationId: `actauth_${"1".repeat(32)}`,
    actionId,
    leaseId: lease.leaseId,
    epochId: config.epochId,
    fence: gui.fence,
    scopeDigestSha256: lease.scopeDigestSha256,
    operationIntentSha256,
    actionEnvelopeSha256: "7".repeat(64),
    actionPayloadDigestSha256: "4".repeat(64),
    expectedFocusDigestSha256: "5".repeat(64),
    actionType: "KEY_CHORD",
    requestedMode: "LIVE",
    batchIndex,
    batchCount,
    eventCount: 2,
    challengeNonce
  };
}

function actuationReport(validationRequest, validationResponse, overrides = {}) {
  return {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "REPORT_ACTUATION",
    actionAuthorizationId: validationRequest.actionAuthorizationId,
    actionId: validationRequest.actionId,
    leaseId: validationRequest.leaseId,
    reservationId: validationResponse.reservationId,
    epochId: validationRequest.epochId,
    fence: validationRequest.fence,
    scopeDigestSha256: validationRequest.scopeDigestSha256,
    operationIntentSha256: validationRequest.operationIntentSha256,
    actionEnvelopeSha256: validationRequest.actionEnvelopeSha256,
    expectedFocusDigestSha256: validationRequest.expectedFocusDigestSha256,
    batchIndex: validationRequest.batchIndex,
    batchCount: validationRequest.batchCount,
    eventCount: validationRequest.eventCount,
    eventsPosted: validationRequest.eventCount,
    challengeNonce: validationRequest.challengeNonce,
    validationReceiptSha256: validationResponse.validationReceiptSha256,
    result: "POSTED_AWAITING_READBACK",
    failureCode: "NONE",
    ...overrides
  };
}

function activeGuiLease(config, broker, number, operationIntentSha256 = "3".repeat(64), batchCount = 1) {
  const lease = accept(
    broker.engine,
    broker.engine.claim(claimFor(config, number, [
      { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }
    ], { operationIntentSha256 }))
  );
  const gui = lease.resources.find(({ resourceId }) => resourceId.startsWith("GUI_SESSION:"));
  broker.engine.authorizeActuation({
    authorizationId: `actauth_${"1".repeat(32)}`,
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    protocolEpoch: config.epochId,
    resourceId: gui.resourceId,
    fence: gui.fence,
    actionId: `act_${"1".repeat(32)}`,
    scopeDigestSha256: lease.scopeDigestSha256,
    operationIntentSha256,
    actionEnvelopeSha256: "7".repeat(64),
    actionPayloadDigestSha256: "4".repeat(64),
    expectedFocusDigestSha256: "5".repeat(64),
    actionType: "KEY_CHORD",
    requestedMode: "LIVE",
    batchCount
  }, { authorizationEnvelopeSha256: "8".repeat(64) });
  return lease;
}

class FakeBrokerSocket extends EventEmitter {
  constructor() {
    super();
    this.destroyed = false;
    this.endedPayload = null;
    this.timeoutMs = null;
  }

  pause() {}

  resume() {}

  setTimeout(timeoutMs) { this.timeoutMs = timeoutMs; }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit("close");
  }

  end(payload) {
    this.endedPayload = payload;
    this.destroy();
  }
}

const nextTurn = () => new Promise((resolvePromise) => setImmediate(resolvePromise));

test("journal detects any changed event byte", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-journal-"));
  const journal = new CustodyJournal(root, { bootId: "boot_journal_test_01" });
  await journal.initialize();
  await journal.append("TEST_EVENT", { value: 1 });
  const path = resolve(root, "events/0000000000000001.event.json");
  const original = await readFile(path, "utf8");
  await writeFile(path, original.replace('"value":1', '"value":2'));
  await assert.rejects(() => journal.verify(), /digest/u);
});

test("journal append enforces the verifier byte boundary before event or head mutation", async () => {
  const observedAtUtc = "2026-08-15T12:00:00.000Z";
  const bootId = "boot_journal_boundary_01";
  const root = await mkdtemp(resolve(tmpdir(), "sector10-journal-boundary-ok-"));
  const journal = new CustodyJournal(root, { bootId, clock: () => new Date(observedAtUtc) });
  await journal.initialize();
  const empty = makeJournalEvent({ sequence: 1, previousEventHash: JOURNAL_ZERO_HASH, eventClass: "BOUNDARY_EVENT", payload: { value: "" }, bootId, observedAtUtc });
  const emptyBytes = Buffer.byteLength(`${canonicalize(empty)}\n`, "utf8");
  const exactPayloadLength = MAX_JOURNAL_EVENT_BYTES - emptyBytes;
  assert.ok(exactPayloadLength > 0);
  await journal.append("BOUNDARY_EVENT", { value: "x".repeat(exactPayloadLength) });
  assert.equal((await lstat(resolve(root, "events/0000000000000001.event.json"))).size, MAX_JOURNAL_EVENT_BYTES);
  assert.equal((await journal.verify()).sequence, 1);

  const rejectedRoot = await mkdtemp(resolve(tmpdir(), "sector10-journal-boundary-reject-"));
  const rejected = new CustodyJournal(rejectedRoot, { bootId, clock: () => new Date(observedAtUtc) });
  await rejected.initialize();
  await assert.rejects(
    () => rejected.append("BOUNDARY_EVENT", { value: "x".repeat(exactPayloadLength + 1) }),
    (error) => error.code === "JOURNAL_EVENT_TOO_LARGE"
  );
  assert.deepEqual(rejected.head, { sequence: 0, eventHash: JOURNAL_ZERO_HASH });
  assert.deepEqual(await readdir(resolve(rejectedRoot, "events")), []);
  assert.equal((await rejected.verify()).sequence, 0);
});

test("mutating initialize rebuilds only a stale head projection after chain and checkpoint verification", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-head-recovery-"));
  const journal = new CustodyJournal(root, { bootId: "boot_head_recovery_source_01" });
  await journal.initialize();
  const prepared = journal.prepareCheckpoint({ schemaVersion: "1.0", bootId: "boot_head_recovery_source_01", resources: [] });
  const reference = await journal.writeCheckpoint(prepared);
  await journal.append("STATE_TRANSITION_COMMITTED", { operation: "HEAD_RECOVERY_FIXTURE", resultSha256: "a".repeat(64), engineStateCheckpoint: reference });
  await writeFile(journal.headPath, `${canonicalize({ sequence: 0, eventHash: JOURNAL_ZERO_HASH })}\n`, { mode: 0o600 });
  await assert.rejects(() => journal.verify(), (error) => error.code === "JOURNAL_HEAD_MISMATCH");

  const recovered = new CustodyJournal(root, { bootId: "boot_head_recovery_successor_02" });
  await recovered.initialize();
  assert.equal(recovered.lastHeadProjectionRecovery.terminal, "JOURNAL_HEAD_PROJECTION_REBUILT_FROM_VERIFIED_CHAIN");
  assert.equal(recovered.head.sequence, 1);
  assert.deepEqual(await recovered.verify(), recovered.head);
});

test("content-addressed engine checkpoints keep journal events bounded and survive restart with crash-orphan pruning", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-checkpoint-restart-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_checkpoint_source_01" });
  await broker.initialize();
  const resource = broker.engine.resources.get("GUI_SESSION:edgardelacruz");
  for (let revision = 1; revision <= 3; revision += 1) {
    resource.revision = revision;
    await broker._commit("CHECKPOINT_TEST_TRANSITION", { revision });
  }
  const eventNames = await readdir(resolve(config.journalDirectory, "events"));
  for (const name of eventNames) {
    const bytes = await readFile(resolve(config.journalDirectory, "events", name));
    assert.ok(bytes.length < 16_384, `checkpointed event ${name} unexpectedly contains growing state`);
    const event = JSON.parse(bytes.toString("utf8"));
    assert.equal("engineState" in event.payload, false);
    assert.match(event.payload.engineStateCheckpoint.stateSha256, /^[0-9a-f]{64}$/u);
  }
  assert.equal((await readdir(resolve(config.journalDirectory, "checkpoints"))).filter((name) => name.endsWith(".state.json")).length, 2);
  const orphanState = { crashOrphan: true };
  const orphanDigest = sha256Json(orphanState);
  const orphanPath = resolve(config.journalDirectory, "checkpoints", `${orphanDigest}.state.json`);
  await writeFile(orphanPath, `${canonicalize(orphanState)}\n`, { mode: 0o600 });
  await chmod(orphanPath, 0o600);
  await broker.closeServer();

  const restarted = new CustodyBroker(config, { bootId: "boot_checkpoint_successor_02" });
  await restarted.initialize();
  assert.equal(restarted.engine.resources.get("GUI_SESSION:edgardelacruz").revision, 3);
  assert.equal((await readdir(resolve(config.journalDirectory, "checkpoints"))).includes(`${orphanDigest}.state.json`), false);
  assert.equal((await readdir(resolve(config.journalDirectory, "checkpoints"))).filter((name) => name.endsWith(".state.json")).length, 2);
  await restarted.closeServer();

  const events = await restarted.journal.readAll();
  const currentReference = events.at(-1).payload.engineStateCheckpoint;
  const currentPath = resolve(config.journalDirectory, "checkpoints", currentReference.fileName);
  const original = await readFile(currentPath, "utf8");
  const tampered = original.replace('"bootId":"boot_checkpoint_successor_02"', '"bootId":"boot_checkpoint_intruder__99"');
  assert.equal(Buffer.byteLength(tampered), Buffer.byteLength(original));
  assert.notEqual(tampered, original);
  await writeFile(currentPath, tampered);
  const rejected = new CustodyBroker(config, { bootId: "boot_checkpoint_rejected_03" });
  await assert.rejects(() => rejected.initialize(), (error) => error.code === "JOURNAL_CHECKPOINT_DIGEST_MISMATCH");
});

test("checkpoint capacity refusal occurs before durability and rolls a broker transition back", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-checkpoint-capacity-"));
  const journal = new CustodyJournal(resolve(root, "journal"), { bootId: "boot_checkpoint_capacity_01" });
  await journal.initialize();
  assert.throws(
    () => journal.prepareCheckpoint({ value: "x".repeat(MAX_ENGINE_CHECKPOINT_BYTES) }),
    (error) => error.code === "ENGINE_STATE_CAPACITY_EXHAUSTED"
  );
  assert.deepEqual(await readdir(journal.checkpointsDirectory), []);

  const config = activeConfig(await packageConfig());
  config.journalDirectory = resolve(root, "broker-journal");
  config.socketPath = resolve(root, "broker.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_checkpoint_rollback_02" });
  await broker.initialize();
  const payload = claimFor(config, 299, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const envelope = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: `cmd_${"3".repeat(32)}`,
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  };
  const beforeState = broker.engine.exportState();
  const beforeHead = { ...broker.journal.head };
  const prepareCheckpoint = broker.journal.prepareCheckpoint.bind(broker.journal);
  broker.journal.prepareCheckpoint = () => { throw new CustodyError("ENGINE_STATE_CAPACITY_EXHAUSTED", "fixture capacity refusal"); };
  const response = await broker.dispatch(envelope);
  assert.equal(response.terminal, "ENGINE_STATE_CAPACITY_EXHAUSTED");
  assert.deepEqual(broker.engine.exportState(), beforeState);
  assert.deepEqual(broker.journal.head, beforeHead);
  assert.equal(broker.poisoned, false);
  broker.journal.prepareCheckpoint = prepareCheckpoint;
  await broker.closeServer();
});

test("read-only journal verification rejects unsafe file modes and a symlinked head", async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-journal-verify-boundary-"));
  const journal = new CustodyJournal(root, { bootId: "boot_journal_verify_boundary_01" });
  await journal.initialize();
  await journal.append("TEST_EVENT", { value: 1 });
  const eventPath = resolve(root, "events/0000000000000001.event.json");
  await chmod(eventPath, 0o644);
  await assert.rejects(() => journal.verify(), (error) => error.code === "JOURNAL_EVENT_FILE_INVALID");
  await chmod(eventPath, 0o600);

  const headPath = resolve(root, "head.v1.json");
  const realHeadPath = resolve(root, "head.real.json");
  await rename(headPath, realHeadPath);
  try { await symlink(realHeadPath, headPath, "file"); }
  catch (error) {
    if (["EPERM", "EACCES"].includes(error.code)) { t.skip("Current sandbox forbids symlink creation."); return; }
    throw error;
  }
  await assert.rejects(() => journal.verify(), (error) => error.code === "SYMLINK_PATH_COMPONENT_REJECTED");
});

test("journal and broker reject a symlink in any security-sensitive directory path", async (t) => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-symlink-boundary-"));
  const outside = await mkdtemp(resolve(tmpdir(), "sector10-symlink-outside-"));
  const link = resolve(root, "redirect");
  try { await symlink(outside, link, "dir"); }
  catch (error) {
    if (["EPERM", "EACCES"].includes(error.code)) { t.skip("Current sandbox forbids symlink creation."); return; }
    throw error;
  }
  const journal = new CustodyJournal(resolve(link, "journal"), { bootId: "boot_symlink_test_01" });
  await assert.rejects(() => journal.initialize(), (error) => error.code === "SYMLINK_PATH_COMPONENT_REJECTED");

  const config = await packageConfig();
  config.journalDirectory = resolve(root, "real-journal");
  config.socketPath = resolve(link, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_symlink_test_02" });
  await broker.initialize();
  await assert.rejects(() => broker.listen(), (error) => error.code === "SYMLINK_PATH_COMPONENT_REJECTED");
  assert.equal(broker.server, null);
});

test("exclusive runtime ownership is acquired before either broker can mutate one journal", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-runtime-owner-race-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const left = new CustodyBroker(config, { bootId: "boot_runtime_owner_left_01" });
  const right = new CustodyBroker(config, { bootId: "boot_runtime_owner_right_01" });
  const outcomes = await Promise.allSettled([left.initialize(), right.initialize()]);
  assert.equal(outcomes.filter(({ status }) => status === "fulfilled").length, 1);
  const denial = outcomes.find(({ status }) => status === "rejected").reason;
  assert.match(denial.code, /^BROKER_RUNTIME_/u);
  const owner = outcomes[0].status === "fulfilled" ? left : right;
  const denied = owner === left ? right : left;
  assert.equal(denied.journal.head, null);
  assert.equal(owner.journal.head.sequence, 1);
  await owner.closeServer();
  const successor = new CustodyBroker(config, { bootId: "boot_runtime_owner_successor_02" });
  await successor.initialize();
  assert.ok(successor.journal.head.sequence > 1);
  await successor.closeServer();
});

test("production runBroker refuses ACTIVE configuration without reverified derivation provenance", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-active-provenance-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  await assert.rejects(() => runBroker(config), (error) => error.code === "ACTIVE_RUNTIME_PROVENANCE_REQUIRED");
  await assert.rejects(
    () => runBroker(config, { activeRuntimeProvenance: { schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_RUNTIME_DERIVATION_PROOF", terminal: "ACTIVE_RUNTIME_SIGNED_DERIVATION_REVERIFIED", configCanonicalSha256: sha256Json(config), activeRuntimeProvenanceSha256: "a".repeat(64) } }),
    (error) => error.code === "ACTIVE_RUNTIME_PROVENANCE_REQUIRED"
  );
  const missing = resolve(root, "missing");
  await assert.rejects(
    () => runBroker(config, { activeRuntimeSources: {
      packageRoot: missing, configPath: missing, candidateConfigPath: missing, authorizationPath: missing, ownerPublicKeyPath: missing,
      admissionPath: missing, materializationProofPath: missing, startAdmissionProofPath: missing, startPermitPath: missing, cutoverProofPath: missing
    } }),
    (error) => error.code === "ENOENT"
  );
  let journalExists = true;
  try { await lstat(config.journalDirectory); } catch (error) { if (error.code === "ENOENT") journalExists = false; else throw error; }
  assert.equal(journalExists, false);
});

test("Unix socket broker is mode 0600 and returns one canonical response", async (t) => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-socket-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "c.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_socket_test_001" });
  await broker.initialize();
  try { await broker.listen(); }
  catch (error) {
    if (error.code === "EPERM") { t.skip("Current sandbox forbids AF_UNIX listen; target macOS host must execute this test."); return; }
    throw error;
  }
  try {
    assert.equal((await lstat(config.socketPath)).mode & 0o777, 0o600);
    const status = await brokerRequest(config.socketPath, publicStatusRequest());
    assert.equal(status.runtimeMode, "CANDIDATE");
    assert.equal(status.executableLeaseCapabilityEnabled, false);
    assert.equal(status.executableLeasesIssued, false);
    assert.equal(status.executableLeaseCount, 0);
  } finally { await broker.closeServer(); }
});

test("broker framing accepts exactly one canonical newline-terminated JSON value", () => {
  const request = publicStatusRequest();
  assert.deepEqual(parseCanonicalBrokerFrame(Buffer.from(`${canonicalize(request)}\n`, "utf8")), request);
  assert.throws(
    () => parseCanonicalBrokerFrame(Buffer.from('{"protocolVersion":"AGNG-SECTOR10-CUSTODY/1", "operation":"STATUS"}\n', "utf8")),
    (error) => error.code === "BROKER_REQUEST_NOT_CANONICAL"
  );
  assert.throws(
    () => parseCanonicalBrokerFrame(Buffer.from(`${canonicalize(request)}\n{}\n`, "utf8")),
    (error) => error.code === "BROKER_REQUEST_TRAILING_DATA"
  );
  assert.throws(
    () => parseCanonicalBrokerFrame(Buffer.from(`${canonicalize(request)}\ntrailing`, "utf8")),
    (error) => error.code === "BROKER_REQUEST_TRAILING_DATA"
  );
});

test("broker destroys idle incomplete clients without dispatching", async () => {
  const config = await packageConfig();
  const broker = new CustodyBroker(config, { socketIdleTimeoutMs: 100, maxConcurrentConnections: 2 });
  let dispatchCount = 0;
  broker.dispatch = async () => { dispatchCount += 1; return { ok: true }; };
  const socket = new FakeBrokerSocket();
  broker._acceptSocket(socket);
  socket.emit("data", Buffer.from(canonicalize(publicStatusRequest()), "utf8"));
  socket.emit("timeout");
  await nextTurn();
  assert.equal(socket.destroyed, true);
  assert.equal(dispatchCount, 0);
  assert.equal(broker.activeSocketCount, 0);
});

test("broker waits for request EOF and rejects trailing frames before dispatch", async () => {
  const config = await packageConfig();
  const broker = new CustodyBroker(config, { socketIdleTimeoutMs: 100, maxConcurrentConnections: 2 });
  let dispatchCount = 0;
  broker.dispatch = async () => { dispatchCount += 1; return { ok: true }; };
  const socket = new FakeBrokerSocket();
  broker._acceptSocket(socket);
  const request = canonicalize(publicStatusRequest());
  socket.emit("data", Buffer.from(`${request}\n${request}\n`, "utf8"));
  assert.equal(dispatchCount, 0);
  socket.emit("end");
  await nextTurn();
  assert.equal(dispatchCount, 0);
  assert.equal(JSON.parse(socket.endedPayload).terminal, "BROKER_REQUEST_TRAILING_DATA");
});

test("broker enforces its concurrent connection cap before accepting request bytes", async () => {
  const config = await packageConfig();
  const broker = new CustodyBroker(config, { socketIdleTimeoutMs: 100, maxConcurrentConnections: 1 });
  broker.dispatch = async () => ({ ok: true });
  const first = new FakeBrokerSocket();
  const excess = new FakeBrokerSocket();
  broker._acceptSocket(first);
  broker._acceptSocket(excess);
  assert.equal(first.destroyed, false);
  assert.equal(excess.destroyed, true);
  assert.equal(broker.activeSocketCount, 1);
  first.emit("timeout");
  await nextTurn();
  assert.equal(broker.activeSocketCount, 0);
});

test("broker dispatches a canonical request only after the client half-closes", async () => {
  const config = await packageConfig();
  const broker = new CustodyBroker(config, { socketIdleTimeoutMs: 100, maxConcurrentConnections: 1 });
  let dispatchCount = 0;
  broker.dispatch = async (request) => {
    dispatchCount += 1;
    assert.deepEqual(request, publicStatusRequest());
    return { ok: true, terminal: "TEST_RESPONSE" };
  };
  const socket = new FakeBrokerSocket();
  broker._acceptSocket(socket);
  socket.emit("data", Buffer.from(`${canonicalize(publicStatusRequest())}\n`, "utf8"));
  assert.equal(dispatchCount, 0);
  socket.emit("end");
  await nextTurn();
  assert.equal(dispatchCount, 1);
  assert.equal(JSON.parse(socket.endedPayload).terminal, "TEST_RESPONSE");
  assert.equal(broker.activeSocketCount, 0);
});

test("candidate broker previews a claim without issuing a lease, fence, or idempotency state", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-broker-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_broker_test_01" });
  await broker.initialize();
  const payload = claimFor(config, 1, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const envelope = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: "cmd_" + "1".repeat(32),
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  };
  const before = broker.engine.exportState();
  const shadow = await broker.dispatch(envelope);
  assert.equal(shadow.terminal, "SHADOW_WOULD_OFFER_NONEXECUTABLE");
  assert.equal(shadow.executable, false);
  assert.equal(shadow.result.leaseId, null);
  assert.equal(shadow.result.fenceIssued, false);
  assert.equal(shadow.result.idempotencyConsumed, false);
  assert.deepEqual(broker.engine.exportState(), before);
  const acceptPayload = { leaseId: `lease_${"0".repeat(32)}`, rootId: payload.rootId, endpointId: payload.endpointId, offerScopeDigestSha256: "0".repeat(64) };
  const acceptEnvelope = { ...envelope, operation: "ACCEPT", commandId: "cmd_" + "2".repeat(32), payload: acceptPayload, payloadSha256: sha256Json(acceptPayload) };
  assert.equal((await broker.dispatch(acceptEnvelope)).terminal, "CANDIDATE_NONEXECUTABLE");
  const denied = await broker.dispatch({
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1", operation: "VALIDATE_ACTUATION", actionAuthorizationId: `actauth_${"0".repeat(32)}`, actionId: `act_${"0".repeat(32)}`, leaseId: `lease_${"0".repeat(32)}`,
    epochId: config.epochId, fence: 1, scopeDigestSha256: "0".repeat(64),
    operationIntentSha256: "3".repeat(64), actionEnvelopeSha256: "7".repeat(64), actionPayloadDigestSha256: "4".repeat(64), expectedFocusDigestSha256: "5".repeat(64),
    actionType: "KEY_CHORD", requestedMode: "LIVE", batchIndex: 0, batchCount: 1, eventCount: 2, challengeNonce: "6".repeat(32)
  });
  assert.equal(denied.decision, "DENY");
  const { validationReceiptSha256, ...unsignedDenial } = denied;
  assert.equal(validationReceiptSha256, sha256Json(unsignedDenial));
});

test("broker rolls back every in-memory field when a multi-resource transition fails before durability", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-engine-transaction-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_engine_transaction_01" });
  broker.engine.resources.get("GUI_SESSION:edgardelacruz").fence = Number.MAX_SAFE_INTEGER;
  await broker.initialize();
  const payload = claimFor(config, 298, [
    { resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 },
    { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }
  ]);
  const envelope = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: `cmd_${"2".repeat(32)}`,
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  };
  const beforeState = broker.engine.exportState();
  const beforeHead = { ...broker.journal.head };
  const result = await broker.dispatch(envelope);
  assert.equal(result.ok, false);
  assert.equal(result.terminal, "FENCE_SPACE_EXHAUSTED");
  assert.deepEqual(broker.engine.exportState(), beforeState);
  assert.deepEqual(broker.journal.head, beforeHead);
  assert.equal(broker.commandReceipts.has(envelope.commandId), false);
  await broker.closeServer();
});

test("capacity reserve refuses new custody while preserving an existing lease closure path", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-capacity-reserve-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_capacity_reserve_01" });
  await broker.initialize();
  const lease = accept(broker.engine, broker.engine.claim(claimFor(config, 401, [
    { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }
  ])));
  const readback = submitIndependentReadback(broker.engine, lease);
  await broker._commit("CAPACITY_RESERVE_FIXTURE_SETUP", { leaseId: lease.leaseId, readbackId: readback.readbackId });
  broker.engineStateCapacityReserveBytes = Buffer.byteLength(canonicalize(broker.engine.exportState()), "utf8");

  const growthPayload = claimFor(config, 402, [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const envelopeFor = (operation, payload, digit) => ({
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation,
    commandId: `cmd_${digit.repeat(32)}`,
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  });
  const beforeGrowth = broker.engine.exportState();
  const refusal = await broker.dispatch(envelopeFor("CLAIM", growthPayload, "4"));
  assert.equal(refusal.terminal, "ENGINE_STATE_CAPACITY_RESERVE");
  assert.deepEqual(broker.engine.exportState(), beforeGrowth);
  assert.equal(broker.poisoned, false);

  const closePayload = {
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: readback.readbackId,
    readbackReceiptSha256: readback.readbackReceiptSha256
  };
  const closed = await broker.dispatch(envelopeFor("CLOSE", closePayload, "5"));
  assert.equal(closed.ok, true);
  assert.equal(closed.result.state, "RELEASED");
  assert.equal(broker.poisoned, false);
  await broker.closeServer();
});

test("distinct candidate claim previews and broker restart remain workflow-state inert", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-shadow-preview-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_shadow_preview_01" });
  await broker.initialize();
  const payload = claimFor(config, 311, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const envelopeFor = (commandId) => ({
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId,
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  });
  const baseline = broker.engine.exportState();
  const first = await broker.dispatch(envelopeFor(`cmd_${"a".repeat(32)}`));
  const second = await broker.dispatch(envelopeFor(`cmd_${"b".repeat(32)}`));
  assert.equal(first.terminal, "SHADOW_WOULD_OFFER_NONEXECUTABLE");
  assert.equal(second.terminal, "SHADOW_WOULD_OFFER_NONEXECUTABLE");
  assert.deepEqual(broker.engine.exportState(), baseline);
  assert.equal(broker.engine.leases.size, 0);
  assert.equal(broker.engine.idempotency.size, 0);
  assert.equal(broker.engine.resources.get("GUI_SESSION:edgardelacruz").fence, 0);

  await broker.closeServer();
  const restarted = new CustodyBroker(config, { bootId: "boot_shadow_preview_02" });
  await restarted.initialize();
  assert.equal(restarted.engine.leases.size, 0);
  assert.equal(restarted.engine.idempotency.size, 0);
  assert.equal(restarted.engine.resources.get("GUI_SESSION:edgardelacruz").fence, 0);
  assert.equal(restarted.engine.status().resources.some(({ quarantine }) => quarantine !== null), false);
});

test("ACTIVE restore rejects a shadow journal and a separate successor journal cannot import unauthorized shadow resources", async () => {
  const candidate = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-config-bound-journal-"));
  candidate.journalDirectory = resolve(root, "shadow-journal");
  candidate.socketPath = resolve(root, "shadow.sock");
  const shadow = new CustodyBroker(candidate, { bootId: "boot_config_bound_shadow_01" });
  await shadow.initialize();
  assert.equal(shadow.engine.resources.has("DISPLAY_CONFIGURATION:edgardelacruz"), true);
  await shadow.closeServer();

  const successor = activeConfig(candidate);
  successor.resourceCatalog = successor.resourceCatalog.filter(({ resourceId }) => resourceId !== "DISPLAY_CONFIGURATION:edgardelacruz");
  successor.activation.enforcementByResource = successor.activation.enforcementByResource.filter(({ resourceId }) => resourceId !== "DISPLAY_CONFIGURATION:edgardelacruz");
  successor.journalDirectory = candidate.journalDirectory;
  const unsafeReuse = new CustodyBroker(successor, { bootId: "boot_config_bound_active_unsafe" });
  await assert.rejects(() => unsafeReuse.initialize(), (error) => error.code === "ENGINE_STATE_CONFIG_MISMATCH");

  successor.journalDirectory = resolve(root, "active-journal", successor.activation.recordSha256);
  const active = new CustodyBroker(successor, { bootId: "boot_config_bound_active_01" });
  await active.initialize();
  assert.equal(active.engine.resources.has("DISPLAY_CONFIGURATION:edgardelacruz"), false);
  await active.closeServer();
  const restarted = new CustodyBroker(successor, { bootId: "boot_config_bound_active_02" });
  await restarted.initialize();
  assert.equal(restarted.engine.resources.has("DISPLAY_CONFIGURATION:edgardelacruz"), false);
  assert.equal(restarted.engine.status().resources.some(({ quarantine }) => quarantine !== null), false);
});

test("internal expiry sweep durably quarantines expired active custody without a client TICK", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-expiry-sweep-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  let monotonicNow = 0;
  const broker = new CustodyBroker(config, {
    bootId: "boot_expiry_sweep_01",
    monotonicClock: () => monotonicNow,
    expirySweepIntervalMs: 50
  });
  await broker.initialize();
  const offer = broker.engine.claim(claimFor(config, 399, [
    { resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }
  ], { leaseTtlMs: 100, hardTtlMs: 1_000 }));
  const lease = accept(broker.engine, offer);
  const priorHead = { ...broker.journal.head };
  monotonicNow = 1_001;
  const swept = await broker.sweepExpired();
  assert.equal(swept.committed, true);
  assert.deepEqual(swept.changed, [lease.leaseId]);
  assert.equal(broker.engine.leases.get(lease.leaseId).state, "EXPIRED_PENDING_RECONCILIATION");
  assert.equal(broker.engine.resources.get("GUI_SESSION:edgardelacruz").quarantine.leaseId, lease.leaseId);
  assert.equal(broker.journal.head.sequence, priorHead.sequence + 1);
  const events = await broker.journal.readAll();
  assert.equal(events.at(-1).payload.operation, "INTERNAL_EXPIRY_SWEEP");
  const stableHead = { ...broker.journal.head };
  assert.equal((await broker.sweepExpired()).committed, false);
  assert.deepEqual(broker.journal.head, stableHead);
});

test("active actuation ALLOW binds the complete unsigned response digest", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_actuation_test_01" });
  await broker.initialize();
  assert.equal(broker.status().executableLeaseCapabilityEnabled, true);
  assert.equal(broker.status().executableLeasesIssued, false);
  assert.equal(broker.status().executableLeaseCount, 0);
  const operationIntentSha256 = "3".repeat(64);
  const lease = activeGuiLease(config, broker, 101, operationIntentSha256, 1);
  assert.equal(broker.status().executableLeasesIssued, true);
  assert.equal(broker.status().executableLeaseCount, 1);
  const request = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1", operation: "VALIDATE_ACTUATION", actionAuthorizationId: `actauth_${"1".repeat(32)}`, actionId: "act_" + "1".repeat(32), leaseId: lease.leaseId,
    epochId: config.epochId, fence: lease.resources[0].fence, scopeDigestSha256: lease.scopeDigestSha256,
    operationIntentSha256, actionEnvelopeSha256: "7".repeat(64), actionPayloadDigestSha256: "4".repeat(64), expectedFocusDigestSha256: "5".repeat(64),
    actionType: "KEY_CHORD", requestedMode: "LIVE", batchIndex: 0, batchCount: 1, eventCount: 2, challengeNonce: "6".repeat(32)
  };
  const allowed = await broker.dispatch(request);
  assert.equal(allowed.decision, "ALLOW");
  for (const key of ["actionAuthorizationId", "actionId", "leaseId", "epochId", "fence", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode", "batchIndex", "batchCount", "eventCount", "challengeNonce"]) assert.equal(allowed[key], request[key], `response must echo ${key}`);
  const { validationReceiptSha256, ...unsigned } = allowed;
  assert.equal(validationReceiptSha256, sha256Json(unsigned));
});

test("public broker status keeps terminal history digest-only and bounded", async () => {
  const config = activeConfig(await packageConfig());
  const broker = new CustodyBroker(config, { journal: { head: { sequence: 1, eventHash: "1".repeat(64) } }, bootId: "boot_public_status_bound_01" });
  const resource = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  let firstSize;
  for (let index = 0; index < 20; index += 1) {
    const lease = accept(broker.engine, broker.engine.claim(claimFor(config, 8_000 + index, resource)));
    closeWithIndependentReadback(broker.engine, lease);
    const status = broker.status();
    assert.equal(status.leases.length, 0);
    assert.equal(status.terminalLeaseCount, index + 1);
    assert.match(status.historicalStateSha256, /^[0-9a-f]{64}$/u);
    if (index === 0) firstSize = Buffer.byteLength(canonicalize(status));
    if (index === 19) assert.ok(Buffer.byteLength(canonicalize(status)) - firstSize < 96, "terminal history must not be replayed through every public status response");
  }
});

test("actuation validation is a durable one-shot and future batches are strictly monotonic", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-once-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_actuation_once_01" });
  await broker.initialize();
  const lease = activeGuiLease(config, broker, 201, "3".repeat(64), 2);
  const firstRequest = actuationValidation(config, lease, { batchCount: 2 });
  const first = await broker.dispatch(firstRequest);
  assert.equal(first.decision, "ALLOW");
  assert.match(first.reservationId, /^actres_[0-9a-f]{32}$/u);
  const replay = await broker.dispatch(firstRequest);
  assert.equal(replay.decision, "DENY");
  assert.equal(replay.reason, "ACTUATION_VALIDATION_REPLAY_DENIED");
  const changedChallengeReplay = await broker.dispatch({ ...firstRequest, challengeNonce: "8".repeat(32) });
  assert.equal(changedChallengeReplay.decision, "DENY");
  assert.equal(changedChallengeReplay.reason, "ACTUATION_VALIDATION_REPLAY_DENIED");
  const earlySecond = await broker.dispatch(actuationValidation(config, lease, {
    batchIndex: 1,
    batchCount: 2,
    challengeNonce: "9".repeat(32)
  }));
  assert.equal(earlySecond.decision, "DENY");
  assert.equal(earlySecond.reason, "ACTUATION_BATCH_OUT_OF_ORDER");
  assert.equal(broker.engine.leases.get(lease.leaseId).actuation.batches.length, 1);
});

test("two reported batches advance exactly once and the final report enters READING_BACK", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-sequence-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_actuation_sequence_01" });
  await broker.initialize();
  const lease = activeGuiLease(config, broker, 202, "3".repeat(64), 2);
  const request0 = actuationValidation(config, lease, { batchCount: 2 });
  const validation0 = await broker.dispatch(request0);
  const report0 = await broker.dispatch(actuationReport(request0, validation0));
  assert.equal(report0.decision, "RECORDED");
  assert.equal(report0.nextBatchIndex, 1);
  assert.equal(report0.leaseState, "ACTIVE");
  const prematureReadback = submitIndependentReadback(broker.engine, lease);
  assert.throws(() => broker.engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: prematureReadback.readbackId,
    readbackReceiptSha256: prematureReadback.readbackReceiptSha256
  }), /every one-shot batch/u);

  const request1 = actuationValidation(config, lease, {
    batchIndex: 1,
    batchCount: 2,
    challengeNonce: "9".repeat(32)
  });
  const validation1 = await broker.dispatch(request1);
  assert.equal(validation1.decision, "ALLOW");
  const report1 = await broker.dispatch(actuationReport(request1, validation1));
  assert.equal(report1.decision, "RECORDED");
  assert.equal(report1.nextBatchIndex, 2);
  assert.equal(report1.leaseState, "READING_BACK");
  const stored = broker.engine.leases.get(lease.leaseId);
  assert.equal(stored.state, "READING_BACK");
  assert.equal(stored.actuation.status, "READING_BACK");
  assert.equal(stored.actuation.batches.length, 2);
  broker.engine.close({
    leaseId: lease.leaseId,
    rootId: lease.rootId,
    endpointId: lease.endpointId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    readbackId: prematureReadback.readbackId,
    readbackReceiptSha256: prematureReadback.readbackReceiptSha256
  });
  assert.equal(stored.state, "RELEASED");
  assert.equal(stored.actuation.status, "CLOSED");
  assert.equal(stored.actuationAuthorization.state, "CONSUMED_CLOSED");
  const closedState = broker.engine.exportState();
  new CustodyEngine(config).restoreState(closedState);
  const truncatedClosedActuation = structuredClone(closedState);
  const truncatedLease = truncatedClosedActuation.leases.find(([leaseId]) => leaseId === lease.leaseId)[1];
  truncatedLease.actuation.nextBatchIndex = 1;
  truncatedLease.actuation.batches.length = 1;
  assert.throws(() => new CustodyEngine(config).restoreState(truncatedClosedActuation), (error) => error.code === "ENGINE_STATE_ACTUATION_STATE_MISMATCH");
  const fabricatedReplay = structuredClone(closedState);
  const fabricatedBatch = fabricatedReplay.leases.find(([leaseId]) => leaseId === lease.leaseId)[1].actuation.batches[0];
  fabricatedBatch.reportResponse.terminal = "FABRICATED_GREEN";
  const { reportReceiptSha256: ignoredReportReceipt, ...fabricatedCore } = fabricatedBatch.reportResponse;
  fabricatedBatch.reportResponse.reportReceiptSha256 = sha256Json(fabricatedCore);
  fabricatedBatch.reportResponseSha256 = sha256Json(fabricatedBatch.reportResponse);
  assert.throws(() => new CustodyEngine(config).restoreState(fabricatedReplay), (error) => error.code === "ENGINE_STATE_ACTUATION_REPORT_RESPONSE_MISMATCH");
});

test("exact actuation report replay is stable while divergent reuse quarantines without reinterpretation", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-report-replay-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_report_replay_01" });
  await broker.initialize();
  const lease = activeGuiLease(config, broker, 203);
  const validationRequest = actuationValidation(config, lease);
  const validation = await broker.dispatch(validationRequest);
  const request = actuationReport(validationRequest, validation);
  const first = await broker.dispatch(request);
  const sequence = broker.journal.head.sequence;
  assert.deepEqual(await broker.dispatch(request), first);
  assert.equal(broker.journal.head.sequence, sequence);
  const conflict = await broker.dispatch({
    ...request,
    result: "PARTIAL_OR_UNKNOWN",
    eventsPosted: 1,
    failureCode: "DIVERGENT_FIXTURE"
  });
  assert.equal(conflict.terminal, "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED");
  const stored = broker.engine.leases.get(lease.leaseId);
  assert.equal(stored.state, "UNKNOWN_QUARANTINED");
  assert.equal(stored.actuation.batches[0].reportResponse.reportReceiptSha256, first.reportReceiptSha256);
  assert.equal(stored.actuation.batches[0].state, "POSTED_AWAITING_READBACK");
});

test("PARTIAL_OR_UNKNOWN report quarantines every held resource even when zero events posted", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-partial-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_actuation_partial_01" });
  await broker.initialize();
  const lease = activeGuiLease(config, broker, 204, "3".repeat(64), 2);
  const validationRequest = actuationValidation(config, lease, { batchCount: 2 });
  const validation = await broker.dispatch(validationRequest);
  const result = await broker.dispatch(actuationReport(validationRequest, validation, {
    result: "PARTIAL_OR_UNKNOWN",
    eventsPosted: 0,
    failureCode: "FOCUS_OR_WINDOW_MISMATCH_BEFORE_BATCH"
  }));
  assert.equal(result.terminal, "ACTUATION_PARTIAL_OR_UNKNOWN_QUARANTINED");
  assert.equal(result.leaseState, "UNKNOWN_QUARANTINED");
  assert.equal(broker.engine.leases.get(lease.leaseId).terminal, "UNKNOWN");
  for (const binding of lease.resources) {
    assert.equal(broker.engine.resources.get(binding.resourceId).quarantine.reason, "ACTUATION_PARTIAL_OR_UNKNOWN");
  }
});

test("broker restart after a durable unreported reservation preserves unknown quarantine", async () => {
  const config = activeConfig(await packageConfig());
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actuation-restart-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const firstBroker = new CustodyBroker(config, { bootId: "boot_actuation_restart_01" });
  await firstBroker.initialize();
  const lease = activeGuiLease(config, firstBroker, 205);
  const validation = await firstBroker.dispatch(actuationValidation(config, lease));
  assert.equal(validation.decision, "ALLOW");
  assert.equal(firstBroker.engine.leases.get(lease.leaseId).actuation.batches[0].state, "RESERVED_UNKNOWN_UNTIL_REPORT");

  await firstBroker.closeServer();
  const restarted = new CustodyBroker(config, { bootId: "boot_actuation_restart_02" });
  await restarted.initialize();
  const recovered = restarted.engine.leases.get(lease.leaseId);
  assert.equal(recovered.state, "RECOVERY_REQUIRED");
  assert.equal(recovered.terminal, "UNKNOWN");
  for (const binding of recovered.resources) {
    assert.equal(restarted.engine.resources.get(binding.resourceId).quarantine.reason, "BROKER_RESTART");
  }
});

test("committed command retries replay one durable receipt and conflicting bytes are quarantined", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-command-replay-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_command_replay_01" });
  await broker.initialize();
  const payload = claimFor(config, 77, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }]);
  const envelope = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: "cmd_" + "7".repeat(32),
    rootId: payload.rootId,
    endpointId: payload.endpointId,
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  };
  const first = await broker.dispatch(envelope);
  const sequence = broker.journal.head.sequence;
  const retry = await broker.dispatch(envelope);
  assert.deepEqual(retry, first);
  assert.equal(broker.journal.head.sequence, sequence);
  const changedPayload = claimFor(config, 77, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }], { operationIntentSha256: "9".repeat(64) });
  const conflict = await broker.dispatch({ ...envelope, payload: changedPayload, payloadSha256: sha256Json(changedPayload) });
  assert.equal(conflict.terminal, "COMMAND_ID_REUSE_CONFLICT_QUARANTINED");
  assert.equal(broker.journal.head.sequence, sequence);
  await broker.closeServer();
  const restarted = new CustodyBroker(config, { bootId: "boot_command_replay_02" });
  await restarted.initialize();
  assert.deepEqual(await restarted.dispatch(envelope), first);
});

test("a signed root cannot submit a sibling root's claim payload", async () => {
  const config = await packageConfig();
  const root = await mkdtemp(resolve(tmpdir(), "sector10-actor-binding-"));
  config.journalDirectory = resolve(root, "journal");
  config.socketPath = resolve(root, "custody.sock");
  const broker = new CustodyBroker(config, { bootId: "boot_actor_binding_01" });
  await broker.initialize();
  const payload = claimFor(config, 91, [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }], { rootId: "C0" });
  const a0 = config.roots.find(({ rootId }) => rootId === "A0");
  const result = await broker.dispatch({
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation: "CLAIM",
    commandId: "cmd_" + "9".repeat(32),
    rootId: "A0",
    endpointId: a0.endpointId,
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    payload,
    payloadSha256: sha256Json(payload),
    signatureBase64Url: "UNSIGNED_CANDIDATE"
  });
  assert.equal(result.terminal, "COMMAND_ACTOR_MISMATCH");
  assert.equal(broker.engine.leases.size, 0);
});
