import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson } from "../src/canonical.mjs";
import { signResultEnvelope } from "../src/envelope.mjs";
import { ResultWorker, loadVerifiedResultPointer } from "../src/result-worker.mjs";
import { consumeInvocationPermit, installRuntimeLease } from "../src/runtime-lease.mjs";
import { DurableSpool } from "../src/spool.mjs";
import { fixture, validEnvelope, validLease, validLeaseInstallOptions, FakeRedis, fixtureAenLoader } from "./helpers.mjs";

test("signed result returns to the originating root exactly once", async () => {
  const f = await fixture();
  const task = validEnvelope({ from: "C0", to: "A0", key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  const outgoing = await spool.writeEnvelope("outgoing", "C0", task);
  const unsigned = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_RESULT_ENVELOPE",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    taskId: task.taskId,
    producerRoot: "A0",
    createdAtUtc: new Date().toISOString(),
    terminal: task.task.expectedTerminal,
    resultSha256: "f".repeat(64),
    artifacts: [],
    aenReceiptRequired: true,
    semanticOutcomeEstablished: false,
    custodyTransferred: false,
  };
  const result = signResultEnvelope(unsigned, f.keys.A0);
  const spooled = await spool.writeEnvelope("results", "A0", result);
  const lease = validLease({ root: "C0", hostConfig: f.configuration.host });
  await installRuntimeLease(f.directory, lease, "C0", f.configuration.host, f.configuration.policy, validLeaseInstallOptions({ hostConfig: f.configuration.host, lease }));
  const redis = new FakeRedis();
  const sent = [];
  const worker = new ResultWorker({
    root: "C0",
    policy: f.configuration.policy,
    hostConfig: f.configuration.host,
    registry: f.registry,
    spool,
    redis,
    agentastic: {
      async sendResultDirective(root, taskId, digest) {
        sent.push({ root, taskId, digest });
        return { terminalId: f.configuration.host.agentastic.roots[root].terminalId, instanceId: "1", directive: `SECTOR9_RESULT ${taskId} ${digest}; run agng-sector9 consume-result --root ${root} --task ${taskId} --sha256 ${digest}`, stdout: "ok", stderr: "" };
      }
    },
    runtimeRoot: f.directory,
    loadAenReadback: fixtureAenLoader,
  });
  const entry = { id: "1-0", fields: { taskId: task.taskId, resultEnvelopeSha256: spooled.sha256, producerRoot: "A0", resultPath: spooled.path } };
  assert.equal((await worker.processEntry(entry)).delivered, true);
  assert.equal(sent.length, 1);
  assert.equal((await worker.processEntry({ ...entry, id: "2-0" })).terminal, "DUPLICATE_RESULT_DELIVERY_SUPPRESSED");
  assert.equal(sent.length, 1);
  const pointer = JSON.parse(await readFile(resolve(f.directory, "results", "C0", task.taskId, `A0.${spooled.sha256}.json`), "utf8"));
  assert.equal(pointer.originalTaskEnvelopeSha256, outgoing.sha256);
  assert.equal(pointer.semanticOutcomeEstablished, false);
  assert.equal(pointer.custodyTransferred, false);
  assert.ok(canonicalJson(pointer).includes(spooled.sha256));
  const loaded = await loadVerifiedResultPointer({ runtimeRoot: f.directory, root: "C0", taskId: task.taskId, resultEnvelopeSha256: spooled.sha256, policy: f.configuration.policy, registry: f.registry, spool, loadAenReadback: fixtureAenLoader });
  assert.equal(loaded.result.resultSha256, "f".repeat(64));
  assert.equal(loaded.task.taskId, task.taskId);

  pointer.originalTaskEnvelopeSha256 = "0".repeat(64);
  await (await import("../src/canonical.mjs")).atomicWrite(resolve(f.directory, "results", "C0", task.taskId, `A0.${spooled.sha256}.json`), canonicalJson(pointer), 0o600);
  await assert.rejects(loadVerifiedResultPointer({ runtimeRoot: f.directory, root: "C0", taskId: task.taskId, resultEnvelopeSha256: spooled.sha256, policy: f.configuration.policy, registry: f.registry, spool, loadAenReadback: fixtureAenLoader }), /ORIGINAL_TASK_BINDING/);
});

test("result from a root not named by the outgoing task is rejected", async () => {
  const f = await fixture();
  const task = validEnvelope({ from: "C0", to: "A0", key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  await spool.writeEnvelope("outgoing", "C0", task);
  const result = signResultEnvelope({
    schemaVersion: "1.0", documentClass: "SECTOR9_RESULT_ENVELOPE", protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    taskId: task.taskId, producerRoot: "G0", createdAtUtc: new Date().toISOString(), terminal: task.task.expectedTerminal,
    resultSha256: "f".repeat(64), artifacts: [], aenReceiptRequired: true, semanticOutcomeEstablished: false, custodyTransferred: false,
  }, f.keys.G0);
  const spooled = await spool.writeEnvelope("results", "G0", result);
  const redis = new FakeRedis();
  const worker = new ResultWorker({ root: "C0", policy: f.configuration.policy, hostConfig: f.configuration.host, registry: f.registry, spool, redis, agentastic: { async sendResultDirective() { throw new Error("must not send"); } }, runtimeRoot: f.directory, loadAenReadback: fixtureAenLoader });
  const outcome = await worker.processEntry({ id: "1-0", fields: { taskId: task.taskId, resultEnvelopeSha256: spooled.sha256, producerRoot: "G0", resultPath: spooled.path } });
  assert.equal(outcome.terminal, "RESULT_DELIVERY_RECONCILIATION_REQUIRED");
  assert.match(outcome.error, /RESULT_PRODUCER_NOT_TASK_RECIPIENT/);
});

test("pre-provider permit exhaustion releases result claim for explicit recovery", async () => {
  const f = await fixture();
  const task = validEnvelope({ from: "C0", to: "A0", key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  await spool.writeEnvelope("outgoing", "C0", task);
  const result = signResultEnvelope({
    schemaVersion: "1.0", documentClass: "SECTOR9_RESULT_ENVELOPE", protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    taskId: task.taskId, producerRoot: "A0", createdAtUtc: new Date().toISOString(), terminal: task.task.expectedTerminal,
    resultSha256: "f".repeat(64), artifacts: [], aenReceiptRequired: true, semanticOutcomeEstablished: false, custodyTransferred: false,
  }, f.keys.A0);
  const spooled = await spool.writeEnvelope("results", "A0", result);
  const lease = validLease({ root: "C0", hostConfig: f.configuration.host, maximumDeliveries: 1 });
  await installRuntimeLease(f.directory, lease, "C0", f.configuration.host, f.configuration.policy, validLeaseInstallOptions({ hostConfig: f.configuration.host, lease }));
  await consumeInvocationPermit(f.directory, lease, { taskId: task.taskId, envelopeSha256: spooled.sha256, purpose: "RESULT_DELIVERY" });
  const redis = new FakeRedis();
  const worker = new ResultWorker({ root: "C0", policy: f.configuration.policy, hostConfig: f.configuration.host, registry: f.registry, spool, redis, agentastic: { async sendResultDirective() { throw new Error("must not run"); } }, runtimeRoot: f.directory, loadAenReadback: fixtureAenLoader });
  const outcome = await worker.processEntry({ id: "1-0", fields: { taskId: task.taskId, resultEnvelopeSha256: spooled.sha256, producerRoot: "A0", resultPath: spooled.path } });
  assert.equal(outcome.terminal, "RESULT_DELIVERY_RECONCILIATION_REQUIRED");
  assert.equal(redis.resultDeliveries.has(`${task.taskId}:${spooled.sha256}`), false);
  assert.equal(redis.slot, null);
});
