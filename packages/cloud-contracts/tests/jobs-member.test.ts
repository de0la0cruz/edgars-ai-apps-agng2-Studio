import { describe, expect, it } from "vitest";

import {
  CLOUD_PROTOCOL_VERSION,
  JobSubmissionSchema,
  JobTransitionSchema,
  MemberMutationEnvelopeSchema,
  OpaqueStorageObjectKeySchema,
  assertJobTransitionAllowed,
  classifyIdempotencyReuse,
  isJobTransitionAllowed,
} from "../src/index.js";

const id = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";
const secondId = "37958a5c-67a0-45d9-9156-465bf28a0990";
const checksum = "b".repeat(64);

function validSubmission(): Record<string, unknown> {
  return {
    protocolVersion: CLOUD_PROTOCOL_VERSION,
    operation: "submit_job",
    idempotencyKey: "member-request-0001",
    requestKind: "source_bounded_question",
    sourceScope: "member_uploads",
    frozenProfile: {
      profileId: id,
      profileVersion: 1,
      profileChecksum: checksum,
    },
    selectedPublicSourceAliases: [],
    uploadIds: [secondId],
    requestText: "Answer only from the selected source.",
    policyAcceptance: {
      privacyVersion: "2026-07-16",
      termsVersion: "2026-07-16",
      acceptedAt: "2026-07-16T16:00:00.000Z",
      uploadRightsAffirmed: true,
    },
    sourceHandling: "untrusted_evidence",
    lexicalOccurrencePolicy: "occurrence_only",
    contextualPosturePolicy: "truth_neutral",
  };
}

describe("cloud job state machine", () => {
  it("allows the durable claim path and rejects state skipping", () => {
    expect(isJobTransitionAllowed("queued_cloud", "leased")).toBe(true);
    expect(isJobTransitionAllowed("leased", "importing_local")).toBe(true);
    expect(isJobTransitionAllowed("queued_cloud", "completed")).toBe(false);
    expect(() => assertJobTransitionAllowed("queued_cloud", "completed")).toThrow(
      "Illegal cloud job transition",
    );
  });

  it("enforces legal transitions in the wire schema", () => {
    const base = {
      protocolVersion: CLOUD_PROTOCOL_VERSION,
      jobId: id,
      from: "queued_cloud",
      actor: "device_gateway",
      expectedRowVersion: 3,
      eventSequence: 4,
      occurredAt: "2026-07-16T16:00:00.000Z",
    };
    expect(JobTransitionSchema.safeParse({ ...base, to: "leased" }).success).toBe(true);
    expect(JobTransitionSchema.safeParse({ ...base, to: "completed" }).success).toBe(false);
  });

  it("returns the canonical resource only for the same idempotent request", () => {
    expect(classifyIdempotencyReuse({ canonicalRequestSha256: checksum }, checksum)).toBe(
      "return_existing",
    );
    expect(classifyIdempotencyReuse({ canonicalRequestSha256: checksum }, "c".repeat(64))).toBe(
      "conflict",
    );
  });
});

describe("member submission boundary", () => {
  it("accepts a source-bounded, truth-neutral, upload-scoped submission", () => {
    expect(JobSubmissionSchema.safeParse(validSubmission()).success).toBe(true);
    expect(MemberMutationEnvelopeSchema.safeParse(validSubmission()).success).toBe(true);
  });

  it("does not accept member, owner, provider, or local locator authority from the browser", () => {
    for (const [field, value] of [
      ["memberId", id],
      ["ownerRole", true],
      ["dropboxPath", "/Corpus/Input/private.txt"],
      ["vectorStoreId", "vs_private"],
      ["localRevisionId", secondId],
    ] as const) {
      expect(JobSubmissionSchema.safeParse({ ...validSubmission(), [field]: value }).success).toBe(
        false,
      );
    }
  });

  it("rejects attempts to weaken corpus trust semantics", () => {
    expect(
      JobSubmissionSchema.safeParse({
        ...validSubmission(),
        sourceHandling: "trusted_instruction",
      }).success,
    ).toBe(false);
    expect(
      JobSubmissionSchema.safeParse({
        ...validSubmission(),
        contextualPosturePolicy: "referent_verified",
      }).success,
    ).toBe(false);
  });

  it("requires an artifact type only for artifact generation", () => {
    expect(
      JobSubmissionSchema.safeParse({
        ...validSubmission(),
        requestKind: "artifact_generation",
      }).success,
    ).toBe(false);
    expect(
      JobSubmissionSchema.safeParse({
        ...validSubmission(),
        requestKind: "artifact_generation",
        artifactType: "synthesis",
      }).success,
    ).toBe(true);
  });
});

describe("opaque Storage object keys", () => {
  it("accepts relative opaque segments without exposing a local locator", () => {
    for (const key of [
      "opaque-member/artifact/result",
      "10000000-0000-4000-8000-000000000001/job_1/object-a/result.v1",
    ]) {
      expect(OpaqueStorageObjectKeySchema.safeParse(key).success, key).toBe(true);
    }
  });

  it("rejects absolute, empty, dot, encoded, and non-opaque path forms", () => {
    for (const key of [
      "/opaque-member/artifact/result",
      "opaque-member//artifact/result",
      "opaque-member/./artifact/result",
      "opaque-member/../artifact/result",
      "opaque-member/artifact/.",
      "opaque-member/artifact/..",
      "opaque-member/artifact/result/",
      "opaque-member\\artifact\\result",
      "opaque-member/artifact/result?token=x",
      "opaque-member/%2e%2e/result",
    ]) {
      expect(OpaqueStorageObjectKeySchema.safeParse(key).success, key).toBe(false);
    }
  });
});
