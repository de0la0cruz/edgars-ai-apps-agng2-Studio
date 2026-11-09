/** Separate exact-parent browser recovery that admits a preserved audit with zero model calls. */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { CergBridge, CliResult } from "./cerg-server";
import type {
  CergJob,
  CergTransportRecoveryEligibility,
  CergTransportRecoveryStartRequest,
  CergResult,
  CergStage,
} from "./cerg-browser-types";
import { CERG_OWNER } from "./cerg-access";
import {
  TRANSPORT_INHERITED_STAGES,
  TRANSPORT_RECOVERY_STAGES,
} from "./cerg-transport-recovery-cli";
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

export const TRANSPORT_RECOVERY_PARENT_JOB = "3ee7bd60c1b6bdc28eb9e4dfa4658671";
export const TRANSPORT_RECOVERY_PARENT_RUN = `web-${TRANSPORT_RECOVERY_PARENT_JOB}`;
// The reviewed exact-parent contract preserves this capture outside the Studio checkout.
// This single pinned exception must never turn an arbitrary caller path into a trusted root.
export const TRANSPORT_CAPTURED_REVIEW_RESPONSE = Object.freeze({
  path: "/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/work/evil-god-browser-20261031/transport-recovery/captured-review-response.json",
  bytes: 6121,
  sha256: "f68740a45bd945fefdb6bb548ec96e3f72cffbfe0ea01dcafff2f3846ea8969f",
});
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const idSchema = z.string().regex(/^[a-f0-9]{32}$/u);
const refSchema = z
  .object({ path: z.string(), bytes: z.number().int().positive(), sha256: hash })
  .strict();
const identitySchema = z.object({
  execution_kind: z.literal("transport_recovery"),
  recovery_version: z.literal("1.0.0"),
  parent_runtime_version: z.literal("1.3.2"),
  parent_run_id: z.literal(TRANSPORT_RECOVERY_PARENT_RUN),
  contract_sha256: hash,
  new_model_calls: z.literal(0),
  audit_mode: z.literal("preserved_response_admission"),
  captured_review_response_ref: refSchema,
});
const inheritedSchema = z
  .array(z.object({ stage: z.enum(TRANSPORT_INHERITED_STAGES), receipt: refSchema }).strict())
  .length(6)
  .refine((rows) =>
    sameJson(
      rows.map((row) => row.stage),
      [...TRANSPORT_INHERITED_STAGES],
    ),
  );
const eligibilitySchema = identitySchema
  .extend({
    eligible: z.literal(true),
    reviewed_contract_verified: z.literal(true),
    issues: z.array(z.string()).length(0),
    contract: refSchema,
    inherited_stages: inheritedSchema,
  })
  .passthrough();
const verificationSchema = identitySchema
  .extend({
    recovery_id: z.string().regex(/^transport-[a-f0-9]{32}$/u),
    terminal: z.literal("CERG_TRANSPORT_RECOVERY_COMPLETE"),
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
      .array(z.object({ stage: z.enum(TRANSPORT_RECOVERY_STAGES), receipt: refSchema }).strict())
      .length(3)
      .refine((rows) =>
        sameJson(
          rows.map((row) => row.stage),
          [...TRANSPORT_RECOVERY_STAGES],
        ),
      ),
  })
  .passthrough();
/** Shared with actual CLI-envelope integration checks; no effect or filesystem access. */
export const parseTransportRecoveryEligibility = (value: unknown) => eligibilitySchema.parse(value);
export const parseTransportRecoveryVerification = (value: unknown) =>
  verificationSchema.parse(value);
const transportRecoveryRequestSchema = z
  .object({
    schema: z.literal("cerg-web-transport-recovery-job-v1"),
    owner: z.literal(CERG_OWNER),
    executionKind: z.literal("transport_recovery"),
    recoveryVersion: z.literal("1.0.0"),
    runtimeVersion: z.literal("1.3.2"),
    id: idSchema,
    runId: z.string().regex(/^transport-[a-f0-9]{32}$/u),
    createdAt: z.string().datetime(),
    parentJobId: z.literal(TRANSPORT_RECOVERY_PARENT_JOB),
    parentRunId: z.literal(TRANSPORT_RECOVERY_PARENT_RUN),
    parentRequestSha256: hash,
    contract: refSchema,
    capturedReviewResponse: refSchema,
    inheritedStages: inheritedSchema,
    payloadSha: hash,
  })
  .strict();
