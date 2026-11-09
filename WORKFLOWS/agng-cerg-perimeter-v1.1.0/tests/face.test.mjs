import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { ROOT } from "../src/contracts.mjs";
import { plan, runPlan } from "../src/face.mjs";
import { parseStrict, digest } from "../src/canonical.mjs";
import { main } from "../src/cli.mjs";
import { NOW } from "./helpers.mjs";
const invoke = (...args) =>
  spawnSync(process.execPath, ["bin/cerg-perimeter", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 10000,
  });
function snapshot(dir) {
  const out = {};
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = dir + "/" + d.name;
    if (d.isDirectory()) Object.assign(out, snapshot(p));
    else out[p] = digest(fs.readFileSync(p));
  }
  return out;
}
test("face exposes bounded P6 plus offline operations and requires no provider credentials", () => {
  const r = invoke("face");
  assert.equal(r.status, 0);
  const v = JSON.parse(r.stdout);
  assert.equal(v.status, "P6_PROPOSAL_PATH_READY");
  assert.equal(v.version, "1.1.0");
  assert.match(v.persistent_or_external_act, /P6_LOCAL_CREATE_ONCE_ONLY/);
  assert.equal(v.green, false);
  assert.equal(v.live, false);
  assert.equal(r.stderr, "");
});
test("doctor verifies manifest and pinned scope without probing core runtime", () => {
  const r = invoke("doctor");
  assert.equal(r.status, 0, r.stdout);
  const v = JSON.parse(r.stdout);
  assert.equal(v.status, "OFFLINE_PACKAGE_VERIFIED");
  assert.equal(v.core_runtime, "NOT_PROBED_OR_AUTHORIZED");
});
test("all five CLI plans and evaluations are repeatable and leave package bytes unchanged", () => {
  const before = snapshot(ROOT);
  for (const n of ["apify", "obsidian", "yc-qm", "qm-tasks", "voyage"]) {
    const p = invoke("plan", "--request", "requests/" + n + ".json");
    assert.equal(p.status, 0, p.stdout);
    const saved = JSON.parse(fs.readFileSync(ROOT + "plans/" + n + ".json", "utf8"));
    assert.deepEqual(JSON.parse(p.stdout), saved);
    const a = invoke("run", "--plan", "plans/" + n + ".json"),
      b = invoke("run", "--plan", "plans/" + n + ".json");
    assert.equal(a.status, 0, a.stdout);
    assert.equal(a.stdout, b.stdout);
    assert.equal(JSON.parse(a.stdout).status, "FIXTURE_PASS_NOT_LIVE");
  }
  assert.deepEqual(snapshot(ROOT), before);
});
test("run succeeds with Node filesystem writes denied", () => {
  const r = spawnSync(
    process.execPath,
    [
      "--permission",
      "--allow-fs-read=" + ROOT,
      "bin/cerg-perimeter",
      "run",
      "--plan",
      "plans/apify.json",
    ],
    { cwd: ROOT, encoding: "utf8", timeout: 10000 },
  );
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).effects.filesystem, 0);
});
test("plan tamper, expiry, request drift and path escapes fail closed", () => {
  const p = plan("requests/apify.json", { now: NOW });
  for (const change of [
    (p) => (p.green = true),
    (p) => (p.plan_sha256 = "0".repeat(64)),
    (p) => (p.request_ref.sha256 = "0".repeat(64)),
    (p) => (p.request_ref.path = "../secret"),
    (p) => (p.effects.network = 1),
  ]) {
    const changed = structuredClone(p);
    change(changed);
    assert.throws(() => runPlan(changed, { now: NOW }));
  }
  assert.throws(() => runPlan(p, { now: Date.parse("2100-01-01T00:00:00Z") }), /AUTH_EXPIRED/);
});
test("act is denied; command parser refuses duplicates, extra args and secret echo", () => {
  const before = snapshot(ROOT);
  for (const args of [
    ["run", "--plan", "plans/apify.json", "--act"],
    ["disable", "--integration", "APIFY", "--act"],
  ]) {
    const r = invoke(...args);
    assert.equal(r.status, 3, r.stdout);
    assert.match(r.stdout, /HELD_P5_REQUIRED/);
  }
  for (const args of [
    ["face", "--request", "SECRET_CANARY"],
    ["plan", "--request", "requests/apify.json", "--request", "SECRET_CANARY"],
    ["run", "--plan", "../SECRET_CANARY"],
    ["shell", "--act"],
    ["plan", "--request"],
  ]) {
    const r = invoke(...args);
    assert.equal(r.status, 2, r.stdout);
    assert.ok(!r.stdout.includes("SECRET_CANARY"));
    assert.equal(r.stderr, "");
  }
  assert.deepEqual(snapshot(ROOT), before);
});
test("status and receipt absence never mean completion; disable is already-held metadata", () => {
  for (const command of ["status", "receipt"]) {
    const r = invoke(command, "--request-id", "fixture-apify");
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).status, "NOT_RECORDED_OFFLINE");
  }
  const r = invoke("disable", "--integration", "APIFY");
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).status, "ALREADY_DISABLED_NO_WRITE");
});
