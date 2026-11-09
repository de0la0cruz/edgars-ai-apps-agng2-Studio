import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { canonical, parseStrict } from "../../agng-cerg-perimeter-v1.0.0/src/canonical.mjs";
import { sha, readExact, packageRoot, repoRoot } from "../src/integrity.mjs";
import { literal, prepare, approve, callStorage, validateBudget, collectCore } from "../src/writer.mjs";

const temporaryRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "capp0-projection-tests-")));
const facts = { host: "TEST_HOST_NOT_A_RUNTIME_SEAT", boot: "TEST_BOOT" };
const policy = { privacy: "LOCAL_ONLY_EXACT_RESULT", collision: "CREATE_ONCE_DRIFT_HOLD",
  attachments: "DENY", maxOutputBytes: 262144, minFreeMemoryBytes: 1, minFreeDiskBytes: 1 };
function artifact(root, name, value) {
  const bytes = typeof value === "string" ? value : canonical(value);
  const file = path.join(root, name);
  fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
  return { path: file, bytes: Buffer.byteLength(bytes), sha256: sha(bytes) };
}
function fixture() {
  const root = fs.mkdtempSync(path.join(temporaryRoot, "case-"));
  const vault = path.join(root, "vault");
  fs.mkdirSync(vault, {mode: 0o700});
  for (const name of [".obsidian", "CERG-PROJECTION", "OWNER-DRAFTS"])
    fs.mkdirSync(path.join(vault, name), {mode: 0o700});
  const directories = ["", ".obsidian", "CERG-PROJECTION", "OWNER-DRAFTS"].map((relative_path) => {
    const location = path.join(vault, relative_path), stat = fs.statSync(location);
    return { relative_path, path: location, device: stat.dev, inode: stat.ino,
      uid: stat.uid, gid: stat.gid, mode: "700", symlink: false };
  });
  const source = artifact(root, "source.txt", "Synthetic test-only witness; never a corpus candidate.");
  const owner = artifact(root, "owner.json", { fixtureOnly: true, notRuntimeAuthority: true });
  const decisions = artifact(root, "decisions.json", { fixtureOnly: true });
  const binding = artifact(root, "binding.json", {
    schema: "capp0.perimeter.obsidian-target-binding.v1", host: facts.host, worktree: repoRoot,
    owner_reference: owner, resolved_decisions: decisions,
    target: {path: vault, sync_mode: "LOCAL_ONLY", projection_namespace: "CERG-PROJECTION",
      draft_namespace: "OWNER-DRAFTS", existing_notes_folder_selected: false, directories},
  });
  const checkpoint = artifact(root, "checkpoint.json", { fixtureOnly: true });
  const activation = artifact(root, "activation.json", { fixtureOnly: true });
  const candidate = artifact(root, "candidate.json", {fixtureOnly: true, source});
  const audit = artifact(root, "audit.json", {fixtureOnly: true});
  const registration = artifact(root, "registration.json", {fixtureOnly: true});
  const result = {
    terminal: "B9_RESULT_OPENED_FROM_EXACT_REGISTERED_CANDIDATE", run_id: "fixture-run",
    case_id: "fixture-case", candidate_status: "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
    answer: "Synthetic fixture only: a bounded escaped answer, never runtime evidence.",
    limitations: "Synthetic fixtures cannot certify a live canary or any source truth.",
    claims: [{id: "claim-1", text: "Untrusted [[link]] <script> ![attachment](file:///x) {{code}}",
      evidenceClass: "LEXICAL_OCCURRENCE", citations: [{relative_path: "fixture.txt",
        start_offset: 0, end_offset: 4, text_digest: source.sha256}]}],
    candidate, audit, registration, canonical: false, approved: false, green: false, live: false,
  };
  const request = {
    schema: "cerg.perimeter.obsidian-projection-request.v1", tenantId: "fixture-tenant",
    requestId: "fixture-request", runId: result.run_id, expectedHost: facts.host, expectedBoot: facts.boot,
    expiresAt: new Date(Date.now() + 3600000).toISOString(), binding, checkpoint, activation,
    generationRoot: root, stateRoot: root, policy: {...policy},
  };
  const measure = () => ({freeMemoryBytes: 1024, freeDiskBytes: 1024, measuredAt: Date.now(),
    metric: "OS_FREEMEM_AND_STATFS_BAVAIL"});
  const build = () => prepare(request, {facts, collect: () => result, measure});
  const prepared = build();
  const approval = artifact(root, "approval.json", {
    schema: "cerg.perimeter.obsidian-projection-approval.v1", decision: "AUTHORIZE_ONE_LOCAL_PROJECTION",
    intentSha256: prepared.intentSha256, tenantId: request.tenantId, requestId: request.requestId,
    expiresAt: request.expiresAt, ownerReference: owner,
  });
  const packet = { mode: "apply", target: prepared.target,
    slot: sha(canonical([request.tenantId, request.requestId])), intent: prepared.intentBytes,
    note: prepared.output, receipt: canonical({intentSha256: prepared.intentSha256,
      outputSha256: prepared.outputSha256, green: false, live: false}), expiresAtMs: Date.now() + 60000 };
  return { root, vault, source, request, result, prepared, approval, packet, build, measure };
}
const fails = (fn, code) => assert.throws(fn, (e) => e.code === code);

