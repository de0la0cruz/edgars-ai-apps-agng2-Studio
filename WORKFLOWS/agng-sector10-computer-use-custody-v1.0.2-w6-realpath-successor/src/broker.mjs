import { randomBytes, verify as verifySignature } from "node:crypto";
import { chmod, lstat, open, readFile, rename, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";

import { assertExactKeys, assertNoSymlinkComponents, canonicalize, cloneJson, ensureDirectoryTreeNoSymlinks, isSha256, parseJsonStrict, sha256Bytes, sha256Json } from "./canonical.mjs";
import { BROKER_PROTOCOL } from "./config.mjs";
import { CustodyEngine } from "./engine.mjs";
import { asErrorResult, CustodyError, invariant } from "./errors.mjs";
import { CustodyJournal, MAX_ENGINE_CHECKPOINT_BYTES } from "./journal.mjs";

const MAX_REQUEST_BYTES = 1_048_576;
const DEFAULT_SOCKET_IDLE_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_CONCURRENT_CONNECTIONS = 32;
const DEFAULT_EXPIRY_SWEEP_INTERVAL_MS = 250;
const MUTATIONS = new Set(["REGISTER_RESOURCE_INSTANCE", "CLAIM", "ACCEPT", "HEARTBEAT", "BEGIN_DRAIN", "CLOSE", "MARK_UNKNOWN", "RECONCILE", "SUBMIT_READBACK", "AUTHORIZE_ACTUATION", "PREPARE_HANDOFF_SUCCESSOR", "ATOMIC_HANDOFF", "TICK"]);
const RUNTIME_LOCK_MAX_BYTES = 16_384;
const CURRENT_EXECUTABLE_LEASE_STATES = new Set(["ACTIVE", "DRAINING", "READING_BACK"]);
const RECOVERY_LEASE_STATES = new Set(["EXPIRED_PENDING_RECONCILIATION", "UNKNOWN_QUARANTINED", "RECOVERY_REQUIRED"]);
const TERMINAL_LEASE_STATES = new Set(["RELEASED", "EXPIRED_SAFE"]);
const CAPACITY_GROWTH_OPERATIONS = new Set(["REGISTER_RESOURCE_INSTANCE", "CLAIM", "PREPARE_HANDOFF_SUCCESSOR", "AUTHORIZE_ACTUATION"]);
const DEFAULT_ENGINE_STATE_CAPACITY_RESERVE_BYTES = Math.floor(MAX_ENGINE_CHECKPOINT_BYTES * 0.75);

async function syncDirectory(path) {
  const handle = await open(path, "r");
  try { await handle.sync(); } finally { await handle.close(); }
}

function pidAppearsLive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === "ESRCH") return false;
    // EPERM and unknown failures are conservatively treated as a live owner.
    return true;
  }
}

export function parseCanonicalBrokerFrame(bytes) {
  invariant(Buffer.isBuffer(bytes), "BROKER_REQUEST_FRAME_INVALID", "Broker request frame must be bytes.");
  invariant(bytes.length > 1 && bytes.length <= MAX_REQUEST_BYTES, "BROKER_REQUEST_FRAME_INVALID", "Broker request must contain one bounded JSON value followed by one newline.");
  const newline = bytes.indexOf(0x0a);
  invariant(newline === bytes.length - 1, "BROKER_REQUEST_TRAILING_DATA", "Broker request must end immediately after its one framing newline; pipelined or trailing bytes are forbidden.");
  const text = bytes.subarray(0, newline).toString("utf8");
  const parsed = parseJsonStrict(text, "broker request");
  invariant(canonicalize(parsed) === text, "BROKER_REQUEST_NOT_CANONICAL", "Broker request must be exact canonical JSON followed by one newline.");
  return parsed;
}

function base64urlBytes(value, context) {
  invariant(typeof value === "string" && /^[A-Za-z0-9_-]+$/u.test(value) && !value.includes("="), "SIGNATURE_INVALID", `${context} must be unpadded base64url.`);
  const bytes = Buffer.from(value, "base64url");
  invariant(bytes.toString("base64url") === value, "SIGNATURE_INVALID", `${context} is not canonical base64url.`);
  return bytes;
}

export function verifyCommandEnvelope(config, envelope, now = new Date()) {
  assertExactKeys(envelope, ["protocolVersion", "operation", "commandId", "rootId", "endpointId", "issuedAtUtc", "expiresAtUtc", "payload", "payloadSha256", "signatureBase64Url"], "broker command");
  invariant(envelope.protocolVersion === BROKER_PROTOCOL, "BROKER_PROTOCOL_MISMATCH", "Broker protocol does not match.");
  invariant(typeof envelope.operation === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(envelope.operation), "BROKER_OPERATION_INVALID", "Broker operation is invalid.");
  invariant(typeof envelope.commandId === "string" && /^cmd_[0-9a-f]{32}$/u.test(envelope.commandId), "COMMAND_ID_INVALID", "Command ID is invalid.");
  invariant(isSha256(envelope.payloadSha256) && sha256Json(envelope.payload) === envelope.payloadSha256, "PAYLOAD_DIGEST_MISMATCH", "Command payload digest does not match exact canonical bytes.");
  const issued = Date.parse(envelope.issuedAtUtc);
  const expires = Date.parse(envelope.expiresAtUtc);
  invariant(Number.isFinite(issued) && Number.isFinite(expires) && issued <= now.getTime() + 30_000 && expires > now.getTime() && expires - issued <= 300_000, "COMMAND_TIME_INVALID", "Command time window is invalid.");
  const root = config.roots.find(({ rootId }) => rootId === envelope.rootId);
  invariant(root && root.endpointId === envelope.endpointId, "COMMAND_ROOT_ENDPOINT_MISMATCH", "Command root/endpoint is not configured.");
  if (config.runtimeMode === "ACTIVE" && config.policy.requireSignedCommands) {
    invariant(root.publicKeyPem, "ROOT_KEY_UNAVAILABLE", "Active signed policy lacks this root public key.");
    const signature = base64urlBytes(envelope.signatureBase64Url, "signature");
    invariant(signature.length === 64, "SIGNATURE_INVALID", "Ed25519 signature must be 64 bytes.");
    const unsigned = { ...envelope };
    delete unsigned.signatureBase64Url;
    invariant(verifySignature(null, Buffer.from(canonicalize(unsigned), "utf8"), root.publicKeyPem, signature), "SIGNATURE_INVALID", "Command signature did not verify.");
  } else {
    invariant(envelope.signatureBase64Url === "UNSIGNED_CANDIDATE", "CANDIDATE_SIGNATURE_MARKER_INVALID", "Candidate commands use the explicit nonauthoritative marker.");
  }
  return envelope;
}

