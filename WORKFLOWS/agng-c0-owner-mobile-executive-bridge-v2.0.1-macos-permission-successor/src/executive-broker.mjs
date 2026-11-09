import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, publishNoClobber, sha256 } from "./canonical.mjs";
import { AenExecutiveLedger } from "./aen-executive.mjs";
import { EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";
import { assertPlanAgainstRegistry, loadEffectRegistry, verifyExecutableBytes } from "./effect-registry.mjs";
import { readGatewayDecision } from "./decision.mjs";
import { readCommittedRequest } from "./state.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson, secretFindings } from "./security.mjs";

const MAX_CAPTURE_BYTES = 1024 * 1024;

export async function executeApprovedRequest(configuration, requestId, options = {}) {
  const requestRecord = await readCommittedRequest(resolve(configuration.trust.requestSpool, requestId), configuration);
  const trusted = await readGatewayDecision(configuration, requestId, requestRecord.digest);
  if (!trusted) throw new Error("SIGNED_GATEWAY_DECISION_UNAVAILABLE");
  const request = trusted.payload.requestSnapshot;
  if (trusted.payload.testOnly) throw new Error("TEST_ONLY_DECISION_NOT_EXECUTABLE");
  if (trusted.payload.status !== "APPROVED") return { terminal: statusTerminal(trusted.payload.status), requestId, effectDispatched: false };
  if (!EXTERNAL_EFFECT_CLASSES.has(request.effectClass)) return { terminal: "OWNER_MOBILE_LOCAL_DECISION_REQUIRES_LOCAL_ROUTER", requestId, effectDispatched: false };
  if (trusted.payload.executingPredicate !== true || trusted.payload.e4Established !== true || trusted.payload.oneShotExecutionAuthorized !== true || trusted.payload.automaticDispatchRequired !== true) throw new Error("APPROVED_EXTERNAL_DECISION_IS_NOT_EXECUTIVE");

  const registry = options.registry || await loadEffectRegistry(configuration, { testMode: options.testMode });
  assertPlanAgainstRegistry(request.executionPlan, registry);
  if (!options.skipExecutableVerification) {
    await verifyExecutableBytes(request.executionPlan.command, configuration);
    await verifyExecutableBytes(request.executionPlan.readback, configuration);
  }
  const aen = options.aenLedger || new AenExecutiveLedger(configuration, options.aenOptions);
  const ownsAen = !options.aenLedger;
  let claim;
  try {
    aen.applyMigration(options.migrationSql);
    const authorized = aen.establishExactPermit(trusted);
    claim = aen.claimPermit(authorized.permitId, trusted.digest);
    if (!claim.claimNonce) return { ...claim, effectDispatched: ["DISPATCHED", "COMMITTED", "KNOWN_NONCOMMIT", "UNKNOWN_QUARANTINED"].includes(claim.state), executionOwnedByAnotherBroker: ["CLAIMED", "DISPATCHED"].includes(claim.state) };
    aen.markDispatched(claim.permitId, claim.claimNonce);
    const execution = await runFixedCommand(request.executionPlan.command, options);
    const readback = await runReadback(request.executionPlan.readback, request, options);
    const terminal = reconcileOutcome(execution, readback, request.executionPlan);
    const receipt = {
      schemaVersion: "2.0",
      documentClass: "OWNER_MOBILE_EFFECT_EXECUTION_RECEIPT",
      requestId,
      aenRequestId: request.aenRequestId,
      permitId: claim.permitId,
      signedDecisionSha256: trusted.digest,
      effectClass: request.effectClass,
      surface: request.targetScope.surface,
      operation: request.targetScope.operation,
      environment: request.targetScope.environment,
      targetScopeSha256: request.targetScopeSha256,
      executionPlanSha256: request.executionPlanSha256,
      idempotencyKey: request.targetScope.idempotencyKey,
      terminal,
      executionExitCode: execution.exitCode,
      executionSignal: execution.signal,
      executionStdoutSha256: execution.stdoutSha256,
      executionStderrSha256: execution.stderrSha256,
      executionTimedOut: execution.timedOut,
      readback: readback.record,
      readbackSha256: readback.sha256,
      observedPoststateSha256: readback.record?.observedPoststateSha256 || null,
      independentA0VerificationRequired: true,
      retryAllowed: false,
      custodyTransferred: false,
      completedAtUtc: new Date().toISOString(),
    };
    const closed = aen.closePermit(claim.permitId, claim.claimNonce, receipt);
    const stored = await storeExecutionReceipt(configuration, receipt, closed.receiptSha256, options);
    return { ...closed, requestId, effectDispatched: true, receiptPath: stored.path, receiptSha256: stored.sha256, independentA0VerificationRequired: true };
  } catch (error) {
    if (claim?.permitId && claim?.claimNonce) {
      const receipt = unknownReceipt(requestId, trusted, request, claim, error);
      try {
        const closed = aen.closePermit(claim.permitId, claim.claimNonce, receipt);
        const stored = await storeExecutionReceipt(configuration, receipt, closed.receiptSha256, options);
        return { ...closed, requestId, effectDispatched: true, receiptPath: stored.path, receiptSha256: stored.sha256, error: "EFFECT_OUTCOME_UNKNOWN_QUARANTINED" };
      } catch (closeError) {
        throw new AggregateError([error, closeError], "EFFECT_DISPATCH_OR_RECONCILIATION_FAILED_AND_QUARANTINE_RECEIPT_COULD_NOT_CLOSE");
      }
    }
    throw error;
  } finally {
    if (ownsAen) aen.close();
  }
}

export async function brokerRunOnce(configuration, options = {}) {
  const decisionRoot = configuration.trust.decisionSpool;
  const entries = existsSync(decisionRoot) ? readdirSync(decisionRoot, { withFileTypes: true }) : [];
  const results = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || entry.name === ".claims" || !existsSync(resolve(decisionRoot, entry.name, ".ready"))) continue;
    try { results.push(await executeApprovedRequest(configuration, entry.name, options)); }
    catch (error) { results.push({ requestId: entry.name, terminal: "BROKER_TYPED_NON_SUCCESS", error: safeError(error) }); }
  }
  return { terminal: "OWNER_MOBILE_EXECUTIVE_BROKER_SCAN_COMPLETE", scanned: results.length, results };
}

