import { describe, expect, it, vi } from "vitest";

import { OpenAIAiAdapter } from "../src/openai-adapter.js";
import { boundaryFixture, citationFixture } from "./fixtures.js";

describe("single-attempt provider operations", () => {
  it("makes exactly one outbound parse call when a retryable response is lost", async () => {
    const lostResponse = Object.assign(new Error("socket hang up after provider acceptance"), {
      status: 503,
    });
    const parse = vi.fn(async () => Promise.reject(lostResponse));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "bounded-model",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          search: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    await expect(
      adapter.answer({
        boundary: boundaryFixture(),
        question: "Return one bounded answer.",
        evidence: [citationFixture("citation_one", "Revision-backed evidence.")],
        tuning: {},
      }),
    ).rejects.toBe(lostResponse);
    expect(parse).toHaveBeenCalledOnce();
  });
});
