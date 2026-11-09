import { describe, expect, it } from "vitest";

import {
  CLOUD_PROTOCOL_VERSION,
  DeletionStatusProjectionSchema,
  INITIAL_CLOSED_BETA_QUOTA_LIMITS,
  MemberUploadProjectionSchema,
  QuotaDefinitionSchema,
  StationStatusProjectionSchema,
  evaluateCloudWatermark,
  isDeletionTransitionAllowed,
} from "../src/index.js";

const id = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";

describe("economic fail-closed contracts", () => {
  it("starts every cloud member with zero provider allowance", () => {
    expect(INITIAL_CLOSED_BETA_QUOTA_LIMITS).toMatchObject({
      maxProviderJobsPerMemberPerDay: 3,
      maxGlobalConcurrentProviderJobs: 1,
      monthlyProviderAllowanceCents: 0,
      dailyProviderTokenAllowance: 0,
    });
  });

  it("pauses intake at the declared 90 percent watermark", () => {
    expect(evaluateCloudWatermark({ used: 49, allocation: 100 })).toBe("healthy");
    expect(evaluateCloudWatermark({ used: 50, allocation: 100 })).toBe("informational");
    expect(evaluateCloudWatermark({ used: 75, allocation: 100 })).toBe("warning");
    expect(evaluateCloudWatermark({ used: 90, allocation: 100 })).toBe("intake_paused");
    expect(evaluateCloudWatermark({ used: 100, allocation: 100 })).toBe("exhausted");
  });

  it("never publishes quotas above the hard ingress and egress provider boundaries", () => {
    const definition = {
      quotaProfileId: id,
      code: "bounded_provider_quota",
      version: 1,
      definitionChecksum: "a".repeat(64),
      targetState: "draft",
      maxFileBytes: 10 * 1024 * 1024,
      maxFilesPerJob: 5,
      maxPendingIngressBytes: 25 * 1024 * 1024,
      maxRetainedSources: 5,
      maxActiveJobs: 1,
      maxQueuedOrRunningJobs: 2,
      maxProviderJobsPerDay: 0,
      maxResultBytes: 2 * 1024 * 1024,
      providerTokenLimit: 0,
      providerBudgetMicrousd: 0,
    } as const;
    expect(QuotaDefinitionSchema.safeParse(definition).success).toBe(true);
    expect(
      QuotaDefinitionSchema.safeParse({
        ...definition,
        maxFileBytes: 10 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
    expect(
      QuotaDefinitionSchema.safeParse({
        ...definition,
        maxResultBytes: 2 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
  });

  it("rejects upload projections above the 10 MiB ingress boundary", () => {
    const projection = {
      projectionVersion: "agng-upload-v1",
      uploadId: id,
      displayName: "bounded.txt",
      declaredMediaType: "text/plain",
      declaredBytes: 10 * 1024 * 1024,
      actualBytes: 10 * 1024 * 1024,
      expectedSha256: "b".repeat(64),
      actualSha256: "b".repeat(64),
      state: "ready",
      expiresAt: "2026-07-17T16:00:00.000Z",
      rowVersion: 2,
      createdAt: "2026-07-16T16:00:00.000Z",
      updatedAt: "2026-07-16T16:01:00.000Z",
    } as const;
    expect(MemberUploadProjectionSchema.safeParse(projection).success).toBe(true);
    expect(
      MemberUploadProjectionSchema.safeParse({
        ...projection,
        declaredBytes: 10 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
    expect(
      MemberUploadProjectionSchema.safeParse({
        ...projection,
        actualBytes: 10 * 1024 * 1024 + 1,
      }).success,
    ).toBe(false);
  });
});

describe("distributed deletion contracts", () => {
  it("does not permit overall completion while local deletion is pending", () => {
    const projection = {
      projectionVersion: "agng-deletion-v1",
      deletionId: id,
      state: "pending_local",
      access: "complete",
      cloudMetadata: "complete",
      cloudStorage: "complete",
      identityAccount: "complete",
      localData: "pending",
      overallComplete: true,
      safeStatusCode: "pending_local",
      requestedAt: "2026-07-16T16:00:00.000Z",
      updatedAt: "2026-07-16T16:01:00.000Z",
    };
    expect(DeletionStatusProjectionSchema.safeParse(projection).success).toBe(false);
    expect(
      DeletionStatusProjectionSchema.safeParse({ ...projection, overallComplete: false }).success,
    ).toBe(true);
  });

  it("makes completion terminal while retry recovery remains explicit", () => {
    expect(isDeletionTransitionAllowed("local_reconciling", "completed")).toBe(true);
    expect(isDeletionTransitionAllowed("completed", "pending_local")).toBe(false);
    expect(isDeletionTransitionAllowed("failed_retryable", "pending_local")).toBe(true);
  });
});

describe("safe station projection", () => {
  it("requires the honest offline processing message and rejects extra local details", () => {
    const projection = {
      projectionVersion: "agng-station-status-v1",
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      availability: "offline",
      publicMessage: "Owner station offline · processing will resume when available",
      buildIdentity: "build-identity-0001",
      queueSummary: { queued: 1, leased: 0, running: 0, deliveryPending: 0 },
      capacity: "paused",
      updatedAt: "2026-07-16T16:00:00.000Z",
    };
    expect(StationStatusProjectionSchema.safeParse(projection).success).toBe(true);
    expect(
      StationStatusProjectionSchema.safeParse({
        ...projection,
        localHostname: "owner-mac.local",
      }).success,
    ).toBe(false);
  });
});
