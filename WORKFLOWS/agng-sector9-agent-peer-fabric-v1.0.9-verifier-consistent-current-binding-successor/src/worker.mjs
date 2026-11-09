import { lstat, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { AUTO_RISKS, assertRoot, HELD_RISKS, KEY_ID_RE, PROTOCOL, ROOTS, SHA256_RE } from "./constants.mjs";
import { validateTaskEnvelope, verifyTaskEnvelopeSignature } from "./envelope.mjs";
import { assertExactKeys, assertIsoUtc, parseStrictJson, publicError } from "./security.mjs";
import { consumeInvocationPermit, loadRuntimeLease } from "./runtime-lease.mjs";

export function defaultAenDatabasePath() {
  return process.env.AEN_MESH_DB || resolve(homedir(), ".aen-mesh", "state", "aen-continuity.sqlite3");
}

export function readLiveAenReadback({ databasePath = defaultAenDatabasePath() } = {}) {
  let db;
  try {
    db = new DatabaseSync(databasePath, { readOnly: true, timeout: 2000 });
    const epoch = db.prepare("SELECT epoch_id AS epochId, fence AS epochFence FROM epochs WHERE status = 'CURRENT' LIMIT 1").get();
    if (!epoch?.epochId || !Number.isInteger(epoch.epochFence)) throw new Error("AEN_AUTHORITY_STALE");
    const rows = db.prepare(
      `SELECT token_id AS tokenId, state, fence, resource, mode, expires_at AS expiresAtUtc
       FROM custody_tokens
       WHERE state = 'ACCEPTED' AND released_at IS NULL`,
    ).all();
    return {
      epochId: epoch.epochId,
      epochFence: epoch.epochFence,
      acceptedCustody: rows.map((row) => ({
        tokenId: row.tokenId,
        state: row.state,
        fence: row.fence,
        resource: row.resource,
        mode: row.mode,
        revision: 0,
        expiresAtUtc: row.expiresAtUtc,
      })),
    };
  } catch (error) {
    const message = String(error?.message ?? error);
    if (message === "AEN_AUTHORITY_STALE" || message.startsWith("AEN_AUTHORITY_STALE:")) throw error;
    throw new Error(`AEN_AUTHORITY_STALE:${message}`);
  } finally {
    try { db?.close(); } catch { /* read-only projection */ }
  }
}

export function validateTaskEnvelopeWithLiveAen(envelope, policy, options = {}) {
  const loader = options.loadAenReadback ?? readLiveAenReadback;
  const aenReadback = options.aenReadback ?? loader({ envelope });
  if (aenReadback === undefined) throw new Error("AEN_AUTHORITY_STALE");
  return validateTaskEnvelope(envelope, policy, { ...options, aenReadback });
}

export class PeerWorker {
  constructor({ root, policy, hostConfig, registry, spool, taskStore, redis, agentastic, runtimeRoot, telemetry = null, loadAenReadback = readLiveAenReadback }) {
    this.root = assertRoot(root);
    this.policy = policy;
    this.hostConfig = hostConfig;
    this.registry = registry;
    this.spool = spool;
    this.tasks = taskStore;
    this.redis = redis;
    this.agentastic = agentastic;
    this.runtimeRoot = runtimeRoot;
    this.telemetry = telemetry;
    this.loadAenReadback = loadAenReadback;
    this.consumer = `${root.toLowerCase()}-${process.pid}`;
  }

  async processEntry(entry) {
    const { taskId, envelopeSha256, spoolPath } = entry.fields;
    let envelope;
    let slotClaimed = false;
    let deliveryClaimed = false;
    let providerAttemptStarted = false;
    try {
      envelope = await this.spool.readEnvelope(spoolPath, envelopeSha256);
      validateTaskEnvelopeWithLiveAen(envelope, this.policy, { loadAenReadback: this.loadAenReadback });
      if (!envelope.recipientRoots.includes(this.root)) throw new Error("WORKER_RECIPIENT_MISMATCH");
      const peer = this.registry.peers[envelope.senderRoot];
      if (!peer) throw new Error("WORKER_SENDER_NOT_TRUSTED");
      verifyTaskEnvelopeSignature(envelope, peer.publicKeyPem);
      const currentTask = await this.tasks.get(taskId);
      if (currentTask.metadata.cancelRequestedByA2A === true) {
        await this.tasks.update(taskId, "TASK_STATE_INPUT_REQUIRED", { terminal: "A2A_CANCEL_REQUEST_REQUIRES_AEN_READBACK", redisEntryId: entry.id });
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "A2A_CANCEL_REQUEST_REQUIRES_AEN_READBACK", delivered: false };
      }
      if (HELD_RISKS.has(envelope.riskClass)) {
        await this.tasks.update(taskId, "TASK_STATE_INPUT_REQUIRED", { terminal: "HELD_FOR_EXISTING_AEN_GATE", redisEntryId: entry.id });
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "HELD_FOR_EXISTING_AEN_GATE", delivered: false };
      }
      if (!AUTO_RISKS.has(envelope.riskClass)) throw new Error("WORKER_RISK_POLICY_INVALID");
      const runtimeLease = await loadRuntimeLease(this.runtimeRoot, this.root, this.hostConfig, this.policy, envelope);
      const ttlSeconds = Math.max(1, Math.ceil((Date.parse(envelope.expiresAtUtc) - Date.now()) / 1000));
      const currentSlot = await this.redis.getRootSlot(this.root);
      if (currentSlot === taskId) {
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "DUPLICATE_DELIVERY_SUPPRESSED", delivered: false };
      }
      if (!(await this.redis.claimRootSlot(this.root, taskId, ttlSeconds))) {
        await this.tasks.update(taskId, "TASK_STATE_INPUT_REQUIRED", { terminal: "ROOT_CAPACITY_OCCUPIED", redisEntryId: entry.id });
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "ROOT_CAPACITY_OCCUPIED", delivered: false };
      }
      slotClaimed = true;
      const budget = Math.min(runtimeLease.maximumDeliveries, this.policy.automaticDelivery.maxAutomaticDeliveriesPerRootPerHour);
      if (!(await this.redis.consumeHourlyBudget(this.root, budget))) {
        await this.redis.releaseRootSlot(this.root, taskId);
        slotClaimed = false;
        await this.tasks.update(taskId, "TASK_STATE_INPUT_REQUIRED", { terminal: "AUTOMATIC_DELIVERY_RATE_LIMIT", redisEntryId: entry.id });
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "AUTOMATIC_DELIVERY_RATE_LIMIT", delivered: false };
      }
      const firstDelivery = await this.redis.claimDelivery(taskId, envelopeSha256, ttlSeconds);
      if (!firstDelivery) {
        await this.redis.releaseRootSlot(this.root, taskId);
        slotClaimed = false;
        await this.redis.ack(this.root, entry.id);
        return { taskId, terminal: "DUPLICATE_DELIVERY_SUPPRESSED", delivered: false };
      }
      deliveryClaimed = true;
      const permit = await consumeInvocationPermit(this.runtimeRoot, runtimeLease, { taskId, envelopeSha256, purpose: "TASK_DELIVERY" });
      providerAttemptStarted = true;
      const sent = await this.agentastic.sendDirective(this.root, taskId, envelopeSha256);
      const receipt = {
        schemaVersion: "1.0",
        documentClass: "SECTOR9_AGENTASTIC_DELIVERY_RECEIPT",
        deliveredAtUtc: new Date().toISOString(),
        root: this.root,
        taskId,
        envelopeSha256,
        terminalId: sent.terminalId,
        instanceId: sent.instanceId,
        directiveSha256: sha256(sent.directive),
        devStdoutSha256: sha256(sent.stdout ?? ""),
        invocationPermitId: permit.permitId,
        invocationPermitConsumptionSha256: sha256(canonicalJson(permit)),
        deliveryEstablishesTaskStart: false,
        deliveryEstablishesAenAuthority: false,
      };
      const receiptPath = resolve(this.runtimeRoot, "deliveries", this.root, `${taskId}.json`);
      await atomicWrite(receiptPath, canonicalJson(receipt), 0o600);
      await this.tasks.update(taskId, "TASK_STATE_WORKING", { terminal: "AGENTASTIC_DELIVERED_AWAITING_ROOT_AEN_RECHECK", deliveryReceiptSha256: sha256(canonicalJson(receipt)), redisEntryId: entry.id });
      await this.redis.ack(this.root, entry.id);
      await this.telemetry?.emit("agentastic.task.delivered", { taskId, terminalId: sent.terminalId, envelopeBytes: Number(entry.fields.envelopeBytes ?? 0) });
      return { taskId, terminal: "AGENTASTIC_DELIVERED_AWAITING_ROOT_AEN_RECHECK", delivered: true };
    } catch (error) {
      if (deliveryClaimed && !providerAttemptStarted) await this.redis.releaseDelivery(taskId, envelopeSha256).catch(() => undefined);
      if (slotClaimed && !providerAttemptStarted) await this.redis.releaseRootSlot(this.root, taskId).catch(() => undefined);
      if (taskId) await this.tasks.update(taskId, "TASK_STATE_INPUT_REQUIRED", { terminal: "DELIVERY_RECONCILIATION_REQUIRED", error: publicError(error), redisEntryId: entry.id }).catch(() => undefined);
      if (taskId) await this.redis.ack(this.root, entry.id).catch(() => undefined);
      return { taskId, terminal: "DELIVERY_RECONCILIATION_REQUIRED", delivered: false, error: publicError(error) };
    }
  }

  async run(signal) {
    await this.redis.ensureConsumerGroup(this.root);
    while (!signal.aborted) {
      let entries;
      try { entries = await this.redis.readGroup(this.root, this.consumer, { blockMs: 3_000, count: 1 }); }
      catch (error) {
        if (signal.aborted) break;
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
        continue;
      }
      for (const entry of entries) await this.processEntry(entry);
    }
  }
}

