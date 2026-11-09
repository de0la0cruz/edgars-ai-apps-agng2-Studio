#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  appendHashChainedJournal, argument, assertSha, fail, invokeJson, readStrictJson, sha256File, sha256Value, writeJsonAtomic
} from "./lib.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function validateAdapter(adapter) {
  if (adapter.schemaVersion !== "4.0.0" || adapter.documentClass !== "CUR0_LIVE_DUAL_ENDPOINT_REPAIR_ADAPTER"
      || adapter.effectMode !== "LIVE" || adapter.cur0Identity?.rootId !== "CUR0"
      || adapter.cur0Identity?.authenticated !== true) fail("adapter is not an authenticated CUR0 LIVE v4 adapter");
  assertSha(adapter.cur0Identity.sessionBindingSha256, "adapter.cur0Identity.sessionBindingSha256");
  if (!adapter.operations || typeof adapter.operations !== "object" || Array.isArray(adapter.operations)) fail("adapter operations missing");
}

function validateCommon(readback, action) {
  if (readback.schemaVersion !== "4.0.0" || readback.authoritative !== true || readback.actionId !== action.id
      || readback.committedOutput !== action.output || readback.environment !== "LIVE" || readback.simulated !== false) {
    fail(`${action.id}: nonauthoritative/nonlive readback`);
  }
  assertSha(readback.subjectSha256, `${action.id}.subjectSha256`);
  if ((typeof readback.stateBackendRevision !== "string" && !Number.isInteger(readback.stateBackendRevision))
      || typeof readback.readbackEventId !== "string" || readback.readbackEventId.length === 0) {
    fail(`${action.id}: missing backend revision/readback event`);
  }
}

function validateSpecial(readback, action) {
  if (action.effectClass === "PEACH_TRANSPORT") {
    const peach = readback.peachAcceptance;
    if (!peach || peach.documentClass !== "PEACH_TRANSPORT_ACCEPTANCE" || peach.verdict !== "VERIFIED_ACCEPTED"
        || peach.transportEffectCount !== 0 || peach.semanticOutcomeEstablished !== false
        || peach.custodyTransferred !== false || peach.authorityGranted !== false) {
      fail(`${action.id}: PEACH transport was promoted into semantic/custody authority`);
    }
  }
  if (action.id === "SEAL_SINGLE_COMPREHENSIVE_RCA_AND_REPAIR_PLAN") {
    const rca = readback.rcaResult;
    if (!rca || rca.documentClass !== "CUR0_COMPREHENSIVE_THREE_PAIR_RCA_RESULT" || rca.broadRcaCycleCount !== 1
        || rca.rcaEffectCount !== 0 || !Array.isArray(rca.pairRows) || rca.pairRows.length !== 3) {
      fail("comprehensive RCA is missing, repeated, or effectful");
    }
  }
  if (action.effectClass === "PARTY_HANDSHAKE_CUSTODY_ATOMIC_CAS") {
    const result = readback.materializationResult;
    if (!result || result.documentClass !== "PARTY_HANDSHAKE_CUSTODY_MATERIALIZATION_RESULT"
        || result.result !== "COMMITTED" || result.partyRole !== "PARTY_ENDPOINT" || result.atomic !== true
        || result.localHandshakeSubjectCount !== 1 || result.localCustodySubjectCount !== 1
        || result.globalCounterDelta?.liveHandshakeCount !== 0 || result.globalCounterDelta?.liveCustodyTransferCount !== 0
        || result.globalCounterDelta?.formalDagTransitionCommitCount !== 0) {
      fail(`${action.id}: party materialization did not atomically commit local 1/1 with zero global delta`);
    }
  }
  if (action.effectClass === "OPEN_VERDICT_CERTIFICATION_WITH_BOUNDED_REPAIR") {
    const attestation = readback.canonicalVerifierAttestation;
    if (!attestation || attestation.documentClass !== "CANONICAL_PAIR_VERIFIER_ATTESTATION"
        || attestation.verdict !== "VERIFIED_CURRENT_MATCH" || attestation.verifierIsNonparty !== true
        || attestation.endpointEquality !== true || attestation.currentAtAuditTime !== true || attestation.sameSchema !== true
        || !Number.isInteger(readback.verifierRequestCount) || readback.verifierRequestCount < 1 || readback.verifierRequestCount > 2) {
      fail(`${action.id}: no bounded open-verdict VERIFIED_CURRENT_MATCH`);
    }
  }
}

