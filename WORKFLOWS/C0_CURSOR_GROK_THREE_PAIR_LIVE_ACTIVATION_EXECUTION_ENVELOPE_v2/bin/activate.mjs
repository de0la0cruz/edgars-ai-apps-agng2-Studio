#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const scriptPath = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptPath), "..");

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function hash(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

const targetInput = argument("--target");
if (!targetInput) fail("usage: node bin/activate.mjs --target /absolute/path/to/live/repository");
const target = path.resolve(targetInput);
const targetStat = fs.statSync(target, { throwIfNoEntry: false });
if (!targetStat || !targetStat.isDirectory()) fail(`target directory does not exist: ${target}`);

const verification = spawnSync(process.execPath, [path.join(root, "bin", "verify-execution-envelope.mjs"), "--write-receipt"], {
  cwd: root,
  encoding: "utf8"
});
if (verification.status !== 0) fail(verification.stderr || "execution-envelope verification failed");

const verifiedReceiptPath = path.join(root, "verification", "VERIFICATION_GATE_PASS.v2.json");
const verificationReceipt = JSON.parse(fs.readFileSync(verifiedReceiptPath, "utf8"));
if (verificationReceipt.status !== "VERIFICATION_GATE_PASS") fail("verification receipt is not PASS");

const now = new Date();
const timestamp = now.toISOString().replace(/[-:.]/g, "").replace("Z", "Z");
const authorizationPath = path.join(root, "OWNER_DIRECT_THREE_PAIR_LIVE_ACTIVATION_AUTHORIZATION.v2.md");
const orderPath = path.join(root, "execution", "THREE_PAIR_LIVE_ACTIVATION_MACHINE_ORDER.v2.json");
const runEntropy = `${target}\n${now.toISOString()}\n${hash(authorizationPath)}\n`;
const runId = `${timestamp}-${crypto.createHash("sha256").update(runEntropy).digest("hex").slice(0, 12)}`;
const runRoot = path.join(target, ".agng", "three-pair-live-activation-v2", "runs", runId);
fs.mkdirSync(runRoot, { recursive: true, mode: 0o755 });

const run = {
  schema_version: "2.0.0",
  document_class: "DURABLE_THREE_PAIR_LIVE_ACTIVATION_RUN",
  run_id: runId,
  created_at_utc: now.toISOString(),
  target_path: target,
  effect_mode: "LIVE",
  owner_authorized: true,
  historical_live_state_import_count: 0,
  fresh_pair_execution_required: ["CLAUDE_CURSOR", "CURSOR_CODEX", "CURSOR_GROK"],
  verification_receipt_sha256: hash(verifiedReceiptPath),
  owner_authorization_sha256: hash(authorizationPath),
  machine_order_sha256: hash(orderPath),
  status: "IMPLEMENTING_OR_WIRING_LIVE_ADAPTER",
  terminal_results: ["LIVE_ACTIVATION_COMPLETE", "BLOCKED_EXTERNAL_ACCESS"]
};

const status = {
  run_id: runId,
  status: "IMPLEMENTING_OR_WIRING_LIVE_ADAPTER",
  completed_activation_dag_ordinals: [1, 2],
  current_activation_dag_ordinal: 3,
  live_handshake_count: 0,
  live_custody_transfer_count: 0,
  completion_claimed: false,
  next: "Inspect target; extract and compile embedded source law; implement or bind contracts/LIVE_ACTIVATION_ADAPTER.v2.schema.json; execute machine order."
};

const nextPrompt = `# Continue live activation run ${runId}\n\nYou are the Main Operative Root operating under the Direct Owner authorization copied into this run. This is a live-effect task, not analysis or template production.\n\nTarget: ${target}\nRun directory: ${runRoot}\n\nRead LOCAL_OWNER_AUTHORIZATION.md, MACHINE_ORDER.json, VERIFICATION_GATE_PASS.json, and STATUS.json. Treat both embedded archives as source law and import zero historical live state. Inspect this target and implement or wire the live adapter contract. Create missing local machinery. Execute fresh CLAUDE_CURSOR, CURSOR_CODEX, and CURSOR_GROK chains in order, then readiness, terminal gate open, custody share, live resource/failover proofs, and authoritative completion readback. Persist every intent/result/readback in ACTIVATION_JOURNAL.jsonl.\n\nDo not stop for missing local code, schemas, CAS stores, registries, adapters, services, historical records, or Owner-named clerical fields. The Owner authorization permits you to create and materialize those in scope.\n\nStop only with LIVE_ACTIVATION_COMPLETE and complete authoritative readbacks, or BLOCKED_EXTERNAL_ACCESS for one irreducible external credential/provider/hardware/principal action after all local work is complete.\n`;

fs.writeFileSync(path.join(runRoot, "RUN.json"), `${JSON.stringify(run, null, 2)}\n`, { mode: 0o644 });
fs.writeFileSync(path.join(runRoot, "STATUS.json"), `${JSON.stringify(status, null, 2)}\n`, { mode: 0o644 });
fs.writeFileSync(path.join(runRoot, "ACTIVATION_JOURNAL.jsonl"), `${JSON.stringify({
  sequence: 1,
  at_utc: now.toISOString(),
  event: "ACTIVATION_RUN_BOOTSTRAPPED",
  result: "COMMITTED",
  verification_receipt_sha256: run.verification_receipt_sha256,
  authoritative_live_effect_count: 0
})}\n`, { mode: 0o644 });
fs.copyFileSync(authorizationPath, path.join(runRoot, "LOCAL_OWNER_AUTHORIZATION.md"));
fs.copyFileSync(orderPath, path.join(runRoot, "MACHINE_ORDER.json"));
fs.copyFileSync(verifiedReceiptPath, path.join(runRoot, "VERIFICATION_GATE_PASS.json"));
fs.copyFileSync(path.join(root, "contracts", "LIVE_ACTIVATION_ADAPTER.v2.schema.json"), path.join(runRoot, "LIVE_ACTIVATION_ADAPTER.v2.schema.json"));
fs.writeFileSync(path.join(runRoot, "NEXT_MAIN_OPERATIVE_ROOT_PROMPT.md"), nextPrompt, { mode: 0o644 });

const bootstrapResult = {
  status: "LIVE_ACTIVATION_RUN_BOOTSTRAPPED",
  run_id: runId,
  run_directory: runRoot,
  next_prompt: path.join(runRoot, "NEXT_MAIN_OPERATIVE_ROOT_PROMPT.md"),
  completion_claimed: false
};

const adapterInput = argument("--adapter");
if (process.argv.includes("--execute")) {
  if (!adapterInput) fail("--execute requires --adapter /absolute/path/to/live-adapter.json");
  process.stdout.write(`${JSON.stringify(bootstrapResult, null, 2)}\n`);
  const execution = spawnSync(process.execPath, [
    path.join(root, "bin", "run-live-dag.mjs"),
    "--run", runRoot,
    "--adapter", path.resolve(adapterInput)
  ], { cwd: root, stdio: "inherit" });
  process.exit(execution.status ?? 1);
}

process.stdout.write(`${JSON.stringify(bootstrapResult, null, 2)}\n`);