function validationResponse(request, decision, extra = {}) {
  const core = {
    protocolVersion: BROKER_PROTOCOL,
    operation: "VALIDATE_ACTUATION_RESULT",
    decision,
    actionAuthorizationId: request.actionAuthorizationId,
    actionId: request.actionId,
    leaseId: request.leaseId,
    epochId: request.epochId,
    fence: request.fence,
    scopeDigestSha256: request.scopeDigestSha256,
    operationIntentSha256: request.operationIntentSha256,
    actionEnvelopeSha256: request.actionEnvelopeSha256,
    actionPayloadDigestSha256: request.actionPayloadDigestSha256,
    expectedFocusDigestSha256: request.expectedFocusDigestSha256,
    actionType: request.actionType,
    requestedMode: request.requestedMode,
    batchIndex: request.batchIndex,
    batchCount: request.batchCount,
    eventCount: request.eventCount,
    challengeNonce: request.challengeNonce,
    reservationId: extra.reservationId ?? null,
    validUntilUtc: extra.validUntilUtc ?? new Date().toISOString()
  };
  const unsigned = extra.reason ? { ...core, reason: extra.reason } : core;
  return { ...unsigned, validationReceiptSha256: sha256Json(unsigned) };
}

function actuationReportResponse(request, result) {
  const core = {
    protocolVersion: BROKER_PROTOCOL,
    operation: "REPORT_ACTUATION_RESULT",
    decision: "RECORDED",
    actionAuthorizationId: request.actionAuthorizationId,
    actionId: request.actionId,
    leaseId: request.leaseId,
    reservationId: request.reservationId,
    operationIntentSha256: request.operationIntentSha256,
    actionEnvelopeSha256: request.actionEnvelopeSha256,
    expectedFocusDigestSha256: request.expectedFocusDigestSha256,
    fence: request.fence,
    batchIndex: request.batchIndex,
    batchCount: request.batchCount,
    eventCount: request.eventCount,
    eventsPosted: request.eventsPosted,
    challengeNonce: request.challengeNonce,
    terminal: result.terminal,
    leaseState: result.leaseState,
    nextBatchIndex: result.nextBatchIndex
  };
  return { ...core, reportReceiptSha256: sha256Json(core) };
}

export class CustodyBroker {
  constructor(config, {
    clock = () => new Date(),
    monotonicClock,
    journal = null,
    bootId,
    socketIdleTimeoutMs = DEFAULT_SOCKET_IDLE_TIMEOUT_MS,
    maxConcurrentConnections = DEFAULT_MAX_CONCURRENT_CONNECTIONS,
    expirySweepIntervalMs = DEFAULT_EXPIRY_SWEEP_INTERVAL_MS
  } = {}) {
    invariant(Number.isSafeInteger(socketIdleTimeoutMs) && socketIdleTimeoutMs >= 100 && socketIdleTimeoutMs <= 60_000, "BROKER_SOCKET_TIMEOUT_INVALID", "Broker socket idle timeout is outside its safe bound.");
    invariant(Number.isSafeInteger(maxConcurrentConnections) && maxConcurrentConnections >= 1 && maxConcurrentConnections <= 256, "BROKER_CONNECTION_CAP_INVALID", "Broker concurrent connection cap is outside its safe bound.");
    invariant(Number.isSafeInteger(expirySweepIntervalMs) && expirySweepIntervalMs >= 50 && expirySweepIntervalMs <= 5_000, "BROKER_EXPIRY_SWEEP_INTERVAL_INVALID", "Broker expiry sweep interval is outside its safe bound.");
    this.config = cloneJson(config);
    this.clock = clock;
    this.engine = new CustodyEngine(config, { clock, monotonicClock, bootId });
    this.journal = journal ?? new CustodyJournal(config.journalDirectory, { clock, bootId: this.engine.bootId });
    this.server = null;
    this.poisoned = false;
    this.commandReceipts = new Map();
    this.dispatchTail = Promise.resolve();
    this.socketIdleTimeoutMs = socketIdleTimeoutMs;
    this.maxConcurrentConnections = maxConcurrentConnections;
    this.expirySweepIntervalMs = expirySweepIntervalMs;
    this.activeSocketCount = 0;
    this.expiryTimer = null;
    this.expirySweepPending = false;
    this.runtimeOwnershipRequired = journal === null;
    this.runtimeLockPath = `${config.journalDirectory}.runtime-owner.v1.json`;
    this.runtimeLock = null;
    this.stateCheckpointReferences = [];
    this.engineStateCapacityReserveBytes = DEFAULT_ENGINE_STATE_CAPACITY_RESERVE_BYTES;
  }

  async acquireRuntimeOwnership() {
    if (!this.runtimeOwnershipRequired || this.runtimeLock) return this.runtimeLock;
    const lockPath = this.runtimeLockPath;
    const parentPath = dirname(lockPath);
    await ensureDirectoryTreeNoSymlinks(parentPath, 0o700);
    const parent = await lstat(parentPath);
    invariant(parent.isDirectory() && parent.uid === process.getuid() && (parent.mode & 0o077) === 0, "BROKER_RUNTIME_LOCK_PARENT_UNSAFE", "Runtime lock parent must be a same-UID private real directory.", { parentPath, uid: parent.uid, mode: parent.mode & 0o777 });
    const record = {
      schemaVersion: "1.0",
      documentClass: "SECTOR10_BROKER_RUNTIME_OWNER",
      pid: process.pid,
      processStartApproxUtc: new Date(Date.now() - Math.floor(process.uptime() * 1_000)).toISOString(),
      acquiredAtUtc: this.clock().toISOString(),
      bootId: this.engine.bootId,
      configCanonicalSha256: sha256Json(this.config),
      journalDirectory: this.config.journalDirectory,
      socketPath: this.config.socketPath,
      nonce: randomBytes(16).toString("hex")
    };
    const bytes = Buffer.from(`${canonicalize(record)}\n`, "utf8");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let handle;
      try {
        handle = await open(lockPath, "wx", 0o600);
        await handle.writeFile(bytes);
        await handle.sync();
        await handle.close();
        handle = null;
        await syncDirectory(parentPath);
        const metadata = await lstat(lockPath);
        invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, "BROKER_RUNTIME_LOCK_UNSAFE", "Created runtime ownership lock failed its readback boundary.");
        this.runtimeLock = { record, dev: metadata.dev, ino: metadata.ino };
        return cloneJson(record);
      } catch (error) {
        if (handle) await handle.close().catch(() => {});
        if (error.code !== "EEXIST") throw error;
      }

