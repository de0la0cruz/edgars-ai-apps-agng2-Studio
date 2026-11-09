import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ATHEOLOGY_RUN_DIRECTORY,
  atheologyRequestSchema,
  atheologyRunSchema,
  projectAtheologyRun,
  validateAtheologyDraft,
  type AtheologyRequest,
  type AtheologyRun,
  type AtheologySource,
} from "./agng-atheology-definition";
import {
  AtheologyQuota,
  generateAtheologyInteractive,
  loadAtheologyRun,
  selectAtheologySources,
  verifyAtheologySource,
} from "./agng-atheology-server";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "agng-atheology-test-"));
  roots.push(root);
  const relative = "CERG-R(ASe)LDLOMLAN SOURCE/test.txt";
  const body = "An exact frozen line.\nThe name does not exhaust the question.\n";
  await mkdir(path.join(root, "CERG-R(ASe)LDLOMLAN SOURCE"));
  await writeFile(path.join(root, relative), body);
  const source: AtheologySource = {
    sourceId: "S1",
    title: "Test source",
    path: relative,
    sha256: createHash("sha256").update(body).digest("hex"),
    excerpt: "The name does not exhaust the question.",
    startLine: 2,
    endLine: 2,
    visibility: "public",
    provenanceClass: "CORPUS_NATIVE",
    locator: "line 2",
  };
  const run: AtheologyRun = {
    schema: "agng-atheology-run-v1",
    runId: "agng-test",
    title: "AGNG Atheology",
    ownerTenantId: "tenant_test",
    provider: "claude",
    status: "OWNER_REVIEW",
    publicationDecision: "PENDING",
    sourceWitnesses: [source],
    entries: [],
  };
  const request: AtheologyRequest = {
    perspective: "public",
    form: "parable",
    prompt: "What remains?",
    sourceIds: ["S1"],
    requestId: "00000000-0000-4000-8000-000000000001",
  };
  return { root, source, run, request, relative };
}

describe("Atheology source and audience boundary", () => {
  it("checks exact bytes and line windows", async () => {
    const { root, source, relative } = await fixture();
    await expect(verifyAtheologySource(source, root)).resolves.toBe(source.excerpt);
    await expect(
      verifyAtheologySource({ ...source, excerpt: "A fabricated excerpt" }, root),
    ).rejects.toThrow("line window");
    await writeFile(path.join(root, relative), "Changed revision");
    await expect(verifyAtheologySource(source, root)).rejects.toThrow("revision has changed");
  });
  it("rejects traversal and sources outside the frozen roots", async () => {
    const { root, source } = await fixture();
    await expect(
      verifyAtheologySource({ ...source, path: "CERG-R(ASe)LDLOMLAN SOURCE/../private.txt" }, root),
    ).rejects.toThrow("escaped");
    await expect(verifyAtheologySource({ ...source, path: ".env" }, root)).rejects.toThrow(
      "escaped",
    );
  });
  it("removes private entries and witnesses from the public projection", async () => {
    const { run, source } = await fixture();
    run.sourceWitnesses.push({
      ...source,
      sourceId: "S-private",
      visibility: "private",
      excerpt: "private body",
    });
    run.entries.push({
      entryId: "private-entry",
      form: "aphorism",
      title: "Secret",
      body: "Private reflection",
      sourceIds: ["S-private"],
      evidenceClass: "GENERATED",
      interpretiveLeap: "",
      visibility: "private",
    });
    const publicRun = projectAtheologyRun(run, "public");
    expect(publicRun.sourceWitnesses.map((item) => item.sourceId)).toEqual(["S1"]);
    expect(publicRun.entries).toEqual([]);
    expect(JSON.stringify(publicRun)).not.toContain("private body");
  });
  it("rejects a public entry citing private source material", async () => {
    const { run, source } = await fixture();
    run.sourceWitnesses = [{ ...source, visibility: "private" }];
    run.entries = [
      {
        entryId: "E1",
        form: "aphorism",
        title: "Title",
        body: "Body",
        sourceIds: ["S1"],
        evidenceClass: "GENERATED",
        interpretiveLeap: "",
        visibility: "public",
      },
    ];
    expect(() => atheologyRunSchema.parse(run)).toThrow("outside its audience");
  });
  it("rejects selecting private or unknown sources before any provider request", async () => {
    const { root, run, source, request } = await fixture();
    run.sourceWitnesses.push({ ...source, sourceId: "S2", visibility: "private" });
    await expect(
      selectAtheologySources(run, { ...request, sourceIds: ["S2"] }, root),
    ).rejects.toThrow("unavailable");
    await expect(
      selectAtheologySources(run, { ...request, sourceIds: ["invented"] }, root),
    ).rejects.toThrow("unavailable");
  });
  it("requires matching tenant identity when loading the reading package", async () => {
    const { root, run } = await fixture();
    await mkdir(path.join(root, ATHEOLOGY_RUN_DIRECTORY), { recursive: true });
    await writeFile(path.join(root, ATHEOLOGY_RUN_DIRECTORY, "APP_RUN.json"), JSON.stringify(run));
    await expect(loadAtheologyRun("tenant_other", root)).rejects.toThrow("different workspace");
    await expect(loadAtheologyRun("tenant_test", root)).resolves.toMatchObject({
      runId: "agng-test",
    });
  });
  it("bounds prompts and rejects undeclared inputs", async () => {
    const { request } = await fixture();
    expect(() => atheologyRequestSchema.parse({ ...request, prompt: "x".repeat(1201) })).toThrow();
    expect(() => atheologyRequestSchema.parse({ ...request, tenantId: "another" })).toThrow();
  });
});