test("strict parser rejects duplicate keys", () => {
  assert.throws(() => parseStrict('{"a":1,"a":2}'));
});
test("literal renderer neutralizes HTML, Markdown, URI, templates and frontmatter", () => {
  const escaped = literal("---\n<script> [[note]] ![x](file:///x) {{run}} " + String.fromCharCode(96));
  for (const syntax of ["<script>", "[[", "![", "file:", "{{", String.fromCharCode(96), "---"]) assert(!escaped.includes(syntax));
});
test("render preserves evidence labels and exact reference digests without promotion", () => {
  const f = fixture();
  assert(f.prepared.output.includes(literal("LEXICAL_OCCURRENCE")));
  assert(f.prepared.output.includes(f.result.candidate.sha256));
  assert.equal(sha(f.prepared.output), f.prepared.outputSha256);
});
test("absent evidence class stays absent, never inferred", () => {
  const f = fixture();
  delete f.result.claims[0].evidenceClass;
  assert(f.build().output.includes("NOT_SUPPLIED_BY_CANDIDATE"));
});
test("cross-run result is denied", () => {
  const f = fixture(); f.result.run_id = "other-run";
  fails(f.build, "RESULT_JOIN_OR_CLASS");
});
test("null identifiers and contradictory evidence classes are refused", () => {
  const f = fixture(); f.request.tenantId = null;
  fails(f.build, "REQUEST_ID");
  f.request.tenantId = "fixture-tenant";
  f.result.claims[0].evidence_class = "DIFFERENT";
  fails(f.build, "EVIDENCE_CLASS_CONFLICT");
});
test("synthetic materialization flag cannot replace real core result terminal", () => {
  const f = fixture(); f.result.terminal = "OFFLINE_FIXTURE_PASS";
  fails(f.build, "REAL_RESULT_REQUIRED");
});
test("production bridge rejects fixture activation/checkpoint rather than trusting PASS labels", () => {
  const f = fixture();
  fails(() => collectCore(f.request), "CORE_RESULT_UNAVAILABLE");
});
test("expired execution window is denied", () => {
  const f = fixture(); f.request.expiresAt = "2020-01-01T00:00:00Z";
  fails(f.build, "EXECUTION_WINDOW_HOLD");
});
test("host/boot mismatch is denied", () => {
  const f = fixture(); f.request.expectedBoot = "OTHER";
  fails(f.build, "HOST_BOOT_MISMATCH");
});
test("unknown, stale and insufficient resource telemetry are denied", () => {
  fails(() => validateBudget(policy, null), "RESOURCE_UNKNOWN_OR_STALE");
  fails(() => validateBudget(policy, {metric: "OS_FREEMEM_AND_STATFS_BAVAIL", measuredAt: 0}), "RESOURCE_UNKNOWN_OR_STALE");
  fails(() => validateBudget(policy, {metric: "OS_FREEMEM_AND_STATFS_BAVAIL", measuredAt: Date.now(),
    freeMemoryBytes: 0, freeDiskBytes: 100}), "RESOURCE_FLOOR");
});
test("unbound budget and attachments are denied", () => {
  const f = fixture(); f.request.policy.minFreeMemoryBytes = null;
  fails(f.build, "BUDGET_UNBOUND");
  f.request.policy.minFreeMemoryBytes = 1; f.request.policy.attachments = "ALLOW";
  fails(f.build, "POLICY_HOLD");
});
test("oversized projection refused before filesystem effects", () => {
  const f = fixture(); f.request.policy.maxOutputBytes = 1;
  fails(f.build, "OUTPUT_BUDGET");
  assert.deepEqual(fs.readdirSync(path.join(f.vault, "CERG-PROJECTION")), []);
});
test("exact approval needed; target provisioning is not execution authority", () => {
  const f = fixture();
  fails(() => approve(f.prepared), "EXACT_EXECUTION_APPROVAL_REQUIRED");
  assert.equal(approve(f.prepared, f.approval).intentSha256, f.prepared.intentSha256);
  f.prepared.intentSha256 = "0".repeat(64);
  fails(() => approve(f.prepared, f.approval), "EXACT_EXECUTION_APPROVAL_REQUIRED");
});
test("reference hash drift and symbolic/hard links are denied", () => {
  const f = fixture();
  fails(() => readExact({...f.source, sha256: "0".repeat(64)}), "REF_HASH");
  fs.symlinkSync(f.source.path, path.join(f.root, "symlink"));
  fails(() => readExact({...f.source, path: path.join(f.root, "symlink")}), "PATH_SYMLINK");
  fs.linkSync(f.source.path, path.join(f.root, "hardlink"));
  fails(() => readExact(f.source), "REF_TYPE_OR_SIZE");
});
test("inspection is zero-write even when no projection exists", () => {
  const f = fixture();
  assert.equal(callStorage({...f.packet, mode: "inspect"}).terminal, "PREPARED_NOT_EXECUTED");
  assert.deepEqual(fs.readdirSync(path.join(f.vault, "CERG-PROJECTION")), []);
});
test("one create-once projection with identical replay no-op and mode 0600", () => {
  const f = fixture(), before = fs.readFileSync(f.source.path);
  const first = callStorage(f.packet);
  assert.equal(first.terminal, "PROJECTION_WRITTEN_AUDIT_PENDING");
  assert.equal(first.writes, 3);
  assert.equal(callStorage(f.packet).terminal, "IDENTICAL_NOOP");
  assert.equal(callStorage({...f.packet, mode: "inspect"}).writes, 0);
  assert.equal(fs.statSync(first.outputPath).mode & 0o777, 0o600);
  assert.deepEqual(fs.readFileSync(f.source.path), before);
  assert.deepEqual(fs.readdirSync(path.join(f.vault, "OWNER-DRAFTS")), []);
  assert.deepEqual(fs.readdirSync(path.join(f.vault, ".obsidian")), []);
});
test("edited note is DRIFT and preserved", () => {
  const f = fixture(), first = callStorage(f.packet);
  fs.writeFileSync(first.outputPath, "Owner edit");
  fails(() => callStorage(f.packet), "DRIFT_PRESERVED");
  assert.equal(fs.readFileSync(first.outputPath, "utf8"), "Owner edit");
});
test("incomplete claim requires reconciliation and cannot be retried", () => {
  const f = fixture(), slot = path.join(f.vault, "CERG-PROJECTION", f.packet.slot);
  fs.mkdirSync(slot, {mode: 0o700});
  fails(() => callStorage(f.packet), "RECONCILING_UNKNOWN_EFFECT");
  assert.deepEqual(fs.readdirSync(slot), []);
});
test("changed intent at same request id never writes a sibling", () => {
  const f = fixture(); callStorage(f.packet);
  const changed = {...f.packet, intent: '{"different":true}'};
  changed.receipt = canonical({intentSha256: sha(changed.intent), outputSha256: sha(changed.note), green: false, live: false});
  fails(() => callStorage(changed), "DRIFT_PRESERVED");
  assert.equal(fs.readdirSync(path.join(f.vault, "CERG-PROJECTION")).length, 1);
});
test("target inode/mode drift denies before write", () => {
  const f = fixture();
  f.packet.target.directories[0].inode++;
  fails(() => callStorage(f.packet), "TARGET_IDENTITY_DRIFT");
  f.packet.target.directories[0].inode--;
  fs.chmodSync(f.vault, 0o755);
  fails(() => callStorage(f.packet), "TARGET_PERMISSION_DRIFT");
});
test("symlinked namespace denies without following outside target", () => {
  const f = fixture(), old = path.join(f.vault, "CERG-PROJECTION");
  fs.renameSync(old, old + ".preserved");
  fs.symlinkSync(f.root, old);
  fails(() => callStorage(f.packet), "STORAGE_REFUSED");
  assert(!fs.existsSync(path.join(f.root, f.packet.slot)));
});
test("symlinked slot denies, leaves destination intact", () => {
  const f = fixture(); fs.symlinkSync(f.root, path.join(f.vault, "CERG-PROJECTION", f.packet.slot));
  fails(() => callStorage(f.packet), "STORAGE_REFUSED");
  assert(!fs.existsSync(path.join(f.root, "projection.md")));
});
test("new Obsidian app/plugin configuration denies this local-only canary", () => {
  const f = fixture();
  artifact(path.join(f.vault, ".obsidian"), "community-plugins.json", "[]");
  fails(() => callStorage(f.packet), "OBSIDIAN_CONFIG_CHANGED");
});
test("expired helper window cannot acquire write slot", () => {
  const f = fixture(); f.packet.expiresAtMs = 0;
  fails(() => callStorage(f.packet), "EXECUTION_WINDOW_HOLD");
  assert.deepEqual(fs.readdirSync(path.join(f.vault, "CERG-PROJECTION")), []);
});
test("concurrent writers create at most one output and never overwrite", async () => {
  const f = fixture();
  const invoke = () => new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/python3", ["-I", "-S", "-B", path.join(packageRoot, "src/storage.py")]);
    let output = "";
    child.stdout.on("data", (b) => { output += b; });
    child.on("error", reject);
    child.on("close", (code) => resolve({code, data: JSON.parse(output)}));
    child.stdin.end(canonical(f.packet));
  });
  const results = await Promise.all([invoke(), invoke(), invoke()]);
  assert.equal(results.filter((r) => r.data.terminal === "PROJECTION_WRITTEN_AUDIT_PENDING").length, 1);
  assert(results.every((r) => r.code === 0 || r.data.code === "RECONCILING_UNKNOWN_EFFECT"));
  assert.equal(fs.readdirSync(path.join(f.vault, "CERG-PROJECTION")).length, 1);
});
