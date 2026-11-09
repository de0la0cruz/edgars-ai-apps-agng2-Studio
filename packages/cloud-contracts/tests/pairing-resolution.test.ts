import { describe, expect, it } from "vitest";

import {
  InitialPairingResolutionQuerySchema,
  InitialPairingResolutionResultSchema,
  LocalInitialPairingNotExposedReceiptSchema,
} from "../src/pairing.js";

const enrollmentId = "12000000-0000-4000-8000-000000000001";
const deviceId = "13000000-0000-4000-8000-000000000001";
const publicKeySha256 = "a".repeat(64);

const identity = {
  requestId: enrollmentId,
  enrollmentId,
  deviceId,
  keyVersion: 1,
  publicKeySha256,
} as const;

describe("initial pairing resolution contracts", () => {
  it("binds the stable request identity to the exact initial enrollment", () => {
    expect(
      InitialPairingResolutionQuerySchema.parse({
        queryVersion: "agng-initial-pairing-resolution-query-v1",
        action: "inspect",
        ...identity,
      }),
    ).toMatchObject(identity);
    expect(() =>
      InitialPairingResolutionQuerySchema.parse({
        queryVersion: "agng-initial-pairing-resolution-query-v1",
        action: "cancel",
        ...identity,
        requestId: "14000000-0000-4000-8000-000000000001",
      }),
    ).toThrow("request identity must equal the enrollment identity");
    expect(() =>
      InitialPairingResolutionQuerySchema.parse({
        queryVersion: "agng-initial-pairing-resolution-query-v1",
        action: "cancel",
        ...identity,
        keyVersion: 2,
      }),
    ).toThrow("restricted to key version one");
  });

  it.each([
    {
      resultVersion: "agng-initial-pairing-resolution-v1",
      outcome: "pending",
      ...identity,
      safeState: "not_consumed",
    },
    {
      resultVersion: "agng-initial-pairing-resolution-v1",
      outcome: "consumed",
      ...identity,
      confirmation: {
        deviceId,
        keyVersion: 1,
        publicKeySha256,
        status: "active",
        pairedAt: "2026-07-19T12:00:00.000Z",
      },
    },
    {
      resultVersion: "agng-initial-pairing-resolution-v1",
      outcome: "terminal_unconsumed",
      ...identity,
      cancellationReceipt: {
        receiptVersion: "agng-initial-pairing-cancellation-v1",
        outcome: "terminal_unconsumed",
        reason: "cancelled_before_consumption",
        ...identity,
        cancelledAt: "2026-07-19T12:00:00.000Z",
      },
    },
  ] as const)("accepts the exact $outcome result shape", (candidate) => {
    expect(InitialPairingResolutionResultSchema.parse(candidate).outcome).toBe(candidate.outcome);
  });

  it("rejects terminal receipts with private or mismatched fields", () => {
    expect(() =>
      InitialPairingResolutionResultSchema.parse({
        resultVersion: "agng-initial-pairing-resolution-v1",
        outcome: "terminal_unconsumed",
        ...identity,
        cancellationReceipt: {
          receiptVersion: "agng-initial-pairing-cancellation-v1",
          outcome: "terminal_unconsumed",
          reason: "cancelled_before_consumption",
          ...identity,
          cancelledAt: "2026-07-19T12:00:00.000Z",
          privateKey: "forbidden",
        },
      }),
    ).toThrow();
    expect(() =>
      InitialPairingResolutionResultSchema.parse({
        resultVersion: "agng-initial-pairing-resolution-v1",
        outcome: "terminal_unconsumed",
        ...identity,
        cancellationReceipt: {
          receiptVersion: "agng-initial-pairing-cancellation-v1",
          outcome: "terminal_unconsumed",
          reason: "cancelled_before_consumption",
          ...identity,
          deviceId: "15000000-0000-4000-8000-000000000001",
          cancelledAt: "2026-07-19T12:00:00.000Z",
        },
      }),
    ).toThrow("must match its result identity");
  });

  it("types the local-only terminal authority separately from a cloud cancellation", () => {
    expect(
      LocalInitialPairingNotExposedReceiptSchema.parse({
        receiptVersion: "agng-local-initial-pairing-not-exposed-v1",
        outcome: "terminal_unconsumed",
        authority: "local_process_not_exposed",
        enrollmentId,
        deviceId,
        keyVersion: 1,
        publicKeySha256,
        cancelledAt: "2026-07-19T12:00:00.000Z",
      }),
    ).toMatchObject({ authority: "local_process_not_exposed" });
  });
});
