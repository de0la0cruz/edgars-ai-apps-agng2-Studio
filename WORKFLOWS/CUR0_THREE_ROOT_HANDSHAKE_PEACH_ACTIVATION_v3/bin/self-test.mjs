#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { appendHashChainedJournal, readStrictJson, sha256File, writeJsonAtomic } from "./lib.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let tempRoot;
try {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cur0-v3-self-test-"));
  const target = path.join(tempRoot, "target");
  const runRoot = path.join(target, ".agng", "cur0-three-root-handshake-v3", "runs", "self-test");
  fs.mkdirSync(runRoot, { recursive: true, mode: 0o755 });
  const machineSource = path.join(packageRoot, "execution", "CUR0_THREE_ROOT_HANDSHAKE_MACHINE_ORDER.v3.json");
  const machinePath = path.join(runRoot, "MACHINE_ORDER.json");
  fs.copyFileSync(machineSource, machinePath);
  const order = readStrictJson(machinePath);
  const run = {
    schemaVersion: "3.0.0",
    runId: "self-test",
    targetPath: target,
    effectMode: "BUILD_TEST_ONLY",
    accountableRoot: "CUR0",
    machineOrderSha256: sha256File(machinePath),
    precompletedOutputs: ["V3_PACKAGE_VERIFY_GREEN", "CUR0_RUN_JOURNAL_CURRENT"]
  };
  writeJsonAtomic(path.join(runRoot, "RUN.json"), run);
  writeJsonAtomic(path.join(runRoot, "STATUS.json"), { schemaVersion: "3.0.0", runId: "self-test", status: "BOOTSTRAPPED", completionClaimed: false });
  fs.writeFileSync(path.join(runRoot, "ACTIVATION_JOURNAL.jsonl"), "", { mode: 0o644 });
  appendHashChainedJournal(runRoot, { event: "SELF_TEST_BOOTSTRAP", authoritativeLiveEffectCount: 0 });
  const mockPath = path.join(packageRoot, "bin", "mock-adapter.mjs");
  const operations = {};
  for (const action of order.waves.flatMap((wave) => wave.actions)) {
    if (run.precompletedOutputs.includes(action.output)) continue;
    operations[action.id] = {
      execute: [process.execPath, mockPath, "execute"],
      readBack: [process.execPath, mockPath, "readBack"],
      reconcileUnknown: [process.execPath, mockPath, "reconcile"],
      timeoutMs: 30000,
      maxKnownConflictRetries: 1
    };
  }
  const adapterPath = path.join(tempRoot, "BUILD_TEST_ADAPTER.json");
  writeJsonAtomic(adapterPath, {
    adapterVersion: "3.0.0",
    effectMode: "BUILD_TEST_ONLY",
    cur0Identity: { rootId: "CUR0", authenticated: true, sessionEpoch: "self-test" },
    operations
  });
  const execution = spawnSync(process.execPath, [
    path.join(packageRoot, "bin", "run-cur0-peach-waves.mjs"),
    "--run", runRoot,
    "--adapter", adapterPath
  ], { cwd: packageRoot, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (execution.status !== 0) throw new Error(execution.stderr.trim() || "wave engine self-test failed");
  const receipt = readStrictJson(path.join(runRoot, "ENGINE_CONFORMANCE_RECEIPT.json"));
  if (receipt.status !== "ENGINE_CONFORMANCE_PASS_NOT_LIVE"
      || receipt.liveHandshakeCount !== 0
      || receipt.liveCustodyTransferCount !== 0
      || receipt.formalDagTransitionCommitCount !== 0
      || receipt.liveEffectCount !== 0
      || receipt.completionClaimed !== false) {
    throw new Error("self-test produced a false live-state claim");
  }
  process.stdout.write(`${JSON.stringify({
    status: "SELF_TEST_PASS",
    exercisedActionCount: receipt.exercisedActionCount,
    peachAcceptanceCount: receipt.peachAcceptanceCount,
    liveEffectCount: 0,
    completionClaimed: false
  }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`SELF_TEST_FAIL: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
}
