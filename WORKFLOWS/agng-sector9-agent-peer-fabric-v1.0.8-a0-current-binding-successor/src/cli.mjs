#!/usr/bin/env node
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, newMessageId, newTaskId, sha256, sha256Json, signCanonical } from "./canonical.mjs";
import { loadConfiguration, PACKAGE_ROOT } from "./config.mjs";
import { ROOTS, TASK_ID_RE } from "./constants.mjs";
import { parseStrictJson, publicError } from "./security.mjs";
import { runDoctor } from "./doctor.mjs";
import { activateRuntime, installRuntime } from "./install.mjs";
import { runPeerService, loadRuntime } from "./service.mjs";
import { computeIdempotencyKey, validateContextCapsule, readTaskEnvelope, validateResultEnvelope, signResultEnvelope, signTaskEnvelope, verifyResultEnvelopeSignature, verifyTaskEnvelopeSignature } from "./envelope.mjs";
import { dispatchA2A, dispatchA2ACancel } from "./a2a.mjs";
import { readLiveAenReadback, validateTaskEnvelopeWithLiveAen } from "./worker.mjs";
import { TaskStore } from "./spool.mjs";
import { buildBenchmarkReceipt } from "./benchmark.mjs";
import { installRuntimeLease } from "./runtime-lease.mjs";
import { buildPreLeaseHealthReceipt } from "./pre-lease-health.mjs";
import { cutoverRuntime, rollbackRuntime } from "./cutover.mjs";
import { AgentasticAdapter } from "./agentastic.mjs";
import { loadVerifiedResultPointer } from "./result-worker.mjs";
import { verifyAgentCard } from "./cards.mjs";

const argv = process.argv.slice(2);
const command = argv.shift();
const flags = parseFlags(argv);

try {
  if (!command || ["help", "--help", "-h"].includes(command)) usage();
  else if (command === "doctor") await doctorCommand(flags);
  else if (command === "install-plan") await installPlanCommand(flags);
  else if (command === "install") await installCommand(flags);
  else if (command === "activate") await activateCommand(flags);
  else if (command === "pre-lease-health") await preLeaseHealthCommand(flags);
  else if (command === "install-lease") await installLeaseCommand(flags);
  else if (command === "peer") await peerCommand(flags);
  else if (command === "put-capsule") await putCapsuleCommand(flags);
  else if (command === "get-capsule") await getCapsuleCommand(flags);
  else if (command === "validate-task") await validateTaskCommand(flags);
  else if (command === "sign-task") await signTaskCommand(flags);
  else if (command === "prepare-smoke") await prepareSmokeCommand(flags);
  else if (command === "dispatch") await dispatchCommand(flags);
  else if (command === "cancel-task") await cancelTaskCommand(flags);
  else if (command === "consume") await consumeCommand(flags);
  else if (command === "result") await resultCommand(flags);
  else if (command === "consume-result") await consumeResultCommand(flags);
  else if (command === "recover-spool") await recoverCommand(flags);
  else if (command === "recover-results") await recoverResultsCommand(flags);
  else if (command === "smoke") await smokeCommand(flags);
  else if (command === "status") await statusCommand(flags);
  else if (command === "benchmark") await benchmarkCommand(flags);
  else if (command === "cutover") await cutoverCommand(flags);
  else if (command === "rollback") await rollbackCommand(flags);
  else throw new Error(`UNKNOWN_COMMAND:${command}`);
} catch (error) {
  process.stderr.write(`${canonicalJson({ terminal: "TYPED_NON_SUCCESS", command, error: publicError(error) })}`);
  process.exitCode = 1;
}

function parseFlags(args) {
  const out = {};
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index];
    if (!key.startsWith("--")) throw new Error(`UNEXPECTED_ARGUMENT:${key}`);
    const name = key.slice(2);
    const next = args[index + 1];
    if (next === undefined || next.startsWith("--")) out[name] = true;
    else { out[name] = next; index += 1; }
  }
  return out;
}