export async function loadRegistry(path) {
  const file = await lstat(path);
  if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size < 1 || file.size > 65_536) throw new Error("PEER_REGISTRY_FILE_INVALID");
  const bytes = await readFile(path, "utf8");
  const value = parseStrictJson(bytes, "Peer registry");
  if (canonicalJson(value) !== bytes) throw new Error("PEER_REGISTRY_NOT_CANONICAL");
  assertExactKeys(value, ["schemaVersion", "documentClass", "protocol", "createdAtUtc", "authorityGranted", "peers"], [], "Peer registry");
  assertIsoUtc(value.createdAtUtc, "registry.createdAtUtc");
  if (value.schemaVersion !== "1.0" || value.documentClass !== "SECTOR9_PEER_TRUST_REGISTRY" || value.protocol !== PROTOCOL || value.authorityGranted !== false) throw new Error("PEER_REGISTRY_INVALID");
  if (Object.keys(value.peers).sort().join(",") !== [...ROOTS].sort().join(",")) throw new Error("PEER_REGISTRY_ROOT_SET_INVALID");
  for (const root of ROOTS) {
    const peer = value.peers[root];
    assertExactKeys(peer, ["keyId", "publicKeySha256", "publicKeyPem", "cardSha256", "url"], [], `${root} registry peer`);
    const port = { C0: 8790, A0: 8791, G0: 8792 }[root];
    if (!KEY_ID_RE.test(peer.keyId) || !SHA256_RE.test(peer.publicKeySha256) || !SHA256_RE.test(peer.cardSha256) || peer.publicKeySha256 !== sha256(peer.publicKeyPem) || peer.keyId !== `sector9-${root}-${peer.publicKeySha256.slice(0, 16)}` || peer.url !== `http://127.0.0.1:${port}/a2a`) throw new Error(`PEER_REGISTRY_BINDING_INVALID:${root}`);
    if (!/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n$/.test(peer.publicKeyPem) || Buffer.byteLength(peer.publicKeyPem) > 512) throw new Error(`PEER_REGISTRY_KEY_INVALID:${root}`);
  }
  return value;
}
