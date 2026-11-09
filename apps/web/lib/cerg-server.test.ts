import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CERG_COOKIE,
  assertCergLocalRequest,
  issueCergSession,
  provisionCergCapability,
  requireCergSession,
} from "./cerg-access";
import { cergHandler, cergSession } from "./cerg-api";
import {
  CergBridge,
  STAGES,
  childEnvironment,
  nativeLocatorLabel,
  reviewedAuditSummary,
  type CliOptions,
  type CliResult,
} from "./cerg-server";
import { runCergWebJob } from "./cerg-supervisor";
import { CergError, object, readJson, sha256, writeOnce } from "./cerg-storage";

const roots: string[] = [];
const sourceText =
  "A synthetic source expressly qualifies this observation and establishes no external truth.";
const sourceName = "Synthetic — source.txt";
const origin = "http://127.0.0.1:3000";
const ready = {
  runtime_version: "1.2.0",
  ready_for_local_run: true,
  local_playable_verified: true,
  issues: [],
  checks: {
    neo4j_loopback_listener: true,
    embedding_manifest: "a".repeat(64),
    review_auth: { loggedIn: true },
    private_password: "DO_NOT_RETURN_PRIVATE",
  },
};
const ok = (value: Record<string, unknown>): CliResult => ({
  exitCode: 0,
  signal: null,
  value,
  outputValid: true,
});
async function fixture() {
  const repo = await realpath(await mkdtemp(path.join(os.tmpdir(), "cerg-web-test-")));
  roots.push(repo);
  const archive = path.join(repo, "CERG-R(ASe)LDLOMLAN SOURCE");
  await mkdir(archive, { mode: 0o700 });
  await writeFile(path.join(archive, sourceName), sourceText, { mode: 0o600 });
  const dispatch = vi.fn(async () => undefined);
  const cli = vi.fn(async (args: string[], _options?: CliOptions) => {
    if (args[0] === "doctor") return ok(ready);
    if (args[0] === "sources")
      return ok({
        sources: [
          {
            relative_path: sourceName,
            bytes: Buffer.byteLength(sourceText),
            status: "SELECTABLE_UTF8_VALIDATED_ON_RUN",
            reason: null,
          },
          {
            relative_path: "pending.zip",
            bytes: 10,
            status: "PENDING",
            reason: "UNSUPPORTED_FORMAT",
          },
        ],
      });
    if (args[0] === "verify")
      return ok({
        run_id: args[2],
        terminal: "CERG_LOCAL_COMPLETE",
        source_revisions_reverified: true,
      });
    throw new Error("No real model invocation is allowed in tests");
  });
  const bridge = new CergBridge(repo, {
    cli,
    dispatch,
    processIdentity: async () => "synthetic-process-start",
    now: () => "2026-10-30T12:00:00.000Z",
  });
  await bridge.initialize();
  return { repo, bridge, cli, dispatch, archive };
}
function input(question = "Describe this synthetic source and its qualifications.") {
  return {
    sources: [{ id: sha256(`cerg-source-v1:${sourceName}`), sha256: sha256(sourceText) }],
    question,
    idempotencyKey: "synthetic-key-0000001",
  };
}
function request(method = "GET", cookie = "", csrf = "", route = "runtime", value?: unknown) {
  return new NextRequest(`${origin}/api/cerg/${route}`, {
    method,
    headers: {
      host: "127.0.0.1:3000",
      origin,
      "sec-fetch-site": "same-origin",
      cookie,
      ...(csrf ? { "x-csrf-token": csrf } : {}),
      ...(value === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }),
  });
}
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function artifact(filename: string, value: unknown) {
  await writeFile(filename, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  const bytes = await readFile(filename);
  return { path: filename, bytes: bytes.length, sha256: sha256(bytes) };
}
async function completedRun(bridge: CergBridge, runId: string) {
  const run = bridge.runDirectory(runId);
  await mkdir(run, { recursive: true, mode: 0o700 });
  const selection = {
    sources: [
      {
        relative_path: sourceName,
        sha256: sha256(sourceText),
        source_path: "/private/never-expose-source-path",
        bytes: Buffer.byteLength(sourceText),
      },
    ],
    spans: [
      {
        span_id: "S" + "a".repeat(24),
        source_relative_path: sourceName,
        source_sha256: sha256(sourceText),
        line_start: 1,
        line_end: 1,
        text: sourceText,
      },
    ],
    coverage: {
      selected_windows: 1,
      selected_characters: sourceText.length,
      files: [
        {
          source_relative_path: sourceName,
          selected_bytes: Buffer.byteLength(sourceText),
          omitted_bytes: 0,
          total_lines: 1,
        },
      ],
    },
  };
  const selectionRef = await artifact(path.join(run, "selection.json"), selection);
  const claim = {
    text: "A synthetic bounded inference about this source.",
    kind: "INFERENCE",
    evidence: [{ quote_id: "D1Q001", span_id: "S" + "a".repeat(24), quote: sourceText }],
  };
  const candidateRef = await artifact(path.join(run, "candidate.final.json"), {
    selection: selectionRef,
    candidate: { summary: claim, claims: [claim], alternative: claim, counterpressure: claim },
    raw_generation: { path: "/private/never-read-private-reasoning" },
  });
  const validationRef = await artifact(path.join(run, "validation.json"), {
    candidate: candidateRef,
    result: "PASS",
  });
  const auditRef = await artifact(path.join(run, "audit.json"), {
    candidate: candidateRef,
    mechanical_validation: validationRef,
    review: { decision: "PASS" },
    raw: { path: "/private/never-return-model-trace" },
  });
  await writeFile(
    path.join(run, "result.md"),
    "# Synthetic final result\n\nBounded final answer only.\n",
    { mode: 0o600 },
  );
  const markdown = await readFile(path.join(run, "result.md"));
  const result = {
    run_id: runId,
    terminal: "CERG_LOCAL_COMPLETE",
    provider: "anthropic_claude_cli",
    review_provider: "anthropic_claude_cli",
    canonical_admission: false,
    production_green: false,
    output_class: "PROPOSED_NOT_CANONICAL_NOT_APPROVED",
    network_scope: "LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW",
    candidate: candidateRef,
    validation: validationRef,
    semantic_audit: auditRef,
    result: { path: path.join(run, "result.md"), bytes: markdown.length, sha256: sha256(markdown) },
    private_credential: "DO_NOT_RETURN_PRIVATE",
  };
  const resultRef = await artifact(path.join(run, "result.json"), result);
  return { run, result, resultRef, candidateRef, selectionRef, auditRef, validationRef };
}

describe("local owner capability boundary", () => {
  it("requires opt-in, exact loopback host/origin, and rejects forwarded and cross-site origins", () => {
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "false");
    expect(() => assertCergLocalRequest(request())).toThrow("not enabled");
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", origin);
    expect(() => assertCergLocalRequest(request(), true)).not.toThrow();
    for (const [name, value] of [
      ["host", "attacker.invalid:3000"],
      ["origin", "https://attacker.invalid"],
      ["x-forwarded-host", "attacker.invalid"],
      ["forwarded", "host=attacker.invalid"],
      ["sec-fetch-site", "cross-site"],
    ]) {
      const incoming = request("POST");
      incoming.headers.set(name!, value!);
      expect(() => assertCergLocalRequest(incoming, true)).toThrow();
    }
  });
  it("mints a random owner session only after capability exchange and checks CSRF, tampering and expiry", async () => {
    const { bridge } = await fixture();
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", origin);
    const file = await provisionCergCapability(bridge.state);
    const key = object(await readJson(file)).capability as string;
    await expect(issueCergSession("x".repeat(43), bridge.state)).rejects.toMatchObject({
      status: 401,
    });
    const now = Date.now();
    const issued = await issueCergSession(key, bridge.state, now);
    const cookie = `${CERG_COOKIE}=${issued.cookie}`;
    expect(issued.cookie).not.toContain(key);
    await expect(
      requireCergSession(
        request("POST", cookie, issued.session.csrfToken),
        bridge.state,
        true,
        now,
      ),
    ).resolves.toEqual(issued.session);
    await expect(
      requireCergSession(request("POST", cookie, "wrong"), bridge.state, true, now),
    ).rejects.toMatchObject({ code: "CSRF_INVALID" });
    await expect(
      requireCergSession(request("GET", "agng_mock_session=authenticated"), bridge.state),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      requireCergSession(request("GET", cookie + "x"), bridge.state),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      requireCergSession(request("GET", cookie), bridge.state, false, now + 8 * 3600_000),
    ).rejects.toMatchObject({ status: 401 });
  });
  it("authenticates reads, sanitizes errors, and returns private no-store responses", async () => {
    const { bridge, cli } = await fixture();
    vi.stubEnv("AGNG_CERG_LOCAL_OWNER", "true");
    vi.stubEnv("CERG_WEB_ORIGIN", origin);
    const key = object(await readJson(await provisionCergCapability(bridge.state))).capability;
    const unauthorized = await cergHandler(request(), "runtime", undefined, bridge);
    expect(unauthorized.status).toBe(401);
    expect(cli).not.toHaveBeenCalled();
    const response = await cergSession(
      request("POST", "", "", "session", { capability: key }),
      bridge,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("cache-control")).toContain("private, no-store");
    expect(await response.text()).not.toContain(String(key));
    const issued = await issueCergSession(String(key), bridge.state);
    const live = await cergHandler(
      request("GET", `${CERG_COOKIE}=${issued.cookie}`),
      "runtime",
      undefined,
      bridge,
    );
    const text = await live.text();
    expect(text).not.toContain("DO_NOT_RETURN_PRIVATE");
    expect(text).not.toContain("private_password");
    cli.mockRejectedValueOnce(new Error("SECRET_AUTH_HEADER=/private/credential"));
    const failed = await cergHandler(
      request("GET", `${CERG_COOKIE}=${issued.cookie}`),
      "runtime",
      undefined,
      bridge,
    );
    expect(await failed.text()).not.toContain("SECRET_AUTH");
  });
});

