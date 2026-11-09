#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const targetArgIndex = process.argv.indexOf("--target");
const targetInput = targetArgIndex >= 0 ? process.argv[targetArgIndex + 1] : undefined;

function fail(message) {
  process.stderr.write(`BOOTSTRAP_FAIL: ${message}\n`);
  process.exit(1);
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.status !== 0) fail(`${command} ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644, flag: "wx" });
}

if (!targetInput) fail("usage: bootstrap-local-run.mjs --target /absolute/path/to/repository");
const target = path.resolve(targetInput);
if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail(`target repository is missing: ${target}`);
if (!fs.statSync(path.join(target, ".git"), { throwIfNoEntry: false })) fail("target is not a Git worktree");
const verified = spawnSync(process.execPath, [path.join(packageRoot, "bin/verify-package.mjs")], { encoding: "utf8" });
if (verified.status !== 0) fail(`package verification failed: ${verified.stderr || verified.stdout}`);
const verificationReceipt = JSON.parse(verified.stdout);

const commitOid = run("git", ["rev-parse", "HEAD"], target);
const treeOid = run("git", ["rev-parse", "HEAD^{tree}"], target);
const gitDirectory = run("git", ["rev-parse", "--absolute-git-dir"], target);
const status = run("git", ["status", "--porcelain=v1", "--untracked-files=all"], target);
const listed = run("git", ["ls-files", "--cached", "--others", "--exclude-standard"], target).split("\n").filter(Boolean);
const step2Matches = [];
const step1Candidates = [];
const valueProfileCandidates = [];
for (const relative of listed) {
  const absolute = path.join(target, relative);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) continue;
  const lower = relative.toLowerCase();
  if (lower.includes("value_profile") || lower.includes("value-profile")) valueProfileCandidates.push(relative);
  if (lower.endsWith(".json") && (lower.includes("step1") || lower.includes("public_bech32") || lower.includes("allocation_binding"))) step1Candidates.push(relative);
  if (stat.size <= 16 * 1024 * 1024 && sha256File(absolute) === "c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039") step2Matches.push(relative);
}

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const runId = `${stamp}-${commitOid.slice(0, 12)}`;
const runRoot = path.join(gitDirectory, "agng-runs", "fork-a-step3-step4", runId);
fs.mkdirSync(runRoot, { recursive: true, mode: 0o755 });
const copyMap = [
  "README.md",
  "OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEPS3_4.v1.md",
  "FORK_A_STEP3_STEP4_MACHINE_ORDER.v1.json",
  "PASTE_THIS_TO_LOCAL_AI.v1.md",
  "research/RESEARCH_BASIS_AND_ARCHITECTURE.v1.md",
  "schemas/STEP3_EVIDENCE_INDEX.schema.json",
  "schemas/STEP3_EXECUTABLE_FREEZE_RESULT.schema.json",
  "schemas/STEP4_OWNER_ACCEPTANCE.schema.json",
  "schemas/STEP5_HANDOFF.schema.json",
  "schemas/STEP3_SUPPORTING_EVIDENCE.schema.json",
  "templates/STEP3_EVIDENCE_INDEX.draft.json",
  "templates/STEP5_OWNER_GO.draft.json",
  "bin/finalize-step3-step4.mjs"
];
for (const relative of copyMap) {
  const destination = path.join(runRoot, relative);
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o755 });
  fs.copyFileSync(path.join(packageRoot, relative), destination);
  fs.chmodSync(destination, 0o644);
}

const discovery = {
  schemaVersion: "1.0.0",
  documentClass: "FORK_A_STEP3_STEP4_LOCAL_DISCOVERY",
  runId,
  target,
  packageManifestSha256: verificationReceipt.packageManifestSha256,
  source: { commitOid, treeOid, dirty: status.length > 0, statusLines: status ? status.split("\n") : [] },
  exactStep2ResultSha256: "c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039",
  step2ExactHashMatches: step2Matches,
  step1CandidatePaths: step1Candidates,
  valueProfileCandidatePaths: valueProfileCandidates,
  mandatoryRuntimeCone: [
    "aen/node/node.go",
    "aen/node/runtime_binding.go",
    "aen/node/inherited_operator.go",
    "aen/node/cmd/aend/",
    "aen/node/app/value_profile.go",
    "new value application/state/store/transaction/testdata paths"
  ],
  discoveryIsNotGreenEvidence: true
};
writeJson(path.join(runRoot, "RUN_DISCOVERY.v1.json"), discovery);
writeJson(path.join(runRoot, "PACKAGE_VERIFICATION_RECEIPT.v1.json"), verificationReceipt);
writeJson(path.join(runRoot, "STATUS.v1.json"), {
  status: "BOOTSTRAPPED_EXECUTION_REQUIRED",
  runId,
  currentPhase: "P0_SOURCE_INTENT_AND_FENCE",
  step3Green: false,
  step4Issued: false,
  step5LiveEffectAuthorized: false,
  stopReason: null
});
const draft = JSON.parse(fs.readFileSync(path.join(packageRoot, "templates/STEP3_EVIDENCE_INDEX.draft.json"), "utf8"));
draft.source.commitOid = commitOid;
draft.source.treeOid = treeOid;
draft.source.dirty = false;
draft.source.scopedPatchSha256OrNone = null;
if (step2Matches.length === 1) draft.paths.step2Result = step2Matches[0];
writeJson(path.join(runRoot, "STEP3_EVIDENCE_INDEX.draft.json"), draft);
fs.writeFileSync(path.join(runRoot, "JOURNAL.jsonl"), `${JSON.stringify({ atUtc: new Date().toISOString(), event: "BOOTSTRAP_COMPLETE", runId, commitOid, treeOid, step2MatchCount: step2Matches.length })}\n`, { mode: 0o644, flag: "wx" });
fs.writeFileSync(path.join(runRoot, "NEXT_LOCAL_AI_PROMPT.md"), `# Execute Fork A Steps 3 and 4\n\nThe Direct Owner has authorized you as the technical execution facility for this bounded task. Read, in order, the authorization, machine order, research basis, schemas, discovery, and evidence draft in this run directory. Then execute every machine-order phase against the target repository; do not stop after producing analysis, forms, templates, or plans.\n\nDiscover authoritative local facts instead of asking the Owner to retrieve technical data. Preserve unrelated changes. Refuse to mark Step 3 green until the separate value runtime, D1A separation, full canonical genesis, hermetic tests, reproducible artifacts, loopback transaction/restart evidence, and independent audit are all real and verified. Use the bundled finalizer only after the evidence index satisfies the strict schema. The finalizer may then materialize the already-authorized exact Step-4 acceptance.\n\nStep 5 live effects remain unauthorized. You may prepare reversible Step-5 code and an exact go/rollback packet, but do not install, start, sign, broadcast, fund, expose public RPC, deploy, or cut over without the later exact Step-5 Owner go.\n`, { mode: 0o644, flag: "wx" });
process.stdout.write(`${JSON.stringify({ status: "BOOTSTRAP_COMPLETE", runRoot, runId, sourceCommitOid: commitOid, sourceTreeOid: treeOid, step2MatchCount: step2Matches.length, step1CandidateCount: step1Candidates.length, nextPrompt: path.join(runRoot, "NEXT_LOCAL_AI_PROMPT.md") }, null, 2)}\n`);
