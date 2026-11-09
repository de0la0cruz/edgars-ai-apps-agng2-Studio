#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import {
  appendHashChainedJournal,
  argument,
  assertSha,
  fail,
  invokeJson,
  readStrictJson,
  sha256File,
  sha256Value,
  writeJsonAtomic
} from "./lib.mjs";

const exactPairs = ["CUR0_A0", "CUR0_C0", "CUR0_G0"];

function sameArray(left, right) {
  return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length
    && left.every((value, index) => value === right[index]);
}

function validateAdapter(adapter) {
  if (adapter.adapterVersion !== "3.0.0") fail("adapterVersion must be 3.0.0");
  if (!["LIVE", "BUILD_TEST_ONLY"].includes(adapter.effectMode)) fail("effectMode must be LIVE or BUILD_TEST_ONLY");
  if (adapter.cur0Identity?.rootId !== "CUR0" || adapter.cur0Identity?.authenticated !== true) {
    fail("adapter must carry an authenticated CUR0 identity");
  }
  if (!adapter.operations || typeof adapter.operations !== "object" || Array.isArray(adapter.operations)) {
    fail("adapter operations must be an object");
  }
}

function validateCommonReadback(readback, action, liveMode) {
  if (readback.schemaVersion !== "3.0.0"
      || readback.authoritative !== true
      || readback.actionId !== action.id
      || readback.committedOutput !== action.output) {
    fail(`wrong or non-authoritative readback for ${action.id}`);
  }
  assertSha(readback.subjectSha256, `${action.id}.subjectSha256`);
  if ((typeof readback.stateBackendRevision !== "string" && !Number.isInteger(readback.stateBackendRevision))
      || typeof readback.readbackEventId !== "string" || readback.readbackEventId.length === 0) {
    fail(`incomplete revision/event identity for ${action.id}`);
  }
  if (liveMode) {
    if (readback.environment !== "LIVE" || readback.simulated !== false) {
      fail(`LIVE adapter returned simulated/non-live readback for ${action.id}`);
    }
  } else if (readback.environment !== "BUILD_TEST_ONLY" || readback.simulated !== true) {
    fail(`BUILD_TEST_ONLY adapter returned a live-looking readback for ${action.id}`);
  }
}

function validatePeach(readback, action) {
  const peach = readback.peachAcceptance;
  if (!peach
      || peach.acceptanceState !== "RECEIVER_PEACH_ACCEPTED"
      || peach.receiverEmitted !== true
      || peach.exactOfferBytesVerified !== true
      || peach.transportEffectCount !== 0
      || peach.semanticOutcomeEstablished !== false
      || peach.custodyTransferred !== false
      || peach.authorityGranted !== false) {
    fail(`${action.id} lacks exact receiver-emitted zero-effect PEACH acceptance`);
  }
}

function validateInitialCounters(readback) {
  if (readback.liveHandshakeCount !== 0
      || readback.liveCustodyTransferCount !== 0
      || readback.formalDagTransitionCommitCount !== 0
      || readback.programEpochState !== "NOT_INITIALIZED") {
    fail("fresh-state guard failed: expected counters 0/0/0 and epoch NOT_INITIALIZED");
  }
}

function validateCandidateCounters(readback, action) {
  if (readback.pairCandidateState !== "CLOSED_GREEN_NOT_LIVE"
      || readback.liveHandshakeCount !== 0
      || readback.liveCustodyTransferCount !== 0
      || readback.formalDagTransitionCommitCount !== 0) {
    fail(`${action.id} improperly produced live handshake/custody/DAG effects before atomic activation`);
  }
}

function validateAtomicReadback(readback, action) {
  if (readback.atomic !== true
      || readback.programEpochState !== "CURRENT_LIVE"
      || !sameArray(readback.canonicalRootPairs, exactPairs)
      || readback.liveHandshakeCount !== 3
      || readback.liveCustodyTransferCount !== 3
      || readback.formalDagTransitionCommitCount !== 1
      || readback.pairCandidateCount !== 3
      || readback.fullCurrentReadinessCount !== 3
      || readback.degradedReadinessCount !== 0
      || readback.unknownOrQuarantinedRequiredStateCount !== 0
      || readback.childCreatedRootHandshakeCount !== 0
      || readback.childCreatedCustodyAllocationCount !== 0
      || readback.rawSecretCount !== 0
      || typeof readback.programEpochId !== "string" || readback.programEpochId.length === 0
      || typeof readback.finalAtomicTransactionId !== "string" || readback.finalAtomicTransactionId.length === 0) {
    fail(`${action.id} does not prove the atomic 0/0/0 to 3/3/1 transition`);
  }
  for (const field of ["rootHandshakeSubjects", "rootCustodyAllocationSubjects"]) {
    const subjects = readback[field];
    if (!subjects || Object.keys(subjects).sort().join(",") !== [...exactPairs].sort().join(",")) {
      fail(`${action.id}.${field} must contain exactly all three root pairs`);
    }
    for (const pair of exactPairs) assertSha(subjects[pair], `${action.id}.${field}.${pair}`);
  }
}