type TransportRecoveryRequest = z.infer<typeof transportRecoveryRequestSchema>;
const startSchema = z
  .object({ contractSha256: hash, idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/u) })
  .strict();
const mapSchema = z.object({ jobId: idSchema, payloadSha: hash }).strict();
const message =
  "The preserved-audit recovery held. Its parent and evidence remain preserved; no automatic retry was made.";
const safeCode = (value: unknown) =>
  typeof value === "string" && /^[A-Z0-9_]{1,120}$/u.test(value)
    ? value
    : "TRANSPORT_RECOVERY_HELD";
const closed = (result: CliResult) =>
  result.outputValid && result.signal === null && (result.exitCode === 0 || result.exitCode === 2);

export function transportRecoveryRunDirectory(bridge: CergBridge, recoveryId: string): string {
  if (!/^transport-[a-f0-9]{32}$/u.test(recoveryId)) fail("TRANSPORT_RECOVERY_ID_INVALID");
  return path.join(bridge.repo, "GENERATIONS/RLDLOMLAN/transport-recovery-v1.0.0", recoveryId);
}
export async function isTransportRecoveryJob(bridge: CergBridge, id: string): Promise<boolean> {
  try {
    await transportRecoveryRequest(bridge, id);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}
export async function transportRecoveryRequest(
  bridge: CergBridge,
  id: string,
): Promise<TransportRecoveryRequest> {
  const request = transportRecoveryRequestSchema.parse(
    await readJson(
      path.join(bridge.jobDirectory(id), "transport-recovery-request.json"),
      32_768,
      true,
    ),
  );
  if (request.id !== id || request.runId !== `transport-${id}`)
    fail("TRANSPORT_RECOVERY_JOB_IDENTITY_MISMATCH");
  return request;
}
async function boundParent(bridge: CergBridge) {
  const parent = await bridge.request(TRANSPORT_RECOVERY_PARENT_JOB);
  if (parent.runId !== TRANSPORT_RECOVERY_PARENT_RUN || parent.runtimeVersion !== "1.3.2")
    fail("TRANSPORT_RECOVERY_PARENT_MISMATCH");
  return parent;
}
function parentMap(bridge: CergBridge) {
  return path.join(
    bridge.state,
    "requests",
    `transport-recovery-parent-${TRANSPORT_RECOVERY_PARENT_JOB}.json`,
  );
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
  const saved = await transportRecoveryRequest(bridge, value.jobId);
  if (saved.payloadSha !== value.payloadSha) fail("TRANSPORT_RECOVERY_PARENT_LINK_MISMATCH");
  return value;
}
async function eligibleContract(bridge: CergBridge) {
  const response = await bridge.transportRecoveryCli()(
    ["eligibility", "--parent-run-id", TRANSPORT_RECOVERY_PARENT_RUN],
    { timeoutMs: 25_000 },
  );
  if (
    !closed(response) ||
    response.exitCode !== 0 ||
    response.value.eligible !== true ||
    response.value.reviewed_contract_verified !== true
  )
    fail(
      "TRANSPORT_RECOVERY_NOT_ELIGIBLE",
      "This held review has no currently qualified recovery.",
      409,
    );
  const contract = parseTransportRecoveryEligibility(response.value);
  if (contract.contract.sha256 !== contract.contract_sha256)
    fail("TRANSPORT_RECOVERY_CONTRACT_IDENTITY_MISMATCH");
  await verifyRef(contract.contract, bridge.repo, 512 * 1024);
  await verifyCapturedReviewResponse(bridge, contract.captured_review_response_ref);
  return contract;
}
async function verifyCapturedReviewResponse(bridge: CergBridge, value: unknown) {
  const ref = refSchema.parse(value);
  if (ref.path.startsWith(bridge.repo + path.sep)) return verifyRef(ref, bridge.repo, 1024 * 1024);
  if (!sameJson(ref, TRANSPORT_CAPTURED_REVIEW_RESPONSE))
    fail("TRANSPORT_RECOVERY_CAPTURED_REFERENCE_MISMATCH");
  return verifyRef(ref, path.dirname(TRANSPORT_CAPTURED_REVIEW_RESPONSE.path), 1024 * 1024);
}
export async function transportRecoveryEligibility(
  bridge: CergBridge,
  parentId: string,
): Promise<CergTransportRecoveryEligibility> {
  idSchema.parse(parentId);
  const unavailable = (
    issues: string[],
    existingJobId: string | null = null,
  ): CergTransportRecoveryEligibility => ({
    eligible: false,
    parentJobId: parentId,
    parentRunId: `web-${parentId}`,
    contractSha256: null,
    newModelCalls: 0,
    capturedAuditResponseSha256: null,
    inheritedStages: [],
    issues,
    existingJobId,
  });
  if (parentId !== TRANSPORT_RECOVERY_PARENT_JOB)
    return unavailable(["TRANSPORT_RECOVERY_PARENT_NOT_QUALIFIED"]);
  const existing = await mapped(bridge, parentMap(bridge));
  if (existing) return unavailable(["TRANSPORT_RECOVERY_ALREADY_CREATED"], existing.jobId);
  const parent = await bridge.job(parentId);
  if (
    parent.status !== "hold" ||
    parent.active ||
    parent.runtimeVersion !== "1.3.2" ||
    parent.executionKind
  )
    return unavailable(["TRANSPORT_RECOVERY_PARENT_NOT_HELD"]);
  if (await bridge.active()) return unavailable(["JOB_ACTIVE"]);
  try {
    const contract = await eligibleContract(bridge);
    return {
      eligible: true,
      parentJobId: parentId,
      parentRunId: TRANSPORT_RECOVERY_PARENT_RUN,
      contractSha256: contract.contract_sha256,
      newModelCalls: 0,
      capturedAuditResponseSha256: contract.captured_review_response_ref.sha256,
      inheritedStages: contract.inherited_stages.map((row) => row.stage),
      issues: [],
      existingJobId: null,
    };
  } catch (error) {
    if (error instanceof CergError && error.code === "TRANSPORT_RECOVERY_NOT_ELIGIBLE")
      return unavailable([error.code]);
    throw error;
  }
}

export async function startTransportRecovery(
  bridge: CergBridge,
  parentId: string,
  input: CergTransportRecoveryStartRequest,
): Promise<{ job: CergJob; reused: boolean }> {
  if (parentId !== TRANSPORT_RECOVERY_PARENT_JOB)
    fail(
      "TRANSPORT_RECOVERY_PARENT_NOT_QUALIFIED",
      "This held run has no qualified recovery.",
      409,
    );
  const parsed = startSchema.parse(input);
  await bridge.initialize();
  const payloadSha = sha256(
    JSON.stringify({
      executionKind: "transport_recovery",
      parentId,
      contractSha256: parsed.contractSha256,
    }),
  );
  const key = path.join(
    bridge.state,
    "requests",
    `transport-recovery-${sha256(`${CERG_OWNER}:${parsed.idempotencyKey}`)}.json`,
  );
  const existing = async () => {
    const saved =
      (await mapped(bridge, key, payloadSha)) ??
      (await mapped(bridge, parentMap(bridge), payloadSha));
    return saved ? { job: await transportRecoveryJob(bridge, saved.jobId), reused: true } : null;
  };
  const prior = await existing();
  if (prior) return prior;
  const parentJob = await bridge.job(parentId);
  const parent = await boundParent(bridge);
  if (parentJob.status !== "hold" || parentJob.active || parentJob.executionKind)
    fail("TRANSPORT_RECOVERY_PARENT_NOT_HELD", "The parent is not an eligible held run.", 409);
  const contract = await eligibleContract(bridge);
  if (contract.contract_sha256 !== parsed.contractSha256)
    fail(
      "TRANSPORT_RECOVERY_CONTRACT_DRIFT",
      "Recovery eligibility changed. Refresh its state.",
      409,
    );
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
  const request: TransportRecoveryRequest = {
    schema: "cerg-web-transport-recovery-job-v1",
    owner: CERG_OWNER,
    executionKind: "transport_recovery",
    recoveryVersion: "1.0.0",
    runtimeVersion: "1.3.2",
    id,
    runId: `transport-${id}`,
    createdAt,
    parentJobId: TRANSPORT_RECOVERY_PARENT_JOB,
    parentRunId: TRANSPORT_RECOVERY_PARENT_RUN,
    parentRequestSha256: sha256(
      await readBounded(path.join(bridge.jobDirectory(parentId), "request.json"), 32_768, true),
    ),
    contract: contract.contract,
    capturedReviewResponse: contract.captured_review_response_ref,
    inheritedStages: contract.inherited_stages,
    payloadSha,
  };
  // Parent linkage is copied as metadata, never rewritten or promoted to a completed parent.
  if (parent.runId !== request.parentRunId) fail("TRANSPORT_RECOVERY_PARENT_MISMATCH");
  await writeOnce(path.join(directory, "transport-recovery-request.json"), request);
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
    executionKind: "transport_recovery",
  });
  try {
    await bridge.deps.dispatch(id);
  } catch {
    await bridge.update(id, { status: "hold", hold: { code: "DISPATCH_UNCERTAIN", message } });
  }
  return { job: await transportRecoveryJob(bridge, id), reused: false };
}