async function configFrom(flags) {
  return loadConfiguration(resolve(flags.config ?? resolve(PACKAGE_ROOT, "config/host-bound.v1.0.json")), resolve(flags.policy ?? resolve(PACKAGE_ROOT, "config/policy.v1.0.json")));
}

async function doctorCommand(flags) {
  const config = await configFrom(flags);
  const result = await runDoctor(config);
  if (flags.output) await (await import("./canonical.mjs")).atomicWrite(resolve(flags.output), canonicalJson(result), 0o600);
  process.stdout.write(canonicalJson(result));
  if (!result.ready) process.exitCode = 2;
}

async function installPlanCommand(flags) {
  const config = await configFrom(flags);
  process.stdout.write(canonicalJson({
    terminal: "SECTOR9_INSTALL_PLAN_ONLY",
    mutatesHost: false,
    order: ["VERIFY_PACKAGE", "AEN_APPROVE_AND_ACCEPT_G0_CUSTODY", "DOCTOR", "INSTALL", "A0_C0_VERIFY", "ACTIVATE", "SIX_EDGE_SMOKE", "RECOVERY", "BENCHMARK", "OWNER_CUTOVER"],
    runtimeRoot: config.runtimeRoot,
    launchAgents: ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"],
    externalSurfaceEffectsAuthorized: false,
  }));
}

async function installCommand(flags) {
  requireFlag(flags, "authority");
  const config = await configFrom(flags);
  const authority = parseStrictJson(await readFile(resolve(flags.authority), "utf8"), "Install authority");
  process.stdout.write(canonicalJson(await installRuntime(config, authority)));
}

async function activateCommand(flags) {
  requireFlag(flags, "authority");
  const config = await configFrom(flags);
  const authority = parseStrictJson(await readFile(resolve(flags.authority), "utf8"), "Activation authority");
  process.stdout.write(canonicalJson(await activateRuntime(config, authority)));
}

async function installLeaseCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "input");
  requireFlag(flags, "health");
  const config = await configFrom(flags);
  const lease = parseStrictJson(await readFile(resolve(flags.input), "utf8"), "Runtime lease");
  const preLeaseHealth = parseStrictJson(await readFile(resolve(flags.health), "utf8"), "Pre-lease health receipt");
  const packageVerification = await (await import("../scripts/package-lib.mjs")).verifyPackage(config.packageRoot);
  process.stdout.write(canonicalJson(await installRuntimeLease(config.runtimeRoot, lease, flags.root, config.host, config.policy, { preLeaseHealth, packageManifestSha256: packageVerification.manifestSha256 })));
}

async function preLeaseHealthCommand(flags) {
  requireFlag(flags, "aen-status");
  const config = await configFrom(flags);
  const evidence = parseStrictJson(await readFile(resolve(flags["aen-status"]), "utf8"), "Authenticated AEN status evidence");
  const receipt = await buildPreLeaseHealthReceipt(config, evidence);
  const bytes = canonicalJson(receipt);
  if (flags.output) await atomicWrite(resolve(flags.output), bytes, 0o600);
  process.stdout.write(bytes);
}

async function peerCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "config");
  requireFlag(flags, "policy");
  await runPeerService({ root: flags.root, configPath: resolve(flags.config), policyPath: resolve(flags.policy), runtimeRoot: flags.runtime ? resolve(flags.runtime) : undefined });
}

async function putCapsuleCommand(flags) {
  requireFlag(flags, "input");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const capsule = parseStrictJson(await readFile(resolve(flags.input), "utf8"), "Context capsule");
  validateContextCapsule(capsule);
  if (flags.layer && capsule.layer !== flags.layer) throw new Error("CAPSULE_LAYER_FLAG_MISMATCH");
  process.stdout.write(canonicalJson(await runtime.capsules.put(capsule)));
}

async function getCapsuleCommand(flags) {
  requireFlag(flags, "sha256");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const found = await runtime.capsules.get(flags.sha256);
  process.stdout.write(found.canonical);
}

