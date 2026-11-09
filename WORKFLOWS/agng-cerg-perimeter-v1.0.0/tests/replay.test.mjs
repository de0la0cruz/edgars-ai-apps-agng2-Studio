import test from "node:test";
import assert from "node:assert/strict";
import { FixtureReplayLedger } from "../src/replay.mjs";
const principal = "fixture:tenant-a",
  id = "one",
  intent = { operation: "fixture" };
test("one ID: identical completed replay is no-op, changed replay conflicts", () => {
  const l = new FixtureReplayLedger();
  assert.equal(l.begin(principal, id, intent).status, "CLAIMED");
  l.finish(principal, id, intent, { ok: true });
  assert.equal(l.begin(principal, id, intent).status, "REPLAY_NOOP");
  assert.throws(() => l.begin(principal, id, { operation: "changed" }), /IDEMPOTENCY_CONFLICT/);
});
test("same-process concurrent claims produce exactly one claimant", async () => {
  const l = new FixtureReplayLedger();
  const r = await Promise.all(
    Array.from({ length: 10 }, async () => l.begin(principal, id, intent)),
  );
  assert.equal(r.filter((x) => x.status === "CLAIMED").length, 1);
  assert.equal(r.filter((x) => x.status === "RECONCILING_UNKNOWN_EFFECT").length, 9);
});
test("simulated recovery preserves ambiguity without retry or sibling ID", () => {
  const l = new FixtureReplayLedger();
  l.begin(principal, id, intent);
  const next = FixtureReplayLedger.recover(l.snapshot());
  assert.equal(next.begin(principal, id, intent).status, "RECONCILING_UNKNOWN_EFFECT");
  assert.equal(next.snapshot().length, 1);
});
test("tenant namespace cannot reuse another principal ledger entry", () => {
  const l = new FixtureReplayLedger();
  l.begin(principal, id, intent);
  assert.equal(l.begin("fixture:tenant-b", id, intent).status, "CLAIMED");
  assert.throws(() => l.finish("fixture:tenant-c", id, intent, {}), /JOURNAL_STATE_CONFLICT/);
});
test("snapshot mutation and invalid restoration cannot silently change original state", () => {
  const l = new FixtureReplayLedger();
  l.begin(principal, id, intent);
  const s = l.snapshot();
  s[0].status = "FINISHED";
  assert.throws(() => FixtureReplayLedger.recover(s), /JOURNAL_STATE_CONFLICT/);
  assert.equal(l.begin(principal, id, intent).status, "RECONCILING_UNKNOWN_EFFECT");
});