function recordBlock(runRoot, statusPath, run, action, result) {
  const requiredText = ["externalResource", "whyNotCreatableByCUR0", "minimumOwnerAction", "resumePredicate"];
  if (result.localWorkExhausted !== true || result.g0ExternalRouteExhaustedOrInapplicable !== true
      || requiredText.some((field) => typeof result[field] !== "string" || result[field].length === 0)) {
    fail(`invalid external blocker claim for ${action.id}`);
  }
  const blocker = {
    schemaVersion: "3.0.0",
    documentClass: "CUR0_BLOCKED_EXTERNAL_CONFIRMATION",
    status: "BLOCKED_EXTERNAL_CONFIRMATION",
    runId: run.runId,
    actionId: action.id,
    externalResource: result.externalResource,
    localWorkExhausted: true,
    g0ExternalRouteExhaustedOrInapplicable: true,
    whyNotCreatableByCUR0: result.whyNotCreatableByCUR0,
    minimumOwnerAction: result.minimumOwnerAction,
    resumePredicate: result.resumePredicate,
    completionClaimed: false,
    rawSecretCount: 0,
    recordedAtUtc: new Date().toISOString()
  };
  writeJsonAtomic(path.join(runRoot, "BLOCKED_EXTERNAL_CONFIRMATION.json"), blocker);
  writeJsonAtomic(statusPath, blocker);
  appendHashChainedJournal(runRoot, { event: "BLOCKED_EXTERNAL_CONFIRMATION", actionId: action.id, blockerSha256: sha256Value(blocker) });
}

