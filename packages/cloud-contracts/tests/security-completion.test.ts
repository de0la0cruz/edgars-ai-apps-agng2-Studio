import { createHash, randomBytes } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  BridgeCanonicalRequestSchema,
  CLOUD_PROTOCOL_VERSION,
  ControlSnapshotBodySchema,
  ControlSnapshotProjectionSchema,
  controlSnapshotChecksum,
  DeletionMaintenanceClaimSchema,
  OrdinaryStorageCleanupClaimSchema,
  OrdinaryStorageCleanupResultSchema,
  OwnerMemberExportClaimSchema,
  OwnerMemberExportFinalizeResultSchema,
  OwnerMemberExportRetrievalSchema,
  OwnerControlCommandSchema,
  LeaseRenewalResultSchema,
  MAX_RESULT_BYTES,
  MAX_SAFE_RESULT_PROJECTION_JSON_BYTES,
  PairingChallengeSchema,
  PairingProofSchema,
  ProviderAuthorizationReleaseResolutionSchema,
  ProviderExecutionAbortSchema,
  ProviderExecutionAuthorizationSchema,
  ProviderExecutionSettlementSchema,
  ProviderExecutionUncertaintySchema,
  ProviderExecutionStartResolutionSchema,
  ProviderModelPolicySchema,
  SafeResultProjectionSchema,
  canonicalPairingProofPayload,
  canonicalizeJson,
  jobWorkKindForRequest,
  requestKindForJobWorkKind,
  providerModelPolicyChecksum,
  providerUsageMicrousd,
  ownerActionResultChecksum,
  sha256Hex,
} from "../src/index.js";

const deviceId = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";
const enrollmentId = "37958a5c-67a0-45d9-9156-465bf28a0990";
const challengeId = "05d42dfb-b5ec-4ad6-8ab9-e2c4385aeca7";
const sha = "b".repeat(64);

describe("completed signed and pairing contracts", () => {
  it("requires an explicit key version and at least 128 canonical nonce bits", () => {
    const base = {
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      keyVersion: 1,
      method: "POST",
      canonicalPath: "/bridge/v1/heartbeat",
      canonicalQuery: [],
      bodySha256: sha,
      timestamp: "2026-07-16T16:00:00.000Z",
      nonce: randomBytes(16).toString("base64url"),
      deviceId,
    };
    expect(BridgeCanonicalRequestSchema.safeParse(base).success).toBe(true);
    expect(BridgeCanonicalRequestSchema.safeParse({ ...base, keyVersion: undefined }).success).toBe(
      false,
    );
    expect(
      BridgeCanonicalRequestSchema.safeParse({
        ...base,
        nonce: randomBytes(15).toString("base64url"),
      }).success,
    ).toBe(false);
  });

  it("binds a proof to the exact challenge, device, key version, and fingerprint", () => {
    const publicKeyBytes = randomBytes(32);
    const publicKey = publicKeyBytes.toString("base64url");
    const publicKeySha256 = createHash("sha256").update(publicKeyBytes).digest("hex");
    const challengeBytes = randomBytes(32);
    const challenge = PairingChallengeSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      enrollmentId,
      challengeId,
      deviceId,
      keyVersion: 1,
      challenge: challengeBytes.toString("base64url"),
      challengeSha256: createHash("sha256").update(challengeBytes).digest("hex"),
      issuedAt: "2026-07-16T16:00:00.000Z",
      expiresAt: "2026-07-16T16:05:00.000Z",
    });
    const proof = PairingProofSchema.parse({
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      enrollmentId,
      challengeId,
      deviceId,
      keyVersion: 1,
      publicKey,
      publicKeySha256,
      oneTimeCode: randomBytes(24).toString("base64url"),
      proofTimestamp: "2026-07-16T16:01:00.000Z",
      signature: randomBytes(64).toString("base64url"),
    });
    expect(
      new TextDecoder().decode(
        canonicalPairingProofPayload({
          challenge,
          proof: {
            protocolVersion: proof.protocolVersion,
            enrollmentId: proof.enrollmentId,
            challengeId: proof.challengeId,
            deviceId: proof.deviceId,
            keyVersion: proof.keyVersion,
            publicKey: proof.publicKey,
            publicKeySha256: proof.publicKeySha256,
            proofTimestamp: proof.proofTimestamp,
          },
        }),
      ),
    ).toContain(challenge.challengeSha256);
  });
});

