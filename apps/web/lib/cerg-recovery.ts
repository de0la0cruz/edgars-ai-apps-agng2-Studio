/** Additive browser jobs for one explicitly qualified held-review recovery. */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { CergBridge, CliResult } from "./cerg-server";
import type {
  CergJob,
  CergRecoveryEligibility,
  CergRecoveryStartRequest,
  CergResult,
  CergStage,
} from "./cerg-browser-types";
import { CERG_OWNER } from "./cerg-access";
import { INHERITED_STAGES, RECOVERY_STAGES } from "./cerg-recovery-cli";
import {
  CergError,
  fail,
  isExists,
  isMissing,
  object,
  privateDirectory,
  readBounded,
  readJson,
  sameJson,
  sha256,
  verifyRef,
  writeOnce,
} from "./cerg-storage";

export const RECOVERY_PARENT_JOB = "0b78ffd806cf8c7cdc16b8a5b292951a";
export const RECOVERY_PARENT_RUN = `web-${RECOVERY_PARENT_JOB}`;
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const idSchema = z.string().regex(/^[a-f0-9]{32}$/u);
const refSchema = z
  .object({ path: z.string(), bytes: z.number().int().positive(), sha256: hash })
  .strict();
const identitySchema = z.object({
  execution_kind: z.literal("review_recovery"),
  recovery_version: z.literal("1.0.0"),
  parent_runtime_version: z.literal("1.3.2"),
  parent_run_id: z.literal(RECOVERY_PARENT_RUN),
  contract_sha256: hash,
});
const inheritedSchema = z
  .array(z.object({ stage: z.enum(INHERITED_STAGES), receipt: refSchema }).strict())
  .length(4)
  .refine((rows) =>
    sameJson(
      rows.map((row) => row.stage),
      [...INHERITED_STAGES],
    ),
  );
const eligibilitySchema = identitySchema
  .extend({
    eligible: z.literal(true),
    reviewed_contract_verified: z.literal(true),
    issues: z.array(z.string()).length(0),
    contract: refSchema,
    inherited_stages: inheritedSchema,
    allowed_revision_ids: z.tuple([z.literal("summary")]),
  })
  .passthrough();
const verificationSchema = identitySchema
  .extend({
    recovery_id: z.string().regex(/^recovery-[a-f0-9]{32}$/u),
    terminal: z.literal("CERG_RECOVERY_COMPLETE"),
    verified: z.literal(true),
    source_revisions_reverified: z.literal(true),
    worker_cleanup_verified: z.literal(true),
    result_ref: refSchema,
    selection_ref: refSchema,
    candidate_ref: refSchema,
    audit_ref: refSchema,
    validation_ref: refSchema,
    markdown_ref: refSchema,
    inherited_stages: inheritedSchema,
    fresh_receipts: z
      .array(z.object({ stage: z.enum(RECOVERY_STAGES), receipt: refSchema }).strict())
      .length(6)
      .refine((rows) =>
        sameJson(
          rows.map((row) => row.stage),
          [...RECOVERY_STAGES],
        ),
      ),
  })
  .passthrough();
/** Shared with actual CLI-envelope integration checks; no effect or filesystem access. */
export const parseRecoveryEligibility = (value: unknown) => eligibilitySchema.parse(value);
export const parseRecoveryVerification = (value: unknown) => verificationSchema.parse(value);
const recoveryRequestSchema = z
  .object({
    schema: z.literal("cerg-web-review-recovery-job-v1"),
    owner: z.literal(CERG_OWNER),
    executionKind: z.literal("review_recovery"),
    recoveryVersion: z.literal("1.0.0"),
    runtimeVersion: z.literal("1.3.2"),
    id: idSchema,
    runId: z.string().regex(/^recovery-[a-f0-9]{32}$/u),
    createdAt: z.string().datetime(),
    parentJobId: z.literal(RECOVERY_PARENT_JOB),
    parentRunId: z.literal(RECOVERY_PARENT_RUN),
    parentRequestSha256: hash,
    contract: refSchema,
    inheritedStages: inheritedSchema,
    payloadSha: hash,
  })
  .strict();
type RecoveryRequest = z.infer<typeof recoveryRequestSchema>;
const startSchema = z
  .object({ contractSha256: hash, idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/u) })
  .strict();
