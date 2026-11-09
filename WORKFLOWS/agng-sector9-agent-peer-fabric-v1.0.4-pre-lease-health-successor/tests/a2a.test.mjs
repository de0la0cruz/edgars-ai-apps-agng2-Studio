import test from "node:test";
import assert from "node:assert/strict";
import { DurableSpool, TaskStore } from "../src/spool.mjs";
import { A2APeer, dispatchA2A } from "../src/a2a.mjs";
import { canonicalJson, sha256, signCanonical } from "../src/canonical.mjs";
import { buildAgentCard } from "../src/cards.mjs";
import { fixture, validEnvelope, FakeRedis, fixtureAenLoader } from "./helpers.mjs";

test("A2A SendMessage seals before queue, deduplicates, lists, gets, and cancels", async (t) => {
  const f = await fixture();
  const redis = new FakeRedis();
  const spool = new DurableSpool(f.directory);
  const tasks = new TaskStore(f.directory, "A0");
  const peer = new A2APeer({ root: "A0", card: f.cards.A0, policy: f.configuration.policy, registry: f.registry, spool, taskStore: tasks, redis, loadAenReadback: fixtureAenLoader });
  const address = await peer.listen(0);
  t.after(() => peer.close());
  const envelope = validEnvelope({ key: f.keys.C0 });
  const host = structuredClone(f.configuration.host);
  host.agentastic.roots.A0.peerPort = address.port;
  const card = buildAgentCard("A0", host, f.keys.A0);
  const sent = await dispatchA2A(card, envelope, { publicPem: f.keys.A0.publicPem, keyId: f.keys.A0.keyId });
  assert.equal(sent.task.id, envelope.taskId);
  assert.equal(redis.entries.length, 1);
  const duplicate = await dispatchA2A(card, envelope, { publicPem: f.keys.A0.publicPem, keyId: f.keys.A0.keyId });
  assert.equal(duplicate.task.id, envelope.taskId);
  assert.equal(redis.entries.length, 1, "identical A2A replay must not enqueue a second delivery");
  const listed = await peer.handle("ListTasks", {});
  assert.equal(listed.totalSize, 1);
  assert.equal((await peer.handle("GetTask", { id: envelope.taskId })).id, envelope.taskId);
  const unsignedCancel = { id: envelope.taskId, requesterRoot: "C0", reason: "Owner requested a bounded cancellation check.", createdAtUtc: new Date().toISOString() };
  const cancel = { ...unsignedCancel, signature: { algorithm: "Ed25519", keyId: f.keys.C0.keyId, publicKeySha256: f.keys.C0.publicKeySha256, value: signCanonical(unsignedCancel, f.keys.C0.privatePem) } };
  const canceled = await peer.handle("CancelTask", { id: cancel.id, metadata: { agngCancellation: cancel } });
  assert.equal(canceled.status.state, "TASK_STATE_SUBMITTED");
  assert.equal(canceled.metadata.cancelRequestedByA2A, true);
  assert.equal(canceled.metadata.aenCancellationEstablished, false);
  await assert.rejects(peer.handle("CancelTask", { id: cancel.id, metadata: { agngCancellation: { ...cancel, requesterRoot: "G0" } } }), /not task origin|signature invalid/);
});

test("A2A rejects signature tamper and unsupported operations", async () => {
  const f = await fixture();
  const peer = new A2APeer({ root: "A0", card: f.cards.A0, policy: f.configuration.policy, registry: f.registry, spool: new DurableSpool(f.directory), taskStore: new TaskStore(f.directory, "A0"), redis: new FakeRedis(), loadAenReadback: fixtureAenLoader });
  const envelope = validEnvelope({ key: f.keys.C0 });
  envelope.task.summary = "Tampered after signature";
  const extension = "urn:agng:sector9:digest-reference:1.0";
  await assert.rejects(peer.sendMessage({
    message: {
      messageId: envelope.messageId,
      role: "ROLE_USER",
      parts: [{ data: { envelope }, mediaType: "application/json" }],
      extensions: [extension],
      metadata: { [extension]: { payloadSha256: sha256(canonicalJson(envelope)), authorityGrantedByA2A: false } }
    },
    configuration: { acceptedOutputModes: ["application/json"], historyLength: 0, returnImmediately: true }
  }), /SIGNATURE/);
  await assert.rejects(peer.handle("DeleteEverything", {}), /Unsupported/);
});

test("A2A v1 rejects legacy discriminators, metadata tamper, and conflicting concurrent task IDs", async () => {
  const f = await fixture();
  const redis = new FakeRedis();
  const peer = new A2APeer({ root: "A0", card: f.cards.A0, policy: f.configuration.policy, registry: f.registry, spool: new DurableSpool(f.directory), taskStore: new TaskStore(f.directory, "A0"), redis, loadAenReadback: fixtureAenLoader });
  const first = validEnvelope({ key: f.keys.C0 });
  const extension = "urn:agng:sector9:digest-reference:1.0";
  const paramsFor = (envelope) => ({
    message: {
      messageId: envelope.messageId,
      role: "ROLE_USER",
      parts: [{ data: { envelope }, mediaType: "application/json" }],
      extensions: [extension],
      metadata: { [extension]: { payloadSha256: digest(envelope), authorityGrantedByA2A: false } }
    },
    configuration: { acceptedOutputModes: ["application/json"], historyLength: 0, returnImmediately: true }
  });
  const legacy = paramsFor(first);
  legacy.message.kind = "message";
  await assert.rejects(peer.sendMessage(legacy), /additional property 'kind'/);
  const tamperedMetadata = paramsFor(first);
  tamperedMetadata.message.metadata[extension].payloadSha256 = "f".repeat(64);
  await assert.rejects(peer.sendMessage(tamperedMetadata), /binding mismatch/);

  const conflicting = validEnvelope({ key: f.keys.C0 });
  conflicting.task.summary = "A conflicting payload with the same task identifier.";
  const { signature: ignored, ...unsigned } = conflicting;
  conflicting.signature = { ...first.signature, value: signCanonical(unsigned, f.keys.C0.privatePem) };
  const attempts = await Promise.allSettled([
    ...Array.from({ length: 16 }, () => peer.sendMessage(paramsFor(first))),
    ...Array.from({ length: 16 }, () => peer.sendMessage(paramsFor(conflicting)))
  ]);
  assert.equal(attempts.filter((item) => item.status === "fulfilled").length, 16);
  assert.equal(attempts.filter((item) => item.status === "rejected").length, 16);
  assert.equal(redis.entries.length, 1);
});

function digest(value) {
  return sha256(canonicalJson(value));
}