export async function brokerLoop(configuration, options = {}) {
  const signal = options.signal;
  const poll = Number(options.pollMilliseconds || configuration.host.runtime.brokerPollMilliseconds || 500);
  while (!signal?.aborted) {
    await brokerRunOnce(configuration, options);
    await new Promise((resolvePromise) => setTimeout(resolvePromise, poll));
  }
  return { terminal: "OWNER_MOBILE_EXECUTIVE_BROKER_STOPPED" };
}

export async function runFixedCommand(command, options = {}) {
  const spawnImpl = options.spawnImpl || spawn;
  const environment = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C", LC_ALL: "C" };
  for (const key of command.environmentKeys) {
    const value = (options.environment || process.env)[key];
    if (typeof value !== "string" || value.length === 0) throw new Error(`EXECUTION_ENVIRONMENT_KEY_UNAVAILABLE:${key}`);
    environment[key] = value;
  }
  const startedAtUtc = new Date().toISOString();
  const result = await spawnCaptured(spawnImpl, command.executablePath, command.argv, {
    cwd: command.cwd, env: environment, timeoutMilliseconds: command.timeoutSeconds * 1000,
  });
  return { ...result, startedAtUtc, completedAtUtc: new Date().toISOString() };
}

async function runReadback(command, request, options) {
  const execution = await runFixedCommand(command, options);
  if (execution.timedOut || execution.exitCode !== 0 || execution.signal) return { execution, record: null, sha256: null };
  if (secretFindings(execution.stdoutText).length) throw new Error("READBACK_OUTPUT_CONTAINS_SECRET_LIKE_DATA");
  let record;
  try { record = validateReadback(parseStrictJson(execution.stdoutText, "Effect readback"), request); }
  catch { return { execution, record: null, sha256: null }; }
  return { execution, record, sha256: sha256(Buffer.from(canonicalJson(record))) };
}

export function validateReadback(record, request, now = new Date()) {
  assertExactKeys(record, ["schemaVersion", "documentClass", "effectClass", "surface", "operation", "environment", "idempotencyKey", "result", "observedPoststateSha256", "observedAtUtc", "providerReceiptReference"], [], "Effect readback");
  const observedAt = Date.parse(record.observedAtUtc);
  const openedAt = Date.parse(request.openedAtUtc || "");
  if (record.schemaVersion !== "2.0" || record.documentClass !== "OWNER_MOBILE_EFFECT_READBACK" || record.effectClass !== request.effectClass || record.surface !== request.targetScope.surface || record.operation !== request.targetScope.operation || record.environment !== request.targetScope.environment || record.idempotencyKey !== request.targetScope.idempotencyKey || !["COMMITTED", "KNOWN_NONCOMMIT", "UNKNOWN"].includes(record.result) || !/^[0-9a-f]{64}$/.test(record.observedPoststateSha256) || !isIsoUtc(record.observedAtUtc) || observedAt > now.getTime() + 30000 || (Number.isFinite(openedAt) && observedAt < openedAt) || typeof record.providerReceiptReference !== "string" || !/^[A-Za-z0-9._:/-]{0,256}$/.test(record.providerReceiptReference)) throw new Error("EFFECT_READBACK_BINDING_INVALID");
  return record;
}

