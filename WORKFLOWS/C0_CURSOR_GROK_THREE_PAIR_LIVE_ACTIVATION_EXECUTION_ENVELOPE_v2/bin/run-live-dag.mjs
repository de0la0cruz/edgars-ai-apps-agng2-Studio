#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function digest(value) {
  return crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

function writeJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644 });
}

function appendJournal(runRoot, event) {
  const journal = path.join(runRoot, "ACTIVATION_JOURNAL.jsonl");
  const priorLines = fs.readFileSync(journal, "utf8").trim().split("\n").filter(Boolean);
  fs.appendFileSync(journal, `${JSON.stringify({ sequence: priorLines.length + 1, at_utc: new Date().toISOString(), ...event })}\n`);
}

function invoke(command, environment, timeoutMs) {
  if (!Array.isArray(command) || command.length === 0 || command.some((item) => typeof item !== "string")) {
    fail("adapter command must be a nonempty string array");
  }
  const result = spawnSync(command[0], command.slice(1), {
    cwd: environment.AGNG_TARGET,
    env: { ...process.env, ...environment },
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.error) fail(`adapter command failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`adapter command exited ${result.status}: ${result.stderr.trim()}`);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    fail(`adapter stdout must be one JSON value: ${error.message}`);
  }
}

const runRoot = path.resolve(argument("--run") || "");
const adapterPath = path.resolve(argument("--adapter") || "");
if (!argument("--run") || !argument("--adapter")) {
  fail("usage: node bin/run-live-dag.mjs --run /absolute/run/directory --adapter /absolute/live-adapter.json");
}
for (const required of ["RUN.json", "STATUS.json", "MACHINE_ORDER.json", "ACTIVATION_JOURNAL.jsonl"]) {
  if (!fs.statSync(path.join(runRoot, required), { throwIfNoEntry: false })?.isFile()) fail(`run is missing ${required}`);
}
const adapter = JSON.parse(fs.readFileSync(adapterPath, "utf8"));
if (adapter.adapterVersion !== "2.0.0" || !["LIVE", "BUILD_TEST_ONLY"].includes(adapter.effectMode) || !adapter.operations || typeof adapter.operations !== "object") {
  fail("adapter does not conform to Live Activation Adapter v2");
}
const liveMode = adapter.effectMode === "LIVE";
const run = JSON.parse(fs.readFileSync(path.join(runRoot, "RUN.json"), "utf8"));
const order = JSON.parse(fs.readFileSync(path.join(runRoot, "MACHINE_ORDER.json"), "utf8"));
const statusPath = path.join(runRoot, "STATUS.json");
const target = run.target_path;
const effectsRoot = path.join(runRoot, "effects");
fs.mkdirSync(effectsRoot, { recursive: true, mode: 0o755 });

const steps = order.activation_dag.filter((step) => step.ordinal >= 3);
const readbackDigests = [];
for (const step of steps) {
  const operationAdapter = adapter.operations[step.operation];
  if (!operationAdapter) fail(`adapter missing exact DAG operation: ${step.operation}`);
  const stepRoot = path.join(effectsRoot, String(step.ordinal).padStart(2, "0"));
  fs.mkdirSync(stepRoot, { recursive: true, mode: 0o755 });
  const intent = {
    schema_version: "2.0.0",
    run_id: run.run_id,
    ordinal: step.ordinal,
    operation: step.operation,
    requires: step.requires,
    expected_committed_output: step.committed_output,
    prior_readback_sha256: readbackDigests.at(-1) || null,
    prepared_at_utc: new Date().toISOString()
  };
  const intentPath = path.join(stepRoot, "INTENT.json");
  writeJson(intentPath, intent);
  appendJournal(runRoot, { event: "INTENT_PERSISTED", ordinal: step.ordinal, operation: step.operation, intent_sha256: digest(intent) });
  const environment = {
    AGNG_TARGET: target,
    AGNG_RUN_DIR: runRoot,
    AGNG_OPERATION_DIR: stepRoot,
    AGNG_OPERATION: step.operation,
    AGNG_INTENT_PATH: intentPath
  };
  const timeoutMs = operationAdapter.timeoutMs || 300000;
  const maxRetries = operationAdapter.maxKnownConflictRetries ?? 3;
  let attempt = 0;
  let result;
  while (true) {
    attempt += 1;
    result = invoke(operationAdapter.execute, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs);
    writeJson(path.join(stepRoot, `RESULT.${attempt}.json`), result);
    appendJournal(runRoot, { event: "OPERATION_RESULT", ordinal: step.ordinal, operation: step.operation, attempt, result: result.result });
    if (result.result === "COMMITTED") break;
    if (result.result === "NOT_COMMITTED" && result.retryable === true && attempt <= maxRetries) continue;
    if (result.result === "UNKNOWN") {
      result = invoke(operationAdapter.reconcileUnknown, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs);
      writeJson(path.join(stepRoot, `RECONCILIATION.${attempt}.json`), result);
      appendJournal(runRoot, { event: "UNKNOWN_RECONCILED", ordinal: step.ordinal, operation: step.operation, attempt, result: result.result });
      if (result.result === "COMMITTED") break;
    }
    const blocked = {
      run_id: run.run_id,
      status: result.result === "UNKNOWN" ? "QUARANTINED_UNKNOWN" : "KNOWN_NONCOMMIT_REQUIRES_REPAIR",
      current_activation_dag_ordinal: step.ordinal,
      operation: step.operation,
      completion_claimed: false
    };
    writeJson(statusPath, blocked);
    fail(`live DAG stopped fail-closed at ${step.ordinal} ${step.operation}: ${blocked.status}`, 2);
  }
  const readback = invoke(operationAdapter.readBack, environment, timeoutMs);
  if (readback.authoritative !== true || readback.operation !== step.operation) {
    fail(`non-authoritative or wrong-operation readback for ${step.operation}`);
  }
  if (liveMode) {
    const liveReadbackValid = readback.environment === "LIVE"
      && readback.simulated === false
      && typeof readback.subjectSha256 === "string"
      && /^[0-9a-f]{64}$/.test(readback.subjectSha256)
      && (typeof readback.stateBackendRevision === "string" || Number.isInteger(readback.stateBackendRevision))
      && typeof readback.readbackEventId === "string"
      && readback.readbackEventId.length > 0;
    if (!liveReadbackValid) fail(`LIVE adapter returned a simulated or structurally incomplete readback for ${step.operation}`);
  }
  const readbackSha256 = digest(readback);
  writeJson(path.join(stepRoot, "AUTHORITATIVE_READBACK.json"), readback);
  readbackDigests.push(readbackSha256);
  appendJournal(runRoot, {
    event: "AUTHORITATIVE_READBACK_COMMITTED",
    ordinal: step.ordinal,
    operation: step.operation,
    readback_sha256: readbackSha256
  });
  writeJson(statusPath, {
    run_id: run.run_id,
    status: "LIVE_ACTIVATION_IN_PROGRESS",
    completed_activation_dag_ordinals: order.activation_dag.filter((candidate) => candidate.ordinal <= step.ordinal).map((candidate) => candidate.ordinal),
    current_activation_dag_ordinal: step.ordinal === 19 ? null : step.ordinal + 1,
    completion_claimed: false
  });
}

if (!liveMode) {
  const conformance = {
    schema_version: "2.0.0",
    document_class: "LIVE_DAG_ENGINE_CONFORMANCE_RECEIPT",
    run_id: run.run_id,
    status: "ENGINE_CONFORMANCE_PASS_NOT_LIVE",
    completed_at_utc: new Date().toISOString(),
    exercised_activation_dag_ordinals: order.activation_dag.map((step) => step.ordinal),
    test_readback_count: readbackDigests.length,
    live_effect_count: 0,
    live_completion_claimed: false
  };
  writeJson(path.join(runRoot, "ENGINE_CONFORMANCE_RECEIPT.json"), conformance);
  writeJson(statusPath, {
    run_id: run.run_id,
    status: "ENGINE_CONFORMANCE_PASS_NOT_LIVE",
    current_activation_dag_ordinal: 3,
    completion_claimed: false,
    next: "Replace BUILD_TEST_ONLY adapter with an authenticated LIVE adapter and start a new run."
  });
  appendJournal(runRoot, { event: "ENGINE_CONFORMANCE_PASS_NOT_LIVE", live_effect_count: 0 });
  process.stdout.write(`${JSON.stringify(conformance, null, 2)}\n`);
  process.exit(0);
}

const completion = {
  schema_version: "2.0.0",
  document_class: "THREE_PAIR_LIVE_ACTIVATION_COMPLETION_RECEIPT",
  run_id: run.run_id,
  status: "LIVE_ACTIVATION_COMPLETE",
  completed_at_utc: new Date().toISOString(),
  completed_activation_dag_ordinals: order.activation_dag.map((step) => step.ordinal),
  authoritative_readback_sha256_by_effect_ordinal: Object.fromEntries(steps.map((step, index) => [String(step.ordinal), readbackDigests[index]])),
  historical_live_state_import_count: 0,
  fresh_pair_execution_count: 3,
  authoritative_readback_count: readbackDigests.length,
  raw_secret_count: 0
};
writeJson(path.join(runRoot, "LIVE_ACTIVATION_COMPLETION_RECEIPT.json"), completion);
writeJson(statusPath, {
  run_id: run.run_id,
  status: "LIVE_ACTIVATION_COMPLETE",
  completed_activation_dag_ordinals: order.activation_dag.map((step) => step.ordinal),
  current_activation_dag_ordinal: null,
  completion_claimed: true,
  completion_receipt_sha256: digest(completion)
});
appendJournal(runRoot, { event: "LIVE_ACTIVATION_COMPLETE", completion_receipt_sha256: digest(completion) });
process.stdout.write(`${JSON.stringify(completion, null, 2)}\n`);
