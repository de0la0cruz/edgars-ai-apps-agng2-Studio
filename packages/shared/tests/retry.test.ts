import { describe, expect, it } from "vitest";

import { calculateRetryDelayMs, retryAfterMsFromError } from "../src/retry.js";

describe("bounded retry delays", () => {
  it("uses deterministic exponential jitter within the configured ceiling", () => {
    expect(
      calculateRetryDelayMs({
        attempt: 3,
        baseDelayMs: 1_000,
        maxDelayMs: 10_000,
        random: () => 0.5,
      }),
    ).toBe(4_000);
    expect(
      calculateRetryDelayMs({
        attempt: 8,
        baseDelayMs: 1_000,
        maxDelayMs: 10_000,
        random: () => 1,
      }),
    ).toBe(10_000);
  });

  it("honors a provider minimum without exceeding the application ceiling", () => {
    expect(
      calculateRetryDelayMs({
        attempt: 1,
        baseDelayMs: 1_000,
        maxDelayMs: 60_000,
        random: () => 0,
        retryAfterMs: 12_000,
      }),
    ).toBe(12_000);
    expect(
      calculateRetryDelayMs({
        attempt: 1,
        baseDelayMs: 1_000,
        maxDelayMs: 60_000,
        random: () => 0,
        retryAfterMs: 90_000,
      }),
    ).toBe(60_000);
  });
});

describe("provider Retry-After extraction", () => {
  it("reads direct millisecond metadata and standard header forms", () => {
    expect(retryAfterMsFromError({ retryAfterMs: 2_500 })).toBe(2_500);
    expect(retryAfterMsFromError({ headers: { "retry-after-ms": "1750" } })).toBe(1_750);
    expect(retryAfterMsFromError({ headers: { "Retry-After": "3" } })).toBe(3_000);
    expect(
      retryAfterMsFromError(
        { response: { headers: { "retry-after": "Tue, 14 Jul 2026 12:00:10 GMT" } } },
        Date.parse("Tue, 14 Jul 2026 12:00:00 GMT"),
      ),
    ).toBe(10_000);
  });
});