const mapSchema = z.object({ jobId: idSchema, payloadSha: hash }).strict();
const message =
  "The recovery held. Its parent and recovery evidence are preserved; no automatic retry was made.";
const safeCode = (value: unknown) =>
  typeof value === "string" && /^[A-Z0-9_]{1,120}$/u.test(value) ? value : "RECOVERY_HELD";
const closed = (result: CliResult) =>
  result.outputValid && result.signal === null && (result.exitCode === 0 || result.exitCode === 2);

export function recoveryRunDirectory(bridge: CergBridge, recoveryId: string): string {
  if (!/^recovery-[a-f0-9]{32}$/u.test(recoveryId)) fail("RECOVERY_ID_INVALID");
  return path.join(bridge.repo, "GENERATIONS/RLDLOMLAN/review-recovery-v1.0.0", recoveryId);
}
export async function isRecoveryJob(bridge: CergBridge, id: string): Promise<boolean> {
  try {
    await recoveryRequest(bridge, id);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
export async function recoveryRequest(bridge: CergBridge, id: string): Promise<RecoveryRequest> {
  const request = recoveryRequestSchema.parse(
    await readJson(path.join(bridge.jobDirectory(id), "recovery-request.json"), 32_768, true),
  );
  if (request.id !== id || request.runId !== `recovery-${id}`)
    fail("RECOVERY_JOB_IDENTITY_MISMATCH");
  return request;
}
async function boundParent(bridge: CergBridge) {
  const parent = await bridge.request(RECOVERY_PARENT_JOB);
  if (parent.runId !== RECOVERY_PARENT_RUN || parent.runtimeVersion !== "1.3.2")
    fail("RECOVERY_PARENT_MISMATCH");
  return parent;
}
function parentMap(bridge: CergBridge) {
  return path.join(bridge.state, "requests", `review-recovery-parent-${RECOVERY_PARENT_JOB}.json`);
}
async function mapped(bridge: CergBridge, filename: string, payloadSha?: string) {
  let value: z.infer<typeof mapSchema>;
  try {
    value = mapSchema.parse(await readJson(filename, 4096, true));
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  if (payloadSha && value.payloadSha !== payloadSha)
    throw new CergError(
      409,
      "IDEMPOTENCY_CONFLICT",
      "Recovery inputs changed; the existing job was preserved.",
    );
  const saved = await recoveryRequest(bridge, value.jobId);
  if (saved.payloadSha !== value.payloadSha) fail("RECOVERY_PARENT_LINK_MISMATCH");
  return value;
}
async function eligibleContract(bridge: CergBridge) {
  const response = await bridge.recoveryCli()(
    ["eligibility", "--parent-run-id", RECOVERY_PARENT_RUN],
    { timeoutMs: 25_000 },
  );
  if (!closed(response) || response.exitCode !== 0)
    fail("RECOVERY_NOT_ELIGIBLE", "This held review has no currently qualified recovery.", 409);
  const contract = parseRecoveryEligibility(response.value);
  if (contract.contract.sha256 !== contract.contract_sha256)
    fail("RECOVERY_CONTRACT_IDENTITY_MISMATCH");
  await verifyRef(contract.contract, bridge.repo, 512 * 1024);
  return contract;
}
export async function recoveryEligibility(
  bridge: CergBridge,
  parentId: string,
): Promise<CergRecoveryEligibility> {
  idSchema.parse(parentId);
  const unavailable = (
    issues: string[],
    existingJobId: string | null = null,
  ): CergRecoveryEligibility => ({
    eligible: false,
    parentJobId: parentId,
    parentRunId: `web-${parentId}`,
    contractSha256: null,
    allowedRevisionIds: [],
    inheritedStages: [],
    issues,
    existingJobId,
  });
  if (parentId !== RECOVERY_PARENT_JOB) return unavailable(["RECOVERY_PARENT_NOT_QUALIFIED"]);
  const existing = await mapped(bridge, parentMap(bridge));
  if (existing) return unavailable(["RECOVERY_ALREADY_CREATED"], existing.jobId);
  const parent = await bridge.job(parentId);
  if (
    parent.status !== "hold" ||
    parent.active ||
    parent.runtimeVersion !== "1.3.2" ||
    parent.executionKind
  )
    return unavailable(["RECOVERY_PARENT_NOT_HELD"]);
  if (await bridge.active()) return unavailable(["JOB_ACTIVE"]);
  try {
    const contract = await eligibleContract(bridge);
    return {
      eligible: true,
      parentJobId: parentId,
      parentRunId: RECOVERY_PARENT_RUN,
      contractSha256: contract.contract_sha256,
      allowedRevisionIds: contract.allowed_revision_ids,
      inheritedStages: contract.inherited_stages.map((row) => row.stage),
      issues: [],
      existingJobId: null,
    };
  } catch (error) {
    if (error instanceof CergError && error.code === "RECOVERY_NOT_ELIGIBLE")
      return unavailable([error.code]);
    throw error;
  }
}

export async function startRecovery(
  bridge: CergBridge,
  parentId: string,
  input: CergRecoveryStartRequest,
): Promise<{ job: CergJob; reused: boolean }> {
  if (parentId !== RECOVERY_PARENT_JOB)
    fail("RECOVERY_PARENT_NOT_QUALIFIED", "This held run has no qualified recovery.", 409);
  const parsed = startSchema.parse(input);
  await bridge.initialize();
  const payloadSha = sha256(
    JSON.stringify({
      executionKind: "review_recovery",
      parentId,
      contractSha256: parsed.contractSha256,
    }),
  );
  const key = path.join(
    bridge.state,
    "requests",
    `review-recovery-${sha256(`${CERG_OWNER}:${parsed.idempotencyKey}`)}.json`,
  );
  const existing = async () => {
    const saved =
      (await mapped(bridge, key, payloadSha)) ??
      (await mapped(bridge, parentMap(bridge), payloadSha));
    return saved ? { job: await recoveryJob(bridge, saved.jobId), reused: true } : null;
  };
  const prior = await existing();
  if (prior) return prior;
  const parentJob = await bridge.job(parentId);
  const parent = await boundParent(bridge);
  if (parentJob.status !== "hold" || parentJob.active || parentJob.executionKind)
    fail("RECOVERY_PARENT_NOT_HELD", "The parent is not an eligible held run.", 409);
  const contract = await eligibleContract(bridge);
  if (contract.contract_sha256 !== parsed.contractSha256)
    fail("RECOVERY_CONTRACT_DRIFT", "Recovery eligibility changed. Refresh its state.", 409);
  const id = randomBytes(16).toString("hex"),
    createdAt = bridge.deps.now();
  try {
    await writeOnce(path.join(bridge.state, "ACTIVE.json"), {
      jobId: id,
      owner: CERG_OWNER,
      createdAt,
    });
  } catch (error) {
    if (!isExists(error)) throw error;
    for (let count = 0; count < 80; count++) {
      const saved = await existing();
      if (saved) return saved;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    fail("JOB_ACTIVE", "A run is active or requires reconciliation.", 409);
  }
  try {
    const saved = await existing();
    if (saved) {
      await bridge.release(id);
      return saved;
    }
  } catch (error) {
    await bridge.release(id);
    throw error;
  }
  const directory = bridge.jobDirectory(id);
  await privateDirectory(directory);
  const request: RecoveryRequest = {
    schema: "cerg-web-review-recovery-job-v1",
    owner: CERG_OWNER,
    executionKind: "review_recovery",
    recoveryVersion: "1.0.0",
    runtimeVersion: "1.3.2",
    id,
    runId: `recovery-${id}`,
    createdAt,
    parentJobId: RECOVERY_PARENT_JOB,
    parentRunId: RECOVERY_PARENT_RUN,
    parentRequestSha256: sha256(
      await readBounded(path.join(bridge.jobDirectory(parentId), "request.json"), 32_768, true),
    ),
    contract: contract.contract,
    inheritedStages: contract.inherited_stages,
    payloadSha,
  };
  // Parent linkage is copied as metadata, never rewritten or promoted to a completed parent.
  if (parent.runId !== request.parentRunId) fail("RECOVERY_PARENT_MISMATCH");
  await writeOnce(path.join(directory, "recovery-request.json"), request);
  await writeOnce(path.join(directory, "state.json"), {
    status: "queued",
    updatedAt: createdAt,
    completedStages: [],
    activeStage: null,
    hold: null,
  });
  await writeOnce(parentMap(bridge), { jobId: id, payloadSha });
  await writeOnce(key, { jobId: id, payloadSha });
  await writeOnce(path.join(directory, "dispatch.json"), {
    at: createdAt,
    runId: request.runId,
    executionKind: "review_recovery",
  });
  try {
    await bridge.deps.dispatch(id);
  } catch {
    await bridge.update(id, { status: "hold", hold: { code: "DISPATCH_UNCERTAIN", message } });
  }
  return { job: await recoveryJob(bridge, id), reused: false };
}

async function verifyParentRequest(bridge: CergBridge, request: RecoveryRequest) {
  if (
    sha256(
      await readBounded(
        path.join(bridge.jobDirectory(request.parentJobId), "request.json"),
        32_768,
        true,
      ),
    ) !== request.parentRequestSha256
  )
    fail("RECOVERY_PARENT_REQUEST_DRIFT");
  return boundParent(bridge);
}
function checkIdentity(value: Record<string, unknown>, request: RecoveryRequest) {
  const identity = identitySchema.parse(value);
  if (identity.contract_sha256 !== request.contract.sha256 || value.recovery_id !== request.runId)
    fail("RECOVERY_RESULT_IDENTITY_MISMATCH");
}
export async function recoveryJob(bridge: CergBridge, id: string): Promise<CergJob> {
  const request = await recoveryRequest(bridge, id);
  const parent = await verifyParentRequest(bridge, request);
  const raw = object(
    await readJson(path.join(bridge.jobDirectory(id), "state.json"), 16_384, true),
  );
  let status: CergJob["status"] =
    raw.status === "queued" || raw.status === "running" || raw.status === "complete"
      ? raw.status
      : "hold";
  let hold = raw.hold ? object(raw.hold) : null;
  let completedStages = Array.isArray(raw.completedStages)
    ? raw.completedStages.filter((stage): stage is CergStage =>
        RECOVERY_STAGES.includes(stage as (typeof RECOVERY_STAGES)[number]),
      )
    : [];
  let activeStage = RECOVERY_STAGES.includes(raw.activeStage as (typeof RECOVERY_STAGES)[number])
    ? (raw.activeStage as CergStage)
    : null;
  if (status === "queued" || status === "running") {
    try {
      const claim = object(
        await readJson(path.join(bridge.jobDirectory(id), "supervisor-claim.json"), 4096, true),
      );
      if (
        !Number.isSafeInteger(claim.pid) ||
        Number(claim.pid) <= 0 ||
        typeof claim.identity !== "string" ||
        (await bridge.deps.processIdentity(Number(claim.pid))) !== claim.identity
      ) {
        status = "hold";
        hold = { code: "SUPERVISOR_OUTCOME_UNCERTAIN" };
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
      if (Date.parse(bridge.deps.now()) - Date.parse(request.createdAt) > 15_000) {
        status = "hold";
        hold = { code: "SUPERVISOR_START_UNCERTAIN" };
      }
    }
    if (existsSync(recoveryRunDirectory(bridge, request.runId))) {
      const observed = await bridge.recoveryCli()(["status", "--recovery-id", request.runId], {
        timeoutMs: 25_000,
      });
      if (!closed(observed)) fail("RECOVERY_STATUS_UNCERTAIN");
      checkIdentity(observed.value, request);
      const stages = z.array(z.enum(RECOVERY_STAGES)).max(6).parse(observed.value.completed_stages);
      if (!sameJson(stages, RECOVERY_STAGES.slice(0, stages.length)))
        fail("RECOVERY_STAGE_SEQUENCE_MISMATCH");
      completedStages = stages;
      activeStage =
        observed.value.active_stage === null
          ? null
          : z.enum(RECOVERY_STAGES).parse(observed.value.active_stage);
      if (observed.value.terminal === "CERG_RECOVERY_HOLD") {
        status = "hold";
        hold = { code: safeCode(observed.value.hold_code) };
      }
      // Backend completion alone is not browser acceptance; its supervisor must verify the result.
    }
  }
  if (status === "complete") {
    const accepted = object(
      await readJson(path.join(bridge.jobDirectory(id), "verified-result.json"), 8192, true),
    );
    if (
      accepted.runId !== request.runId ||
      accepted.parentRunId !== request.parentRunId ||
      accepted.contractSha256 !== request.contract.sha256 ||
      accepted.verified !== true
    )
      fail("RECOVERY_COMPLETION_BINDING_MISMATCH");
    activeStage = null;
  }
  return {
    id,
    runId: request.runId,
    runtimeVersion: "1.3.2",
    executionKind: "review_recovery",
    recovery: {
      version: "1.0.0",
      parentJobId: request.parentJobId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      inheritedStages: request.inheritedStages.map((row) => row.stage),
    },
    createdAt: request.createdAt,
    updatedAt: String(raw.updatedAt),
    question: parent.question,
    sources: parent.sources.map(({ id, name, sha256 }) => ({ id, name, sha256 })),
    status,
    completedStages,
    activeStage,
    hold: hold ? { code: safeCode(hold.code), message } : null,
    resultAvailable: status === "complete",
    active: (await bridge.active())?.jobId === id,
  };
}

export async function recoveryResult(
  bridge: CergBridge,
  id: string,
  pending = false,
): Promise<CergResult> {
  const request = await recoveryRequest(bridge, id);
  const job = await recoveryJob(bridge, id);
  if (job.status !== "complete" && !pending)
    fail(
      "RESULT_NOT_COMPLETE",
      "A recovery result is available only after strict verification.",
      409,
    );
  const verified = await bridge.recoveryCli()(["verify", "--recovery-id", request.runId], {
    timeoutMs: 600_000,
  });
  if (
    !closed(verified) ||
    verified.exitCode !== 0 ||
    verified.value.terminal !== "CERG_RECOVERY_COMPLETE" ||
    verified.value.verified !== true ||
    verified.value.source_revisions_reverified !== true ||
    verified.value.worker_cleanup_verified !== true
  )
    fail("RECOVERY_RESULT_VERIFICATION_FAILED");
  parseRecoveryVerification(verified.value);
  checkIdentity(verified.value, request);
  const run = recoveryRunDirectory(bridge, request.runId);
  if (object(verified.value.result_ref).path !== path.join(run, "result.json"))
    fail("RECOVERY_RESULT_REFERENCE_MISMATCH");
  const result = object(
    JSON.parse((await verifyRef(verified.value.result_ref, run)).toString("utf8")),
  );
  checkIdentity(result, request);
  if (
    result.terminal !== "CERG_RECOVERY_COMPLETE" ||
    result.canonical_admission !== false ||
    result.production_green !== false ||
    result.output_class !== "PROPOSED_NOT_CANONICAL_NOT_APPROVED" ||
    result.engine_evidence_scope !== "SELECTED_EXTRACTED_TEXT_ONLY" ||
    result.network_scope !== "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW" ||
    result.provider !== "anthropic_claude_cli" ||
    result.review_provider !== "anthropic_claude_cli"
  )
    fail("RECOVERY_RESULT_SCOPE_MISMATCH");
  for (const [field, receiptField] of [
    ["candidate", "candidate_ref"],
    ["semantic_audit", "audit_ref"],
    ["validation", "validation_ref"],
    ["result", "markdown_ref"],
  ] as const)
    if (!sameJson(result[field], verified.value[receiptField]))
      fail("RECOVERY_VERIFIED_ARTIFACT_MISMATCH");
  const candidate = object(JSON.parse((await verifyRef(result.candidate, run)).toString("utf8")));
  const audit = object(JSON.parse((await verifyRef(result.semantic_audit, run)).toString("utf8")));
  const validation = object(JSON.parse((await verifyRef(result.validation, run)).toString("utf8")));
  if (
    !sameJson(candidate.selection, verified.value.selection_ref) ||
    !sameJson(audit.candidate, result.candidate) ||
    !sameJson(validation.candidate, result.candidate) ||
    !sameJson(audit.mechanical_validation, result.validation) ||
    validation.result !== "PASS" ||
    object(audit.review).decision !== "PASS"
  )
    fail("RECOVERY_ACCEPTANCE_BINDING_MISMATCH");
  if (!sameJson(verified.value.inherited_stages, request.inheritedStages))
    fail("RECOVERY_INHERITED_BINDING_MISMATCH");
  const fresh = z
    .array(z.object({ stage: z.enum(RECOVERY_STAGES), receipt: refSchema }).strict())
    .length(6)
    .parse(verified.value.fresh_receipts);
  if (
    !sameJson(
      fresh.map((row) => row.stage),
      [...RECOVERY_STAGES],
    )
  )
    fail("RECOVERY_FRESH_RECEIPTS_MISMATCH");
  for (const entry of fresh) {
    if (entry.receipt.path !== path.join(run, `${entry.stage}.done.json`))
      fail("RECOVERY_FRESH_RECEIPT_PATH_MISMATCH");
    await verifyRef(entry.receipt, run, 512 * 1024);
  }
  const projected = await bridge.projectAcceptedArtifacts(
    request.runId,
    "1.3.2",
    run,
    result,
    candidate,
    audit,
  );
  return {
    ...projected,
    executionKind: "review_recovery",
    recovery: {
      version: "1.0.0",
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
    },
  };
}

export async function runCergRecoveryJob(bridge: CergBridge, id: string): Promise<void> {
  const request = await recoveryRequest(bridge, id);
  if ((await bridge.active())?.jobId !== id) fail("ACTIVE_JOB_IDENTITY_MISMATCH");
  const directory = bridge.jobDirectory(id);
  try {
    await writeOnce(path.join(directory, "supervisor-claim.json"), {
      pid: process.pid,
      identity: await bridge.deps.processIdentity(process.pid),
      at: bridge.deps.now(),
    });
  } catch (error) {
    if (isExists(error)) return;
    throw error;
  }
  let safeToRelease = false,
    progress = Promise.resolve(),
    failedProgress = false;
  const completed: CergStage[] = [];
  let active: CergStage | null = null;
  try {
    await verifyParentRequest(bridge, request);
    const contract = await eligibleContract(bridge);
    if (
      contract.contract_sha256 !== request.contract.sha256 ||
      !sameJson(contract.inherited_stages, request.inheritedStages)
    )
      fail("RECOVERY_CONTRACT_DRIFT");
    await bridge.update(id, { status: "running", hold: null });
    await writeOnce(path.join(directory, "recovery.dispatch.json"), {
      recoveryId: request.runId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      at: bridge.deps.now(),
    });
    const response = await bridge.recoveryCli()(
      ["run", "--recovery-id", request.runId, "--contract-sha256", request.contract.sha256],
      {
        effectful: true,
        timeoutMs: 5_400_000,
        onSpawn: async (pid) =>
          writeOnce(path.join(directory, "recovery.process.json"), { pid, at: bridge.deps.now() }),
        onEvent: (event) => {
          const expected = RECOVERY_STAGES[completed.length];
          if (
            event.stage !== expected ||
            (event.event === "stage_started" && active !== null) ||
            (event.event === "stage_complete" && active !== event.stage)
          ) {
            failedProgress = true;
            return;
          }
          if (event.event === "stage_complete") completed.push(event.stage);
          active = event.event === "stage_started" ? event.stage : null;
          const snapshot = [...completed],
            current = active;
          progress = progress
            .then(() =>
              bridge.update(id, {
                status: "running",
                completedStages: snapshot,
                activeStage: current,
              }),
            )
            .catch(() => {
              failedProgress = true;
            });
        },
      },
    );
    await progress;
    await writeOnce(path.join(directory, "recovery.exit.json"), {
      exitCode: response.exitCode,
      signal: response.signal,
      outputValid: response.outputValid,
      at: bridge.deps.now(),
    });
    if (!closed(response) || failedProgress) fail("RECOVERY_OUTCOME_UNCERTAIN");
    checkIdentity(response.value, request);
    safeToRelease = response.value.worker_cleanup_verified === true;
    if (response.exitCode !== 0 || response.value.terminal !== "CERG_RECOVERY_COMPLETE")
      fail(safeCode(response.value.code ?? response.value.hold_code));
    if (!safeToRelease) fail("WORKER_CLEANUP_UNCERTAIN");
    const accepted = await recoveryResult(bridge, id, true);
    await writeOnce(path.join(directory, "verified-result.json"), {
      runId: accepted.runId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      verified: true,
      at: bridge.deps.now(),
    });
    await bridge.update(id, {
      status: "complete",
      completedStages: [...RECOVERY_STAGES],
      activeStage: null,
      hold: null,
    });
    await bridge.release(id);
  } catch (error) {
    await progress.catch(() => undefined);
    const code = error instanceof CergError ? error.code : "RECOVERY_OUTCOME_UNCERTAIN";
    await bridge.update(id, { status: "hold", activeStage: active, hold: { code, message } });
    await writeOnce(path.join(directory, "hold.json"), {
      code,
      safeToRelease,
      at: bridge.deps.now(),
    }).catch(() => undefined);
    if (safeToRelease && (await bridge.active())?.jobId === id) await bridge.release(id);
  }
}