async function validateTaskCommand(flags) {
  requireFlag(flags, "input");
  const config = await configFrom(flags);
  const envelope = await readTaskEnvelope(resolve(flags.input), config.policy, { loadAenReadback: readLiveAenReadback });
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_TASK_ENVELOPE_VALID", taskId: envelope.taskId, envelopeSha256: sha256(canonicalJson(envelope)), authorityEstablishedByValidation: false }));
}

async function signTaskCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "input");
  requireFlag(flags, "output");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const draft = parseStrictJson(await readFile(resolve(flags.input), "utf8"), "Unsigned task envelope");
  if (draft.signature !== undefined || draft.idempotencyKey !== undefined || draft.senderRoot !== flags.root) throw new Error("TASK_DRAFT_ROOT_SIGNATURE_OR_IDEMPOTENCY_INVALID");
  const unsigned = { ...draft, idempotencyKey: computeIdempotencyKey(draft) };
  const privatePem = await readFile(resolve(config.runtimeRoot, "keys", `${flags.root}.private.pem`), "utf8");
  const peer = runtime.registry.peers[flags.root];
  const signed = signTaskEnvelope(unsigned, { privatePem, keyId: peer.keyId, publicKeySha256: peer.publicKeySha256 });
  validateTaskEnvelopeWithLiveAen(signed, config.policy);
  verifyTaskEnvelopeSignature(signed, peer.publicKeyPem);
  await atomicWrite(resolve(flags.output), canonicalJson(signed), 0o600);
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_TASK_SIGNED_NOT_DISPATCHED", taskId: signed.taskId, envelopeSha256: sha256(canonicalJson(signed)), output: resolve(flags.output), authorityGrantedBySignature: false }));
}

async function prepareSmokeCommand(flags) {
  for (const name of ["root", "aen-directory", "l0", "l1", "directory"]) requireFlag(flags, name);
  requireRoot(flags.root);
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const l0 = parseStrictJson(await readFile(resolve(flags.l0), "utf8"), "Smoke L0 capsule");
  const l1 = parseStrictJson(await readFile(resolve(flags.l1), "utf8"), "Smoke L1 capsule");
  if (l0.layer !== "L0" || l1.layer !== "L1" || l0.producerRoot !== flags.root || l1.producerRoot !== flags.root) throw new Error("SMOKE_CAPSULE_BINDING_INVALID");
  const refs = [await runtime.capsules.put(l0), await runtime.capsules.put(l1)];
  const ttlSeconds = flags.ttl ? Number(flags.ttl) : 1800;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 60 || ttlSeconds > config.policy.task.maximumTtlSeconds) throw new Error("SMOKE_TTL_INVALID");
  const createdAtUtc = new Date().toISOString();
  const expiresAtUtc = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const privatePem = await readFile(resolve(config.runtimeRoot, "keys", `${flags.root}.private.pem`), "utf8");
  const peer = runtime.registry.peers[flags.root];
  await mkdir(resolve(flags.directory), { recursive: true, mode: 0o700 });
  const receipts = [];
  for (const target of ROOTS.filter((root) => root !== flags.root)) {
    const aen = parseStrictJson(await readFile(resolve(flags["aen-directory"], `${target}.json`), "utf8"), `${target} smoke execution AEN binding`);
    const scopes = [...new Set((aen.custody ?? []).map((item) => `${item.resource}:${item.mode}`))].sort();
    if (!scopes.length) throw new Error(`SMOKE_CUSTODY_SCOPES_REQUIRED:${target}`);
    const taskId = newTaskId();
    const unsigned = {
      schemaVersion: "1.0",
      documentClass: "SECTOR9_TASK_ENVELOPE",
      protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
      messageId: newMessageId(),
      taskId,
      idempotencyKey: "0".repeat(64),
      createdAtUtc,
      expiresAtUtc,
      senderRoot: flags.root,
      recipientRoots: [target],
      riskClass: "READ_ONLY",
      effectClass: "LOCAL_PROVIDER_INVOCATION",
      hopCount: 0,
      aen,
      task: {
        summary: `Verify Sector 9 non-mutating edge ${flags.root} to ${target}.`,
        objectiveSha256: sha256Json({ ceremony: "SECTOR9_SIX_EDGE_SMOKE", edge: `${flags.root}>${target}`, aenTaskId: aen.aenTaskId }),
        scopeSha256: sha256Json(scopes),
        scopes,
        dependsOn: [],
        concurrencyKeys: [`sector9-smoke-${flags.root.toLowerCase()}`],
        expectedTerminal: "SECTOR9_SMOKE_EDGE_VERIFIED",
        receiptQuorum: 2,
      },
      contextRefs: refs,
    };
    unsigned.idempotencyKey = computeIdempotencyKey(unsigned);
    const signed = signTaskEnvelope(unsigned, { privatePem, keyId: peer.keyId, publicKeySha256: peer.publicKeySha256 });
    validateTaskEnvelopeWithLiveAen(signed, config.policy);
    const path = resolve(flags.directory, `${flags.root}-to-${target}.json`);
    await atomicWrite(path, canonicalJson(signed), 0o600);
    receipts.push({ edge: `${flags.root}>${target}`, taskId, envelopeSha256: sha256(canonicalJson(signed)), path });
  }
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_ORIGIN_SMOKE_ENVELOPES_PREPARED_NOT_DISPATCHED", originRoot: flags.root, receipts, providerInvocationsExecuted: false }));
}