function writeStatus(statusPath, body) {
  writeJsonAtomic(statusPath, { schemaVersion: "4.0.0", ...body });
}

let exitCode = 0;
try {
  const runInput = argument("--run");
  const adapterInput = argument("--adapter");
  if (!runInput || !adapterInput) fail("usage: node bin/run-cur0-v4-waves.mjs --run /absolute/run --adapter /absolute/adapter.json");
  const runRoot = path.resolve(runInput);
  const adapterPath = path.resolve(adapterInput);
  for (const name of ["RUN.v4.json", "STATUS.v4.json", "MACHINE_ORDER.v4.json", "V4_JOURNAL.jsonl"]) {
    if (!fs.statSync(path.join(runRoot, name), { throwIfNoEntry: false })?.isFile()) fail(`run missing ${name}`);
  }
  const run = readStrictJson(path.join(runRoot, "RUN.v4.json"));
  const order = readStrictJson(path.join(runRoot, "MACHINE_ORDER.v4.json"));
  const adapter = readStrictJson(adapterPath);
  validateAdapter(adapter);
  if (run.schemaVersion !== "4.0.0" || run.accountableRoot !== "CUR0" || run.effectMode !== "LIVE") fail("run is not authenticated CUR0 LIVE v4");
  if (sha256File(path.join(runRoot, "MACHINE_ORDER.v4.json")) !== run.machineOrderSha256) fail("run machine-order digest mismatch");
  if (sha256File(path.join(packageRoot, "verification/PACKAGE_MANIFEST.v4.json")) !== run.packageManifestSha256) fail("run package-manifest digest mismatch");

  const statusPath = path.join(runRoot, "STATUS.v4.json");
  const priorStatus = readStrictJson(statusPath);
  const effectsRoot = path.join(runRoot, "effects");
  fs.mkdirSync(effectsRoot, { recursive: true, mode: 0o700 });
  const actions = order.waves.flatMap((wave) => wave.actions.map((action) => ({ ...action, wave: wave.wave, waveId: wave.id })));
  const completedOutputs = new Set([...(run.precompletedOutputs || []), ...(priorStatus.completedOutputs || [])]);
  const completedActionIds = [...(priorStatus.completedActionIds || [])];
  const readbackDigests = {};

  for (const [ordinal, action] of actions.entries()) {
    if (completedOutputs.has(action.output)) continue;
    const missing = action.requires.find((item) => !completedOutputs.has(item));
    if (missing) fail(`${action.id}: predecessor not committed: ${missing}`);
    const operation = adapter.operations[action.id];
    if (!operation) {
      writeStatus(statusPath, { runId: run.runId, status: "IMPLEMENTATION_REQUIRED_CONTINUE", actionId: action.id, completionClaimed: false, next: "CUR0 implements the missing in-scope adapter operation and resumes this same run." });
      appendHashChainedJournal(runRoot, { event: "IMPLEMENTATION_REQUIRED_CONTINUE", actionId: action.id });
      fail(`adapter operation missing: ${action.id}`, 3);
    }
    const actionRoot = path.join(effectsRoot, `${String(ordinal + 1).padStart(2, "0")}-${action.id}`);
    fs.mkdirSync(actionRoot, { recursive: true, mode: 0o700 });
    const intent = {
      schemaVersion: "4.0.0", documentClass: "CUR0_V4_ACTION_INTENT", runId: run.runId, accountableRoot: "CUR0",
      wave: action.wave, waveId: action.waveId, actionId: action.id, executor: action.executor,
      effectClass: action.effectClass, requires: action.requires, expectedCommittedOutput: action.output,
      priorAuthoritativeReadbackSha256: Object.values(readbackDigests).at(-1) || null,
      preparedAtUtc: new Date().toISOString(), rawSecretCount: 0
    };
    const intentPath = path.join(actionRoot, "INTENT.json");
    writeJsonAtomic(intentPath, intent);
    appendHashChainedJournal(runRoot, { event: "ACTION_INTENT_PERSISTED", actionId: action.id, intentSha256: sha256Value(intent) });
    const environment = {
      AGNG_TARGET: run.targetPath, AGNG_RUN_DIR: runRoot, AGNG_ACTION_DIR: actionRoot,
      AGNG_ACTION_ID: action.id, AGNG_EXPECTED_OUTPUT: action.output, AGNG_EFFECT_MODE: "LIVE", AGNG_INTENT_PATH: intentPath
    };
    const timeoutMs = operation.timeoutMs || 300000;
    const maxRetries = operation.maxKnownConflictRetries ?? 2;
    let result;
    for (let attempt = 1; ; attempt += 1) {
      result = invokeJson(operation.execute, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs, run.targetPath);
      writeJsonAtomic(path.join(actionRoot, `RESULT.${attempt}.json`), result);
      appendHashChainedJournal(runRoot, { event: "ACTION_RESULT", actionId: action.id, attempt, result: result.result });
      if (result.result === "COMMITTED" && result.committedOutput === action.output) break;
      if (result.result === "NOT_COMMITTED" && result.retryable === true && attempt <= maxRetries) continue;
      if (result.result === "UNKNOWN") {
        const reconciled = invokeJson(operation.reconcileUnknown, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs, run.targetPath);
        writeJsonAtomic(path.join(actionRoot, `RECONCILIATION.${attempt}.json`), reconciled);
        appendHashChainedJournal(runRoot, { event: "UNKNOWN_RECONCILIATION_RESULT", actionId: action.id, attempt, result: reconciled.result });
        if (reconciled.result === "COMMITTED" && reconciled.committedOutput === action.output) { result = reconciled; break; }
        writeStatus(statusPath, { runId: run.runId, status: "QUARANTINED_OR_BLOCKED_WITH_EXACT_EVIDENCE", actionId: action.id, reservationsRetained: true, completionClaimed: false });
        fail(`${action.id}: UNKNOWN remains quarantined`, 5);
      }
      if (result.result === "BLOCKED_EXTERNAL_CONFIRMATION" && result.irreducibleProviderAct === true) {
        writeStatus(statusPath, { runId: run.runId, status: "QUARANTINED_OR_BLOCKED_WITH_EXACT_EVIDENCE", actionId: action.id, exactMinimumOwnerAct: result.exactMinimumOwnerAct, automaticResumePredicate: result.automaticResumePredicate, completionClaimed: false });
        fail(`${action.id}: irreducible provider confirmation required`, 4);
      }
      writeStatus(statusPath, { runId: run.runId, status: "IMPLEMENTATION_REQUIRED_CONTINUE", actionId: action.id, exactKnownCause: result.cause || "UNSPECIFIED_KNOWN_NONCOMMIT", completionClaimed: false, next: "CUR0 repairs this known in-scope cause and resumes the same run." });
      fail(`${action.id}: known noncommit requires repair`, 3);
    }

    const readback = invokeJson(operation.readBack, environment, timeoutMs, run.targetPath);
    validateCommon(readback, action);
    validateSpecial(readback, action);
    const readbackSha256 = sha256Value(readback);
    writeJsonAtomic(path.join(actionRoot, "AUTHORITATIVE_READBACK.json"), readback);
    readbackDigests[action.id] = readbackSha256;
    completedOutputs.add(action.output);
    completedActionIds.push(action.id);
    appendHashChainedJournal(runRoot, { event: "AUTHORITATIVE_READBACK_ADMITTED", actionId: action.id, readbackSha256 });
    writeStatus(statusPath, { runId: run.runId, status: "CUR0_V4_WAVES_IN_PROGRESS", completedActionIds, completedOutputs: [...completedOutputs], completionClaimed: false });
  }

  const validation = spawnSync(process.execPath, [path.join(packageRoot, "bin/validate-completion-bundle.mjs"), "--run", runRoot], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (validation.status !== 0) fail(`final completion bundle validation failed: ${validation.stderr.trim()}`);
  const validationReceipt = JSON.parse(validation.stdout);
  writeJsonAtomic(path.join(runRoot, "COMPLETION_BUNDLE_VALIDATION_RECEIPT.v4.json"), validationReceipt);
  writeStatus(statusPath, {
    runId: run.runId, status: "CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN",
    completionClaimed: true, completionFileSha256: validationReceipt.completionFileSha256,
    liveHandshakeCount: 3, liveCustodyTransferCount: 3, formalDagTransitionCommitCount: 1,
    endpointReadbackCount: 6, verifiedCurrentMatchCount: 3
  });
  appendHashChainedJournal(runRoot, { event: "CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN", completionFileSha256: validationReceipt.completionFileSha256 });
  process.stdout.write(`${JSON.stringify(validationReceipt, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  exitCode = error.exitCode || 1;
}
process.exitCode = exitCode;
