import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { DurableSpool, TaskStore } from "../src/spool.mjs";
import { A2APeer } from "../src/a2a.mjs";
import { PeerWorker, readLiveAenReadback, validateTaskEnvelopeWithLiveAen } from "../src/worker.mjs";
import { readTaskEnvelope, validateTaskEnvelope } from "../src/envelope.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { fixture, validEnvelope, FakeRedis, fixtureAenReadback, fixtureAenLoader } from "./helpers.mjs";

function mutateReadback(envelope, mutate) {
  const readback = fixtureAenReadback(envelope);
  mutate(readback);
  return readback;
}

test("production wrapper refuses a missing live AEN readback", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, { loadAenReadback: () => undefined }), /AEN_AUTHORITY_STALE/);
  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, { loadAenReadback: () => null }), /AEN_AUTHORITY_STALE/);
  assert.throws(() => validateTaskEnvelope(envelope, f.configuration.policy), /AEN_AUTHORITY_STALE/);
  assert.throws(() => validateTaskEnvelope(envelope, f.configuration.policy, { aenReadback: null }), /AEN_AUTHORITY_STALE/);
});

test("readTaskEnvelope fail-closes when live AEN readback is absent, null, or mismatched", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  const directory = await mkdtemp(resolve(tmpdir(), "sector9-cli-readback-"));
  const path = resolve(directory, "task.json");
  await writeFile(path, canonicalJson(envelope));

  await assert.rejects(readTaskEnvelope(path, f.configuration.policy), /AEN_AUTHORITY_STALE/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, {}), /AEN_AUTHORITY_STALE/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, { aenReadback: null }), /AEN_AUTHORITY_STALE/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, { loadAenReadback: () => undefined }), /AEN_AUTHORITY_STALE/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, { loadAenReadback: () => null }), /AEN_AUTHORITY_STALE/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.aenTaskId = "aen_other"; }),
  }), /AEN_TASK_LIVE_READBACK/);
  await assert.rejects(readTaskEnvelope(path, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.epochId = "epoch_other"; }),
  }), /AEN_EPOCH_LIVE_READBACK/);

  const loaded = await readTaskEnvelope(path, f.configuration.policy, { loadAenReadback: fixtureAenLoader });
  assert.equal(loaded.taskId, envelope.taskId);
});

test("all three CLI envelope-read sites pass the live AEN loader and cannot omit it", async () => {
  const cli = await readFile(fileURLToPath(new URL("../src/cli.mjs", import.meta.url)), "utf8");
  const calls = [...cli.matchAll(/readTaskEnvelope\([^;]+?\{ loadAenReadback: readLiveAenReadback \}\)/g)];
  assert.equal([...cli.matchAll(/readTaskEnvelope\(/g)].length, 3);
  assert.equal(calls.length, 3);
  assert.doesNotMatch(cli, /readTaskEnvelope\([^;]+,\s*config\.policy\s*\)/);
  assert.match(cli, /validate-task[\s\S]*readTaskEnvelope[\s\S]*dispatch[\s\S]*readTaskEnvelope[\s\S]*smoke[\s\S]*readTaskEnvelope/);
});

test("live AEN readback rejects stale epoch, fence, token, state, resource, mode, revision, and expiry", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, { loadAenReadback: fixtureAenLoader });

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.epochId = "epoch_other"; }),
  }), /AEN_EPOCH_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.epochFence += 1; }),
  }), /AEN_EPOCH_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody = []; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].state = "OFFERED"; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].fence += 1; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].resource = "fs:/tmp/other"; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].mode = "WRITE"; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].revision += 1; }),
  }), /AEN_CUSTODY_LIVE_READBACK/);

  assert.throws(() => validateTaskEnvelopeWithLiveAen(envelope, f.configuration.policy, {
    loadAenReadback: () => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].expiresAtUtc = new Date(Date.now() + 8_000_000).toISOString(); }),
  }), /AEN_CUSTODY_LIVE_READBACK/);
});