describe("durable local web jobs", () => {
  it("pins bounded sources, exposes opaque identifiers and keeps unsupported entries pending", async () => {
    const { bridge } = await fixture();
    const sources = await bridge.sources();
    expect(sources.selectableCount).toBe(1);
    expect(sources.pendingCount).toBe(1);
    expect(sources.sources[0]).toMatchObject({
      id: input().sources[0]!.id,
      sha256: sha256(sourceText),
      name: sourceName,
    });
    expect(JSON.stringify(sources)).not.toContain(sourceText);
  });
  it("does not follow a source symlink or silently select unsupported bytes", async () => {
    const { bridge, repo, archive } = await fixture();
    const outside = path.join(repo, "outside.txt");
    await writeFile(outside, "private credential");
    await rm(path.join(archive, sourceName));
    await symlink(outside, path.join(archive, sourceName));
    const sources = await bridge.sources();
    expect(sources.sources[0]).toMatchObject({ status: "pending", sha256: null });
    expect(JSON.stringify(sources)).not.toContain("private credential");
  });
  it("returns one job across concurrent identical starts and restart without dispatching twice", async () => {
    const { bridge, cli, dispatch } = await fixture();
    const [a, b] = await Promise.all([bridge.start(input()), bridge.start(input())]);
    expect(a.job.id).toBe(b.job.id);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect([a.reused, b.reused].sort()).toEqual([false, true]);
    const restarted = new CergBridge(bridge.repo, { cli, dispatch });
    expect((await restarted.start(input())).job.id).toBe(a.job.id);
    expect(dispatch).toHaveBeenCalledTimes(1);
    await expect(
      restarted.start({ ...input(), question: "A different request on the same key." }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });
  it("conflicts simultaneous changed payloads and permits only one active dispatch", async () => {
    const { bridge, dispatch } = await fixture();
    const results = await Promise.allSettled([
      bridge.start(input()),
      bridge.start({ ...input(), question: "Different simultaneous content." }),
    ]);
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((item) => item.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(dispatch).toHaveBeenCalledTimes(1);
    await expect(
      bridge.start({ ...input(), idempotencyKey: "different-key-000001" }),
    ).rejects.toMatchObject({ code: "JOB_ACTIVE" });
  });
  it("reconciles the request key after delayed preflight even if the first job already released ACTIVE", async () => {
    const { bridge, cli, dispatch } = await fixture();
    const basic = cli.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let secondEntered!: () => void;
    const entered = new Promise<void>((resolve) => {
      secondEntered = resolve;
    });
    let doctors = 0;
    cli.mockImplementation(async (args, options) => {
      if (args[0] === "doctor") {
        doctors += 1;
        if (doctors === 1) await entered;
        else if (doctors === 2) {
          secondEntered();
          await gate;
        }
      }
      return basic(args, options);
    });
    const firstPromise = bridge.start(input());
    const secondPromise = bridge.start(input());
    await entered;
    const first = await Promise.race([firstPromise, secondPromise]);
    await bridge.update(first.job.id, { status: "complete" });
    await bridge.release(first.job.id);
    release();
    const finished = await Promise.all([firstPromise, secondPromise]);
    const second = finished.find((result) => result.reused)!;
    expect(second.job.id).toBe(first.job.id);
    expect(second.reused).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(await bridge.active()).toBeNull();
  });
  it("projects missing supervisor acknowledgement as uncertainty after grace without releasing or restarting", async () => {
    const { bridge, cli, dispatch } = await fixture();
    const started = await bridge.start(input());
    const later = new CergBridge(bridge.repo, {
      cli,
      dispatch,
      now: () => "2026-10-30T12:00:16.000Z",
      processIdentity: async () => null,
    });
    const observed = await later.job(started.job.id);
    expect(observed.status).toBe("hold");
    expect(observed.hold?.code).toBe("SUPERVISOR_START_UNCERTAIN");
    expect(observed.active).toBe(true);
    await later.start(input());
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it("rejects changed revisions and arbitrary paths, provider settings or executable fields", async () => {
    const { bridge, archive, dispatch } = await fixture();
    await bridge.sources();
    await writeFile(path.join(archive, sourceName), sourceText + " changed");
    await expect(bridge.start(input())).rejects.toMatchObject({ code: "SOURCE_REVISION_CHANGED" });
    await expect(bridge.start({ ...input(), model: "other" } as never)).rejects.toThrow();
    await expect(
      bridge.start({ ...input(), sources: [{ id: "../../secret", sha256: "a".repeat(64) }] }),
    ).rejects.toThrow();
    expect(dispatch).not.toHaveBeenCalled();
    expect(await bridge.active()).toBeNull();
  });
  it("retains ambiguous dispatch and dead/reused supervisor outcomes without replay", async () => {
    const { bridge, dispatch } = await fixture();
    dispatch.mockRejectedValueOnce(new Error("synthetic spawn uncertainty"));
    const started = await bridge.start(input());
    expect(started.job.status).toBe("hold");
    expect(started.job.active).toBe(true);
    await bridge.start(input());
    expect(dispatch).toHaveBeenCalledTimes(1);
    await bridge.update(started.job.id, { status: "running", hold: null });
    await writeOnce(path.join(bridge.jobDirectory(started.job.id), "supervisor-claim.json"), {
      pid: 1234,
      identity: "old-start",
    });
    const observed = await bridge.job(started.job.id);
    expect(observed.status).toBe("hold");
    expect(observed.active).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it("omits provider credentials and ambient command overrides from fixed child environment", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-secret");
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "synthetic-secret");
    vi.stubEnv("NODE_OPTIONS", "--inspect");
    const env = childEnvironment();
    expect(env).not.toHaveProperty("ANTHROPIC_API_KEY");
    expect(env).not.toHaveProperty("CLAUDE_CODE_OAUTH_TOKEN");
    expect(env).not.toHaveProperty("NODE_OPTIONS");
    expect(env.NODE_ENV).toBe("production");
  });
});

describe("read-only journal progress recovery", () => {
  async function journalFixture() {
    const setup = await fixture();
    const { bridge } = setup;
    const { job } = await bridge.start(input());
    await bridge.update(job.id, { status: "running" });
    await writeOnce(path.join(bridge.jobDirectory(job.id), "supervisor-claim.json"), {
      pid: 1234,
      identity: "synthetic-process-start",
    });
    const run = bridge.runDirectory(job.runId);
    await mkdir(run, { recursive: true, mode: 0o700 });
    const plan = await artifact(path.join(run, "plan.json"), { run_id: job.runId });
    const predecessors: Awaited<ReturnType<typeof artifact>>[] = [];
    const stage = async (name: (typeof STAGES)[number], done: boolean) => {
      const started = await artifact(path.join(run, `${name}.started.json`), {
        run_id: job.runId,
        stage: name,
        plan,
        started_at: "2026-10-30T12:00:00Z",
      });
      const receipt = {
        run_id: job.runId,
        stage: name,
        plan,
        completed_at: "2026-10-30T12:00:01Z",
        predecessors: [...predecessors],
        artifacts: [started],
        result: { private: "DO_NOT_EXPOSE_JOURNAL_CONTENT" },
      };
      if (done) predecessors.push(await artifact(path.join(run, `${name}.done.json`), receipt));
      return receipt;
    };
    return { ...setup, job, run, plan, stage };
  }
  it("recovers the validated prefix and active stage after server restart without mutating or dispatching", async () => {
    const { bridge, job, stage, cli, dispatch } = await journalFixture();
    await stage("freeze", true);
    await stage("lenses", true);
    await stage("generate", false);
    const statePath = path.join(bridge.jobDirectory(job.id), "state.json");
    const before = await readFile(statePath);
    const calls = cli.mock.calls.length;
    const restarted = new CergBridge(bridge.repo, bridge.deps);
    const observed = await restarted.job(job.id);
    expect(observed).toMatchObject({
      status: "running",
      completedStages: ["freeze", "lenses"],
      activeStage: "generate",
      resultAvailable: false,
      active: true,
    });
    expect(await readFile(statePath)).toEqual(before);
    expect(cli).toHaveBeenCalledTimes(calls);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(observed)).not.toContain("DO_NOT_EXPOSE");
  });
  it("tolerates a partially written current receipt then observes its completed bytes on a later poll", async () => {
    const { bridge, job, run, stage } = await journalFixture();
    await stage("freeze", true);
    const receipt = await stage("lenses", false);
    const target = path.join(run, "lenses.done.json");
    await writeFile(target, '{"run_id":', { mode: 0o600 });
    expect(await bridge.job(job.id)).toMatchObject({
      completedStages: ["freeze"],
      activeStage: "lenses",
      status: "running",
    });
    await artifact(target, receipt);
    expect(await bridge.job(job.id)).toMatchObject({
      completedStages: ["freeze", "lenses"],
      activeStage: null,
      status: "running",
    });
  });
  it.each(["run", "stage", "plan", "predecessors", "started-ref"])(
    "rejects %s binding drift while preserving prior saved progress",
    async (kind) => {
      const { bridge, job, run, stage } = await journalFixture();
      await stage("freeze", true);
      const receipt = await stage("lenses", false);
      const invalid = structuredClone(receipt);
      if (kind === "run") invalid.run_id = "web-unrelated";
      if (kind === "stage") invalid.stage = "generate";
      if (kind === "plan") invalid.plan.sha256 = "0".repeat(64);
      if (kind === "predecessors") invalid.predecessors = [];
      if (kind === "started-ref") invalid.artifacts[0]!.sha256 = "0".repeat(64);
      await artifact(path.join(run, "lenses.done.json"), invalid);
      // A later stage cannot skip the invalid predecessor even if its files exist.
      await stage("generate", true);
      await bridge.update(job.id, { completedStages: ["freeze"], activeStage: "lenses" });
      expect(await bridge.job(job.id)).toMatchObject({
        completedStages: ["freeze"],
        activeStage: "lenses",
        resultAvailable: false,
      });
    },
  );
  it("never admits completion or clears HOLD from complete journal presence alone", async () => {
    const { bridge, job, stage } = await journalFixture();
    for (const name of STAGES) await stage(name, true);
    expect(await bridge.job(job.id)).toMatchObject({
      status: "running",
      completedStages: STAGES,
      activeStage: null,
      resultAvailable: false,
    });
    await expect(bridge.result(job.id)).rejects.toMatchObject({ code: "RESULT_NOT_COMPLETE" });
    await bridge.update(job.id, {
      status: "hold",
      hold: { code: "CLI_OUTCOME_UNCERTAIN", message: "synthetic" },
    });
    expect(await bridge.job(job.id)).toMatchObject({
      status: "hold",
      resultAvailable: false,
      active: true,
      hold: { code: "CLI_OUTCOME_UNCERTAIN" },
    });
  });
});

describe("hash-bound result projection", () => {
  it("serves only verified final output/citations and rejects modified artifacts", async () => {
    const { bridge } = await fixture();
    const { job } = await bridge.start(input());
    const completed = await completedRun(bridge, job.runId);
    await bridge.update(job.id, { status: "complete", completedStages: STAGES });
    const result = await bridge.result(job.id);
    expect(result.verified).toBe(true);
    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      source_name: sourceName,
      quote: sourceText,
      line_start: 1,
      source_sha256: sha256(sourceText),
    });
    expect(JSON.stringify(result)).not.toMatch(
      /never-expose|never-read|never-return|DO_NOT_RETURN_PRIVATE/u,
    );
    await writeFile(path.join(completed.run, "result.md"), "tampered");
    await expect(bridge.result(job.id)).rejects.toMatchObject({ code: "ARTIFACT_HASH_MISMATCH" });
  });
  it("requires exact accepted candidate/audit/validation binding and a passing audit", async () => {
    const { bridge } = await fixture();
    const { job } = await bridge.start(input());
    const completed = await completedRun(bridge, job.runId);
    await bridge.update(job.id, { status: "complete" });
    completed.result.semantic_audit = await artifact(path.join(completed.run, "audit.json"), {
      candidate: completed.candidateRef,
      mechanical_validation: completed.validationRef,
      review: { decision: "REVISE" },
    });
    await artifact(path.join(completed.run, "result.json"), completed.result);
    await expect(bridge.result(job.id)).rejects.toMatchObject({
      code: "RESULT_ACCEPTANCE_BINDING_MISMATCH",
    });
  });
  it("does not expose drafts before completion and ignores source-authored extra result fields", async () => {
    const { bridge } = await fixture();
    const { job } = await bridge.start(input());
    await completedRun(bridge, job.runId);
    await expect(bridge.result(job.id)).rejects.toMatchObject({ code: "RESULT_NOT_COMPLETE" });
    expect((await bridge.job(job.id)).resultAvailable).toBe(false);
  });
});

describe("single-dispatch supervisor", () => {
  it("verifies freeze pins before its one resume and preserves a complete result across replay", async () => {
    const { bridge, cli } = await fixture();
    const { job } = await bridge.start(input());
    const basic = cli.getMockImplementation()!;
    cli.mockImplementation(async (args, options) => {
      if (args[0] === "run") {
        expect(args).toContain(`--question=${input().question}`);
        expect(args).toContain(`--source=${sourceName}`);
        expect(options?.effectful).toBe(true);
        const run = bridge.runDirectory(job.runId);
        await mkdir(run, { recursive: true, mode: 0o700 });
        await artifact(path.join(run, "selection.json"), {
          sources: [{ relative_path: sourceName, sha256: sha256(sourceText) }],
        });
        options?.onEvent?.({ event: "stage_complete", stage: "freeze" });
        return ok({ run_id: job.runId, terminal: "CERG_LOCAL_PAUSED", completed_stage: "freeze" });
      }
      if (args[0] === "resume") {
        await completedRun(bridge, job.runId);
        return ok({ run_id: job.runId, terminal: "CERG_LOCAL_COMPLETE" });
      }
      return basic(args, options);
    });
    await runCergWebJob(bridge, job.id);
    expect((await bridge.job(job.id)).status).toBe("complete");
    expect(await bridge.active()).toBeNull();
    expect(cli.mock.calls.filter(([args]) => args[0] === "resume")).toHaveLength(1);
    // A consumed supervisor claim never re-enters either dispatch. Reattach only reads the same job.
    expect((await bridge.start(input())).job.id).toBe(job.id);
    expect(
      await readJson(path.join(bridge.jobDirectory(job.id), "resume.dispatch.json")),
    ).toMatchObject({ runId: job.runId });
  });
  it("holds a changed freeze before models and never creates the resume marker", async () => {
    const { bridge, cli } = await fixture();
    const { job } = await bridge.start(input());
    const basic = cli.getMockImplementation()!;
    cli.mockImplementation(async (args, options) => {
      if (args[0] !== "run") return basic(args, options);
      const run = bridge.runDirectory(job.runId);
      await mkdir(run, { recursive: true, mode: 0o700 });
      await artifact(path.join(run, "selection.json"), {
        sources: [{ relative_path: sourceName, sha256: "b".repeat(64) }],
      });
      return ok({ run_id: job.runId, terminal: "CERG_LOCAL_PAUSED", completed_stage: "freeze" });
    });
    await runCergWebJob(bridge, job.id);
    expect((await bridge.job(job.id)).hold?.code).toBe("FROZEN_SOURCE_REVISION_MISMATCH");
    expect(cli.mock.calls.filter(([args]) => args[0] === "resume")).toHaveLength(0);
    await expect(
      readFile(path.join(bridge.jobDirectory(job.id), "resume.dispatch.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("retains active uncertainty after timeout and does not retry a consumed claim", async () => {
    const { bridge, cli } = await fixture();
    const { job } = await bridge.start(input());
    const basic = cli.getMockImplementation()!;
    cli.mockImplementation(async (args, options) => {
      if (args[0] === "run") throw new CergError(503, "CLI_OUTCOME_UNCERTAIN", "Synthetic timeout");
      return basic(args, options);
    });
    await runCergWebJob(bridge, job.id);
    const before = cli.mock.calls.length;
    expect((await bridge.job(job.id)).status).toBe("hold");
    expect(await bridge.active()).toEqual({ jobId: job.id });
    await runCergWebJob(bridge, job.id);
    expect(cli.mock.calls).toHaveLength(before);
  });
});

describe.each(["1.3.0", "1.3.1", "1.3.2"] as const)(
  "versioned native source bridge %s",
  (version) => {
    const id = "b".repeat(64);
    const archiveId = "a".repeat(64);
    const rootSha = "c".repeat(64);
    async function nativeFixture() {
      vi.stubEnv("CERG_WEB_RUNTIME_VERSION", version);
      const value = await fixture();
      const root = { relative_path: "bundle.zip", sha256: rootSha, bytes: 9000 };
      const rows = [
        {
          source_id: archiveId,
          display_name: "bundle.zip",
          logical_key: '["bundle.zip",[]]',
          original: root,
          detected_format: "zip",
          status: "container",
          selectable: false,
          reason: null,
          evidence_class: "CONTAINER",
          chain: [],
          parent_source_id: null,
          ancestor_source_ids: [],
        },
        {
          source_id: id,
          display_name: "bundle.zip › fixture.pdf",
          logical_key: '["bundle.zip",["fixture.pdf"]]',
          original: root,
          detected_format: "pdf",
          status: "selectable",
          selectable: true,
          reason: null,
          evidence_class: "SOURCE_TEXT",
          chain: [{ member_path: "fixture.pdf", bytes: 1234 }],
          parent_source_id: archiveId,
          ancestor_source_ids: [archiveId],
          extraction_status: "partial",
          extraction_receipt_sha256: "d".repeat(64),
          extraction_warnings: ["OCR_TEXT_REQUIRES_VISUAL_CONFIRMATION"],
        },
        {
          source_id: "e".repeat(64),
          display_name: "unreadable.bin",
          logical_key: '["unreadable.bin",[]]',
          original: { relative_path: "unreadable.bin", sha256: null, bytes: 10 },
          detected_format: "unsupported",
          status: "pending",
          selectable: false,
          reason: "UNREADABLE_SOURCE",
          evidence_class: "NON_CONTENT",
          chain: [],
        },
      ];
      value.cli.mockImplementation(async (args: string[]) => {
        if (args[0] === "sources") return ok({ sources: rows });
        if (args[0] === "doctor") return ok({ ...ready, runtime_version: version });
        throw new Error("No model call is allowed in source bridge tests");
      });
      return { ...value, rows };
    }
    it("refuses readiness when doctor reports another runtime version", async () => {
      const { bridge, cli } = await nativeFixture();
      cli.mockImplementation(async () =>
        ok({ ...ready, runtime_version: version === "1.3.1" ? "1.3.0" : "1.2.0" }),
      );
      const readiness = await bridge.runtime();
      expect(readiness.version).toBe(version);
      expect(readiness.ready).toBe(false);
      expect(readiness.verifiedInstallation).toBe(false);
      expect(readiness.issues).toContain("RUNTIME_VERSION_MISMATCH");
    });
    it("publishes leaf sizes and archive ancestry while retaining unavailable originals", async () => {
      const { bridge } = await nativeFixture();
      const catalog = await bridge.sources();
      expect(catalog.selectableCount).toBe(1);
      expect(catalog.pendingCount).toBe(1);
      expect(catalog.sources[0]).toMatchObject({
        status: "container",
        browsePrefix: "bundle.zip › ",
        ancestorSourceIds: [],
      });
      expect(catalog.sources[1]).toMatchObject({
        id,
        bytes: 1234,
        sha256: rootSha,
        parentSourceId: archiveId,
        ancestorSourceIds: [archiveId],
        extractionStatus: "partial",
        extractionReceiptSha256: "d".repeat(64),
      });
      expect(catalog.sources[2]).toMatchObject({
        selectable: false,
        sha256: null,
        reason: "UNREADABLE_SOURCE",
      });
    });
    it("binds new jobs to the selected runtime and opaque source identity without reading archive as UTF8", async () => {
      const { bridge, dispatch } = await nativeFixture();
      const readLegacy = vi.spyOn(bridge, "sourceBytes");
      const started = await bridge.start({
        sources: [{ id, sha256: rootSha }],
        question: "Describe the selected PDF.",
        idempotencyKey: "native-fixture-key-1",
      });
      const request = await bridge.request(started.job.id);
      expect(request.runtimeVersion).toBe(version);
      expect(request.sources).toEqual([
        { id, sha256: rootSha, name: "bundle.zip › fixture.pdf", bytes: 1234 },
      ]);
      expect(readLegacy).not.toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledTimes(1);
      const again = await bridge.start({
        sources: [{ id, sha256: rootSha }],
        question: "Describe the selected PDF.",
        idempotencyKey: "native-fixture-key-1",
      });
      expect(again.reused).toBe(true);
      expect(again.job.id).toBe(started.job.id);
      expect(dispatch).toHaveBeenCalledTimes(1);
    });
    it("dispatches the recorded native runtime and opaque ID with the large-source freeze bound", async () => {
      const { bridge, cli } = await nativeFixture();
      const started = await bridge.start({
        sources: [{ id, sha256: rootSha }],
        question: "Describe the selected PDF.",
        idempotencyKey: "native-dispatch-key-1",
      });
      const original = cli.getMockImplementation()!;
      cli.mockImplementation(async (args, options) => {
        if (args[0] === "run")
          return {
            ...ok({ terminal: "CERG_LOCAL_HOLD", code: "SYNTHETIC_FREEZE_HOLD" }),
            exitCode: 2,
          };
        return original(args, options);
      });
      const selectedCli = vi.spyOn(bridge, "cli");
      vi.stubEnv("CERG_WEB_RUNTIME_VERSION", "1.2.0");
      await runCergWebJob(bridge, started.job.id);
      expect(selectedCli).toHaveBeenCalledWith(version);
      const dispatched = cli.mock.calls.find(([args]) => args[0] === "run");
      expect(dispatched?.[0]).toContain(`--source=${id}`);
      expect(dispatched?.[1]?.timeoutMs).toBe(7_200_000);
      expect((await bridge.job(started.job.id)).runtimeVersion).toBe(version);
      expect((await bridge.job(started.job.id)).hold?.code).toBe("SYNTHETIC_FREEZE_HOLD");
      expect(cli.mock.calls.filter(([args]) => args[0] === "resume")).toHaveLength(0);
    });
    it("rejects a completed result marked as a different runtime version", async () => {
      const { bridge, cli } = await nativeFixture();
      const started = await bridge.start({
        sources: [{ id, sha256: rootSha }],
        question: "Describe the selected PDF.",
        idempotencyKey: "native-wrong-version-1",
      });
      const completed = await completedRun(bridge, started.job.runId);
      await artifact(path.join(completed.run, "result.json"), {
        ...completed.result,
        runtime_version: version === "1.3.1" ? "1.3.0" : "1.3.1",
        engine_evidence_scope: "SELECTED_EXTRACTED_TEXT_ONLY",
      });
      await bridge.update(started.job.id, {
        status: "complete",
        completedStages: [...STAGES],
        activeStage: null,
        hold: null,
      });
      const original = cli.getMockImplementation()!;
      cli.mockImplementation(async (args, options) =>
        args[0] === "verify"
          ? ok({ terminal: "CERG_LOCAL_COMPLETE", source_revisions_reverified: true })
          : original(args, options),
      );
      await expect(bridge.result(started.job.id)).rejects.toMatchObject({
        code: "RESULT_RUNTIME_VERSION_MISMATCH",
      });
    });
    it("rejects containers, unavailable leaves, and stale root hashes before dispatch", async () => {
      const { bridge, dispatch } = await nativeFixture();
      for (const source of [
        { id: archiveId, sha256: rootSha },
        { id: "e".repeat(64), sha256: rootSha },
        { id, sha256: "f".repeat(64) },
      ]) {
        await expect(
          bridge.start({
            sources: [source],
            question: "Selected content?",
            idempotencyKey: "native-rejected-key",
          }),
        ).rejects.toMatchObject({ code: "SOURCE_REVISION_CHANGED" });
      }
      expect(dispatch).not.toHaveBeenCalled();
    });
    it("reads a sealed1.2 history request through its original runtime after native-runtime activation", async () => {
      const { bridge: legacy, repo, cli } = await fixture();
      const started = await legacy.start(input());
      await completedRun(legacy, started.job.runId);
      await legacy.update(started.job.id, {
        status: "complete",
        completedStages: [...STAGES],
        activeStage: null,
        hold: null,
      });
      vi.stubEnv("CERG_WEB_RUNTIME_VERSION", version);
      const modern = new CergBridge(repo, {
        cli,
        now: () => legacy.deps.now(),
        processIdentity: (pid) => legacy.deps.processIdentity(pid),
        dispatch: async () => {
          throw new Error("History cannot dispatch");
        },
      });
      const job = await modern.job(started.job.id);
      expect(job.runtimeVersion).toBe("1.2.0");
      expect((await modern.result(started.job.id)).verified).toBe(true);
    });
  },
);

describe("native citation labels", () => {
  it("keeps original coordinates separate from extracted lines", () => {
    expect(nativeLocatorLabel({ kind: "pdf_page", page: 12, ocr_line: 4 })).toBe(
      "PDF page 12 · OCR line 4",
    );
    expect(nativeLocatorLabel({ kind: "docx_table_cell", table: 2, row: 3, column: 4 })).toBe(
      "Table 2 · row 3 · column 4",
    );
    expect(
      nativeLocatorLabel({
        kind: "jsonl_record",
        record: 20000,
        pointer: "/message/content",
        source_line: 20000,
      }),
    ).toContain("JSONL record 20000");
    expect(
      nativeLocatorLabel({
        kind: "audio_segment",
        start_seconds: 2.1,
        end_seconds: 3.9,
        segment_index: 1,
      }),
    ).toBe("Audio 2.1–3.9 seconds · segment 1");
  });
});

describe("closed limitation audit summary", () => {
  const body = {
    claims: [{}, {}],
    limitations: ["Selected text is bounded.", "External truth is not established."],
  };
  const ids = ["summary", "claims.0", "claims.1", "alternative", "counterpressure"];
  function accepted() {
    return {
      decision: "PASS",
      per_claim: ids.map((claim_id) => ({
        claim_id,
        grounded: true,
        source_attribution_correct: true,
        issues: [] as string[],
      })),
      per_limitation: body.limitations.map((_, index) => ({
        limitation_id: `limitations.${index}`,
        supported: true,
        scope_correct: true,
        issues: [] as string[],
      })),
    };
  }
  it("reports counts only after complete accepted candidate coverage", () => {
    expect(reviewedAuditSummary(body, accepted())).toEqual({
      reviewedClaims: 5,
      reviewedLimitations: 2,
      decision: "PASS",
    });
  });
  it("rejects skipped, duplicated, reordered, unsupported, or incorrectly scoped limitations", () => {
    for (const mode of [
      "missing",
      "duplicate",
      "order",
      "unsupported",
      "scope",
      "issue",
      "claim",
    ]) {
      const review = accepted();
      if (mode === "missing") review.per_limitation.pop();
      if (mode === "duplicate") review.per_limitation[1] = review.per_limitation[0]!;
      if (mode === "order") review.per_limitation.reverse();
      if (mode === "unsupported") review.per_limitation[0]!.supported = false;
      if (mode === "scope") review.per_limitation[0]!.scope_correct = false;
      if (mode === "issue") review.per_limitation[0]!.issues = ["A qualification was lost."];
      if (mode === "claim") review.per_claim.pop();
      expect(() => reviewedAuditSummary(body, review)).toThrow(
        expect.objectContaining({ code: "RESULT_AUDIT_COVERAGE_MISMATCH" }),
      );
    }
  });
});