function reconcileOutcome(execution, readback, plan) {
  if (readback.record?.result === "COMMITTED" && readback.record.observedPoststateSha256 === plan.expectedPoststateSha256) return "COMMITTED";
  if (readback.record?.result === "KNOWN_NONCOMMIT") return "KNOWN_NONCOMMIT";
  return "UNKNOWN_QUARANTINED";
}

async function spawnCaptured(spawnImpl, executable, argv, options) {
  return new Promise((resolvePromise, rejectPromise) => {
    let child;
    try { child = spawnImpl(executable, argv, { cwd: options.cwd, env: options.env, stdio: ["ignore", "pipe", "pipe"], shell: false, windowsHide: true }); }
    catch (error) { rejectPromise(error); return; }
    let stdout = Buffer.alloc(0); let stderr = Buffer.alloc(0); let overflow = false; let timedOut = false;
    const append = (current, chunk) => {
      const combined = Buffer.concat([current, Buffer.from(chunk)]);
      if (combined.length > MAX_CAPTURE_BYTES) { overflow = true; return combined.subarray(0, MAX_CAPTURE_BYTES); }
      return combined;
    };
    child.stdout?.on("data", (chunk) => { stdout = append(stdout, chunk); });
    child.stderr?.on("data", (chunk) => { stderr = append(stderr, chunk); });
    child.once("error", rejectPromise);
    let killTimer;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
      killTimer.unref?.();
    }, options.timeoutMilliseconds);
    child.once("close", (exitCode, signal) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolvePromise({
        exitCode: Number.isInteger(exitCode) ? exitCode : null, signal: signal || null, timedOut, outputTruncated: overflow,
        stdoutSha256: sha256(stdout), stderrSha256: sha256(stderr), stdoutText: stdout.toString("utf8"), stderrText: stderr.toString("utf8"),
      });
    });
  });
}

async function storeExecutionReceipt(configuration, receipt, expectedSha256, options = {}) {
  const root = options.executionSpool || configuration.trust.executionSpool;
  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = resolve(root, receipt.permitId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const bytes = canonicalJson(receipt);
  const digest = sha256(Buffer.from(bytes));
  if (expectedSha256 && expectedSha256 !== digest) throw new Error("EXECUTION_RECEIPT_AEN_DIGEST_MISMATCH");
  await publishNoClobber(resolve(directory, "effect-receipt.v2.json"), bytes, 0o600).catch(async (error) => {
    if (error?.code !== "EEXIST") throw error;
    const existing = await readFile(resolve(directory, "effect-receipt.v2.json"));
    if (sha256(existing) !== digest) throw new Error("EXECUTION_RECEIPT_REPLAY_CONFLICT");
  });
  await publishNoClobber(resolve(directory, ".ready"), `${digest}\n`, 0o600).catch((error) => { if (error?.code !== "EEXIST") throw error; });
  return { path: resolve(directory, "effect-receipt.v2.json"), sha256: digest };
}

function unknownReceipt(requestId, trusted, request, claim, error) {
  return {
    schemaVersion: "2.0", documentClass: "OWNER_MOBILE_EFFECT_EXECUTION_RECEIPT", requestId,
    aenRequestId: request.aenRequestId, permitId: claim.permitId, signedDecisionSha256: trusted.digest,
    effectClass: request.effectClass, surface: request.targetScope.surface, operation: request.targetScope.operation,
    environment: request.targetScope.environment, targetScopeSha256: request.targetScopeSha256,
    executionPlanSha256: request.executionPlanSha256, idempotencyKey: request.targetScope.idempotencyKey,
    terminal: "UNKNOWN_QUARANTINED", executionExitCode: null, executionSignal: null,
    executionStdoutSha256: null, executionStderrSha256: null, executionTimedOut: false,
    readback: null, readbackSha256: null, observedPoststateSha256: null,
    independentA0VerificationRequired: true, retryAllowed: false, custodyTransferred: false,
    reasonCode: safeError(error), completedAtUtc: new Date().toISOString(),
  };
}

function statusTerminal(status) {
  return ({ DENIED: "OWNER_MOBILE_DECISION_DENIED_NO_EXECUTION", MODIFIED: "MODIFIED_CANDIDATE_NEW_REQUEST_REQUIRED", NEED_INFO: "NEED_INFO_NEW_REQUEST_REQUIRED", EXPIRED: "EXPIRED_NO_EXECUTION", QUARANTINED: "QUARANTINED_NO_EXECUTION" })[status] || "TYPED_NON_SUCCESS_NO_EXECUTION";
}
function safeError(error) { return String(error?.message || error).replace(/[^A-Za-z0-9_:. -]/g, "_").slice(0, 240); }
