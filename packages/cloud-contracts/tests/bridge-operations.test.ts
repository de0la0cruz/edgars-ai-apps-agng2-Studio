import { describe, expect, it } from "vitest";

import {
  BridgeOperationEnvelopeSchema,
  CLOUD_PROTOCOL_VERSION,
  bridgePathForEnvelope,
} from "../src/index.js";

const deviceId = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";
const operationId = "37958a5c-67a0-45d9-9156-465bf28a0990";
const jobId = "05d42dfb-b5ec-4ad6-8ab9-e2c4385aeca7";
const checksum = "b".repeat(64);

describe("bridge operation wire contract", () => {
  it("derives the exact allowlisted path from each strict envelope", () => {
    const heartbeat = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "heartbeat",
      deviceId,
      operationId,
      idempotencyKey: "heartbeat-contract-0001",
      buildIdentity: "agng-contract-build-0001",
      availability: "online",
      capacity: "available",
      queueSummary: { queued: 0, leased: 0, running: 0, deliveryPending: 0 },
      heartbeatAt: "2026-07-16T12:00:00.000Z",
    });
    expect(bridgePathForEnvelope(heartbeat)).toBe("/bridge/v1/heartbeat");

    const acceptance = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "acknowledge_local_acceptance",
      deviceId,
      operationId,
      idempotencyKey: "accept-contract-0001",
      jobId,
      leaseTokenSha256: checksum,
      expectedRowVersion: 4,
      acceptance: "accepted_local",
      acceptanceEvidenceSha256: checksum,
      localMappingKeySha256: checksum,
    });
    expect(bridgePathForEnvelope(acceptance)).toBe(`/bridge/v1/jobs/${jobId}/accept`);

    const providerAuthorization = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "authorize_provider_execution",
      deviceId,
      operationId,
      idempotencyKey: "provider-auth-contract-0001",
      jobId,
      leaseTokenSha256: checksum,
      expectedRowVersion: 7,
      claimEnvelopeSha256: checksum,
      frozenProfile: {
        profileId: operationId,
        profileVersion: 1,
        profileChecksum: checksum,
      },
      requestKind: "source_bounded_question",
      modelPolicyId: "fixed-policy-v1",
      modelPolicyChecksum: checksum,
      maximumInputTokens: 800,
      maximumOutputTokens: 200,
      maximumTotalTokens: 1000,
      maximumMicrousd: 1000,
      authorizationLifetimeSeconds: 60,
    });
    expect(bridgePathForEnvelope(providerAuthorization)).toBe(
      `/bridge/v1/jobs/${jobId}/provider-authorizations`,
    );

    const abort = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "abort_provider_execution_before_call",
      deviceId,
      operationId,
      idempotencyKey: "provider-abort-contract-0001",
      jobId,
      leaseTokenSha256: checksum,
      expectedRowVersion: 7,
      authorizedJobRowVersion: 7,
      providerAuthorizationId: operationId,
      providerAuthorizationSha256: checksum,
      providerRequestSha256: "c".repeat(64),
      abortReason: "aborted_before_provider_call",
      abortEvidenceSha256: "d".repeat(64),
    });
    expect(bridgePathForEnvelope(abort)).toBe(
      `/bridge/v1/jobs/${jobId}/provider-starts/${operationId}/abort`,
    );

    const uncertainty = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "report_provider_execution_uncertain",
      deviceId,
      operationId,
      idempotencyKey: "provider-uncertainty-contract-0001",
      jobId,
      leaseTokenSha256: checksum,
      expectedRowVersion: 9,
      authorizedJobRowVersion: 7,
      providerAuthorizationId: operationId,
      providerAuthorizationSha256: checksum,
      providerRequestSha256: "c".repeat(64),
      uncertaintyReason: "provider_usage_missing",
      uncertaintyEvidenceSha256: "d".repeat(64),
    });
    expect(bridgePathForEnvelope(uncertainty)).toBe(`/bridge/v1/jobs/${jobId}/provider-incidents`);
    expect(
      BridgeOperationEnvelopeSchema.safeParse({ ...uncertainty, inputTokens: 1 }).success,
    ).toBe(false);

    const snapshot = BridgeOperationEnvelopeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      operation: "fetch_control_snapshot",
      deviceId,
      operationId,
      idempotencyKey: "control-snapshot-contract-0001",
      limit: 25,
    });
    expect(bridgePathForEnvelope(snapshot)).toBe("/bridge/v1/control/snapshot");
  });

  it("rejects missing target identifiers and operation-specific field confusion", () => {
    expect(
      BridgeOperationEnvelopeSchema.safeParse({
        protocolVersion: CLOUD_PROTOCOL_VERSION,
        operation: "acknowledge_local_acceptance",
        deviceId,
        operationId,
        idempotencyKey: "accept-contract-0002",
        leaseTokenSha256: checksum,
        expectedRowVersion: 4,
        acceptance: "accepted_local",
      }).success,
    ).toBe(false);

    expect(
      BridgeOperationEnvelopeSchema.safeParse({
        protocolVersion: CLOUD_PROTOCOL_VERSION,
        operation: "claim_job",
        deviceId,
        operationId,
        idempotencyKey: "claim-contract-0001",
        leaseSeconds: 180,
        jobId,
      }).success,
    ).toBe(false);
  });
});
