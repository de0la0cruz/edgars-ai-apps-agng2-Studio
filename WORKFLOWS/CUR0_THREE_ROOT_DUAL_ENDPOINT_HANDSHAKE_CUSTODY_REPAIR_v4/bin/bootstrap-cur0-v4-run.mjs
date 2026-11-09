#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendHashChainedJournal, argument, fail, sha256File, writeJsonAtomic } from "./lib.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

try {
  const targetInput = argument("--target");
  const runInput = argument("--run");
  if (!targetInput) fail("usage: node bin/bootstrap-cur0-v4-run.mjs --target /absolute/target [--run /absolute/run-dir]");
  const target = path.resolve(targetInput);
  if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail("target must be an existing directory");
  const runId = `cur0-v4-${new Date().toISOString().replace(/[-:.]/g, "").replace("Z", "Z")}`;
  const runRoot = runInput ? path.resolve(runInput) : path.join(target, ".cur0-dual-endpoint-repair-runs", runId);
  if (fs.existsSync(runRoot)) fail(`run directory already exists: ${runRoot}`);
  fs.mkdirSync(runRoot, { recursive: true, mode: 0o700 });
  const sourceOrder = path.join(packageRoot, "execution/CUR0_DUAL_ENDPOINT_REPAIR_MACHINE_ORDER.v4.json");
  const orderPath = path.join(runRoot, "MACHINE_ORDER.v4.json");
  fs.copyFileSync(sourceOrder, orderPath);
  const run = {
    schemaVersion: "4.0.0", documentClass: "CUR0_DUAL_ENDPOINT_REPAIR_RUN", runId,
    accountableRoot: "CUR0", effectMode: "LIVE", targetPath: target, runRoot,
    packageManifestSha256: sha256File(path.join(packageRoot, "verification/PACKAGE_MANIFEST.v4.json")),
    machineOrderSha256: sha256File(orderPath), precompletedOutputs: [],
    createdAtUtc: new Date().toISOString(), rawSecretCount: 0
  };
  writeJsonAtomic(path.join(runRoot, "RUN.v4.json"), run);
  writeJsonAtomic(path.join(runRoot, "STATUS.v4.json"), {
    schemaVersion: "4.0.0", runId, status: "V4_RUN_INITIALIZED_NOT_STARTED", completionClaimed: false
  });
  fs.writeFileSync(path.join(runRoot, "V4_JOURNAL.jsonl"), "", { mode: 0o600 });
  appendHashChainedJournal(runRoot, { event: "V4_RUN_INITIALIZED", machineOrderSha256: run.machineOrderSha256 });
  process.stdout.write(`${JSON.stringify({ status: "V4_RUN_BOOTSTRAP_PASS", runRoot, runId, next: `node ${path.join(packageRoot, "bin/create-live-adapter-skeleton.mjs")} --output ${path.join(runRoot, "LIVE_ADAPTER.v4.json")}` }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`V4_RUN_BOOTSTRAP_FAIL: ${error.message}\n`);
  process.exitCode = error.exitCode || 1;
}
