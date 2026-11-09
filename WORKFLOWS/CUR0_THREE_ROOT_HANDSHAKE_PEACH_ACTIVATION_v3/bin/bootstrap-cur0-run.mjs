#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  appendHashChainedJournal,
  argument,
  fail,
  parseStrictJsonBytes,
  readStrictJson,
  sha256File,
  writeJsonAtomic
} from "./lib.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(target, args) {
  const result = spawnSync("git", ["-C", target, ...args], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

let exitCode = 0;
try {
  const targetInput = argument("--target");
  if (!targetInput) fail("usage: node bin/bootstrap-cur0-run.mjs --target /absolute/live/repository [--effect-mode LIVE|BUILD_TEST_ONLY] [--adapter /absolute/adapter.json --execute]");
  const target = path.resolve(targetInput);
  if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail(`target directory does not exist: ${target}`);
  const effectMode = argument("--effect-mode") || "LIVE";
  if (!["LIVE", "BUILD_TEST_ONLY"].includes(effectMode)) fail("--effect-mode must be LIVE or BUILD_TEST_ONLY");

  const verification = spawnSync(process.execPath, [path.join(packageRoot, "bin", "verify-package.mjs")], {
    cwd: packageRoot,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024
  });
  if (verification.status !== 0) fail(verification.stderr.trim() || "v3 package verification failed");
  const verificationReceipt = parseStrictJsonBytes(verification.stdout, "verify-package stdout");
  if (verificationReceipt.status !== "VERIFICATION_GATE_PASS") fail("package verification did not return PASS");

  const authorizationPath = path.join(packageRoot, "OWNER_DIRECT_CUR0_THREE_HANDSHAKE_ACTIVATION_AUTHORIZATION.v3.md");
  const machineOrderPath = path.join(packageRoot, "execution", "CUR0_THREE_ROOT_HANDSHAKE_MACHINE_ORDER.v3.json");
  const canonicalMapPath = path.join(packageRoot, "execution", "ROOT_PAIR_CANONICALIZATION_MAP.v3.json");
  const now = new Date();
  const timestamp = now.toISOString().replace(/[-:.]/g, "");
  const entropy = `${target}\n${now.toISOString()}\n${sha256File(authorizationPath)}\n${crypto.randomBytes(16).toString("hex")}\n`;
  const runId = `${timestamp}-${crypto.createHash("sha256").update(entropy).digest("hex").slice(0, 16)}`;
  const runRoot = path.join(target, ".agng", "cur0-three-root-handshake-v3", "runs", runId);
  fs.mkdirSync(runRoot, { recursive: true, mode: 0o755 });

  const headOid = git(target, ["rev-parse", "HEAD"]);
  const treeOid = git(target, ["rev-parse", "HEAD^{tree}"]);
  const statusPorcelain = git(target, ["status", "--porcelain=v1"]);
  const run = {
    schemaVersion: "3.0.0",
    documentClass: "DURABLE_CUR0_THREE_ROOT_HANDSHAKE_ACTIVATION_RUN",
    runId,
    createdAtUtc: now.toISOString(),
    targetPath: target,
    effectMode,
    accountableRoot: "CUR0",
    externalFunctionRoot: "G0",
    ownerAuthorized: true,
    canonicalRootPairsInSealedOrder: ["CUR0_A0", "CUR0_C0", "CUR0_G0"],
    initialStateRequired: { liveHandshakeCount: 0, liveCustodyTransferCount: 0, formalDagTransitionCommitCount: 0, programEpochState: "NOT_INITIALIZED" },
    precompletedOutputs: ["V3_PACKAGE_VERIFY_GREEN", "CUR0_RUN_JOURNAL_CURRENT"],
    packageVerificationReceiptSha256: crypto.createHash("sha256").update(`${JSON.stringify(verificationReceipt)}\n`).digest("hex"),
    ownerAuthorizationSha256: sha256File(authorizationPath),
    machineOrderSha256: sha256File(machineOrderPath),
    canonicalMapSha256: sha256File(canonicalMapPath),
    targetSourceHeadOidAtBootstrap: headOid,
    targetSourceTreeOidAtBootstrap: treeOid,
    targetWorktreeDirtyAtBootstrap: statusPorcelain === null ? null : statusPorcelain.length > 0,
    targetWorktreeStatusAtBootstrap: statusPorcelain,
    status: "CUR0_RUN_BOOTSTRAPPED_IMPLEMENT_OR_WIRE_LIVE_ADAPTER",
    terminalStates: ["CUR0_THREE_ROOT_HANDSHAKES_LIVE", "BLOCKED_EXTERNAL_CONFIRMATION", "QUARANTINED_UNKNOWN", "IMPLEMENTATION_REQUIRED_CONTINUE"]
  };
  const status = {
    schemaVersion: "3.0.0",
    runId,
    status: "CUR0_RUN_BOOTSTRAPPED_IMPLEMENT_OR_WIRE_LIVE_ADAPTER",
    completedOutputs: run.precompletedOutputs,
    nextActionId: "READ_AUTHORITATIVE_INITIAL_COUNTERS",
    liveHandshakeCount: 0,
    liveCustodyTransferCount: 0,
    formalDagTransitionCommitCount: 0,
    completionClaimed: false,
    next: "CUR0 inspects the target, creates or wires the exact v3 adapter operations, then runs the PEACH wave engine."
  };
  writeJsonAtomic(path.join(runRoot, "RUN.json"), run);
  writeJsonAtomic(path.join(runRoot, "STATUS.json"), status);
  fs.writeFileSync(path.join(runRoot, "ACTIVATION_JOURNAL.jsonl"), "", { mode: 0o644 });
  appendHashChainedJournal(runRoot, {
    event: "CUR0_ACTIVATION_RUN_BOOTSTRAPPED",
    result: "COMMITTED",
    packageVerificationReceiptSha256: run.packageVerificationReceiptSha256,
    authoritativeLiveEffectCount: 0
  });
  fs.copyFileSync(authorizationPath, path.join(runRoot, "LOCAL_OWNER_AUTHORIZATION.md"));
  fs.copyFileSync(machineOrderPath, path.join(runRoot, "MACHINE_ORDER.json"));
  fs.copyFileSync(canonicalMapPath, path.join(runRoot, "ROOT_PAIR_CANONICALIZATION_MAP.json"));
  fs.copyFileSync(path.join(packageRoot, "contracts", "CUR0_LIVE_ADAPTER.schema.json"), path.join(runRoot, "CUR0_LIVE_ADAPTER.schema.json"));
  writeJsonAtomic(path.join(runRoot, "PACKAGE_VERIFICATION_RECEIPT.json"), verificationReceipt);

  const prompt = `# Resume CUR0 three-root-handshake run ${runId}\n\nYou are CUR0, the accountable operative root under LOCAL_OWNER_AUTHORIZATION.md. This is an authorized live-effect activation task, not an analysis or template task.\n\nTarget: ${target}\nRun: ${runRoot}\nEffect mode: ${effectMode}\n\nRead RUN.json, STATUS.json, LOCAL_OWNER_AUTHORIZATION.md, MACHINE_ORDER.json, ROOT_PAIR_CANONICALIZATION_MAP.json, and CUR0_LIVE_ADAPTER.schema.json. Inspect the target. Create or wire every missing local adapter/store/registry/CAS operation in scope. Use G0 only for exact external functions CUR0 cannot perform. Deliver work orders as frozen sender offers; the receiver emits PEACH only after exact-byte verification. PEACH grants no authority, custody, or semantic outcome. Execute and read back each action. Pair candidates must leave live counters 0/0/0. Commit CUR0–A0, CUR0–C0, and CUR0–G0 with their three custody allocations only through the final atomic 0/0/0 to 3/3/1 transaction. Preserve the sealed order CUR0_A0, CUR0_C0, CUR0_G0.\n\nDo not stop because local implementation is missing; implement it and resume. Stop only at CUR0_THREE_ROOT_HANDSHAKES_LIVE, QUARANTINED_UNKNOWN, or a fully evidenced BLOCKED_EXTERNAL_CONFIRMATION after local work and G0's bounded route are exhausted. Never place a seed, mnemonic, private key, token, password, or keystore in the run artifacts.\n`;
  fs.writeFileSync(path.join(runRoot, "NEXT_CUR0_PROMPT.md"), prompt, { mode: 0o644 });

  const result = {
    status: "CUR0_RUN_BOOTSTRAPPED_IMPLEMENT_OR_WIRE_LIVE_ADAPTER",
    runId,
    runDirectory: runRoot,
    nextPrompt: path.join(runRoot, "NEXT_CUR0_PROMPT.md"),
    effectMode,
    completionClaimed: false
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

  if (process.argv.includes("--execute")) {
    const adapterInput = argument("--adapter");
    if (!adapterInput) fail("--execute requires --adapter /absolute/adapter.json");
    const execution = spawnSync(process.execPath, [
      path.join(packageRoot, "bin", "run-cur0-peach-waves.mjs"),
      "--run", runRoot,
      "--adapter", path.resolve(adapterInput)
    ], { cwd: packageRoot, stdio: "inherit" });
    exitCode = execution.status ?? 1;
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  exitCode = error.exitCode || 1;
}
process.exitCode = exitCode;