describe("dedicated owner-export contracts", () => {
  const exportId = "469454f8-713a-4555-b583-fbe38a18f3cf";
  const commandId = "0b130871-674d-4e6e-af6e-9251cb0bf1f8";
  const document = {
    exportVersion: "agng-member-export-v1" as const,
    exportId,
    internalMemberId: operationMemberId,
    generatedAt: "2026-07-16T16:00:00.000Z",
    profile: {
      displayName: "Member",
      locale: "en-US",
      timezone: "UTC",
      accessibilityPreferences: {},
    },
    settings: {
      conversationProjectionEnabled: false,
      memoryEnabled: false,
      defaultRetentionDays: 30,
      preferences: {},
    },
    policyAcceptance: {
      privacyVersionAccepted: "privacy-v1",
      termsVersionAccepted: "terms-v1",
      acceptedAt: "2026-07-16T15:00:00.000Z",
    },
    uploads: [],
    jobs: [],
    artifacts: [],
    namedMemory: [],
    deletionState: [],
    safeAuditHistory: [],
    localItemsDisclosure:
      "Canonical local-only request, source, and result bodies are unavailable while the owner station is offline." as const,
  };
  const canonicalDocument = canonicalizeJson(document);
  const documentSha256 = sha256Hex(canonicalDocument);
  const claim = {
    claimVersion: "agng-owner-member-export-claim-v1" as const,
    claimId: enrollmentId,
    commandId,
    exportId,
    internalMemberId: operationMemberId,
    opaqueObjectKey: `owner-exports/${sha}/${exportId}.json`,
    mediaType: "application/json" as const,
    canonicalDocument,
    documentSha256,
    documentBytes: Buffer.byteLength(canonicalDocument, "utf8"),
    recordCount: 4,
    expectedActionRowVersion: 1,
    expectedMemberRowVersion: 2,
    attempt: 1,
    claimToken: "opaque-owner-export-claim-token-0001",
    expiresAt: "2026-07-16T16:02:00.000Z",
  };

  it("binds canonical claim and retrieval bytes while rejecting whitespace and count drift", () => {
    expect(OwnerMemberExportClaimSchema.safeParse(claim).success).toBe(true);
    expect(
      OwnerMemberExportClaimSchema.safeParse({
        ...claim,
        canonicalDocument: `${canonicalDocument}\n`,
        documentBytes: Buffer.byteLength(`${canonicalDocument}\n`, "utf8"),
        documentSha256: sha256Hex(`${canonicalDocument}\n`),
      }).success,
    ).toBe(false);
    expect(OwnerMemberExportClaimSchema.safeParse({ ...claim, recordCount: 5 }).success).toBe(
      false,
    );
    expect(
      OwnerMemberExportRetrievalSchema.safeParse({
        resultVersion: "agng-owner-member-export-retrieval-v1",
        commandId,
        exportId,
        internalMemberId: operationMemberId,
        state: "finalized",
        canonicalDocument,
        documentSha256,
        documentBytes: claim.documentBytes,
        recordCount: 4,
        rowVersion: 3,
        finalizedAt: "2026-07-16T16:01:00.000Z",
        retentionExpiresAt: "2026-07-23T16:01:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("requires a finalized, checksum-valid receipt bound to the exact observed export", () => {
    const receiptBody = {
      resultVersion: "agng-owner-action-result-v1" as const,
      commandId,
      completedAt: "2026-07-16T16:01:00.000Z",
      actionKind: "export_member_data" as const,
      memberId: operationMemberId,
      exportId,
      state: "finalized" as const,
      opaqueObjectKey: claim.opaqueObjectKey,
      mediaType: "application/json" as const,
      documentSha256,
      documentBytes: claim.documentBytes,
      recordCount: 4,
      writeNotAfter: claim.expiresAt,
      rowVersion: 3,
    };
    const ownerActionResult = {
      ...receiptBody,
      resultSha256: ownerActionResultChecksum(receiptBody),
    };
    const result = {
      resultVersion: "agng-owner-member-export-finalize-v1" as const,
      commandId,
      exportId,
      internalMemberId: operationMemberId,
      outcome: "finalized" as const,
      state: "finalized" as const,
      opaqueObjectKey: claim.opaqueObjectKey,
      mediaType: "application/json" as const,
      documentSha256,
      documentBytes: claim.documentBytes,
      recordCount: 4,
      actionRowVersion: 2,
      preparationRowVersion: 3,
      ownerActionResult,
      completedAt: receiptBody.completedAt,
    };
    expect(OwnerMemberExportFinalizeResultSchema.safeParse(result).success).toBe(true);
    expect(
      OwnerMemberExportFinalizeResultSchema.safeParse({
        ...result,
        ownerActionResult: { ...ownerActionResult, resultSha256: sha },
      }).success,
    ).toBe(false);
    expect(
      OwnerMemberExportFinalizeResultSchema.safeParse({
        ...result,
        ownerActionResult: { ...ownerActionResult, state: "prepared" },
      }).success,
    ).toBe(false);
    expect(
      OwnerMemberExportFinalizeResultSchema.safeParse({
        ...result,
        documentBytes: result.documentBytes + 1,
      }).success,
    ).toBe(false);
  });
});

describe("provider, control, and maintenance boundaries", () => {
  const policyCore = {
    policyVersion: "agng-model-policy-v1" as const,
    id: "fixed-test-policy-v1",
    model: "provider-model-snapshot-v1",
    inputMicrousdPerMillionTokens: 1_250_000,
    outputMicrousdPerMillionTokens: 5_000_000,
  };

  it("binds provider pricing to one canonical policy checksum and exact usage cost", () => {
    const checksum = providerModelPolicyChecksum(policyCore);
    expect(ProviderModelPolicySchema.safeParse({ ...policyCore, checksum }).success).toBe(true);
    expect(
      ProviderModelPolicySchema.safeParse({
        ...policyCore,
        outputMicrousdPerMillionTokens: 5_000_001,
        checksum,
      }).success,
    ).toBe(false);
    expect(providerUsageMicrousd(policyCore, 100, 50)).toBe(375);
  });

  it("requires the dedicated account-deletion saga instead of a generic status mutation", () => {
    const command = {
      commandVersion: "agng-owner-command-v1",
      commandKind: "set_member_status",
      commandId: enrollmentId,
      memberId: operationMemberId,
      expectedRowVersion: 4,
      targetStatus: "deletion_pending",
      reasonCode: "owner_requested",
      idempotencyKey: "member-status-delete-0001",
      commandSha256: sha,
      actorEvidenceSha256: "c".repeat(64),
      expectedBeforeSha256: "d".repeat(64),
      intendedAfterSha256: "e".repeat(64),
      issuedAt: "2026-07-16T16:00:00.000Z",
    };
    expect(OwnerControlCommandSchema.safeParse(command).success).toBe(false);
    expect(
      OwnerControlCommandSchema.safeParse({ ...command, targetStatus: "suspended" }).success,
    ).toBe(true);
  });

  it("echoes the exact lease and row version in a key-free one-job provider descriptor", () => {
    const modelPolicyChecksum = providerModelPolicyChecksum(policyCore);
    const authorization = {
      authorizationVersion: "agng-provider-execution-authorization-v1",
      authorizationId: enrollmentId,
      deviceId,
      jobId: challengeId,
      internalMemberId: operationMemberId,
      leaseTokenSha256: sha,
      authorizedJobRowVersion: 8,
      claimEnvelopeSha256: "c".repeat(64),
      frozenProfile: {
        profileId: operationMemberId,
        profileVersion: 1,
        profileChecksum: sha,
      },
      requestKind: "source_bounded_question",
      modelPolicy: { ...policyCore, checksum: modelPolicyChecksum },
      maximumInputTokens: 800,
      maximumOutputTokens: 200,
      maximumTotalTokens: 1000,
      maximumMicrousd: 1500,
      authorizationSha256: "d".repeat(64),
      expiresAt: "2026-07-16T16:01:00.000Z",
    };
    expect(ProviderExecutionAuthorizationSchema.safeParse(authorization).success).toBe(true);
    expect(
      ProviderExecutionAuthorizationSchema.safeParse({ ...authorization, providerApiKey: "secret" })
        .success,
    ).toBe(false);
  });

  it("requires settlement to carry the authoritative cloud job state", () => {
    const settlement = {
      settlementVersion: "agng-provider-execution-settlement-v1",
      authorizationId: enrollmentId,
      jobId: challengeId,
      authorizationSha256: sha,
      authorizedJobRowVersion: 7,
      settlementJobRowVersion: 8,
      authoritativeJobState: "cancel_requested",
      outcome: "settled",
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      actualMicrousd: 375,
      providerResultSha256: "c".repeat(64),
      settledAt: "2026-07-16T16:00:00.000Z",
    };
    expect(ProviderExecutionSettlementSchema.safeParse(settlement).success).toBe(true);
    expect(
      ProviderExecutionSettlementSchema.safeParse({
        ...settlement,
        authoritativeJobState: undefined,
      }).success,
    ).toBe(false);
  });

  it("distinguishes persisted starts, unused expiry, exact release proof, and pre-call aborts", () => {
    const base = {
      authorizationId: enrollmentId,
      jobId: challengeId,
      providerRequestSha256: sha,
    };
    expect(
      ProviderExecutionStartResolutionSchema.safeParse({
        startVersion: "agng-provider-execution-start-v1",
        ...base,
        outcome: "started",
        startedAt: "2026-07-16T16:00:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      ProviderExecutionStartResolutionSchema.safeParse({
        startVersion: "agng-provider-execution-start-resolution-v1",
        ...base,
        outcome: "expired_unused",
        resolvedAt: "2026-07-16T16:02:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      ProviderAuthorizationReleaseResolutionSchema.safeParse({
        releaseVersion: "agng-provider-authorization-release-v1",
        authorizationId: enrollmentId,
        jobId: challengeId,
        outcome: "already_released_unused",
        releaseReason: "expired_unused",
        releaseEvidenceSha256: sha,
        releasedAt: "2026-07-16T16:02:00.000Z",
      }).success,
    ).toBe(true);
    expect(
      ProviderExecutionAbortSchema.safeParse({
        abortVersion: "agng-provider-execution-abort-v1",
        authorizationId: enrollmentId,
        jobId: challengeId,
        outcome: "aborted",
        abortReason: "aborted_before_provider_call",
        abortEvidenceSha256: sha,
        abortedAt: "2026-07-16T16:01:00.000Z",
      }).success,
    ).toBe(true);
  });

  it("keeps provider uncertainty usage-free and makes owner resolution exact or explicitly conservative", () => {
    const uncertainty = {
      uncertaintyVersion: "agng-provider-execution-uncertainty-v1",
      authorizationId: enrollmentId,
      jobId: challengeId,
      incidentId: operationMemberId,
      jobRowVersion: 9,
      outcome: "recorded",
      uncertaintyReason: "provider_usage_missing",
      uncertaintyEvidenceSha256: sha,
      providerSpendPaused: true,
      recordedAt: "2026-07-16T16:02:00.000Z",
    };
    expect(ProviderExecutionUncertaintySchema.safeParse(uncertainty).success).toBe(true);
    expect(
      ProviderExecutionUncertaintySchema.safeParse({ ...uncertainty, inputTokens: 1 }).success,
    ).toBe(false);

    const command = {
      commandVersion: "agng-owner-command-v1",
      commandKind: "resolve_provider_uncertainty",
      commandId: operationMemberId,
      providerAuthorizationId: enrollmentId,
      jobId: challengeId,
      expectedRowVersion: 9,
      resolutionBasis: "exact_provider_dashboard",
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
      accountedMicrousd: 375,
      resolutionEvidenceSha256: "a".repeat(64),
      reasonCode: "owner_reconciled_provider_incident",
      idempotencyKey: "provider-uncertainty-resolution-0001",
      commandSha256: sha,
      actorEvidenceSha256: "c".repeat(64),
      expectedBeforeSha256: "d".repeat(64),
      intendedAfterSha256: "e".repeat(64),
      issuedAt: "2026-07-16T16:03:00.000Z",
    };
    expect(OwnerControlCommandSchema.safeParse(command).success).toBe(true);
    expect(OwnerControlCommandSchema.safeParse({ ...command, totalTokens: 149 }).success).toBe(
      false,
    );
    expect(
      OwnerControlCommandSchema.safeParse({
        ...command,
        resolutionBasis: "conservative_maximum",
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        accountedMicrousd: null,
      }).success,
    ).toBe(true);
    expect(
      OwnerControlCommandSchema.safeParse({
        ...command,
        resolutionBasis: "conservative_maximum",
      }).success,
    ).toBe(false);
  });

  it("keeps control snapshots pseudonymous and maintenance claims target-exact", () => {
    const snapshotBody = ControlSnapshotBodySchema.parse({
      snapshotVersion: "agng-control-snapshot-v1",
      generatedAt: "2026-07-16T16:00:00.000Z",
      nextCursor: "0",
      globalControls: {
        rowVersion: 1,
        intakeState: "paused",
        providerSpendPaused: true,
        safetyState: "healthy",
        usageAllocationUnits: 1,
        usageConsumedUnits: 0,
        updatedAt: "2026-07-16T16:00:00.000Z",
      },
      quotaProfiles: [],
      members: [
        {
          id: operationMemberId,
          rowVersion: 1,
          updatedAt: "2026-07-16T16:00:00.000Z",
          status: "pending_owner_approval",
        },
      ],
      uploads: [],
      jobs: [],
      devices: [],
      processingProfiles: [],
      sourceReleases: [],
      deletions: [],
      outbox: [],
      tombstones: [],
    });
    const snapshot = { ...snapshotBody, snapshotChecksum: controlSnapshotChecksum(snapshotBody) };
    expect(ControlSnapshotProjectionSchema.safeParse(snapshot).success).toBe(true);
    expect(
      ControlSnapshotProjectionSchema.safeParse({ ...snapshot, snapshotChecksum: sha }).success,
    ).toBe(false);
    expect(
      ControlSnapshotProjectionSchema.safeParse({
        ...snapshot,
        members: [{ ...snapshot.members[0], email: "member@example.invalid" }],
      }).success,
    ).toBe(false);
    const deletionClaim = {
      claimVersion: "agng-deletion-maintenance-claim-v1",
      claimId: enrollmentId,
      deletionId: challengeId,
      internalMemberId: operationMemberId,
      phase: "ingress_storage",
      opaqueObjectKey: `${operationMemberId}/opaque/input`,
      expectedRowVersion: 4,
      attempt: 1,
      claimToken: "opaque-maintenance-token-0001",
      expiresAt: "2026-07-16T16:02:00.000Z",
    };
    expect(DeletionMaintenanceClaimSchema.safeParse(deletionClaim).success).toBe(true);
    expect(
      DeletionMaintenanceClaimSchema.safeParse({
        ...deletionClaim,
        expectedRowVersion: 0,
      }).success,
    ).toBe(false);

    const ordinaryClaim = {
      claimVersion: "agng-ordinary-storage-cleanup-claim-v1",
      claimId: enrollmentId,
      cleanupId: challengeId,
      internalMemberId: operationMemberId,
      resourceId: deviceId,
      storageBucket: "ingress",
      objectType: "member_upload",
      reason: "import_completed",
      pass: "prompt_delete",
      opaqueObjectKey: `${operationMemberId}/opaque/input`,
      writeBarrierNotBefore: "2026-07-16T16:00:00.000Z",
      expectedResourceRowVersion: 3,
      expectedCleanupRowVersion: 2,
      attempt: 1,
      claimToken: "a".repeat(64),
      expiresAt: "2026-07-16T16:02:00.000Z",
    };
    expect(OrdinaryStorageCleanupClaimSchema.safeParse(ordinaryClaim).success).toBe(true);
    expect(
      OrdinaryStorageCleanupClaimSchema.safeParse({
        ...ordinaryClaim,
        expectedCleanupRowVersion: 0,
      }).success,
    ).toBe(false);
    expect(
      OrdinaryStorageCleanupClaimSchema.safeParse({
        ...ordinaryClaim,
        storageBucket: "egress",
        objectType: "result_artifact",
        pass: "prompt_delete",
      }).success,
    ).toBe(false);
    expect(
      OrdinaryStorageCleanupResultSchema.safeParse({
        resultVersion: "agng-ordinary-storage-cleanup-result-v1",
        claimId: enrollmentId,
        cleanupId: challengeId,
        resourceId: deviceId,
        storageBucket: "ingress",
        objectType: "member_upload",
        outcome: "failed_terminal",
        safeCode: "storage_cleanup_retry_limit",
        rowVersion: 8,
      }).success,
    ).toBe(true);
  });

  it("returns authoritative lease renewal state", () => {
    expect(
      LeaseRenewalResultSchema.safeParse({
        resultVersion: "agng-lease-renewal-result-v1",
        deviceId,
        jobId: challengeId,
        leaseTokenSha256: sha,
        rowVersion: 9,
        expiresAt: "2026-07-16T16:05:00.000Z",
      }).success,
    ).toBe(true);
  });
});

const operationMemberId = "41dbb711-9d97-47b1-b848-457cb6ec2245";

describe("non-circular work kinds and safe projections", () => {
  it("maps each browser request to exactly one durable work kind", () => {
    expect(jobWorkKindForRequest({ requestKind: "source_bounded_question" })).toBe("chat");
    expect(
      jobWorkKindForRequest({ requestKind: "artifact_generation", artifactType: "synthesis" }),
    ).toBe("synthesis");
    expect(requestKindForJobWorkKind("chat")).toEqual({
      requestKind: "source_bounded_question",
    });
    expect(requestKindForJobWorkKind("synthesis")).toEqual({
      requestKind: "artifact_generation",
      artifactType: "synthesis",
    });
  });

  it("rejects unknown or local-authority fields in a bounded result", () => {
    const projection = {
      projectionVersion: "agng-result-v1",
      deliveryId: enrollmentId,
      jobId: challengeId,
      resultKind: "source_bounded_answer",
      displayName: "Grounded answer",
      renderedText: "A bounded answer.",
      resultSha256: sha,
      resultBytes: 17,
      citations: [],
      provenance: {
        processingProfileId: deviceId,
        processingProfileVersion: 1,
        processingProfileChecksum: sha,
        sourceCount: 1,
      },
      completedAt: "2026-07-16T16:05:00.000Z",
    };
    expect(SafeResultProjectionSchema.safeParse(projection).success).toBe(true);
    expect(
      SafeResultProjectionSchema.safeParse({ ...projection, localPath: "/private/result.md" })
        .success,
    ).toBe(false);
  });

  it("admits the worst-case escaped 2 MiB projection below the 5 MiB delivery ceiling", () => {
    const renderedText = "\\".repeat(MAX_RESULT_BYTES);
    const citations = Array.from({ length: 64 }, (_, index) => ({
      citationId: `citation-${String(index).padStart(2, "0")}-${"c".repeat(72)}`,
      sourceKind: "member_upload" as const,
      sourceLabel: "s".repeat(240),
      excerpt: "e".repeat(2_000),
      locatorLabel: "l".repeat(160),
      evidenceSha256: sha,
    }));
    const candidate = {
      projectionVersion: "agng-result-v1",
      deliveryId: enrollmentId,
      jobId: challengeId,
      resultKind: "source_bounded_answer",
      displayName: "Grounded answer",
      renderedText,
      resultSha256: sha,
      resultBytes: MAX_RESULT_BYTES,
      citations,
      provenance: {
        processingProfileId: deviceId,
        processingProfileVersion: 1,
        processingProfileChecksum: sha,
        sourceCount: 20,
      },
      completedAt: "2026-07-16T16:05:00.000Z",
    };
    const projection = SafeResultProjectionSchema.parse(candidate);
    const projectionBytes = new TextEncoder().encode(JSON.stringify(projection)).byteLength;
    expect(projectionBytes).toBeLessThanOrEqual(MAX_SAFE_RESULT_PROJECTION_JSON_BYTES);
    expect(
      new TextEncoder().encode(
        JSON.stringify({
          operation: "deliver_result",
          safeProjection: projection,
          resultBytes: MAX_RESULT_BYTES,
          signatureMetadata: "x".repeat(4_096),
        }),
      ).byteLength,
    ).toBeLessThan(5 * 1024 * 1024);
    expect(
      SafeResultProjectionSchema.safeParse({ ...candidate, resultBytes: MAX_RESULT_BYTES + 1 })
        .success,
    ).toBe(false);
  });
});
