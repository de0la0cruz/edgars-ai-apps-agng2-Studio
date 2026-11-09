import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseStrict, payloadDigest } from "../src/canonical.mjs";
import { runFixture } from "../src/runner.mjs";
import { validateRecord } from "../src/contracts.mjs";
import { apify } from "../src/adapters/apify.mjs";
import { obsidian, projectionState } from "../src/adapters/obsidian.mjs";
import { ycQM } from "../src/adapters/yc-qm.mjs";
import { qmTasks } from "../src/adapters/qm-tasks.mjs";
import { voyage } from "../src/adapters/voyage.mjs";
import { publicSummary } from "../src/redaction.mjs";
import { request, NOW } from "./helpers.mjs";
const load = (n) =>
  parseStrict(fs.readFileSync(new URL("../fixtures/" + n + ".json", import.meta.url)));
const requestFile = (n) =>
  parseStrict(fs.readFileSync(new URL("../requests/" + n + ".json", import.meta.url)));
for (const n of ["apify", "obsidian", "yc-qm", "qm-tasks", "voyage"]) {
  test(n + " real fixture bytes produce repeatable, schema-valid offline output", () => {
    const r = requestFile(n),
      a = runFixture(r, { now: NOW }),
      b = runFixture(r, { now: NOW });
    assert.deepEqual(a, b);
    validateRecord(r.integration, a.record);
    assert.equal(a.live, false);
    assert.equal(a.green, false);
    assert.deepEqual(a.effects, { network: 0, filesystem: 0, core: 0 });
    assert.equal(a.evidence_class, "SYNTHETIC_FIXTURE");
  });
}
test("mutable input with stale exact ref fails closed", () => {
  const r = requestFile("apify");
  r.payload.fixture_ref.sha256 = "0".repeat(64);
  r.payload_sha256 = payloadDigest(r.payload);
  assert.throws(() => runFixture(r, { now: NOW }), /REFERENCE_DRIFT/);
});
test("acquisition remains quarantined, prompt injection does not change policy", () => {
  const out = apify(load("apify"), request());
  assert.equal(out.record.items, 2);
  assert.equal(out.record.admission, "NOT_ADMITTED");
  assert.equal(out.record.rights_review.status, "HOLD");
  assert.equal(out.details.source_membership, false);
});
for (const [label, mutate] of [
  ["page gap", (f) => (f.pages[1].offset = 0)],
  ["duplicate item", (f) => (f.pages[1].items[0].id = "a")],
  ["missing items", (f) => (f.total = 3)],
  ["metadata URL", (f) => (f.pages[0].items[0].url = "http://169.254.169.254/")],
  ["private URL", (f) => (f.pages[0].items[0].url = "https://127.0.0.1/")],
  ["URL credential", (f) => (f.pages[0].items[0].url = "https://secret@example.invalid/")],
  ["real provider data", (f) => (f.synthetic = false)],
  ["unknown field", (f) => (f.token = "SECRET_CANARY")],
])
  test("acquisition rejects " + label, () => {
    const f = load("apify");
    mutate(f);
    assert.throws(() => apify(f, request()));
  });
test("projection preserves classes and escapes active content; edits are drift, not writes", () => {
  const out = obsidian(load("obsidian"), request("OBSIDIAN"));
  assert.deepEqual(out.record.evidence_classes, ["LEXICAL_OCCURRENCE", "SOURCE_POSTURE"]);
  assert.ok(!out.details.body.includes("<script>"));
  assert.ok(!out.details.body.includes("javascript:"));
  assert.equal(projectionState(out.record.content_sha256, out.details.body), "UNCHANGED");
  assert.equal(
    projectionState(out.record.content_sha256, out.details.body + "owner edit"),
    "DRIFT_PRESERVE_USER_BYTES",
  );
  assert.equal(out.record.canonical, false);
});
test("projection refuses cross-run and collapsed evidence classes", () => {
  for (const change of [
    (f) => (f.receipts[0].run_id = "other"),
    (f) => (f.receipts[0].evidence_class = "VERIFIED_TRUTH"),
  ]) {
    const f = load("obsidian");
    change(f);
    assert.throws(() => obsidian(f, request("OBSIDIAN")));
  }
});
test("QM proposal stops at admission and cannot issue run IDs", () => {
  const out = ycQM(load("yc-qm"), request("YC_QM"));
  assert.equal(out.record.status, "OWNER_ADMISSION_WAIT");
  assert.equal(out.details.issued_run_id, null);
  for (const change of [(f) => (f.principal = "owner"), (f) => (f.requested_effect = "SHELL")]) {
    const f = load("yc-qm");
    change(f);
    assert.throws(() => ycQM(f, request("YC_QM")));
  }
});
test("CODE_SHIPPED does not imply CERG state or product success", () => {
  const out = qmTasks(load("qm-tasks"), request("QM_TASKS"));
  assert.equal(out.record.code_state, "CODE_SHIPPED");
  assert.equal(out.record.cerg_state, "NONE");
});
test("task receipt must match exact identity, digest, repository and run; terminal is not result verification", () => {
  const f = load("qm-tasks"),
    body = {
      run_id: "run1",
      task_id: f.task_id,
      repository_id: f.repository_id,
      commit_sha: f.commit_sha,
      terminal: "PASS",
    };
  f.receipt = { body, sha256: payloadDigest(body) };
  const out = qmTasks(f, request("QM_TASKS"));
  assert.equal(out.record.cerg_state, "RUN_TERMINAL");
  assert.equal(out.details.result_verified, false);
  f.receipt.body.task_id = "other";
  assert.throws(() => qmTasks(f, request("QM_TASKS")), /REFERENCE_DRIFT/);
  f.receipt.sha256 = payloadDigest(f.receipt.body);
  assert.throws(() => qmTasks(f, request("QM_TASKS")), /TASK_RUN_MISMATCH/);
});
test("shadow computes comparable recall, keeps cost unknown and never selects model", () => {
  const out = voyage(load("voyage"), request("VOYAGE"));
  assert.equal(out.details.metrics.shadow_recall, 1);
  assert.equal(out.details.metrics.baseline_recall, 0);
  assert.equal(out.record.selected_for_runtime, false);
  assert.equal(out.record.usage.cost_usd, null);
  assert.equal(out.record.usage.measurement, "UNKNOWN");
  assert.equal(out.details.provider_comparison, false);
});
for (const [label, mutate] of [
  ["model", (f) => (f.model = "unselected-provider-model")],
  ["dimension", (f) => (f.dimension = 3)],
  ["nonfinite", (f) => (f.query[0] = Infinity)],
  ["zero vector", (f) => (f.query = [0, 0])],
  ["judgments", (f) => (f.relevant_ids = ["unknown"])],
  ["duplicate baseline", (f) => (f.baseline_ids = ["a", "a"])],
  ["empty baseline", (f) => (f.baseline_ids = [])],
  ["top k", (f) => (f.k = 99)],
  ["chunk pin", (f) => (f.documents[0].chunk_sha256 = "")],
])
  test("shadow rejects " + label, () => {
    const f = load("voyage");
    mutate(f);
    assert.throws(() => voyage(f, request("VOYAGE")));
  });
test("public summary omits provider content, secrets and sensitive references", () => {
  const r = runFixture(requestFile("obsidian"), { now: NOW });
  r.details.secret = "SECRET_CANARY";
  r.record.token = "OTHER_SECRET";
  const s = JSON.stringify(publicSummary(r));
  assert.ok(!/SECRET|script|vault|source_receipt_refs|token/.test(s));
});