let exitCode = 0;
try {
  const runInput = argument("--run");
  const adapterInput = argument("--adapter");
  if (!runInput || !adapterInput) fail("usage: node bin/run-cur0-peach-waves.mjs --run /absolute/run --adapter /absolute/adapter.json");
  const runRoot = path.resolve(runInput);
  const adapterPath = path.resolve(adapterInput);
  for (const name of ["RUN.json", "STATUS.json", "MACHINE_ORDER.json", "ACTIVATION_JOURNAL.jsonl"]) {
    if (!fs.statSync(path.join(runRoot, name), { throwIfNoEntry: false })?.isFile()) fail(`run is missing ${name}`);
  }
  const run = readStrictJson(path.join(runRoot, "RUN.json"));
  const order = readStrictJson(path.join(runRoot, "MACHINE_ORDER.json"));
  const adapter = readStrictJson(adapterPath);
  validateAdapter(adapter);
  if (run.schemaVersion !== "3.0.0" || run.accountableRoot !== "CUR0") fail("run is not a CUR0 v3 run");
  if (order.schemaVersion !== "3.0.0" || order.accountableRoot !== "CUR0") fail("machine order is not CUR0 v3");
  if (run.effectMode !== adapter.effectMode) fail("run and adapter effect modes differ");
  if (sha256File(path.join(runRoot, "MACHINE_ORDER.json")) !== run.machineOrderSha256) fail("run machine-order digest mismatch");

  const liveMode = adapter.effectMode === "LIVE";
  const statusPath = path.join(runRoot, "STATUS.json");
  const effectsRoot = path.join(runRoot, "effects");
  fs.mkdirSync(effectsRoot, { recursive: true, mode: 0o755 });
  const actions = order.waves.flatMap((wave) => wave.actions.map((action) => ({ ...action, wave: wave.wave, waveId: wave.id })));
  const ids = new Set();
  const outputs = new Set();
  for (const action of actions) {
    if (ids.has(action.id) || outputs.has(action.output)) fail(`duplicate action id/output in machine order: ${action.id}`);
    ids.add(action.id); outputs.add(action.output);
  }
  const completedOutputs = new Set(run.precompletedOutputs || []);
  const completedActionIds = [];
  const readbackDigests = {};
  let peachAcceptanceCount = 0;
  let atomicReadback = null;
  let atomicReadbackSha256 = null;

  for (const [ordinal, action] of actions.entries()) {
    if (completedOutputs.has(action.output)) continue;
    const missingRequirement = action.requires.find((required) => !completedOutputs.has(required));
    if (missingRequirement) fail(`${action.id} is missing required committed output ${missingRequirement}`);
    const operationAdapter = adapter.operations[action.id];
    if (!operationAdapter) {
      const status = {
        schemaVersion: "3.0.0", runId: run.runId, status: "IMPLEMENTATION_REQUIRED_CONTINUE",
        actionId: action.id, missingAdapterOperation: action.id, completionClaimed: false,
        next: "CUR0 must implement or wire this in-scope operation and resume the same durable run."
      };
      writeJsonAtomic(statusPath, status);
      appendHashChainedJournal(runRoot, { event: "IMPLEMENTATION_REQUIRED_CONTINUE", actionId: action.id });
      fail(`adapter missing in-scope operation ${action.id}; durable run remains resumable`, 3);
    }
    const actionRoot = path.join(effectsRoot, `${String(ordinal + 1).padStart(2, "0")}-${action.id}`);
    fs.mkdirSync(actionRoot, { recursive: true, mode: 0o755 });
    const intent = {
      schemaVersion: "3.0.0", runId: run.runId, accountableRoot: "CUR0", wave: action.wave,
      waveId: action.waveId, actionId: action.id, executor: action.executor, verifier: action.verifier,
      effectClass: action.effectClass, requires: action.requires, expectedCommittedOutput: action.output,
      priorAuthoritativeReadbackSha256: Object.values(readbackDigests).at(-1) || null,
      preparedAtUtc: new Date().toISOString()
    };
    const intentPath = path.join(actionRoot, "INTENT.json");
    writeJsonAtomic(intentPath, intent);
    appendHashChainedJournal(runRoot, { event: "INTENT_PERSISTED", actionId: action.id, intentSha256: sha256Value(intent) });
    const environment = {
      AGNG_TARGET: run.targetPath,
      AGNG_RUN_DIR: runRoot,
      AGNG_ACTION_DIR: actionRoot,
      AGNG_ACTION_ID: action.id,
      AGNG_EXPECTED_OUTPUT: action.output,
      AGNG_EFFECT_MODE: adapter.effectMode,
      AGNG_INTENT_PATH: intentPath
    };
    const timeoutMs = operationAdapter.timeoutMs || 300000;
    const maxRetries = operationAdapter.maxKnownConflictRetries ?? 3;
    let attempt = 0;
    let result;
    while (true) {
      attempt += 1;
      result = invokeJson(operationAdapter.execute, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs, run.targetPath);
      writeJsonAtomic(path.join(actionRoot, `RESULT.${attempt}.json`), result);
      appendHashChainedJournal(runRoot, { event: "ACTION_RESULT", actionId: action.id, attempt, result: result.result });
      if (result.result === "BLOCKED_EXTERNAL_CONFIRMATION") {
        recordBlock(runRoot, statusPath, run, action, result);
        fail(`irreducible external confirmation required at ${action.id}`, 4);
      }
      if (result.result === "COMMITTED") {
        if (result.committedOutput !== action.output) fail(`${action.id} committed wrong output`);
        break;
      }
      if (result.result === "NOT_COMMITTED" && result.retryable === true && attempt <= maxRetries) continue;
      if (result.result === "UNKNOWN") {
        const reconciled = invokeJson(operationAdapter.reconcileUnknown, { ...environment, AGNG_ATTEMPT: String(attempt) }, timeoutMs, run.targetPath);
        writeJsonAtomic(path.join(actionRoot, `RECONCILIATION.${attempt}.json`), reconciled);
        appendHashChainedJournal(runRoot, { event: "UNKNOWN_RECONCILED", actionId: action.id, attempt, result: reconciled.result });
        if (reconciled.result === "COMMITTED" && reconciled.committedOutput === action.output) { result = reconciled; break; }
        writeJsonAtomic(statusPath, {
          schemaVersion: "3.0.0", runId: run.runId, status: "QUARANTINED_UNKNOWN",
          actionId: action.id, completionClaimed: false, reservationsRetained: true
        });
        fail(`unknown result remains quarantined at ${action.id}`, 5);
      }
      writeJsonAtomic(statusPath, {
        schemaVersion: "3.0.0", runId: run.runId, status: "IMPLEMENTATION_REQUIRED_CONTINUE",
        actionId: action.id, completionClaimed: false,
        next: "CUR0 repairs the known noncommit cause in scope and resumes this durable run."
      });
      fail(`known noncommit requires in-scope repair at ${action.id}`, 3);
    }

    const readback = invokeJson(operationAdapter.readBack, environment, timeoutMs, run.targetPath);
    validateCommonReadback(readback, action, liveMode);
    if (action.effectClass === "PEACH_TRANSPORT") { validatePeach(readback, action); peachAcceptanceCount += 1; }
    if (action.id === "READ_AUTHORITATIVE_INITIAL_COUNTERS") validateInitialCounters(readback);
    if (action.effectClass === "PAIR_CANDIDATE_COMPOSITE") validateCandidateCounters(readback, action);
    if (["COMMIT_ATOMIC_THREE_ROOT_HANDSHAKES_AND_CUSTODY", "REREAD_ATOMIC_ACTIVATION", "SEAL_CUR0_COMPLETION_RECEIPT"].includes(action.id)) {
      validateAtomicReadback(readback, action);
      if (action.id === "REREAD_ATOMIC_ACTIVATION") {
        atomicReadback = readback;
        atomicReadbackSha256 = sha256Value(readback);
      }
    }
    const readbackSha256 = sha256Value(readback);
    writeJsonAtomic(path.join(actionRoot, "AUTHORITATIVE_READBACK.json"), readback);
    readbackDigests[action.id] = readbackSha256;
    completedOutputs.add(action.output);
    completedActionIds.push(action.id);
    appendHashChainedJournal(runRoot, { event: "AUTHORITATIVE_READBACK_ADMITTED", actionId: action.id, readbackSha256 });
    writeJsonAtomic(statusPath, {
      schemaVersion: "3.0.0", runId: run.runId, status: "CUR0_PEACH_WAVES_IN_PROGRESS",
      completedActionIds, completedOutputs: [...completedOutputs], currentActionId: null,
      peachAcceptanceCount, completionClaimed: false
    });
  }

  if (!liveMode) {
    const conformance = {
      schemaVersion: "3.0.0", documentClass: "CUR0_PEACH_WAVE_ENGINE_CONFORMANCE_RECEIPT",
      status: "ENGINE_CONFORMANCE_PASS_NOT_LIVE", runId: run.runId,
      exercisedActionCount: completedActionIds.length, peachAcceptanceCount,
      liveHandshakeCount: 0, liveCustodyTransferCount: 0, formalDagTransitionCommitCount: 0,
      liveEffectCount: 0, completionClaimed: false, completedAtUtc: new Date().toISOString()
    };
    writeJsonAtomic(path.join(runRoot, "ENGINE_CONFORMANCE_RECEIPT.json"), conformance);
    writeJsonAtomic(statusPath, conformance);
    appendHashChainedJournal(runRoot, { event: "ENGINE_CONFORMANCE_PASS_NOT_LIVE", receiptSha256: sha256Value(conformance) });
    process.stdout.write(`${JSON.stringify(conformance, null, 2)}\n`);
  } else {
    if (!atomicReadback || !atomicReadbackSha256) fail("live completion forbidden without exact atomic authoritative reread");
    const completion = {
      schemaVersion: "3.0.0",
      documentClass: "CUR0_THREE_ROOT_HANDSHAKE_COMPLETION_RECEIPT",
      status: "CUR0_THREE_ROOT_HANDSHAKES_LIVE",
      runId: run.runId,
      accountableRoot: "CUR0",
      canonicalRootPairs: exactPairs,
      programEpochId: atomicReadback.programEpochId,
      programEpochState: "CURRENT_LIVE",
      liveHandshakeCount: 3,
      liveCustodyTransferCount: 3,
      formalDagTransitionCommitCount: 1,
      pairCandidateCount: 3,
      fullCurrentReadinessCount: 3,
      degradedReadinessCount: 0,
      unknownOrQuarantinedRequiredStateCount: 0,
      rootHandshakeSubjects: atomicReadback.rootHandshakeSubjects,
      rootCustodyAllocationSubjects: atomicReadback.rootCustodyAllocationSubjects,
      finalAtomicTransactionId: atomicReadback.finalAtomicTransactionId,
      finalAuthoritativeReadbackSha256: atomicReadbackSha256,
      peachAcceptanceCount,
      peachSemanticEffectCount: 0,
      childCreatedRootHandshakeCount: 0,
      childCreatedCustodyAllocationCount: 0,
      rawSecretCount: 0,
      completedAtUtc: new Date().toISOString()
    };
    const receiptPath = path.join(runRoot, "CUR0_THREE_ROOT_HANDSHAKE_COMPLETION_RECEIPT.json");
    writeJsonAtomic(receiptPath, completion);
    const completionSha256 = sha256Value(completion);
    writeJsonAtomic(statusPath, {
      schemaVersion: "3.0.0", runId: run.runId, status: "CUR0_THREE_ROOT_HANDSHAKES_LIVE",
      completionClaimed: true, completionReceiptSha256: completionSha256,
      liveHandshakeCount: 3, liveCustodyTransferCount: 3, formalDagTransitionCommitCount: 1
    });
    appendHashChainedJournal(runRoot, { event: "CUR0_THREE_ROOT_HANDSHAKES_LIVE", completionReceiptSha256: completionSha256 });
    process.stdout.write(`${JSON.stringify(completion, null, 2)}\n`);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  exitCode = error.exitCode || 1;
}
process.exitCode = exitCode;