async function dispatchCommand(flags) {
  requireRoot(flags.from);
  requireRoot(flags.to);
  requireFlag(flags, "input");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const envelope = await readTaskEnvelope(resolve(flags.input), config.policy, { loadAenReadback: readLiveAenReadback });
  if (envelope.senderRoot !== flags.from || !envelope.recipientRoots.includes(flags.to)) throw new Error("DISPATCH_ROUTE_FLAG_MISMATCH");
  const sender = runtime.registry.peers[flags.from];
  verifyTaskEnvelopeSignature(envelope, sender.publicKeyPem);
  const spooled = await runtime.spool.writeEnvelope("outgoing", flags.from, envelope);
  const card = parseStrictJson(await readFile(resolve(config.runtimeRoot, "cards", `${flags.to}.agent-card.json`), "utf8"), "Recipient card");
  const recipientPeer = runtime.registry.peers[flags.to];
  const result = await dispatchA2A(card, envelope, { publicPem: recipientPeer.publicKeyPem, keyId: recipientPeer.keyId });
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_A2A_DISPATCH_ACCEPTED", taskId: envelope.taskId, outgoingSpoolSha256: spooled.sha256, a2aResult: result, authorityGrantedByDispatch: false }));
}

async function cancelTaskCommand(flags) {
  for (const name of ["from", "to", "task", "reason"]) requireFlag(flags, name);
  requireRoot(flags.from);
  requireRoot(flags.to);
  if (flags.from === flags.to || !TASK_ID_RE.test(flags.task)) throw new Error("CANCEL_ROUTE_OR_TASK_INVALID");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const privatePem = await readFile(resolve(config.runtimeRoot, "keys", `${flags.from}.private.pem`), "utf8");
  const peer = runtime.registry.peers[flags.from];
  const unsigned = { id: flags.task, requesterRoot: flags.from, reason: flags.reason, createdAtUtc: new Date().toISOString() };
  const cancellation = { ...unsigned, signature: { algorithm: "Ed25519", keyId: peer.keyId, publicKeySha256: peer.publicKeySha256, value: signCanonical(unsigned, privatePem) } };
  const card = parseStrictJson(await readFile(resolve(config.runtimeRoot, "cards", `${flags.to}.agent-card.json`), "utf8"), "Recipient card");
  const recipientPeer = runtime.registry.peers[flags.to];
  const task = await dispatchA2ACancel(card, cancellation, { publicPem: recipientPeer.publicKeyPem, keyId: recipientPeer.keyId });
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_CANCEL_REQUEST_RECORDED_REQUIRES_AEN_CANCEL_READBACK", task, aenCancellationEstablished: false }));
}

