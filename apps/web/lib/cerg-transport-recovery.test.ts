import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { CergBridge, type CliOptions, type CliResult } from "./cerg-server";
import { CERG_OWNER, CERG_COOKIE, issueCergSession, provisionCergCapability } from "./cerg-access";
import { cergHandler } from "./cerg-api";
import {
  TRANSPORT_INHERITED_STAGES,
  TRANSPORT_RECOVERY_STAGES,
} from "./cerg-transport-recovery-cli";
import {
  TRANSPORT_RECOVERY_PARENT_JOB,
  TRANSPORT_RECOVERY_PARENT_RUN,
  TRANSPORT_CAPTURED_REVIEW_RESPONSE,
  transportRecoveryRequest,
  transportRecoveryRunDirectory,
} from "./cerg-transport-recovery";
import { runCergWebJob } from "./cerg-supervisor";
import { object, readJson, sha256, writeOnce } from "./cerg-storage";

const roots: string[] = [];
const text =
  "The synthetic source recommends a bounded outline and retains its explicit qualifications.";
const ok = (value: Record<string, unknown>, exitCode = 0): CliResult => ({
  value,
  exitCode,
  signal: null,
  outputValid: true,
});
async function artifact(filename: string, value: unknown) {
  await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
  await writeFile(filename, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  const bytes = await readFile(filename);
  return { path: filename, bytes: bytes.length, sha256: sha256(bytes) };
}
async function fixture(capturedOverride?: { path: string; bytes: number; sha256: string }) {
  vi.stubEnv("CERG_WEB_RUNTIME_VERSION", "1.3.2");
  const repo = await realpath(
    await mkdtemp(path.join(os.tmpdir(), "cerg-transport-recovery-test-")),
  );
  roots.push(repo);
  const dispatch = vi.fn(async () => undefined);
  const transportRecoveryCli =
    vi.fn<(args: string[], options?: CliOptions) => Promise<CliResult>>();
  const bridge = new CergBridge(repo, {
    dispatch,
    transportRecoveryCli,
    cli: async () => {
      throw new Error("Normal runtime or real providers must not be invoked");
    },
    processIdentity: async () => "synthetic-start",
    now: () => "2026-10-30T23:00:00.000Z",
  });
  await bridge.initialize();
  const parent = bridge.jobDirectory(TRANSPORT_RECOVERY_PARENT_JOB);
  await mkdir(parent, { mode: 0o700 });
  await writeOnce(path.join(parent, "request.json"), {
    schema: "cerg-web-job-v1",
    runtimeVersion: "1.3.2",
    owner: CERG_OWNER,
    id: TRANSPORT_RECOVERY_PARENT_JOB,
    runId: TRANSPORT_RECOVERY_PARENT_RUN,
    createdAt: "2026-10-30T22:00:00.000Z",
    question: "Synthetic source question?",
    sources: [
      { id: "a".repeat(64), name: "synthetic.jsonl", sha256: sha256(text), bytes: text.length },
    ],
    payloadSha: "b".repeat(64),
  });
  await writeOnce(path.join(parent, "state.json"), {
    status: "hold",
    updatedAt: "2026-10-30T22:30:00.000Z",
    completedStages: ["freeze", "lenses", "generate", "critique", "revise", "validate"],
    activeStage: "audit",
    hold: { code: "QUALIFIED_TRANSPORT_REQUIRED", message: "Preserved" },
  });
  const contract = await artifact(
    path.join(repo, "runtime/studio-transport-recovery-v1.0.0/contract.json"),
    { synthetic: true },
  );
  const captured =
    capturedOverride ??
    (await artifact(path.join(repo, "runtime/captured-review.json"), {
      captured: "synthetic strict PASS response",
    }));
  const inherited = await Promise.all(
    TRANSPORT_INHERITED_STAGES.map(async (stage) => ({
      stage,
      receipt: await artifact(
        path.join(
          bridge.runDirectory(TRANSPORT_RECOVERY_PARENT_RUN, "1.3.2"),
          `${stage}.done.json`,
        ),
        { stage, run_id: TRANSPORT_RECOVERY_PARENT_RUN },
      ),
    })),
  );
  const identity = {
    execution_kind: "transport_recovery",
    recovery_version: "1.0.0",
    parent_runtime_version: "1.3.2",
    parent_run_id: TRANSPORT_RECOVERY_PARENT_RUN,
    contract_sha256: contract.sha256,
    new_model_calls: 0,
    audit_mode: "preserved_response_admission",
    captured_review_response_ref: captured,
  };
  const eligibility = {
    ...identity,
    eligible: true,
    reviewed_contract_verified: true,
    issues: [],
    contract,
    inherited_stages: inherited,
    allowed_revision_ids: [],
    private_trace: "NEVER_RETURN",
  };
  transportRecoveryCli.mockImplementation(async (args) => {
    if (args[0] === "eligibility") return ok(eligibility);
    if (args[0] === "status")
      return ok({
        ...identity,
        recovery_id: args[2],
        terminal: "CERG_TRANSPORT_RECOVERY_RUNNING",
        completed_stages: [],
        active_stage: "audit",
      });
    throw new Error("No model call is allowed in this fixture");
  });
  const input = { contractSha256: contract.sha256, idempotencyKey: "synthetic-recovery-key-0001" };
  return {
    repo,
    bridge,
    parent,
    dispatch,
    transportRecoveryCli,
    identity,
    eligibility,
    contract,
    inherited,
    input,
  };
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("exact additive recovery admission", () => {
  it("admits the exact frozen capture at its actual outside-Studio location", async () => {
    const f = await fixture(TRANSPORT_CAPTURED_REVIEW_RESPONSE);
    const before = await readFile(TRANSPORT_CAPTURED_REVIEW_RESPONSE.path);
    const eligibility = await f.bridge.transportRecoveryEligibility(TRANSPORT_RECOVERY_PARENT_JOB);
    expect(eligibility).toMatchObject({
      eligible: true,
      capturedAuditResponseSha256: TRANSPORT_CAPTURED_REVIEW_RESPONSE.sha256,
    });
    expect(f.transportRecoveryCli).toHaveBeenCalledTimes(1);
    expect(await readFile(TRANSPORT_CAPTURED_REVIEW_RESPONSE.path)).toEqual(before);
  });
  it.each([
    {
      path: TRANSPORT_CAPTURED_REVIEW_RESPONSE.path.replace(
        "captured-review-response.json",
        "other-response.json",
      ),
    },
    { path: "/tmp/captured-review-response.json" },
    { sha256: "f".repeat(64) },
    { bytes: 6122 },
  ])("rejects external capture substitution without dispatch: %j", async (change) => {
    const f = await fixture({ ...TRANSPORT_CAPTURED_REVIEW_RESPONSE, ...change });
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
    ).rejects.toMatchObject({ code: "TRANSPORT_RECOVERY_CAPTURED_REFERENCE_MISMATCH" });
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("refuses a captured response changed after qualification without any dispatch", async () => {
    const f = await fixture();
    await writeFile(f.identity.captured_review_response_ref.path, "Changed response");
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
    ).rejects.toBeDefined();
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(await f.bridge.active()).toBeNull();
  });
  it("reserves the existing shared active slot and cannot start beside a normal job", async () => {
    const f = await fixture();
    const active = {
      jobId: "d".repeat(32),
      owner: CERG_OWNER,
      createdAt: "2026-10-30T23:00:00.000Z",
    };
    await writeOnce(path.join(f.bridge.state, "ACTIVE.json"), active);
    expect(
      (await f.bridge.transportRecoveryEligibility(TRANSPORT_RECOVERY_PARENT_JOB)).issues,
    ).toEqual(["JOB_ACTIVE"]);
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
    ).rejects.toMatchObject({ code: "JOB_ACTIVE" });
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(await f.bridge.active()).toEqual({ jobId: active.jobId });
    expect(await readJson(path.join(f.bridge.state, "ACTIVE.json"))).toEqual(active);
  });
  it.each([1, -1, "0"])(
    "rejects an admission that does not prove zero new model calls: %s",
    async (count) => {
      const f = await fixture();
      f.transportRecoveryCli.mockResolvedValue(ok({ ...f.eligibility, new_model_calls: count }));
      await expect(
        f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
      ).rejects.toBeDefined();
      expect(f.dispatch).not.toHaveBeenCalled();
    },
  );
  it("requires the owner session and CSRF on the new recovery mutation route", async () => {
    const f = await fixture();
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", "http://127.0.0.1:3000");
    const request = (cookie = "") =>
      new NextRequest(
        `http://127.0.0.1:3000/api/cerg/jobs/${TRANSPORT_RECOVERY_PARENT_JOB}/transport-recovery`,
        {
          method: "POST",
          headers: {
            host: "127.0.0.1:3000",
            origin: "http://127.0.0.1:3000",
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
            cookie,
          },
          body: JSON.stringify(f.input),
        },
      );
    expect(
      (await cergHandler(request(), "transport-recovery", TRANSPORT_RECOVERY_PARENT_JOB, f.bridge))
        .status,
    ).toBe(401);
    const capabilityFile = await provisionCergCapability(f.bridge.state);
    const session = await issueCergSession(
      String(object(await readJson(capabilityFile)).capability),
      f.bridge.state,
    );
    expect(
      (
        await cergHandler(
          request(`${CERG_COOKIE}=${session.cookie}`),
          "transport-recovery",
          TRANSPORT_RECOVERY_PARENT_JOB,
          f.bridge,
        )
      ).status,
    ).toBe(403);
    expect(f.transportRecoveryCli).not.toHaveBeenCalled();
    expect(f.dispatch).not.toHaveBeenCalled();
  });
  it("exposes only the exact qualified held parent and metadata, with bounded eligibility reads", async () => {
    const f = await fixture();
    const eligible = await f.bridge.transportRecoveryEligibility(TRANSPORT_RECOVERY_PARENT_JOB);
    expect(eligible).toMatchObject({
      eligible: true,
      newModelCalls: 0,
      capturedAuditResponseSha256: f.identity.captured_review_response_ref.sha256,
      inheritedStages: [...TRANSPORT_INHERITED_STAGES],
    });
    expect(JSON.stringify(eligible)).not.toContain("NEVER_RETURN");
    expect(JSON.stringify(eligible)).not.toContain(f.repo);
    expect(f.transportRecoveryCli).toHaveBeenCalledWith(
      ["eligibility", "--parent-run-id", TRANSPORT_RECOVERY_PARENT_RUN],
      { timeoutMs: 25_000 },
    );
    expect((await f.bridge.transportRecoveryEligibility("c".repeat(32))).eligible).toBe(false);
    expect(f.transportRecoveryCli).toHaveBeenCalledTimes(1);
  });
  it.each([
    "reviewed_contract_verified",
    "new_model_calls",
    "audit_mode",
    "captured_review_response_ref",
    "inherited_stages",
  ])("rejects missing or invalid reviewed eligibility field %s", async (field) => {
    const f = await fixture();
    const bad: Record<string, unknown> = { ...f.eligibility };
    delete bad[field];
    f.transportRecoveryCli.mockResolvedValue(ok(bad));
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
    ).rejects.toBeDefined();
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(await f.bridge.active()).toBeNull();
  });
  it("rejects contract drift before any dispatch and preserves the parent", async () => {
    const f = await fixture();
    const before = await readFile(path.join(f.parent, "state.json"));
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, {
        ...f.input,
        contractSha256: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "TRANSPORT_RECOVERY_CONTRACT_DRIFT" });
    expect(f.dispatch).not.toHaveBeenCalled();
    expect(await readFile(path.join(f.parent, "state.json"))).toEqual(before);
  });
  it("deduplicates concurrent requests and different keys for the same parent without altering its HOLD", async () => {
    const f = await fixture();
    const before = await readFile(path.join(f.parent, "state.json"));
    const [a, b] = await Promise.all([
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input),
    ]);
    const c = await f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, {
      ...f.input,
      idempotencyKey: "another-browser-recovery-key",
    });
    expect(a.job.id).toBe(b.job.id);
    expect(c.job.id).toBe(a.job.id);
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    expect(a.job).toMatchObject({
      executionKind: "transport_recovery",
      runtimeVersion: "1.3.2",
      transportRecovery: {
        parentJobId: TRANSPORT_RECOVERY_PARENT_JOB,
        parentRunId: TRANSPORT_RECOVERY_PARENT_RUN,
        inheritedStages: [...TRANSPORT_INHERITED_STAGES],
      },
      completedStages: [],
    });
    expect(await readFile(path.join(f.parent, "state.json"))).toEqual(before);
    expect((await f.bridge.job(TRANSPORT_RECOVERY_PARENT_JOB)).status).toBe("hold");
    expect(
      (await f.bridge.transportRecoveryEligibility(TRANSPORT_RECOVERY_PARENT_JOB)).existingJobId,
    ).toBe(a.job.id);
    await expect(
      f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, {
        ...f.input,
        contractSha256: "f".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it("refuses a modified parent request even when a child mapping exists", async () => {
    const f = await fixture();
    const child = await f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input);
    const filename = path.join(f.parent, "request.json");
    await artifact(filename, { ...object(await readJson(filename)), question: "Changed parent" });
    await expect(f.bridge.job(child.job.id)).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_PARENT_REQUEST_DRIFT",
    });
  });
  it("does not dispatch after eligibility drifts between admission and supervision", async () => {
    const f = await fixture();
    const child = await f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input);
    f.transportRecoveryCli.mockResolvedValue(
      ok({ code: "TRANSPORT_RECOVERY_STATIC_REVIEW_DRIFT" }, 2),
    );
    await runCergWebJob(f.bridge, child.job.id);
    expect(f.transportRecoveryCli.mock.calls.every(([args]) => args[0] === "eligibility")).toBe(
      true,
    );
    expect((await f.bridge.job(child.job.id)).status).toBe("hold");
    expect((await f.bridge.active())?.jobId).toBe(child.job.id);
  });
  it("claims a supervisor once and retains the lock when worker cleanup is uncertain", async () => {
    const f = await fixture();
    const child = await f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input);
    f.transportRecoveryCli.mockImplementation(async (args) =>
      args[0] === "eligibility"
        ? ok(f.eligibility)
        : ok(
            {
              ...f.identity,
              recovery_id: child.job.runId,
              terminal: "CERG_TRANSPORT_RECOVERY_HOLD",
              code: "AUDIT_HOLD",
              worker_cleanup_verified: false,
            },
            2,
          ),
    );
    await Promise.all([
      runCergWebJob(f.bridge, child.job.id),
      runCergWebJob(f.bridge, child.job.id),
    ]);
    expect(f.transportRecoveryCli.mock.calls.filter(([args]) => args[0] === "run")).toHaveLength(1);
    expect((await f.bridge.active())?.jobId).toBe(child.job.id);
    expect((await f.bridge.job(child.job.id)).resultAvailable).toBe(false);
  });
});

