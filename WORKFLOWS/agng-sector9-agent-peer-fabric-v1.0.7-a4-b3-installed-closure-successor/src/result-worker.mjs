import { lstat, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { validateResultEnvelope, verifyResultEnvelopeSignature, verifyTaskEnvelopeSignature } from "./envelope.mjs";
import { ROOTS, SHA256_RE, TASK_ID_RE } from "./constants.mjs";
import { assertExactKeys, assertIsoUtc, parseStrictJson, publicError } from "./security.mjs";
import { consumeInvocationPermit, loadRuntimeLease } from "./runtime-lease.mjs";
import { readLiveAenReadback, validateTaskEnvelopeWithLiveAen } from "./worker.mjs";

export class ResultWorker {
  constructor({ root, policy, hostConfig, registry, spool, redis, agentastic, runtimeRoot, telemetry = null, loadAenReadback = readLiveAenReadback }) {
    this.root = root;
    this.policy = policy;
    this.hostConfig = hostConfig;
    this.registry = registry;
    this.spool = spool;
    this.redis = redis;
    this.agentastic = agentastic;
    this.runtimeRoot = runtimeRoot;
    this.telemetry = telemetry;
    this.loadAenReadback = loadAenReadback;
    this.consumer = `${root.toLowerCase()}-results-${process.pid}`;
  }

  async processEntry(entry) {
    const { taskId, resultEnvelopeSha256, producerRoot, resultPath } = entry.fields;
    let slotClaimed = false;
    let deliveryClaimed = false;
    let providerAttemptStarted = false;
    try {
      const result = await this.spool.readEnvelope(resultPath, resultEnvelopeSha256);
      validateResultEnvelope(result);
      if (result.taskId !== taskId || result.producerRoot !== producerRoot || producerRoot === this.root) throw new Error("RESULT_POINTER_BINDING_MISMATCH");
      const producer = this.registry.peers[producerRoot];
      if (!producer) throw new Error("RESULT_PRODUCER_NOT_TRUSTED");
      verifyResultEnvelopeSignature(result, producer.publicKeyPem);
      const outgoing = await this.spool.listEnvelopes("outgoing", this.root, taskId);
      if (outgoing.length !== 1) throw new Error("RESULT_OUTGOING_TASK_CARDINALITY_INVALID");
      const task = await this.spool.readEnvelope(outgoing[0].path, outgoing[0].envelopeSha256);
      validateTaskEnvelopeWithLiveAen(task, this.policy, { loadAenReadback: this.loadAenReadback });
      verifyTaskEnvelopeSignature(task, this.registry.peers[this.root].publicKeyPem);
      if (!task.recipientRoots.includes(producerRoot)) throw new Error("RESULT_PRODUCER_NOT_TASK_RECIPIENT");
      if (result.terminal !== task.task.expectedTerminal && !/^(?:BLOCKED|FAILED|UNKNOWN|RECUSAL)_/.test(result.terminal)) throw new Error("RESULT_TERMINAL_NOT_ADMITTED");
      const lease = await loadRuntimeLease(this.runtimeRoot, this.root, this.hostConfig, this.policy, task);
      const ttlSeconds = Math.max(1, Math.ceil((Date.parse(task.expiresAtUtc) - Date.now()) / 1000));
      const slotValue = `result:${taskId}:${resultEnvelopeSha256}`;
      const currentSlot = await this.redis.getRootSlot(this.root);
      if (currentSlot === slotValue) {
        await this.redis.ackResult(this.root, entry.id);
        return { taskId, terminal: "DUPLICATE_RESULT_DELIVERY_SUPPRESSED", delivered: false };
      }
      if (!(await this.redis.claimRootSlot(this.root, slotValue, ttlSeconds))) {
        await this.redis.ackResult(this.root, entry.id);
        return { taskId, terminal: "RESULT_ROOT_CAPACITY_OCCUPIED_RECOVERY_REQUIRED", delivered: false };
      }
      slotClaimed = true;
      const budget = Math.min(lease.maximumDeliveries, this.policy.automaticDelivery.maxAutomaticDeliveriesPerRootPerHour);
      if (!(await this.redis.consumeHourlyBudget(this.root, budget))) {
        await this.redis.releaseRootSlot(this.root, slotValue);
        slotClaimed = false;
        await this.redis.ackResult(this.root, entry.id);
        return { taskId, terminal: "RESULT_DELIVERY_RATE_LIMIT_RECOVERY_REQUIRED", delivered: false };
      }
      if (!(await this.redis.claimResultDelivery(taskId, resultEnvelopeSha256, ttlSeconds))) {
        await this.redis.releaseRootSlot(this.root, slotValue);
        slotClaimed = false;
        await this.redis.ackResult(this.root, entry.id);
        return { taskId, terminal: "DUPLICATE_RESULT_DELIVERY_SUPPRESSED", delivered: false };
      }
      deliveryClaimed = true;
      const permit = await consumeInvocationPermit(this.runtimeRoot, lease, { taskId, envelopeSha256: resultEnvelopeSha256, purpose: "RESULT_DELIVERY" });
      const pointer = {
        schemaVersion: "1.0",
        documentClass: "SECTOR9_RESULT_POINTER",
        receivedAtUtc: new Date().toISOString(),
        recipientRoot: this.root,
        producerRoot,
        taskId,
        resultEnvelopeSha256,
        resultPath,
        originalTaskEnvelopeSha256: outgoing[0].envelopeSha256,
        invocationPermitId: permit.permitId,
        semanticOutcomeEstablished: false,
        custodyTransferred: false,
      };
      const pointerPath = resolve(this.runtimeRoot, "results", this.root, taskId, `${producerRoot}.${resultEnvelopeSha256}.json`);
      await atomicWrite(pointerPath, canonicalJson(pointer), 0o600);
      providerAttemptStarted = true;
      const sent = await this.agentastic.sendResultDirective(this.root, taskId, resultEnvelopeSha256);
      const receipt = {
        schemaVersion: "1.0",
        documentClass: "SECTOR9_AGENTASTIC_RESULT_DELIVERY_RECEIPT",
        deliveredAtUtc: new Date().toISOString(),
        root: this.root,
        taskId,
        resultEnvelopeSha256,
        terminalId: sent.terminalId,
        instanceId: sent.instanceId,
        directiveSha256: sha256(sent.directive),
        invocationPermitId: permit.permitId,
        invocationPermitConsumptionSha256: sha256(canonicalJson(permit)),
        deliveryEstablishesSemanticOutcome: false,
        deliveryEstablishesAenAuthority: false,
      };
      await atomicWrite(resolve(this.runtimeRoot, "deliveries", this.root, `${taskId}.${producerRoot}.${resultEnvelopeSha256}.result.json`), canonicalJson(receipt), 0o600);
      await this.redis.ackResult(this.root, entry.id);
      await this.redis.releaseRootSlot(this.root, slotValue);
      slotClaimed = false;
      await this.telemetry?.emit("agentastic.result.delivered", { taskId, producerRoot });
      return { taskId, terminal: "AGENTASTIC_RESULT_DELIVERED_AWAITING_ROOT_AEN_RECEIPT", delivered: true };
    } catch (error) {
      if (deliveryClaimed && !providerAttemptStarted) await this.redis.releaseResultDelivery(taskId, resultEnvelopeSha256).catch(() => undefined);
      if (slotClaimed && !providerAttemptStarted) await this.redis.releaseRootSlot(this.root, `result:${taskId}:${resultEnvelopeSha256}`).catch(() => undefined);
      if (taskId) await this.redis.ackResult(this.root, entry.id).catch(() => undefined);
      return { taskId, terminal: "RESULT_DELIVERY_RECONCILIATION_REQUIRED", delivered: false, error: publicError(error) };
    }
  }

  async run(signal) {
    await this.redis.ensureResultConsumerGroup(this.root);
    while (!signal.aborted) {
      let entries;
      try { entries = await this.redis.readResultGroup(this.root, this.consumer, { blockMs: 3_000, count: 1 }); }
      catch (error) {
        if (signal.aborted) break;
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
        continue;
      }
      for (const entry of entries) await this.processEntry(entry);
    }
  }
}

export async function loadVerifiedResultPointer({ runtimeRoot, root, taskId, resultEnvelopeSha256, policy, registry, spool, loadAenReadback = readLiveAenReadback }) {
  if (!ROOTS.includes(root) || !TASK_ID_RE.test(taskId) || !SHA256_RE.test(resultEnvelopeSha256)) throw new Error("RESULT_POINTER_LOOKUP_IDENTIFIER_INVALID");
  const directory = resolve(runtimeRoot, "results", root, taskId);
  const files = await readdir(directory, { withFileTypes: true });
  const matches = files.filter((entry) => entry.isFile() && entry.name.endsWith(`.${resultEnvelopeSha256}.json`));
  if (matches.length !== 1) throw new Error("RESULT_POINTER_CARDINALITY_INVALID");
  const pointerPath = resolve(directory, matches[0].name);
  const stat = await lstat(pointerPath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 16_384) throw new Error("RESULT_POINTER_FILE_INVALID");
  const pointerBytes = await readFile(pointerPath);
  const pointer = parseStrictJson(pointerBytes.toString("utf8"), "Result pointer");
  if (canonicalJson(pointer) !== pointerBytes.toString("utf8")) throw new Error("RESULT_POINTER_NOT_CANONICAL");
  assertExactKeys(pointer, ["schemaVersion", "documentClass", "receivedAtUtc", "recipientRoot", "producerRoot", "taskId", "resultEnvelopeSha256", "resultPath", "originalTaskEnvelopeSha256", "invocationPermitId", "semanticOutcomeEstablished", "custodyTransferred"], [], "Result pointer");
  assertIsoUtc(pointer.receivedAtUtc, "result pointer receivedAtUtc");
  if (pointer.schemaVersion !== "1.0" || pointer.documentClass !== "SECTOR9_RESULT_POINTER" || pointer.recipientRoot !== root || !ROOTS.includes(pointer.producerRoot) || pointer.producerRoot === root || pointer.taskId !== taskId || pointer.resultEnvelopeSha256 !== resultEnvelopeSha256 || !SHA256_RE.test(pointer.originalTaskEnvelopeSha256) || !/^s9permit_[0-9a-f]{32}$/.test(pointer.invocationPermitId) || pointer.semanticOutcomeEstablished !== false || pointer.custodyTransferred !== false) throw new Error("RESULT_POINTER_INVALID");
  if (matches[0].name !== `${pointer.producerRoot}.${resultEnvelopeSha256}.json`) throw new Error("RESULT_POINTER_FILENAME_BINDING_MISMATCH");
  const expectedResultPath = spool.envelopePath("results", pointer.producerRoot, taskId, resultEnvelopeSha256);
  if (resolve(pointer.resultPath) !== expectedResultPath) throw new Error("RESULT_POINTER_PATH_BINDING_MISMATCH");
  const result = await spool.readEnvelope(expectedResultPath, resultEnvelopeSha256);
  validateResultEnvelope(result);
  if (result.taskId !== taskId || result.producerRoot !== pointer.producerRoot) throw new Error("RESULT_ENVELOPE_POINTER_BINDING_MISMATCH");
  const producer = registry.peers[result.producerRoot];
  if (!producer) throw new Error("RESULT_PRODUCER_NOT_TRUSTED");
  verifyResultEnvelopeSignature(result, producer.publicKeyPem);
  const outgoing = await spool.listEnvelopes("outgoing", root, taskId);
  if (outgoing.length !== 1 || outgoing[0].envelopeSha256 !== pointer.originalTaskEnvelopeSha256) throw new Error("RESULT_ORIGINAL_TASK_BINDING_MISMATCH");
  const task = await spool.readEnvelope(outgoing[0].path, outgoing[0].envelopeSha256);
  validateTaskEnvelopeWithLiveAen(task, policy, { loadAenReadback });
  verifyTaskEnvelopeSignature(task, registry.peers[root].publicKeyPem);
  if (!task.recipientRoots.includes(result.producerRoot)) throw new Error("RESULT_PRODUCER_NOT_TASK_RECIPIENT");
  if (result.terminal !== task.task.expectedTerminal && !/^(?:BLOCKED|FAILED|UNKNOWN|RECUSAL)_/.test(result.terminal)) throw new Error("RESULT_TERMINAL_NOT_ADMITTED");
  return { pointer, result, task, pointerSha256: sha256(pointerBytes), originalTaskEnvelopeSha256: outgoing[0].envelopeSha256 };
}