async function consumeCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "task");
  if (!TASK_ID_RE.test(flags.task)) throw new Error("TASK_ID_INVALID");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const store = new TaskStore(config.runtimeRoot, flags.root);
  const task = await store.get(flags.task);
  const envelopePath = runtime.spool.envelopePath("incoming", flags.root, flags.task, task.metadata.envelopeSha256);
  const envelope = await runtime.spool.readEnvelope(envelopePath, task.metadata.envelopeSha256);
  validateTaskEnvelopeWithLiveAen(envelope, config.policy);
  const sender = runtime.registry.peers[envelope.senderRoot];
  verifyTaskEnvelopeSignature(envelope, sender.publicKeyPem);
  const contexts = [];
  for (const ref of envelope.contextRefs.filter((item) => item.layer === "L0" || item.layer === "L1")) {
    const found = await runtime.capsules.get(ref.sha256);
    contexts.push(found.capsule);
  }
  process.stdout.write(canonicalJson({
    terminal: "SECTOR9_TASK_LOADED_REQUIRES_FRESH_AEN_READBACK",
    task: envelope,
    alwaysLoadedContext: contexts,
    nextRequired: "CALL_AEN_STATUS_VERIFY_EXACT_TASK_CUSTODY_EPOCH_FENCE_THEN_SIGNAL_START",
    aenAuthorityEstablishedByConsume: false,
    externalSurfaceEffectsAuthorized: false,
  }));
}

async function resultCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "task");
  requireFlag(flags, "input");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const store = new TaskStore(config.runtimeRoot, flags.root);
  const task = await store.get(flags.task);
  const envelopePath = runtime.spool.envelopePath("incoming", flags.root, flags.task, task.metadata.envelopeSha256);
  const envelope = await runtime.spool.readEnvelope(envelopePath, task.metadata.envelopeSha256);
  validateTaskEnvelopeWithLiveAen(envelope, config.policy);
  const unsigned = parseStrictJson(await readFile(resolve(flags.input), "utf8"), "Unsigned result");
  if (unsigned.taskId !== flags.task || unsigned.producerRoot !== flags.root) throw new Error("RESULT_TASK_OR_ROOT_MISMATCH");
  if (unsigned.terminal !== envelope.task.expectedTerminal && !/^(?:BLOCKED|FAILED|UNKNOWN|RECUSAL)_/.test(unsigned.terminal)) throw new Error("RESULT_TERMINAL_NOT_ADMITTED");
  const privatePem = await readFile(resolve(config.runtimeRoot, "keys", `${flags.root}.private.pem`), "utf8");
  const peer = runtime.registry.peers[flags.root];
  const signed = signResultEnvelope(unsigned, { privatePem, keyId: peer.keyId, publicKeySha256: peer.publicKeySha256 });
  validateResultEnvelope(signed);
  const spooled = await runtime.spool.writeEnvelope("results", flags.root, signed);
  await store.complete(flags.task, signed, spooled.sha256);
  await runtime.redis.enqueueResult(envelope.senderRoot, { taskId: flags.task, resultEnvelopeSha256: spooled.sha256, producerRoot: flags.root, resultPath: spooled.path });
  await runtime.redis.releaseRootSlot(flags.root, flags.task);
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_RESULT_SEALED_AEN_RECEIPT_REQUIRED", taskId: flags.task, resultEnvelopeSha256: spooled.sha256, semanticOutcomeEstablished: false, custodyTransferred: false }));
}

async function consumeResultCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "task");
  requireFlag(flags, "sha256");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const verified = await loadVerifiedResultPointer({ runtimeRoot: config.runtimeRoot, root: flags.root, taskId: flags.task, resultEnvelopeSha256: flags.sha256, policy: config.policy, registry: runtime.registry, spool: runtime.spool });
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_RESULT_LOADED_REQUIRES_AEN_RECEIPT", ...verified, nextRequired: "PUBLISH_AUTHORITATIVE_AEN_RECEIPT_AFTER_FRESH_AEN_READBACK", semanticOutcomeEstablished: false, custodyTransferred: false }));
}