describe("Atheology generation boundary", () => {
  it("rejects fabricated response references", () => {
    expect(() =>
      validateAtheologyDraft(
        { title: "Title", body: "Body", sourceIds: ["invented"], interpretiveLeap: "" },
        ["S1"],
      ),
    ).toThrow("frozen selection");
  });
  it("keeps demonstrations provider-free and refuses private mock generation", async () => {
    const { root, run, request } = await fixture();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateAtheologyInteractive(run, request, { mock: true, root });
    expect(result.provider).toBe("deterministic_mock");
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(
      generateAtheologyInteractive(
        run,
        { ...request, perspective: "private" },
        { mock: true, root },
      ),
    ).rejects.toThrow("real owner session");
  });
  it("uses one bounded nonstored provider request and validates source ids", async () => {
    const { root, run, request } = await fixture();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "response-test",
          status: "completed",
          output: [
            {
              type: "message",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({
                    title: "The remaining question",
                    body: "The name fell silent. A question remained.",
                    sourceIds: ["S1"],
                    interpretiveLeap: "An invented scene.",
                  }),
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await generateAtheologyInteractive(run, request, {
      apiKey: "test-only",
      root,
      model: "gpt-4.1-mini-2025-04-14",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![1].redirect).toBe("error");
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body as string);
    expect(body.store).toBe(false);
    expect(body.max_output_tokens).toBe(1800);
    expect(body.input).toContain("The name does not exhaust the question.");
    expect(body.input).not.toContain("CERG-R(ASe)");
    expect(result.sourceRevisionDigests).toEqual({ S1: run.sourceWitnesses[0]!.sha256 });
  });
  it("does not retry failed provider responses", async () => {
    const { root, run, request } = await fixture();
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("Sensitive provider error", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      generateAtheologyInteractive(run, request, { apiKey: "test-only", root }),
    ).rejects.toThrow("No automatic retry");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("enforces one active request, replay suppression, session and shared daily quotas", () => {
    let now = Date.UTC(2026, 9, 16, 10);
    const quota = new AtheologyQuota(() => now);
    const release = quota.reserve("tenant:user", "session-one", "r1");
    expect(() => quota.reserve("tenant:user", "session-two", "r2")).toThrow("already active");
    release();
    expect(() => quota.reserve("tenant:user", "session-one", "r1")).toThrow("already attempted");
    for (let i = 2; i <= 6; i++) quota.reserve("tenant:user", "session-two", `r${i}`)();
    expect(() => quota.reserve("tenant:user", "session-three", "r7")).toThrow("allowance");
    expect(quota.status("different:user", "different-session").requestsRemaining).toBe(6);
    now += 24 * 60 * 60 * 1000;
    expect(quota.status("tenant:user", "session-three").requestsRemaining).toBe(6);
  });
});