test("worker default live projection does not accept a fixture envelope", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  const spool = new DurableSpool(f.directory);
  const spooled = await spool.writeEnvelope("incoming", "A0", envelope);
  const tasks = new TaskStore(f.directory, "A0");
  await tasks.create(envelope, spooled.sha256);
  const worker = new PeerWorker({
    root: "A0",
    policy: f.configuration.policy,
    hostConfig: f.configuration.host,
    registry: f.registry,
    spool,
    taskStore: tasks,
    redis: new FakeRedis(),
    agentastic: { async sendDirective() { throw new Error("must not run"); } },
    runtimeRoot: f.directory,
  });
  const outcome = await worker.processEntry({ id: "1-0", fields: { taskId: envelope.taskId, envelopeSha256: spooled.sha256, spoolPath: spooled.path } });
  assert.equal(outcome.delivered, false);
  assert.match(outcome.error, /AEN_EPOCH_LIVE_READBACK|AEN_CUSTODY_LIVE_READBACK|AEN_AUTHORITY_STALE/);
});

test("A2A SendMessage refuses a live readback that does not match bound custody", async () => {
  const f = await fixture();
  const peer = new A2APeer({
    root: "A0",
    card: f.cards.A0,
    policy: f.configuration.policy,
    registry: f.registry,
    spool: new DurableSpool(f.directory),
    taskStore: new TaskStore(f.directory, "A0"),
    redis: new FakeRedis(),
    loadAenReadback: ({ envelope } = {}) => mutateReadback(envelope, (readback) => { readback.acceptedCustody[0].state = "RELEASED"; }),
  });
  const envelope = validEnvelope({ key: f.keys.C0 });
  const extension = "urn:agng:sector9:digest-reference:1.0";
  await assert.rejects(peer.sendMessage({
    message: {
      messageId: envelope.messageId,
      role: "ROLE_USER",
      parts: [{ data: { envelope }, mediaType: "application/json" }],
      extensions: [extension],
      metadata: { [extension]: { payloadSha256: sha256(canonicalJson(envelope)), authorityGrantedByA2A: false } },
    },
    configuration: { acceptedOutputModes: ["application/json"], historyLength: 0, returnImmediately: true },
  }), /AEN_CUSTODY_LIVE_READBACK/);
});

test("read-only live projection is hermetic and shaped for envelope binding", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "sector9-aen-readback-"));
  const databasePath = resolve(directory, "synthetic-aen.sqlite3");
  const database = new DatabaseSync(databasePath);
  database.exec("CREATE TABLE epochs (epoch_id TEXT NOT NULL, fence INTEGER NOT NULL, status TEXT NOT NULL)");
  database.exec("CREATE TABLE custody_tokens (token_id TEXT NOT NULL, state TEXT NOT NULL, fence INTEGER NOT NULL, resource TEXT NOT NULL, mode TEXT NOT NULL, expires_at TEXT NOT NULL, released_at TEXT)");
  database.prepare("INSERT INTO epochs (epoch_id, fence, status) VALUES (?, ?, ?)").run("epoch_synthetic_current", 77, "CURRENT");
  database.prepare("INSERT INTO custody_tokens (token_id, state, fence, resource, mode, expires_at, released_at) VALUES (?, ?, ?, ?, ?, ?, NULL)").run("ct_synthetic_current", "ACCEPTED", 9107, "fs:/synthetic/fixture", "WRITE", "2099-01-01T00:00:00.000Z");
  database.close();
  const live = readLiveAenReadback({ databasePath });
  assert.deepEqual(live, {
    epochId: "epoch_synthetic_current",
    epochFence: 77,
    acceptedCustody: [{ tokenId: "ct_synthetic_current", state: "ACCEPTED", fence: 9107, resource: "fs:/synthetic/fixture", mode: "WRITE", revision: 0, expiresAtUtc: "2099-01-01T00:00:00.000Z" }],
  });
});