      await assertNoSymlinkComponents(lockPath);
      const metadata = await lstat(lockPath);
      invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0 && metadata.size > 0 && metadata.size <= RUNTIME_LOCK_MAX_BYTES, "BROKER_RUNTIME_LOCK_UNSAFE", "Existing runtime ownership lock is not a bounded same-UID private regular file.", { uid: metadata.uid, mode: metadata.mode & 0o777, size: metadata.size });
      const existingBytes = await readFile(lockPath);
      const existingText = existingBytes.toString("utf8");
      const existing = parseJsonStrict(existingText.trimEnd(), "broker runtime ownership lock");
      invariant(`${canonicalize(existing)}\n` === existingText, "BROKER_RUNTIME_LOCK_NONCANONICAL", "Runtime ownership lock bytes are not canonical.");
      assertExactKeys(existing, ["schemaVersion", "documentClass", "pid", "processStartApproxUtc", "acquiredAtUtc", "bootId", "configCanonicalSha256", "journalDirectory", "socketPath", "nonce"], "broker runtime ownership lock");
      invariant(existing.schemaVersion === "1.0" && existing.documentClass === "SECTOR10_BROKER_RUNTIME_OWNER", "BROKER_RUNTIME_LOCK_INVALID", "Runtime ownership lock identity is invalid.");
      invariant(!pidAppearsLive(existing.pid), "BROKER_RUNTIME_OWNER_ACTIVE", "Another live process already owns this broker journal; journal initialization is forbidden.", { pid: existing.pid, bootId: existing.bootId, configCanonicalSha256: existing.configCanonicalSha256 });
      const stalePath = `${lockPath}.stale.${sha256Bytes(existingBytes)}.json`;
      try {
        await rename(lockPath, stalePath);
        await syncDirectory(parentPath);
      } catch (error) {
        if (["ENOENT", "EEXIST"].includes(error.code)) continue;
        throw error;
      }
    }
    invariant(false, "BROKER_RUNTIME_LOCK_RACE", "Runtime ownership lock could not be acquired after bounded stale-owner reconciliation.");
  }

  async releaseRuntimeOwnership() {
    if (!this.runtimeLock) return;
    const metadata = await lstat(this.runtimeLockPath);
    invariant(metadata.isFile() && metadata.uid === process.getuid() && metadata.dev === this.runtimeLock.dev && metadata.ino === this.runtimeLock.ino, "BROKER_RUNTIME_LOCK_REPLACED", "Runtime ownership lock was replaced; refusing to remove it.");
    const bytes = await readFile(this.runtimeLockPath, "utf8");
    invariant(bytes === `${canonicalize(this.runtimeLock.record)}\n`, "BROKER_RUNTIME_LOCK_REPLACED", "Runtime ownership lock bytes changed; refusing to remove it.");
    await rm(this.runtimeLockPath);
    await syncDirectory(dirname(this.runtimeLockPath));
    this.runtimeLock = null;
  }

  async initialize() {
    await this.acquireRuntimeOwnership();
    try {
      await this.journal.initialize();
    const events = await this.journal.readAll();
    for (const event of events) {
      const receipt = event.payload?.commandReceipt;
      if (!receipt) continue;
      assertExactKeys(receipt, ["commandId", "commandEnvelopeSha256", "responseCore", "responseCoreSha256"], "durable command receipt");
      invariant(/^cmd_[0-9a-f]{32}$/u.test(receipt.commandId) && isSha256(receipt.commandEnvelopeSha256) && receipt.responseCoreSha256 === sha256Json(receipt.responseCore), "DURABLE_COMMAND_RECEIPT_INVALID", "Journal contains an invalid command replay receipt.");
      invariant(!this.commandReceipts.has(receipt.commandId), "DUPLICATE_DURABLE_COMMAND_ID", "Journal contains more than one committed receipt for a command ID.");
      this.commandReceipts.set(receipt.commandId, {
        commandEnvelopeSha256: receipt.commandEnvelopeSha256,
        response: { ...receipt.responseCore, journalHead: { sequence: event.sequence, eventHash: event.eventHash } }
      });
    }
    this.stateCheckpointReferences = events
      .map(({ payload }) => payload?.engineStateCheckpoint)
      .filter(Boolean)
      .slice(-2);
    if (typeof this.journal.pruneCheckpoints === "function") await this.journal.pruneCheckpoints(this.stateCheckpointReferences);
    const lastStateEvent = [...events].reverse().find(({ payload }) => payload?.engineStateCheckpoint || payload?.engineState);
    if (lastStateEvent) {
      const restoredState = lastStateEvent.payload.engineStateCheckpoint
        ? await this.journal.loadCheckpoint(lastStateEvent.payload.engineStateCheckpoint)
        : lastStateEvent.payload.engineState;
      invariant(lastStateEvent.payload.engineStateCheckpoint || lastStateEvent.payload.engineStateSha256 === sha256Json(restoredState), "DURABLE_STATE_DIGEST_MISMATCH", "Journaled engine state digest is invalid.");
      const nextBoot = this.engine.bootId;
      this.engine.restoreState(restoredState);
      this.engine.restart(nextBoot);
      await this._commit("BROKER_RESTART_RECOVERY", { invalidatedPriorBoot: true });
    } else {
      await this._commit("BROKER_BOOTSTRAPPED", { fresh: true });
    }
      return this.status();
    } catch (error) {
      await this.releaseRuntimeOwnership().catch(() => {});
      throw error;
    }
  }

  status() {
    const executableLeaseCapabilityEnabled = this.config.runtimeMode === "ACTIVE" && this.config.allowActivation === true;
    const leases = executableLeaseCapabilityEnabled ? [...this.engine.leases.values()] : [];
    const offeredLeaseCount = leases.filter(({ state }) => state === "OFFERED").length;
    const activeLeaseCount = leases.filter(({ state }) => CURRENT_EXECUTABLE_LEASE_STATES.has(state)).length;
    const recoveryLeaseCount = leases.filter(({ state }) => RECOVERY_LEASE_STATES.has(state)).length;
    const terminalLeaseCount = leases.filter(({ state }) => TERMINAL_LEASE_STATES.has(state)).length;
    const totalLeaseRecordCount = leases.length;
    const durableStateBytes = Buffer.byteLength(canonicalize(this.engine.exportState()), "utf8");
    const engineStatus = this.engine.status();
    const visibleLeases = executableLeaseCapabilityEnabled ? leases.filter(({ state }) => state === "OFFERED" || CURRENT_EXECUTABLE_LEASE_STATES.has(state) || RECOVERY_LEASE_STATES.has(state)) : [];
    const visibleHandoffs = executableLeaseCapabilityEnabled ? engineStatus.handoffAcceptances.filter(({ state }) => state === "PRECOMMITTED") : [];
    const visibleReadbacks = executableLeaseCapabilityEnabled ? engineStatus.readbackAttestations.filter(({ state }) => state === "PRECOMMITTED") : [];
    const historicalStateSha256 = sha256Json({
      terminalLeases: leases.filter(({ state }) => TERMINAL_LEASE_STATES.has(state)),
      terminalHandoffs: engineStatus.handoffAcceptances.filter(({ state }) => state !== "PRECOMMITTED"),
      terminalReadbacks: engineStatus.readbackAttestations.filter(({ state }) => state !== "PRECOMMITTED")
    });
    return {
      ok: !this.poisoned,
      terminal: this.poisoned ? "BROKER_DURABILITY_POISONED" : (this.config.runtimeMode === "ACTIVE" ? "SECTOR10_RUNTIME_ACTIVE" : "SECTOR10_SHADOW_CANDIDATE"),
      packageStatus: this.config.packageStatus,
      runtimeMode: this.config.runtimeMode,
      allowActivation: this.config.allowActivation,
      configCanonicalSha256: sha256Json(this.config),
      executableLeaseCapabilityEnabled,
      executableLeasesIssued: totalLeaseRecordCount > 0,
      executableLeaseCount: activeLeaseCount,
      offeredLeaseCount,
      activeLeaseCount,
      recoveryLeaseCount,
      terminalLeaseCount,
      totalLeaseRecordCount,
      historicalStateSha256,
      durableStateBytes,
      durableStateCapacityTerminal: durableStateBytes >= this.engineStateCapacityReserveBytes ? "ENGINE_STATE_CAPACITY_RESERVE" : "ENGINE_STATE_CAPACITY_AVAILABLE",
      durableStateCapacityBytes: MAX_ENGINE_CHECKPOINT_BYTES,
      durableStateCapacityReserveBytes: this.engineStateCapacityReserveBytes,
      durableStateCapacityRemainingBytes: Math.max(0, MAX_ENGINE_CHECKPOINT_BYTES - durableStateBytes),
      externalEffectsAuthorized: false,
      aenAuthorityMinted: false,
      protocol: engineStatus.protocol,
      bootId: engineStatus.bootId,
      epochId: engineStatus.epochId,
      enforcementByResource: engineStatus.enforcementByResource,
      weakestEnforcementLevel: engineStatus.weakestEnforcementLevel,
      sequence: engineStatus.sequence,
      resources: engineStatus.resources,
      leases: visibleLeases,
      handoffAcceptances: visibleHandoffs,
      readbackAttestations: visibleReadbacks,
      queue: engineStatus.queue,
      journalHead: this.journal.head
    };
  }

  async _commit(operation, result, commandReceipt = null, { onDurabilityStart = () => {} } = {}) {
    const engineState = this.engine.exportState();
    // Capacity validation and canonical encoding occur before any durable
    // write. A predictable state-capacity refusal can therefore roll the
    // in-memory transaction back without poisoning the broker.
    const preparedCheckpoint = this.journal.prepareCheckpoint(engineState);
    onDurabilityStart();
    try {
      const engineStateCheckpoint = await this.journal.writeCheckpoint(preparedCheckpoint);
      const event = await this.journal.append("STATE_TRANSITION_COMMITTED", {
        operation,
        resultSha256: sha256Json(result),
        ...(commandReceipt ? { commandReceipt } : {}),
        engineStateCheckpoint
      });
      this.stateCheckpointReferences = [...this.stateCheckpointReferences, engineStateCheckpoint].slice(-2);
      // Pruning happens only after the event and head durably bind the new
      // checkpoint. Failure leaves extra immutable sidecars, never a missing
      // current state; the next verified startup prunes them safely.
      try { await this.journal.pruneCheckpoints(this.stateCheckpointReferences); } catch {}
      return event;
    } catch (error) {
      this.poisoned = true;
      throw new CustodyError("BROKER_DURABILITY_POISONED", "State changed in memory but its durable successor could not be established; stop and reconcile.", { cause: error.message });
    }
  }

  _enforceCapacityReserve(operation) {
    if (!CAPACITY_GROWTH_OPERATIONS.has(operation) && operation !== "ACTUATION_BATCH_RESERVED") return;
    const proposedBytes = Buffer.byteLength(canonicalize(this.engine.exportState()), "utf8");
    invariant(proposedBytes < this.engineStateCapacityReserveBytes, "ENGINE_STATE_CAPACITY_RESERVE", "Durable engine state reached its closure reserve; new work is refused while closure, readback, reconciliation, expiry, and existing handoff completion remain admissible.", {
      operation,
      proposedBytes,
      reserveBytes: this.engineStateCapacityReserveBytes,
      maximumBytes: MAX_ENGINE_CHECKPOINT_BYTES
    });
  }

  async dispatch(input) {
    const operation = this.dispatchTail.then(() => this._dispatchOne(input));
    this.dispatchTail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async sweepExpired() {
    const operation = this.dispatchTail.then(() => this._sweepExpiredOne());
    this.dispatchTail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async _sweepExpiredOne() {
    invariant(!this.poisoned, "BROKER_DURABILITY_POISONED", "Broker is fail-closed after a durability failure.");
    const transactionSnapshot = this.engine.transactionSnapshot();
    const beforeSha256 = sha256Json(this.engine.exportState());
    let changed;
    try { changed = this.engine.expire(); }
    catch (error) {
      this.engine.restoreTransactionSnapshot(transactionSnapshot);
      throw error;
    }
    const afterSha256 = sha256Json(this.engine.exportState());
    if (afterSha256 === beforeSha256) return { changed: [], committed: false };
    const result = { changed, priorEngineStateSha256: beforeSha256, engineStateSha256: afterSha256 };
    let durabilityStarted = false;
    try {
      await this._commit("INTERNAL_EXPIRY_SWEEP", result, null, { onDurabilityStart: () => { durabilityStarted = true; } });
    } catch (error) {
      if (!durabilityStarted) this.engine.restoreTransactionSnapshot(transactionSnapshot);
      throw error;
    }
    return { changed, committed: true };
  }

  async _dispatchOne(input) {
    let transactionSnapshot = null;
    let commitStarted = false;
    try {
      invariant(!this.poisoned, "BROKER_DURABILITY_POISONED", "Broker is fail-closed after a durability failure.");
      if (input?.operation === "VALIDATE_ACTUATION" && input?.protocolVersion === BROKER_PROTOCOL) return await this._validateActuation(input);
      if (input?.operation === "REPORT_ACTUATION" && input?.protocolVersion === BROKER_PROTOCOL) return await this._reportActuation(input);
      if (input?.operation === "STATUS" && input?.protocolVersion === BROKER_PROTOCOL && input?.documentClass === "SECTOR10_PUBLIC_STATUS_REQUEST") {
        assertExactKeys(input, ["protocolVersion", "operation", "documentClass"], "public status request");
        return this.status();
      }
      if (typeof input?.commandId === "string" && /^cmd_[0-9a-f]{32}$/u.test(input.commandId)) {
        const prior = this.commandReceipts.get(input.commandId);
        if (prior) {
          invariant(prior.commandEnvelopeSha256 === sha256Json(input), "COMMAND_ID_REUSE_CONFLICT_QUARANTINED", "Command ID was already committed for different exact bytes; no successor operation ran.", { commandId: input.commandId });
          return cloneJson(prior.response);
        }
      }
      const envelope = verifyCommandEnvelope(this.config, input, this.clock());
      if (envelope.operation === "STATUS") {
        assertExactKeys(envelope.payload, [], "signed status payload");
        return this.status();
      }
      invariant(MUTATIONS.has(envelope.operation), "BROKER_OPERATION_UNKNOWN", "Unknown broker operation.", { operation: envelope.operation });
      if (["CLAIM", "ACCEPT", "HEARTBEAT", "BEGIN_DRAIN", "CLOSE", "MARK_UNKNOWN"].includes(envelope.operation)) {
        invariant(envelope.payload?.rootId === envelope.rootId && envelope.payload?.endpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Signed envelope actor and payload actor must be identical.");
      }
      if (envelope.operation === "AUTHORIZE_ACTUATION") {
        invariant(envelope.payload?.rootId === envelope.rootId && envelope.payload?.endpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Only the signed accepted lease holder may authorize its actuation bytes.");
      }
      if (envelope.operation === "RECONCILE") {
        invariant(envelope.payload?.recoveryRootId === envelope.rootId && envelope.payload?.recoveryEndpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Signed recovery actor and payload recovery issuer must be identical.");
      }
      if (envelope.operation === "SUBMIT_READBACK") {
        invariant(envelope.payload?.verifierRootId === envelope.rootId && envelope.payload?.verifierEndpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Signed independent-readback verifier and payload verifier must be identical.");
      }
      if (envelope.operation === "ATOMIC_HANDOFF") {
        const predecessor = this.engine.leases.get(envelope.payload?.predecessorLeaseId);
        invariant(predecessor && predecessor.rootId === envelope.rootId && predecessor.endpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Only the signed predecessor holder may commit WRITE_FORWARD handoff.");
      }
      if (envelope.operation === "PREPARE_HANDOFF_SUCCESSOR") {
        invariant(envelope.payload?.successorClaim?.rootId === envelope.rootId && envelope.payload?.successorClaim?.endpointId === envelope.endpointId, "COMMAND_ACTOR_MISMATCH", "Only the exact signed successor may precommit its WRITE_FORWARD claim.");
      }
      const candidate = this.config.runtimeMode !== "ACTIVE";
      transactionSnapshot = this.engine.transactionSnapshot();
      let result;
      switch (envelope.operation) {
        case "REGISTER_RESOURCE_INSTANCE": result = this.engine.registerResourceInstance(envelope.payload); break;
        case "CLAIM": result = candidate ? this.engine.previewClaim(envelope.payload) : this.engine.claim(envelope.payload); break;
        case "ACCEPT":
          invariant(!candidate, "CANDIDATE_NONEXECUTABLE", "Candidate/shadow runtime cannot activate custody.");
          result = this.engine.accept(envelope.payload); break;
        case "HEARTBEAT": result = this.engine.heartbeat(envelope.payload); break;
        case "BEGIN_DRAIN": result = this.engine.beginDrain(envelope.payload); break;
        case "CLOSE": result = this.engine.close(envelope.payload); break;
        case "MARK_UNKNOWN": result = this.engine.markUnknown(envelope.payload); break;
        case "RECONCILE": result = this.engine.reconcile(envelope.payload); break;
        case "SUBMIT_READBACK":
          invariant(!candidate, "CANDIDATE_NONEXECUTABLE", "Candidate/shadow runtime cannot establish an executable readback precommit.");
          result = this.engine.submitReadback(envelope.payload, { verifierAuthorizationEnvelopeSha256: sha256Json(envelope) }); break;
        case "AUTHORIZE_ACTUATION":
          invariant(!candidate, "CANDIDATE_NONEXECUTABLE", "Candidate/shadow runtime cannot authorize executable GUI actuation.");
          result = this.engine.authorizeActuation(envelope.payload, { authorizationEnvelopeSha256: sha256Json(envelope) }); break;
        case "PREPARE_HANDOFF_SUCCESSOR":
          invariant(!candidate, "CANDIDATE_NONEXECUTABLE", "Candidate/shadow runtime cannot precommit executable successor custody.");
          result = this.engine.prepareHandoffSuccessor(envelope.payload, { successorAuthorizationEnvelopeSha256: sha256Json(envelope) }); break;
        case "ATOMIC_HANDOFF":
          invariant(!candidate, "CANDIDATE_NONEXECUTABLE", "Candidate/shadow runtime cannot activate a successor.");
          result = this.engine.atomicHandoff(envelope.payload, { predecessorAuthorizationEnvelopeSha256: sha256Json(envelope) }); break;
        case "TICK":
          assertExactKeys(envelope.payload, [], "tick payload");
          result = { changed: this.engine.expire() }; break;
        default: throw new CustodyError("BROKER_OPERATION_UNKNOWN", "Unknown broker operation.");
      }
      this._enforceCapacityReserve(envelope.operation);
      const responseCore = {
        ok: true,
        terminal: result.terminal ?? `${envelope.operation}_COMMITTED`,
        executable: !candidate && !["REGISTER_RESOURCE_INSTANCE", "SUBMIT_READBACK", "TICK"].includes(envelope.operation),
        result
      };
      const commandEnvelopeSha256 = sha256Json(envelope);
      const commandReceipt = { commandId: envelope.commandId, commandEnvelopeSha256, responseCore, responseCoreSha256: sha256Json(responseCore) };
      const event = await this._commit(envelope.operation, result, commandReceipt, { onDurabilityStart: () => { commitStarted = true; } });
      const response = { ...responseCore, journalHead: { sequence: event.sequence, eventHash: event.eventHash } };
      this.commandReceipts.set(envelope.commandId, { commandEnvelopeSha256, response: cloneJson(response) });
      return response;
    } catch (error) {
      if (transactionSnapshot && !commitStarted) this.engine.restoreTransactionSnapshot(transactionSnapshot);
      return asErrorResult(error);
    }
  }

  async _validateActuation(request) {
    let transactionSnapshot = null;
    let commitStarted = false;
    try {
      assertExactKeys(request, ["protocolVersion", "operation", "actionAuthorizationId", "actionId", "leaseId", "epochId", "fence", "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256", "actionType", "requestedMode", "batchIndex", "batchCount", "eventCount", "challengeNonce"], "actuation validation request");
      invariant(typeof request.actionAuthorizationId === "string" && /^actauth_[0-9a-f]{32}$/u.test(request.actionAuthorizationId), "ACTUATION_AUTHORIZATION_ID_INVALID", "Actuation authorization ID must be opaque and canonical.");
      invariant(typeof request.actionId === "string" && /^act_[0-9a-f]{32}$/u.test(request.actionId), "ACTUATION_ID_INVALID", "Action ID must be opaque and canonical.");
      invariant(this.config.runtimeMode === "ACTIVE" && this.config.allowActivation === true, "RUNTIME_NOT_ACTIVE", "Actuation is denied outside active runtime.");
      invariant(request.requestedMode === "LIVE", "ACTUATION_MODE_DENIED", "Only explicit LIVE action reaches validation.");
      invariant(Number.isSafeInteger(request.batchIndex) && request.batchIndex >= 0 && Number.isSafeInteger(request.batchCount) && request.batchCount > request.batchIndex && request.batchCount <= 64, "ACTUATION_BATCH_INVALID", "Actuation batch is invalid.");
      invariant(Number.isSafeInteger(request.eventCount) && request.eventCount > 0 && request.eventCount <= 1024, "ACTUATION_EVENT_COUNT_INVALID", "Actuation event count is invalid.");
      for (const key of ["scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "actionPayloadDigestSha256", "expectedFocusDigestSha256"]) invariant(isSha256(request[key]), "ACTUATION_DIGEST_INVALID", `${key} must be SHA-256.`);
      invariant(typeof request.challengeNonce === "string" && /^[0-9a-f]{32}$/u.test(request.challengeNonce), "ACTUATION_CHALLENGE_INVALID", "Challenge nonce is invalid.");
      const lease = this.engine.leases.get(request.leaseId);
      invariant(lease && lease.scopeDigestSha256 === request.scopeDigestSha256, "ACTUATION_LEASE_BINDING_MISMATCH", "Action scope does not match lease.");
      const gui = lease.resources.find(({ resourceId, mode }) => resourceId.startsWith("GUI_SESSION:") && mode === "EXCLUSIVE");
      invariant(gui && gui.fence === request.fence, "ACTUATION_GUI_LEASE_REQUIRED", "Action requires exact GUI_SESSION exclusive fence.");
      transactionSnapshot = this.engine.transactionSnapshot();
      const reservation = this.engine.reserveActuationBatch({
        actionAuthorizationId: request.actionAuthorizationId,
        leaseId: lease.leaseId,
        protocolEpoch: request.epochId,
        resourceId: gui.resourceId,
        fence: request.fence,
        actionId: request.actionId,
        operationIntentSha256: request.operationIntentSha256,
        actionEnvelopeSha256: request.actionEnvelopeSha256,
        actionPayloadDigestSha256: request.actionPayloadDigestSha256,
        expectedFocusDigestSha256: request.expectedFocusDigestSha256,
        actionType: request.actionType,
        batchIndex: request.batchIndex,
        batchCount: request.batchCount,
        eventCount: request.eventCount,
        challengeNonce: request.challengeNonce
      });
      const response = validationResponse(request, "ALLOW", { reservationId: reservation.reservationId, validUntilUtc: reservation.validUntilUtc });
      this.engine.bindActuationValidationReceipt({ leaseId: lease.leaseId, reservationId: reservation.reservationId, validationReceiptSha256: response.validationReceiptSha256 });
      this._enforceCapacityReserve("ACTUATION_BATCH_RESERVED");
      await this._commit("ACTUATION_BATCH_RESERVED", {
        leaseId: lease.leaseId,
        actionAuthorizationId: request.actionAuthorizationId,
        actionId: request.actionId,
        operationIntentSha256: request.operationIntentSha256,
        actionEnvelopeSha256: request.actionEnvelopeSha256,
        expectedFocusDigestSha256: request.expectedFocusDigestSha256,
        fence: request.fence,
        reservationId: reservation.reservationId,
        batchIndex: request.batchIndex,
        batchCount: request.batchCount,
        eventCount: request.eventCount,
        challengeNonce: request.challengeNonce,
        validationReceiptSha256: response.validationReceiptSha256,
        validUntilUtc: reservation.validUntilUtc
      }, null, { onDurabilityStart: () => { commitStarted = true; } });
      return response;
    } catch (error) {
      if (transactionSnapshot && !commitStarted) this.engine.restoreTransactionSnapshot(transactionSnapshot);
      return validationResponse(request, "DENY", { reason: error.code ?? "ACTUATION_VALIDATION_FAILED" });
    }
  }

  async _reportActuation(request) {
    let transactionSnapshot = null;
    let commitStarted = false;
    try {
      assertExactKeys(request, [
        "protocolVersion", "operation", "actionAuthorizationId", "actionId", "leaseId", "reservationId", "epochId", "fence",
        "scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "expectedFocusDigestSha256",
        "batchIndex", "batchCount", "eventCount", "eventsPosted", "challengeNonce", "validationReceiptSha256",
        "result", "failureCode"
      ], "actuation report request");
      invariant(typeof request.actionAuthorizationId === "string" && /^actauth_[0-9a-f]{32}$/u.test(request.actionAuthorizationId), "ACTUATION_AUTHORIZATION_ID_INVALID", "Actuation report authorization ID is invalid.");
      invariant(typeof request.actionId === "string" && /^act_[0-9a-f]{32}$/u.test(request.actionId), "ACTUATION_ID_INVALID", "Action ID must be opaque and canonical.");
      invariant(typeof request.leaseId === "string" && /^lease_[0-9a-f]{32}$/u.test(request.leaseId), "ACTUATION_LEASE_ID_INVALID", "Actuation report lease ID is invalid.");
      invariant(typeof request.reservationId === "string" && /^actres_[0-9a-f]{32}$/u.test(request.reservationId), "ACTUATION_RESERVATION_ID_INVALID", "Actuation reservation ID is invalid.");
      invariant(this.config.runtimeMode === "ACTIVE" && this.config.allowActivation === true, "RUNTIME_NOT_ACTIVE", "Actuation report is denied outside active runtime.");
      for (const key of ["scopeDigestSha256", "operationIntentSha256", "actionEnvelopeSha256", "expectedFocusDigestSha256", "validationReceiptSha256"]) invariant(isSha256(request[key]), "ACTUATION_DIGEST_INVALID", `${key} must be SHA-256.`);
      invariant(typeof request.challengeNonce === "string" && /^[0-9a-f]{32}$/u.test(request.challengeNonce), "ACTUATION_CHALLENGE_INVALID", "Challenge nonce is invalid.");
      invariant(Number.isSafeInteger(request.batchIndex) && request.batchIndex >= 0 && Number.isSafeInteger(request.batchCount) && request.batchCount > request.batchIndex && request.batchCount <= 64, "ACTUATION_BATCH_INVALID", "Actuation report batch is invalid.");
      invariant(Number.isSafeInteger(request.eventCount) && request.eventCount > 0 && request.eventCount <= 1024 && Number.isSafeInteger(request.eventsPosted) && request.eventsPosted >= 0 && request.eventsPosted <= request.eventCount, "ACTUATION_REPORT_EVENT_COUNT_INVALID", "Actuation report event counts are invalid.");
      invariant(["POSTED_AWAITING_READBACK", "PARTIAL_OR_UNKNOWN"].includes(request.result), "ACTUATION_REPORT_RESULT_INVALID", "Actuation report result is invalid.");
      invariant(typeof request.failureCode === "string" && /^(?:NONE|[A-Z][A-Z0-9_]{1,127})$/u.test(request.failureCode), "ACTUATION_REPORT_FAILURE_CODE_INVALID", "Actuation report failure code is invalid.");
      const lease = this.engine.leases.get(request.leaseId);
      invariant(lease && lease.scopeDigestSha256 === request.scopeDigestSha256, "ACTUATION_LEASE_BINDING_MISMATCH", "Actuation report scope does not match lease.");
      transactionSnapshot = this.engine.transactionSnapshot();
      const reportRequestSha256 = sha256Json(request);
      const prior = this.engine.priorActuationReport({ leaseId: request.leaseId, reservationId: request.reservationId });
      if (prior !== null) {
        if (prior.reportRequestSha256 === reportRequestSha256) return prior.response;
        const conflict = this.engine.quarantineActuationReportConflict({
          leaseId: request.leaseId,
          reservationId: request.reservationId,
          conflictingReportRequestSha256: reportRequestSha256
        });
        await this._commit("ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED", {
          leaseId: request.leaseId,
          actionId: request.actionId,
          reservationId: request.reservationId,
          establishedReportRequestSha256: prior.reportRequestSha256,
          conflictingReportRequestSha256: reportRequestSha256,
          leaseState: conflict.leaseState
        }, null, { onDurabilityStart: () => { commitStarted = true; } });
        return asErrorResult(new CustodyError(
          "ACTUATION_REPORT_REUSE_CONFLICT_QUARANTINED",
          "Actuation reservation already has a different durable report; the lease is quarantined and the established report was not reinterpreted.",
          { leaseId: request.leaseId, reservationId: request.reservationId }
        ));
      }
      const result = this.engine.reportActuationBatch({
        leaseId: request.leaseId,
        reservationId: request.reservationId,
        validationReceiptSha256: request.validationReceiptSha256,
        actionAuthorizationId: request.actionAuthorizationId,
        actionId: request.actionId,
        operationIntentSha256: request.operationIntentSha256,
        actionEnvelopeSha256: request.actionEnvelopeSha256,
        expectedFocusDigestSha256: request.expectedFocusDigestSha256,
        protocolEpoch: request.epochId,
        fence: request.fence,
        batchIndex: request.batchIndex,
        batchCount: request.batchCount,
        eventCount: request.eventCount,
        challengeNonce: request.challengeNonce,
        result: request.result,
        eventsPosted: request.eventsPosted,
        failureCode: request.failureCode
      });
      const response = actuationReportResponse(request, result);
      this.engine.bindActuationReportReceipt({ leaseId: request.leaseId, reservationId: request.reservationId, reportRequestSha256, reportResponse: response });
      await this._commit("ACTUATION_BATCH_REPORTED", {
        leaseId: request.leaseId,
        actionAuthorizationId: request.actionAuthorizationId,
        actionId: request.actionId,
        reservationId: request.reservationId,
        reportRequestSha256,
        reportReceiptSha256: response.reportReceiptSha256,
        result: request.result,
        batchIndex: request.batchIndex,
        batchCount: request.batchCount,
        eventCount: request.eventCount,
        eventsPosted: request.eventsPosted,
        terminal: response.terminal,
        leaseState: response.leaseState,
        nextBatchIndex: response.nextBatchIndex
      }, null, { onDurabilityStart: () => { commitStarted = true; } });
      return response;
    } catch (error) {
      if (transactionSnapshot && !commitStarted) this.engine.restoreTransactionSnapshot(transactionSnapshot);
      return asErrorResult(error);
    }
  }

  _acceptSocket(socket) {
    if (this.activeSocketCount >= this.maxConcurrentConnections) {
      socket.destroy();
      return;
    }
    this.activeSocketCount += 1;
    let frame = Buffer.alloc(0);
    let finished = false;
    let counted = true;
    const releaseCount = () => {
      if (!counted) return;
      counted = false;
      this.activeSocketCount -= 1;
    };
    const abort = () => {
      finished = true;
      if (!socket.destroyed) socket.destroy();
    };

    socket.pause();
    socket.setTimeout(this.socketIdleTimeoutMs);
    socket.once("timeout", abort);
    socket.once("error", abort);
    socket.once("close", releaseCount);
    socket.on("data", (chunk) => {
      if (finished) return;
      frame = Buffer.concat([frame, chunk]);
      if (frame.length > MAX_REQUEST_BYTES) abort();
    });
    socket.once("end", async () => {
      if (finished) return;
      finished = true;
      socket.pause();
      let response;
      try {
        response = await this.dispatch(parseCanonicalBrokerFrame(frame));
      } catch (error) {
        response = asErrorResult(error);
      }
      if (!socket.destroyed) socket.end(`${canonicalize(response)}\n`);
    });
    socket.resume();
  }

  async listen() {
    invariant(this.server === null, "BROKER_ALREADY_LISTENING", "Broker is already listening.");
    const socketPath = this.config.socketPath;
    await ensureDirectoryTreeNoSymlinks(dirname(socketPath), 0o700);
    const parent = await lstat(dirname(socketPath));
    invariant(parent.isDirectory() && parent.uid === process.getuid() && (parent.mode & 0o077) === 0, "BROKER_SOCKET_PARENT_UNSAFE", "Socket parent must be a same-UID private real directory.", { mode: parent.mode & 0o777, uid: parent.uid });
    try {
      const metadata = await lstat(socketPath);
      invariant(false, "BROKER_SOCKET_COLLISION", "Configured socket path already exists; inspect and reconcile it explicitly rather than deleting it.", { isSocket: metadata.isSocket() });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    this.server = createServer({ allowHalfOpen: true }, (socket) => this._acceptSocket(socket));
    this.server.maxConnections = this.maxConcurrentConnections;
    this.server.on("error", () => { this.poisoned = true; });
    await new Promise((resolvePromise, reject) => {
      const previousUmask = process.umask(0o077);
      const failed = (error) => { process.umask(previousUmask); reject(error); };
      this.server.once("error", failed);
      this.server.listen({ path: socketPath, backlog: this.maxConcurrentConnections }, () => {
        this.server.off("error", failed);
        process.umask(previousUmask);
        resolvePromise();
      });
    });
    await chmod(socketPath, 0o600);
    this.expiryTimer = setInterval(() => {
      if (this.expirySweepPending) return;
      this.expirySweepPending = true;
      void this.sweepExpired().catch(() => { this.poisoned = true; }).finally(() => { this.expirySweepPending = false; });
    }, this.expirySweepIntervalMs);
    this.expiryTimer.unref();
    return this.status();
  }

  async closeServer() {
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer);
      this.expiryTimer = null;
    }
    await this.dispatchTail;
    if (this.server) {
      await new Promise((resolvePromise, reject) => this.server.close((error) => error ? reject(error) : resolvePromise()));
      this.server = null;
      try {
        const metadata = await lstat(this.config.socketPath);
        invariant(metadata.isSocket() && metadata.uid === process.getuid(), "BROKER_SOCKET_REPLACED", "Refusing to remove a socket path replaced by another file or owner.");
        await rm(this.config.socketPath);
      } catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    await this.releaseRuntimeOwnership();
  }
}

export async function runBroker(config, options = {}) {
  if (config.runtimeMode === "ACTIVE") {
    const sources = options.activeRuntimeSources;
    invariant(sources !== null && typeof sources === "object" && !Array.isArray(sources), "ACTIVE_RUNTIME_PROVENANCE_REQUIRED", "ACTIVE broker startup requires the exact source paths needed to reverify runtime provenance before journal or socket mutation.");
    assertExactKeys(sources, ["packageRoot", "configPath", "candidateConfigPath", "authorizationPath", "ownerPublicKeyPath", "admissionPath", "materializationProofPath", "startAdmissionProofPath", "startPermitPath", "cutoverProofPath"], "ACTIVE runtime source proof");
    invariant(Object.keys(sources).length === 10, "ACTIVE_RUNTIME_PROVENANCE_REQUIRED", "ACTIVE runtime provenance must include every required source path exactly once.");
    for (const [key, value] of Object.entries(sources)) invariant(typeof value === "string" && value.length > 0, "ACTIVE_RUNTIME_PROVENANCE_REQUIRED", "Every ACTIVE runtime provenance source must be one explicit nonempty path.", { key });
    const { verifyActiveRuntimeDerivation } = await import("./install.mjs");
    const provenance = await verifyActiveRuntimeDerivation({ ...sources, config });
    const { activeRuntimeProvenanceSha256, ...provenanceCore } = provenance ?? {};
    invariant(
      provenance?.schemaVersion === "1.0" && provenance.documentClass === "SECTOR10_ACTIVE_RUNTIME_DERIVATION_PROOF" && provenance.terminal === "ACTIVE_RUNTIME_SIGNED_DERIVATION_REVERIFIED" && provenance.configCanonicalSha256 === sha256Json(config) && isSha256(activeRuntimeProvenanceSha256) && activeRuntimeProvenanceSha256 === sha256Json(provenanceCore),
      "ACTIVE_RUNTIME_PROVENANCE_REQUIRED",
      "Production ACTIVE broker startup requires deterministic re-verification of the exact shadow candidate, signed Owner authorization, Owner key, package manifest, and active configuration."
    );
  }
  const { activeRuntimeSources: _activeRuntimeSources, ...brokerOptions } = options;
  const broker = new CustodyBroker(config, brokerOptions);
  try {
    await broker.initialize();
    await broker.listen();
  } catch (error) {
    await broker.closeServer().catch(() => {});
    throw error;
  }
  return broker;
}