async function completedRecovery(f: Awaited<ReturnType<typeof fixture>>) {
  const started = await f.bridge.startTransportRecovery(TRANSPORT_RECOVERY_PARENT_JOB, f.input);
  const request = await transportRecoveryRequest(f.bridge, started.job.id);
  const run = transportRecoveryRunDirectory(f.bridge, request.runId);
  const selection = await artifact(path.join(run, "selection.json"), {
    sources: [
      {
        source_id: "a".repeat(64),
        extraction_receipt_json: JSON.stringify({
          original: { relative_path: "synthetic.jsonl", sha256: sha256(text) },
          text: { sha256: sha256(text) },
          chain: [],
        }),
      },
    ],
    spans: [
      {
        span_id: "S" + "a".repeat(24),
        source_relative_path: "synthetic.jsonl",
        source_sha256: sha256(text),
        line_start: 1,
        line_end: 1,
        text,
        source_id: "a".repeat(64),
        text_sha256: sha256(text),
        extraction_sha256: "c".repeat(64),
        native_locator_json: JSON.stringify({
          kind: "jsonl_record",
          record: 1,
          pointer: "/content",
          source_line: 1,
          value_segment: 1,
        }),
        quality: "EXTRACTED_TEXT",
      },
    ],
    coverage: {
      selected_windows: 1,
      selected_characters: text.length,
      files: [
        {
          source_relative_path: "synthetic.jsonl",
          selected_bytes: text.length,
          omitted_bytes: 0,
          total_lines: 1,
        },
      ],
    },
  });
  const claim = {
    text: "Synthetic bounded interpretation.",
    evidence: [{ quote_id: "D1Q001", span_id: "S" + "a".repeat(24), quote: text }],
  };
  const body = {
    summary: claim,
    claims: [claim, claim],
    alternative: claim,
    counterpressure: claim,
    limitations: ["Bounded selected evidence.", "No external verification."],
  };
  const candidate = await artifact(path.join(run, "candidate.final.json"), {
    selection,
    candidate: body,
  });
  const validation = await artifact(path.join(run, "validation.json"), {
    candidate,
    result: "PASS",
  });
  const review = {
    decision: "PASS",
    per_claim: ["summary", "claims.0", "claims.1", "alternative", "counterpressure"].map(
      (claim_id) => ({ claim_id, grounded: true, source_attribution_correct: true, issues: [] }),
    ),
    per_limitation: body.limitations.map((_, i) => ({
      limitation_id: `limitations.${i}`,
      supported: true,
      scope_correct: true,
      issues: [],
    })),
  };
  const audit = await artifact(path.join(run, "audit.json"), {
    candidate,
    mechanical_validation: validation,
    captured_review_response_ref: f.identity.captured_review_response_ref,
    transport_contract: f.contract,
    audit_mode: "preserved_response_admission",
    new_model_calls: 0,
    new_semantic_verdict: false,
    parent_HOLD_unchanged: true,
    review,
  });
  await writeFile(path.join(run, "result.md"), "Synthetic accepted result.", { mode: 0o600 });
  const markdown = {
    path: path.join(run, "result.md"),
    sha256: sha256("Synthetic accepted result."),
    bytes: 26,
  };
  const resultBody = {
    ...f.identity,
    recovery_id: request.runId,
    terminal: "CERG_TRANSPORT_RECOVERY_COMPLETE",
    candidate,
    validation,
    semantic_audit: audit,
    result: markdown,
    provider: "anthropic_claude_cli",
    review_provider: "anthropic_claude_cli",
    canonical_admission: false,
    production_green: false,
    output_class: "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
    engine_evidence_scope: "SELECTED_EXTRACTED_TEXT_ONLY",
    network_scope: "LOCAL_ONLY_CAPTURED_REVIEW_ADMISSION",
    inherited_parent_network_scope: "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW",
  };
  const result = await artifact(path.join(run, "result.json"), resultBody);
  const fresh = await Promise.all(
    TRANSPORT_RECOVERY_STAGES.map(async (stage) => ({
      stage,
      receipt: await artifact(path.join(run, `${stage}.done.json`), {
        stage,
        recovery_id: request.runId,
      }),
    })),
  );
  const verified = {
    ...f.identity,
    recovery_id: request.runId,
    terminal: "CERG_TRANSPORT_RECOVERY_COMPLETE",
    verified: true,
    source_revisions_reverified: true,
    worker_cleanup_verified: true,
    result_ref: result,
    selection_ref: selection,
    candidate_ref: candidate,
    audit_ref: audit,
    validation_ref: validation,
    markdown_ref: markdown,
    inherited_stages: f.inherited,
    fresh_receipts: fresh,
  };
  f.transportRecoveryCli.mockImplementation(async (args) =>
    args[0] === "verify"
      ? ok(verified)
      : ok({
          ...f.identity,
          recovery_id: request.runId,
          terminal: "CERG_TRANSPORT_RECOVERY_COMPLETE",
          completed_stages: [...TRANSPORT_RECOVERY_STAGES],
          active_stage: null,
        }),
  );
  await writeOnce(path.join(f.bridge.jobDirectory(started.job.id), "verified-result.json"), {
    runId: request.runId,
    parentRunId: TRANSPORT_RECOVERY_PARENT_RUN,
    contractSha256: f.contract.sha256,
    capturedAuditResponseSha256: f.identity.captured_review_response_ref.sha256,
    newModelCalls: 0,
    verified: true,
  });
  await f.bridge.update(started.job.id, {
    status: "complete",
    completedStages: [...TRANSPORT_RECOVERY_STAGES],
    activeStage: null,
  });
  return {
    id: started.job.id,
    request,
    verified,
    run,
    resultBody,
    candidate,
    audit,
    validation,
    review,
  };
}
describe("recovery result boundary", () => {
  it("serves a verified result bound to the exact frozen outside-Studio capture", async () => {
    const f = await fixture(TRANSPORT_CAPTURED_REVIEW_RESPONSE),
      saved = await completedRecovery(f);
    const result = await f.bridge.result(saved.id);
    expect(result).toMatchObject({
      verified: true,
      transportRecovery: {
        capturedAuditResponseSha256: TRANSPORT_CAPTURED_REVIEW_RESPONSE.sha256,
        newModelCalls: 0,
      },
    });
    expect((await f.bridge.job(TRANSPORT_RECOVERY_PARENT_JOB)).status).toBe("hold");
  });
  it.each([
    "captured_review_response_ref",
    "transport_contract",
    "audit_mode",
    "new_model_calls",
    "new_semantic_verdict",
    "parent_HOLD_unchanged",
  ])("rejects audit lineage drift in %s", async (field) => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    const changedAudit = await artifact(saved.audit.path, {
      ...object(await readJson(saved.audit.path)),
      [field]: null,
    });
    const changedResult = await artifact(path.join(saved.run, "result.json"), {
      ...saved.resultBody,
      semantic_audit: changedAudit,
    });
    f.transportRecoveryCli.mockResolvedValue(
      ok({ ...saved.verified, audit_ref: changedAudit, result_ref: changedResult }),
    );
    await expect(f.bridge.result(saved.id)).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_ACCEPTANCE_BINDING_MISMATCH",
    });
  });
  it("rejects a different preserved response even when its reference is independently valid", async () => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    const other = await artifact(path.join(f.repo, "runtime/other-response.json"), {
      captured: "another valid response",
    });
    f.transportRecoveryCli.mockResolvedValue(
      ok({ ...saved.verified, captured_review_response_ref: other }),
    );
    await expect(f.bridge.result(saved.id)).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_RESULT_IDENTITY_MISMATCH",
    });
  });
  it("projects only a strictly verified preserved-audit result with native citations and exact parent link", async () => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    const result = await f.bridge.result(saved.id);
    expect(result).toMatchObject({
      executionKind: "transport_recovery",
      verified: true,
      transportRecovery: {
        parentRunId: TRANSPORT_RECOVERY_PARENT_RUN,
        contractSha256: f.contract.sha256,
      },
      auditSummary: { reviewedClaims: 5, reviewedLimitations: 2, decision: "PASS" },
    });
    expect(result.citations[0]?.nativeLocator?.kind).toBe("jsonl_record");
    expect(JSON.stringify(result)).not.toContain(f.repo);
    expect(f.transportRecoveryCli).toHaveBeenLastCalledWith(
      ["verify", "--recovery-id", saved.request.runId],
      { timeoutMs: 600_000 },
    );
    expect((await f.bridge.job(TRANSPORT_RECOVERY_PARENT_JOB)).status).toBe("hold");
  });
  it.each([
    "contract_sha256",
    "parent_run_id",
    "recovery_id",
    "worker_cleanup_verified",
    "source_revisions_reverified",
    "verified",
    "new_model_calls",
    "audit_mode",
    "captured_review_response_ref",
  ])("refuses verifier identity or acceptance drift in %s", async (field) => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    f.transportRecoveryCli.mockResolvedValue(ok({ ...saved.verified, [field]: false }));
    await expect(f.bridge.result(saved.id)).rejects.toBeDefined();
  });
  it("rejects a different accepted candidate reference even if each individual artifact has a valid hash", async () => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    const other = await artifact(path.join(saved.run, "other-candidate.json"), {
      synthetic: "different",
    });
    const changedAudit = await artifact(saved.audit.path, {
      ...object(await readJson(saved.audit.path)),
      candidate: other,
      mechanical_validation: saved.validation,
      review: saved.review,
    });
    const changedResult = await artifact(path.join(saved.run, "result.json"), {
      ...saved.resultBody,
      semantic_audit: changedAudit,
    });
    f.transportRecoveryCli.mockResolvedValue(
      ok({ ...saved.verified, audit_ref: changedAudit, result_ref: changedResult }),
    );
    await expect(f.bridge.result(saved.id)).rejects.toMatchObject({
      code: "TRANSPORT_RECOVERY_ACCEPTANCE_BINDING_MISMATCH",
    });
  });
  it("rejects omitted limitation acceptance and reordered fresh stage receipts", async () => {
    const f = await fixture(),
      saved = await completedRecovery(f);
    f.transportRecoveryCli.mockResolvedValue(
      ok({ ...saved.verified, fresh_receipts: [...saved.verified.fresh_receipts].reverse() }),
    );
    await expect(f.bridge.result(saved.id)).rejects.toBeDefined();
    const changedAudit = await artifact(saved.audit.path, {
      ...object(await readJson(saved.audit.path)),
      candidate: saved.candidate,
      mechanical_validation: saved.validation,
      review: { ...saved.review, per_limitation: [] },
    });
    const changedResult = await artifact(path.join(saved.run, "result.json"), {
      ...saved.resultBody,
      semantic_audit: changedAudit,
    });
    f.transportRecoveryCli.mockResolvedValue(
      ok({ ...saved.verified, audit_ref: changedAudit, result_ref: changedResult }),
    );
    await expect(f.bridge.result(saved.id)).rejects.toMatchObject({
      code: "RESULT_AUDIT_COVERAGE_MISMATCH",
    });
  });
});
