import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { loadOntologyDatabase } from "../src/loader.js";
import {
  PROVIDER_ROTATION,
  PROVIDER_ROTATION_AMENDMENT_SHA256,
  assertGenerationProviderTurn,
  loadProviderRotationState,
  nextGenerationProvider,
  recordCompletedGenerationRun,
} from "../src/provider-rotation.js";

describe("Edgar Registry provider rotation", () => {
  it("cycles OpenAI Codex to Claude to xAI Grok", () => {
    expect(PROVIDER_ROTATION).toEqual(["openai", "claude", "xai"]);
    expect(nextGenerationProvider("openai")).toBe("claude");
    expect(nextGenerationProvider("claude")).toBe("xai");
    expect(nextGenerationProvider("xai")).toBe("openai");
  });

  it("continues from the existing ledger without rewriting history", () => {
    const state = loadProviderRotationState();
    expect(state).toMatchObject({
      amendmentSha256: PROVIDER_ROTATION_AMENDMENT_SHA256,
      lastRunIndex: 7,
      lastProvider: "openai",
      nextRunIndex: 8,
      nextProvider: "claude",
    });
  });

  it("fails closed when a provider is used out of turn", () => {
    expect(() => assertGenerationProviderTurn("xai")).toThrow(
      "EDC-02 provider turn mismatch: run 8 requires claude, received xai.",
    );
  });

  it("records a completed turn and advances to Grok without touching the live ledger", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "agng-provider-rotation-"));
    const basePath = join(temporaryRoot, "knowledge", "regex", "placeholder.json");
    const canonDirectory = join(dirname(basePath), "canon");
    const liveCanonDirectory = join(dirname(loadOntologyDatabase().path), "canon");
    mkdirSync(canonDirectory, { recursive: true });
    for (const filename of [
      "EDGAR_REGISTRY_DERIVATION_CANON.v1.json",
      "EDGAR_REGISTRY_PROVIDER_ROTATION_AMENDMENT.v1.json",
      "provider-alternation.jsonl",
      "provider-alternation.jsonl.sha256",
    ]) {
      writeFileSync(
        join(canonDirectory, filename),
        readFileSync(join(liveCanonDirectory, filename)),
      );
    }
    try {
      const state = recordCompletedGenerationRun(
        {
          runId: "test-run-8",
          provider: "claude",
          startedAtUtc: "2026-10-16T12:00:00.000Z",
          completedAtUtc: "2026-10-16T12:01:00.000Z",
          artifact: "GENERATIONS/test-run-8/GENERATION.json",
          registrySha256: "e333601177d87bb2755c4c61dd6f4582430abd6730b6bb4cbc3763cc9cde7027",
          graphifyQueries: [],
          status: "NON_CANONICAL_OWNER_REVIEW_GENERATION",
        },
        basePath,
      );
      expect(state).toMatchObject({
        lastRunIndex: 8,
        lastProvider: "claude",
        nextRunIndex: 9,
        nextProvider: "xai",
      });
      expect(readFileSync(join(canonDirectory, "provider-alternation.jsonl"), "utf8")).toContain(
        '"run_id":"test-run-8"',
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });
});