async function recoverCommand(flags) {
  requireRoot(flags.root);
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const store = new TaskStore(config.runtimeRoot, flags.root);
  const recovered = [];
  for (const item of await runtime.spool.listIncoming(flags.root)) {
    const task = await store.get(item.taskId).catch(() => null);
    if (!task || ["TASK_STATE_COMPLETED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED", "TASK_STATE_FAILED", "TASK_STATE_WORKING"].includes(task.status.state)) continue;
    await runtime.redis.enqueue(flags.root, { taskId: item.taskId, envelopeSha256: item.envelopeSha256, spoolPath: item.path });
    recovered.push(item.taskId);
  }
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_SPOOL_RECOVERY_ENQUEUED", root: flags.root, recovered }));
}

async function recoverResultsCommand(flags) {
  requireRoot(flags.root);
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const recovered = [];
  for (const producerRoot of ROOTS.filter((root) => root !== flags.root)) {
    for (const item of await runtime.spool.listEnvelopes("results", producerRoot)) {
      const result = await runtime.spool.readEnvelope(item.path, item.envelopeSha256).catch(() => null);
      if (!result || result.producerRoot !== producerRoot) continue;
      const outgoing = await runtime.spool.listEnvelopes("outgoing", flags.root, result.taskId);
      if (outgoing.length !== 1) continue;
      const task = await runtime.spool.readEnvelope(outgoing[0].path, outgoing[0].envelopeSha256).catch(() => null);
      if (!task?.recipientRoots?.includes(producerRoot)) continue;
      await runtime.redis.enqueueResult(flags.root, { taskId: result.taskId, resultEnvelopeSha256: item.envelopeSha256, producerRoot, resultPath: item.path });
      recovered.push({ taskId: result.taskId, producerRoot, resultEnvelopeSha256: item.envelopeSha256 });
    }
  }
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_RESULT_SPOOL_RECOVERY_ENQUEUED", root: flags.root, recovered }));
}

async function smokeCommand(flags) {
  requireRoot(flags.root);
  requireFlag(flags, "directory");
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const targets = ROOTS.filter((root) => root !== flags.root);
  const receipts = [];
  for (const target of targets) {
    const path = resolve(flags.directory, `${flags.root}-to-${target}.json`);
    const envelope = await readTaskEnvelope(path, config.policy, { loadAenReadback: readLiveAenReadback });
    if (envelope.senderRoot !== flags.root || JSON.stringify(envelope.recipientRoots) !== JSON.stringify([target])) throw new Error(`SMOKE_ROUTE_INVALID:${flags.root}>${target}`);
    verifyTaskEnvelopeSignature(envelope, runtime.registry.peers[flags.root].publicKeyPem);
    const card = parseStrictJson(await readFile(resolve(config.runtimeRoot, "cards", `${target}.agent-card.json`), "utf8"), "Recipient card");
    const recipientPeer = runtime.registry.peers[target];
    const result = await dispatchA2A(card, envelope, { publicPem: recipientPeer.publicKeyPem, keyId: recipientPeer.keyId });
    receipts.push({ edge: `${flags.root}>${target}`, taskId: envelope.taskId, acceptedState: result.task?.status?.state ?? null, envelopeSha256: sha256(canonicalJson(envelope)) });
  }
  process.stdout.write(canonicalJson({ terminal: "SECTOR9_ORIGIN_TWO_EDGE_SMOKE_DISPATCHED_RESULTS_PENDING", originRoot: flags.root, receipts, externalSurfaceEffectsAuthorized: false }));
}

