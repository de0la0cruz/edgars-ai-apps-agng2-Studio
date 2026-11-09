import test from "node:test";
import assert from "node:assert/strict";
import { DurableSpool, TaskStore } from "../src/spool.mjs";
import { PeerWorker } from "../src/worker.mjs";
import { consumeInvocationPermit, installRuntimeLease } from "../src/runtime-lease.mjs";
import { fixture, validEnvelope, validLease, validLeaseInstallOptions, FakeRedis, fixtureAenLoader } from "./helpers.mjs";

test("worker uses fixed Agentastic directive once under a current lease", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  const spooled = await spool.writeEnvelope("incoming", "A0", envelope);
  const tasks = new TaskStore(f.directory, "A0");
  await tasks.create(envelope, spooled.sha256);
  const lease = validLease({ root: "A0", hostConfig: f.configuration.host });
  await installRuntimeLease(f.directory, lease, "A0", f.configuration.host, f.configuration.policy, validLeaseInstallOptions({ hostConfig: f.configuration.host, lease }));
  const sent = [];
  const redis = new FakeRedis();
  const worker = new PeerWorker({ root: "A0", policy: f.configuration.policy, hostConfig: f.configuration.host, registry: f.registry, spool, taskStore: tasks, redis, agentastic: { async sendDirective(root, taskId, digest) { sent.push({ root, taskId, digest }); return { terminalId: f.configuration.host.agentastic.roots[root].terminalId, instanceId: "1", directive: `SECTOR9_TASK ${taskId} ${digest}; run agng-sector9 consume --root ${root} --task ${taskId}`, stdout: "ok", stderr: "" }; } }, runtimeRoot: f.directory, loadAenReadback: fixtureAenLoader });
  const entry = { id: "1-0", fields: { taskId: envelope.taskId, envelopeSha256: spooled.sha256, spoolPath: spooled.path } };
  assert.equal((await worker.processEntry(entry)).delivered, true);
  assert.equal(sent.length, 1);
  assert.equal((await worker.processEntry({ ...entry, id: "2-0" })).terminal, "DUPLICATE_DELIVERY_SUPPRESSED");
  assert.equal(sent.length, 1);
});

test("worker holds external task without invoking Agentastic", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0, riskClass: "EXTERNAL", effectClass: "EXTERNAL_EFFECT_REFERENCE" });
  const spool = new DurableSpool(f.directory);
  const spooled = await spool.writeEnvelope("incoming", "A0", envelope);
  const tasks = new TaskStore(f.directory, "A0");
  await tasks.create(envelope, spooled.sha256);
  const worker = new PeerWorker({ root: "A0", policy: f.configuration.policy, hostConfig: f.configuration.host, registry: f.registry, spool, taskStore: tasks, redis: new FakeRedis(), agentastic: { async sendDirective() { throw new Error("must not run"); } }, runtimeRoot: f.directory, loadAenReadback: fixtureAenLoader });
  const result = await worker.processEntry({ id: "1-0", fields: { taskId: envelope.taskId, envelopeSha256: spooled.sha256, spoolPath: spooled.path } });
  assert.equal(result.terminal, "HELD_FOR_EXISTING_AEN_GATE");
});

test("pre-provider permit exhaustion releases task delivery claim for lawful successor recovery", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  const spooled = await spool.writeEnvelope("incoming", "A0", envelope);
  const tasks = new TaskStore(f.directory, "A0");
  await tasks.create(envelope, spooled.sha256);
  const lease = validLease({ root: "A0", hostConfig: f.configuration.host, maximumDeliveries: 1 });
  await installRuntimeLease(f.directory, lease, "A0", f.configuration.host, f.configuration.policy, validLeaseInstallOptions({ hostConfig: f.configuration.host, lease }));
  await consumeInvocationPermit(f.directory, lease, { taskId: envelope.taskId, envelopeSha256: spooled.sha256, purpose: "TASK_DELIVERY" });
  const redis = new FakeRedis();
  const worker = new PeerWorker({ root: "A0", policy: f.configuration.policy, hostConfig: f.configuration.host, registry: f.registry, spool, taskStore: tasks, redis, agentastic: { async sendDirective() { throw new Error("must not run"); } }, runtimeRoot: f.directory, loadAenReadback: fixtureAenLoader });
  const result = await worker.processEntry({ id: "1-0", fields: { taskId: envelope.taskId, envelopeSha256: spooled.sha256, spoolPath: spooled.path } });
  assert.equal(result.terminal, "DELIVERY_RECONCILIATION_REQUIRED");
  assert.equal(redis.deliveries.has(envelope.taskId), false);
  assert.equal(redis.slot, null);
});