async function verifyParentRequest(bridge: CergBridge, request: TransportRecoveryRequest) {
  if (
    sha256(
      await readBounded(
        path.join(bridge.jobDirectory(request.parentJobId), "request.json"),
        32_768,
        true,
      ),
    ) !== request.parentRequestSha256
  )
    fail("TRANSPORT_RECOVERY_PARENT_REQUEST_DRIFT");
  return boundParent(bridge);
}
function checkIdentity(value: Record<string, unknown>, request: TransportRecoveryRequest) {
  const identity = identitySchema.parse(value);
  if (
    identity.contract_sha256 !== request.contract.sha256 ||
    value.recovery_id !== request.runId ||
    !sameJson(identity.captured_review_response_ref, request.capturedReviewResponse)
  )
    fail("TRANSPORT_RECOVERY_RESULT_IDENTITY_MISMATCH");
}
export async function transportRecoveryJob(bridge: CergBridge, id: string): Promise<CergJob> {
  const request = await transportRecoveryRequest(bridge, id);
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
        TRANSPORT_RECOVERY_STAGES.includes(stage as (typeof TRANSPORT_RECOVERY_STAGES)[number]),
      )
    : [];
  let activeStage = TRANSPORT_RECOVERY_STAGES.includes(
    raw.activeStage as (typeof TRANSPORT_RECOVERY_STAGES)[number],
  )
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
    if (existsSync(transportRecoveryRunDirectory(bridge, request.runId))) {
      const observed = await bridge.transportRecoveryCli()(
        ["status", "--recovery-id", request.runId],
        {
          timeoutMs: 25_000,
        },
      );
      if (!closed(observed)) fail("TRANSPORT_RECOVERY_STATUS_UNCERTAIN");
      checkIdentity(observed.value, request);
      const stages = z
        .array(z.enum(TRANSPORT_RECOVERY_STAGES))
        .max(3)
        .parse(observed.value.completed_stages);
      if (!sameJson(stages, TRANSPORT_RECOVERY_STAGES.slice(0, stages.length)))
        fail("TRANSPORT_RECOVERY_STAGE_SEQUENCE_MISMATCH");
      completedStages = stages;
      activeStage =
        observed.value.active_stage === null
          ? null
          : z.enum(TRANSPORT_RECOVERY_STAGES).parse(observed.value.active_stage);
      if (observed.value.terminal === "CERG_TRANSPORT_RECOVERY_HOLD") {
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
      accepted.capturedAuditResponseSha256 !== request.capturedReviewResponse.sha256 ||
      accepted.newModelCalls !== 0 ||
      accepted.verified !== true
    )
      fail("TRANSPORT_RECOVERY_COMPLETION_BINDING_MISMATCH");
    activeStage = null;
  }
  return {
    id,
    runId: request.runId,
    runtimeVersion: "1.3.2",
    executionKind: "transport_recovery",
    transportRecovery: {
      version: "1.0.0",
      parentJobId: request.parentJobId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      capturedAuditResponseSha256: request.capturedReviewResponse.sha256,
      newModelCalls: 0,
      auditMode: "preserved_response_admission",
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

export async function transportRecoveryResult(
  bridge: CergBridge,
  id: string,
  pending = false,
): Promise<CergResult> {
  const request = await transportRecoveryRequest(bridge, id);
  const job = await transportRecoveryJob(bridge, id);
  if (job.status !== "complete" && !pending)
    fail(
      "RESULT_NOT_COMPLETE",
      "A recovery result is available only after strict verification.",
      409,
    );
  const verified = await bridge.transportRecoveryCli()(["verify", "--recovery-id", request.runId], {
    timeoutMs: 600_000,
  });
  if (
    !closed(verified) ||
    verified.exitCode !== 0 ||
    verified.value.terminal !== "CERG_TRANSPORT_RECOVERY_COMPLETE" ||
    verified.value.verified !== true ||
    verified.value.source_revisions_reverified !== true ||
    verified.value.worker_cleanup_verified !== true
  )
    fail("TRANSPORT_RECOVERY_RESULT_VERIFICATION_FAILED");
  parseTransportRecoveryVerification(verified.value);
  checkIdentity(verified.value, request);
  await verifyCapturedReviewResponse(bridge, request.capturedReviewResponse);
  const run = transportRecoveryRunDirectory(bridge, request.runId);
  if (object(verified.value.result_ref).path !== path.join(run, "result.json"))
    fail("TRANSPORT_RECOVERY_RESULT_REFERENCE_MISMATCH");
  const result = object(
    JSON.parse((await verifyRef(verified.value.result_ref, run)).toString("utf8")),
  );
  checkIdentity(result, request);
  if (
    result.terminal !== "CERG_TRANSPORT_RECOVERY_COMPLETE" ||
    result.canonical_admission !== false ||
    result.production_green !== false ||
    result.output_class !== "PROPOSED_NOT_CANONICAL_NOT_APPROVED" ||
    result.engine_evidence_scope !== "SELECTED_EXTRACTED_TEXT_ONLY" ||
    result.network_scope !== "LOCAL_ONLY_CAPTURED_REVIEW_ADMISSION" ||
    result.inherited_parent_network_scope !==
      "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW" ||
    result.provider !== "anthropic_claude_cli" ||
    result.review_provider !== "anthropic_claude_cli"
  )
    fail("TRANSPORT_RECOVERY_RESULT_SCOPE_MISMATCH");
  for (const [field, receiptField] of [
    ["candidate", "candidate_ref"],
    ["semantic_audit", "audit_ref"],
    ["validation", "validation_ref"],
    ["result", "markdown_ref"],
  ] as const)
    if (!sameJson(result[field], verified.value[receiptField]))
      fail("TRANSPORT_RECOVERY_VERIFIED_ARTIFACT_MISMATCH");
  const candidate = object(JSON.parse((await verifyRef(result.candidate, run)).toString("utf8")));
  const audit = object(JSON.parse((await verifyRef(result.semantic_audit, run)).toString("utf8")));
  const validation = object(JSON.parse((await verifyRef(result.validation, run)).toString("utf8")));
  if (
    !sameJson(candidate.selection, verified.value.selection_ref) ||
    !sameJson(audit.candidate, result.candidate) ||
    !sameJson(validation.candidate, result.candidate) ||
    !sameJson(audit.mechanical_validation, result.validation) ||
    !sameJson(audit.captured_review_response_ref, request.capturedReviewResponse) ||
    !sameJson(audit.transport_contract, request.contract) ||
    audit.audit_mode !== "preserved_response_admission" ||
    audit.new_model_calls !== 0 ||
    audit.new_semantic_verdict !== false ||
    audit.parent_HOLD_unchanged !== true ||
    validation.result !== "PASS" ||
    object(audit.review).decision !== "PASS"
  )
    fail("TRANSPORT_RECOVERY_ACCEPTANCE_BINDING_MISMATCH");
  if (!sameJson(verified.value.inherited_stages, request.inheritedStages))
    fail("TRANSPORT_RECOVERY_INHERITED_BINDING_MISMATCH");
  const fresh = z
    .array(z.object({ stage: z.enum(TRANSPORT_RECOVERY_STAGES), receipt: refSchema }).strict())
    .length(3)
    .parse(verified.value.fresh_receipts);
  if (
    !sameJson(
      fresh.map((row) => row.stage),
      [...TRANSPORT_RECOVERY_STAGES],
    )
  )
    fail("TRANSPORT_RECOVERY_FRESH_RECEIPTS_MISMATCH");
  for (const entry of fresh) {
    if (entry.receipt.path !== path.join(run, `${entry.stage}.done.json`))
      fail("TRANSPORT_RECOVERY_FRESH_RECEIPT_PATH_MISMATCH");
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
    executionKind: "transport_recovery",
    transportRecovery: {
      version: "1.0.0",
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      capturedAuditResponseSha256: request.capturedReviewResponse.sha256,
      newModelCalls: 0,
      auditMode: "preserved_response_admission",
    },
  };
}

export async function runCergTransportRecoveryJob(bridge: CergBridge, id: string): Promise<void> {
  const request = await transportRecoveryRequest(bridge, id);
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
      !sameJson(contract.captured_review_response_ref, request.capturedReviewResponse) ||
      !sameJson(contract.inherited_stages, request.inheritedStages)
    )
      fail("TRANSPORT_RECOVERY_CONTRACT_DRIFT");
    await bridge.update(id, { status: "running", hold: null });
    await writeOnce(path.join(directory, "transport-recovery.dispatch.json"), {
      recoveryId: request.runId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      at: bridge.deps.now(),
    });
    const response = await bridge.transportRecoveryCli()(
      ["run", "--recovery-id", request.runId, "--contract-sha256", request.contract.sha256],
      {
        effectful: true,
        timeoutMs: 5_400_000,
        onSpawn: async (pid) =>
          writeOnce(path.join(directory, "transport-recovery.process.json"), {
            pid,
            at: bridge.deps.now(),
          }),
        onEvent: (event) => {
          const expected = TRANSPORT_RECOVERY_STAGES[completed.length];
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
    await writeOnce(path.join(directory, "transport-recovery.exit.json"), {
      exitCode: response.exitCode,
      signal: response.signal,
      outputValid: response.outputValid,
      at: bridge.deps.now(),
    });
    if (!closed(response) || failedProgress) fail("TRANSPORT_RECOVERY_OUTCOME_UNCERTAIN");
    checkIdentity(response.value, request);
    safeToRelease = response.value.worker_cleanup_verified === true;
    if (response.exitCode !== 0 || response.value.terminal !== "CERG_TRANSPORT_RECOVERY_COMPLETE")
      fail(safeCode(response.value.code ?? response.value.hold_code));
    if (!safeToRelease) fail("WORKER_CLEANUP_UNCERTAIN");
    const accepted = await transportRecoveryResult(bridge, id, true);
    await writeOnce(path.join(directory, "verified-result.json"), {
      runId: accepted.runId,
      parentRunId: request.parentRunId,
      contractSha256: request.contract.sha256,
      verified: true,
      capturedAuditResponseSha256: request.capturedReviewResponse.sha256,
      newModelCalls: 0,
      at: bridge.deps.now(),
    });
    await bridge.update(id, {
      status: "complete",
      completedStages: [...TRANSPORT_RECOVERY_STAGES],
      activeStage: null,
      hold: null,
    });
    await bridge.release(id);
  } catch (error) {
    await progress.catch(() => undefined);
    const code = error instanceof CergError ? error.code : "TRANSPORT_RECOVERY_OUTCOME_UNCERTAIN";
    await bridge.update(id, { status: "hold", activeStage: active, hold: { code, message } });
    await writeOnce(path.join(directory, "hold.json"), {
      code,
      safeToRelease,
      at: bridge.deps.now(),
    }).catch(() => undefined);
    if (safeToRelease && (await bridge.active())?.jobId === id) await bridge.release(id);
  }
}