async function statusCommand(flags) {
  const config = await configFrom(flags);
  const runtime = await loadRuntime(config);
  const redis = await runtime.redis.ping().catch((error) => `ERROR:${publicError(error)}`);
  let agentastic;
  try {
    const live = await new AgentasticAdapter(config.host).resolveBindings();
    agentastic = { live: true, instanceId: String(live.instanceId), bindings: live.bindings };
  } catch (error) {
    agentastic = { live: false, error: publicError(error) };
  }
  const peers = {};
  for (const root of ROOTS) {
    const port = config.host.agentastic.roots[root].peerPort;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(2_000) });
      const text = await readBoundedFetchBody(response, 65_536);
      if (!response.ok || !String(response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw new Error(`AGENT_CARD_HTTP_INVALID:${response.status}`);
      const card = parseStrictJson(text, `${root} live Agent Card`);
      if (canonicalJson(card) !== text) throw new Error("AGENT_CARD_RESPONSE_NOT_CANONICAL");
      const trusted = runtime.registry.peers[root];
      verifyAgentCard(card, trusted.publicKeyPem, trusted.keyId);
      const cardSha256 = sha256(text);
      if (cardSha256 !== trusted.cardSha256) throw new Error("AGENT_CARD_RUNTIME_REGISTRY_MISMATCH");
      peers[root] = { reachable: true, verified: true, cardSha256 };
    } catch (error) { peers[root] = { reachable: false, error: publicError(error) }; }
  }
  let preferredBuildTransport = "PEACH_MCP";
  try {
    const pointer = parseStrictJson(await readFile(resolve(config.runtimeRoot, "preferred-transport.v1.json"), "utf8"), "Preferred transport pointer");
    if (["SECTOR9", "PEACH_MCP"].includes(pointer.preferredBuildTransport)) preferredBuildTransport = pointer.preferredBuildTransport;
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  process.stdout.write(canonicalJson({ schemaVersion: "1.0", documentClass: "SECTOR9_RUNTIME_STATUS", observedAtUtc: new Date().toISOString(), packageManifestSha256: (await import("../scripts/package-lib.mjs")).digest(await readFile(resolve(config.packageRoot, "MANIFEST.sha256"))), redis: { response: redis }, peers, agentastic, preferredBuildTransport, aenAuthorityEstablishedByThisStatus: false, externalSurfaceEffectsAuthorized: false }));
}

async function readBoundedFetchBody(response, maximumBytes) {
  if (!response.body) return "";
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maximumBytes) throw new Error("HTTP_RESPONSE_TOO_LARGE");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function benchmarkCommand(flags) {
  for (const name of ["corpus", "baseline", "candidate", "memory-budget-mb"]) requireFlag(flags, name);
  const corpus = parseStrictJson(await readFile(resolve(flags.corpus), "utf8"), "Benchmark corpus");
  const baseline = parseStrictJson(await readFile(resolve(flags.baseline), "utf8"), "Baseline rows");
  const candidate = parseStrictJson(await readFile(resolve(flags.candidate), "utf8"), "Candidate rows");
  const maximumRuntimeResidentMb = Number(flags["memory-budget-mb"]);
  process.stdout.write(canonicalJson(buildBenchmarkReceipt(corpus, baseline, candidate, { maximumRuntimeResidentMb })));
}

async function cutoverCommand(flags) {
  for (const name of ["authority", "benchmark", "verification-directory"]) requireFlag(flags, name);
  const config = await configFrom(flags);
  const authority = parseStrictJson(await readFile(resolve(flags.authority), "utf8"), "Cutover authority");
  process.stdout.write(canonicalJson(await cutoverRuntime(config, authority, resolve(flags.benchmark), resolve(flags["verification-directory"]))));
}

async function rollbackCommand(flags) {
  requireFlag(flags, "authority");
  const config = await configFrom(flags);
  const authority = parseStrictJson(await readFile(resolve(flags.authority), "utf8"), "Rollback authority");
  process.stdout.write(canonicalJson(await rollbackRuntime(config, authority)));
}

function requireRoot(root) { if (!ROOTS.includes(root)) throw new Error(`INVALID_ROOT:${root}`); }
function requireFlag(flags, name) { if (typeof flags[name] !== "string" || !flags[name]) throw new Error(`MISSING_FLAG:--${name}`); }
function usage() {
  process.stdout.write("agng-sector9 <doctor|install-plan|install|activate|pre-lease-health|install-lease|peer|put-capsule|get-capsule|validate-task|sign-task|prepare-smoke|dispatch|cancel-task|consume|result|consume-result|recover-spool|recover-results|smoke|status|benchmark|cutover|rollback>\n");
}
