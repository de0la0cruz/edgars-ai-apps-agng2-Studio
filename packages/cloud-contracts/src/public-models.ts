import { z } from "zod";

import {
  IsoDateTimeSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  SafeCodeSchema,
  SafeDisplayTextSchema,
  SafePublicErrorSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { ProtocolVersionSchema, SupportedProtocolVersionSchema } from "./protocol.js";
import {
  ArtifactTypeSchema,
  ResultArtifactTypeSchema,
  JobStateSchema,
  OpaqueStorageObjectKeySchema,
  SourceScopeSchema,
} from "./jobs.js";
import { ProviderModelPolicyProjectionSchema } from "./provider-core.js";

export const STATION_STATUS_PROJECTION_VERSION = "agng-station-status-v1" as const;
export const MEMBER_WORKSPACE_PROJECTION_VERSION = "agng-member-workspace-v1" as const;
export const MEMBER_PROFILE_PROJECTION_VERSION = "agng-member-profile-v1" as const;
export const JOB_PROJECTION_VERSION = "agng-job-v1" as const;
export const JOB_EVENT_PROJECTION_VERSION = "agng-job-event-v1" as const;
export const ARTIFACT_PROJECTION_VERSION = "agng-artifact-v1" as const;
export const MEMORY_PROJECTION_VERSION = "agng-memory-v1" as const;
export const UPLOAD_PROJECTION_VERSION = "agng-upload-v1" as const;
export const RESULT_PROJECTION_VERSION = "agng-result-v1" as const;
export const MAX_RESULT_BYTES = 2 * 1024 * 1024;
/**
 * A 2 MiB UTF-8 Markdown result can require almost 4 MiB once JSON escapes quotes, backslashes,
 * tabs, and newlines. This leaves bounded headroom for the maximum citation/provenance projection
 * while keeping the complete signed delivery envelope below the 5 MiB gateway ceiling.
 */
export const MAX_SAFE_RESULT_PROJECTION_JSON_BYTES = 19 * 256 * 1024;

const SafeRenderedResultTextSchema = z
  .string()
  .min(1)
  .max(MAX_RESULT_BYTES)
  .refine((value) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(value), {
    message: "Rendered result text contains a non-Markdown control character",
  });

export const StationAvailabilitySchema = z.enum([
  "online",
  "offline",
  "paused",
  "degraded",
  "incompatible_protocol",
]);

export const StationStatusProjectionSchema = z
  .object({
    projectionVersion: z.literal(STATION_STATUS_PROJECTION_VERSION),
    protocolVersion: ProtocolVersionSchema,
    availability: StationAvailabilitySchema,
    publicMessage: z.string().trim().min(1).max(240),
    lastHeartbeatAt: IsoDateTimeSchema.optional(),
    buildIdentity: z.string().min(8).max(128),
    compatibleContractVersion: SupportedProtocolVersionSchema.optional(),
    queueSummary: z
      .object({
        queued: NonNegativeIntegerSchema,
        leased: NonNegativeIntegerSchema,
        running: NonNegativeIntegerSchema,
        deliveryPending: NonNegativeIntegerSchema,
      })
      .strict(),
    capacity: z.enum(["available", "limited", "full", "paused"]),
    updatedAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((status, context) => {
    if (
      status.availability === "offline" &&
      !status.publicMessage.includes("processing will resume")
    ) {
      context.addIssue({
        code: "custom",
        path: ["publicMessage"],
        message: "Offline status must state that processing will resume when available",
      });
    }
    if (
      status.availability === "incompatible_protocol" &&
      status.compatibleContractVersion !== undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["compatibleContractVersion"],
        message: "An incompatible station cannot advertise a compatible contract version",
      });
    }
  });

export const PublicSourceAliasSchema = z
  .object({
    alias: SafeDisplayTextSchema,
    title: SafeDisplayTextSchema,
    releaseOrdinal: PositiveIntegerSchema,
    citationExcerptCharacterLimit: NonNegativeIntegerSchema.max(4_000),
  })
  .strict();

export const PublicProcessingProfileProjectionSchema = z
  .object({
    profileId: UuidSchema,
    version: PositiveIntegerSchema,
    rowVersion: NonNegativeIntegerSchema,
    checksum: Sha256HexSchema,
    displayName: SafeDisplayTextSchema,
    sourceScopeModes: z.array(SourceScopeSchema).min(1).max(3),
    allowedArtifactTypes: z.array(ArtifactTypeSchema).max(9),
    allowedRequestKinds: z
      .array(z.enum(["source_bounded_question", "artifact_generation"]))
      .min(1)
      .max(2),
    publicSources: z.array(PublicSourceAliasSchema).max(18),
    sourceRelease: z
      .object({
        releaseId: UuidSchema,
        version: PositiveIntegerSchema,
        rowVersion: NonNegativeIntegerSchema,
        checksum: Sha256HexSchema,
      })
      .strict()
      .optional(),
    semanticProviderProcessingAllowed: z.boolean(),
    providerPolicy: z
      .object({
        modelPolicy: ProviderModelPolicyProjectionSchema,
        maximumInputTokens: PositiveIntegerSchema.max(200_000),
        maximumOutputTokens: PositiveIntegerSchema.max(100_000),
        maximumTotalTokens: PositiveIntegerSchema.max(300_000),
        maximumMicrousdPerJob: PositiveIntegerSchema.max(100_000_000),
      })
      .strict()
      .optional(),
    maxOutputCharacters: PositiveIntegerSchema,
    maxCitationExcerptCharacters: NonNegativeIntegerSchema.max(4_000),
    publicationState: z.enum(["draft", "active", "revoked"]),
    effectiveAt: IsoDateTimeSchema,
    revokedAt: IsoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine((profile, context) => {
    if (profile.semanticProviderProcessingAllowed !== (profile.providerPolicy !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["providerPolicy"],
        message:
          "Provider policy must be present exactly when semantic provider processing is allowed",
      });
    }
    if (
      profile.providerPolicy !== undefined &&
      profile.providerPolicy.maximumTotalTokens >
        profile.providerPolicy.maximumInputTokens + profile.providerPolicy.maximumOutputTokens
    ) {
      context.addIssue({
        code: "custom",
        path: ["providerPolicy", "maximumTotalTokens"],
        message: "Provider total token ceiling cannot exceed the input and output ceilings",
      });
    }
  });

export const MemberUploadProjectionSchema = z
  .object({
    projectionVersion: z.literal(UPLOAD_PROJECTION_VERSION),
    uploadId: UuidSchema,
    displayName: SafeDisplayTextSchema,
    declaredMediaType: z.string().min(1).max(100),
    detectedMediaType: z.string().min(1).max(100).optional(),
    declaredBytes: PositiveIntegerSchema.max(10 * 1024 * 1024),
    actualBytes: NonNegativeIntegerSchema.max(10 * 1024 * 1024).optional(),
    expectedSha256: Sha256HexSchema,
    actualSha256: Sha256HexSchema.optional(),
    state: z.enum([
      "reserved",
      "uploaded",
      "validating",
      "ready",
      "importing",
      "imported",
      "quarantined",
      "expired",
      "deleting",
      "deleted",
    ]),
    expiresAt: IsoDateTimeSchema,
    rowVersion: NonNegativeIntegerSchema,
    createdAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

export const PublicJobProjectionSchema = z
  .object({
    projectionVersion: z.literal(JOB_PROJECTION_VERSION),
    jobId: UuidSchema,
    state: JobStateSchema,
    eventSequence: NonNegativeIntegerSchema,
    safeStatusMessage: z.string().trim().min(1).max(240),
    progressPercent: z.number().int().min(0).max(100).optional(),
    retryable: z.boolean(),
    rowVersion: NonNegativeIntegerSchema,
    expiresAt: IsoDateTimeSchema.optional(),
    updatedAt: IsoDateTimeSchema,
    safeError: SafePublicErrorSchema.optional(),
  })
  .strict();

export const PublicArtifactProjectionSchema = z
  .object({
    projectionVersion: z.literal(ARTIFACT_PROJECTION_VERSION),
    artifactId: UuidSchema,
    jobId: UuidSchema,
    type: ResultArtifactTypeSchema,
    displayName: SafeDisplayTextSchema,
    sha256: Sha256HexSchema,
    bytes: PositiveIntegerSchema.max(2 * 1024 * 1024),
    canonicalCopy: z.literal("local_owner_station"),
    cloudProjectionState: z.enum(["available", "pending_deletion", "deleted"]),
    pinned: z.boolean(),
    retainedUntil: IsoDateTimeSchema.optional(),
    rowVersion: NonNegativeIntegerSchema,
    createdAt: IsoDateTimeSchema,
  })
  .strict();

export const PublicJobEventProjectionSchema = z
  .object({
    projectionVersion: z.literal(JOB_EVENT_PROJECTION_VERSION),
    jobId: UuidSchema,
    sequence: PositiveIntegerSchema,
    state: JobStateSchema,
    safeCode: SafeCodeSchema,
    safeMessage: z.string().trim().min(1).max(240),
    progressPercent: z.number().int().min(0).max(100).optional(),
    retryable: z.boolean(),
    occurredAt: IsoDateTimeSchema,
  })
  .strict();

export const PublicMemoryProjectionSchema = z
  .object({
    projectionVersion: z.literal(MEMORY_PROJECTION_VERSION),
    memoryId: UuidSchema,
    artifactId: UuidSchema.optional(),
    displayName: SafeDisplayTextSchema,
    state: z.enum(["saved", "forget_pending", "forgotten"]),
    savedAt: IsoDateTimeSchema,
    forgottenAt: IsoDateTimeSchema.optional(),
    rowVersion: NonNegativeIntegerSchema,
  })
  .strict();

export const MemberWorkspaceProjectionSchema = z
  .object({
    projectionVersion: z.literal(MEMBER_WORKSPACE_PROJECTION_VERSION),
    accountStatus: z.enum([
      "pending_owner_approval",
      "active",
      "suspended",
      "deletion_pending",
      "deleted",
    ]),
    currentPolicyAccepted: z.boolean(),
    currentPolicy: z
      .object({
        privacyVersion: z.string().trim().min(1).max(64),
        termsVersion: z.string().trim().min(1).max(64),
      })
      .strict()
      .optional(),
    profile: z
      .object({
        displayName: z.string().trim().max(120),
        locale: z.string().min(2).max(35),
        timezone: z.string().min(1).max(64),
      })
      .strict(),
    settings: z
      .object({
        conversationProjectionEnabled: z.boolean(),
        memoryEnabled: z.boolean(),
        defaultRetentionDays: z.number().int().min(1).max(365),
      })
      .strict(),
    quota: z
      .object({
        profileVersion: PositiveIntegerSchema,
        maxFileBytes: PositiveIntegerSchema.max(10 * 1024 * 1024),
        maxFilesPerJob: PositiveIntegerSchema,
        maxQueuedOrRunningJobs: NonNegativeIntegerSchema,
        maxResultBytes: PositiveIntegerSchema.max(2 * 1024 * 1024),
        providerJobsRemainingToday: NonNegativeIntegerSchema,
        providerTokensRemainingToday: NonNegativeIntegerSchema,
        providerBudgetMicrousdRemaining: NonNegativeIntegerSchema,
      })
      .strict()
      .optional(),
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

export const MemberProfileProjectionSchema = z
  .object({
    projectionVersion: z.literal(MEMBER_PROFILE_PROJECTION_VERSION),
    displayName: z.string().trim().max(120),
    locale: z.string().min(2).max(35),
    timezone: z.string().min(1).max(64),
    rowVersion: NonNegativeIntegerSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

/** Server-only descriptor used to mint a short-lived member-scoped download capability. */
export const ArtifactDownloadAuthorizationSchema = z
  .object({
    authorizationVersion: z.literal("agng-artifact-download-authorization-v1"),
    artifactId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    mediaType: z.enum(["text/markdown", "application/json"]),
    bytes: PositiveIntegerSchema.max(2 * 1024 * 1024),
    sha256: Sha256HexSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict();

export const SafeCitationProjectionSchema = z
  .object({
    citationId: z
      .string()
      .min(8)
      .max(96)
      .regex(/^[A-Za-z0-9._:-]+$/),
    sourceKind: z.enum(["member_upload", "published_source"]),
    sourceLabel: SafeDisplayTextSchema,
    excerpt: z.string().trim().min(1).max(2_000),
    locatorLabel: z.string().trim().min(1).max(160),
    evidenceSha256: Sha256HexSchema,
  })
  .strict();

export const SafeResultProjectionSchema = z
  .object({
    projectionVersion: z.literal(RESULT_PROJECTION_VERSION),
    deliveryId: UuidSchema,
    jobId: UuidSchema,
    resultKind: z.enum(["source_bounded_answer", "artifact"]),
    artifactType: ArtifactTypeSchema.optional(),
    displayName: SafeDisplayTextSchema,
    renderedText: SafeRenderedResultTextSchema.optional(),
    objectId: UuidSchema.optional(),
    resultSha256: Sha256HexSchema,
    resultBytes: PositiveIntegerSchema.max(MAX_RESULT_BYTES),
    citations: z.array(SafeCitationProjectionSchema).max(64),
    provenance: z
      .object({
        processingProfileId: UuidSchema,
        processingProfileVersion: PositiveIntegerSchema,
        processingProfileChecksum: Sha256HexSchema,
        sourceReleaseId: UuidSchema.optional(),
        sourceReleaseVersion: PositiveIntegerSchema.optional(),
        sourceReleaseChecksum: Sha256HexSchema.optional(),
        sourceCount: PositiveIntegerSchema.max(20),
      })
      .strict(),
    completedAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((projection, context) => {
    if ((projection.renderedText === undefined) === (projection.objectId === undefined)) {
      context.addIssue({
        code: "custom",
        message: "Exactly one bounded rendered result or private object reference is required",
      });
    }
    if (
      projection.renderedText !== undefined &&
      new TextEncoder().encode(projection.renderedText).byteLength !== projection.resultBytes
    ) {
      context.addIssue({
        code: "custom",
        path: ["resultBytes"],
        message: "Rendered result UTF-8 bytes must match the declared byte count",
      });
    }
    if (
      new TextEncoder().encode(JSON.stringify(projection)).byteLength >
      MAX_SAFE_RESULT_PROJECTION_JSON_BYTES
    ) {
      context.addIssue({
        code: "custom",
        message: "Safe result projection exceeds the bounded delivery envelope",
      });
    }
    if (projection.resultKind === "artifact" && projection.artifactType === undefined) {
      context.addIssue({
        code: "custom",
        path: ["artifactType"],
        message: "Artifact type required",
      });
    }
    if (
      projection.resultKind === "source_bounded_answer" &&
      projection.artifactType !== undefined
    ) {
      context.addIssue({
        code: "custom",
        path: ["artifactType"],
        message: "Answers cannot carry an artifact type",
      });
    }
    const release = projection.provenance;
    const releaseParts = [
      release.sourceReleaseId,
      release.sourceReleaseVersion,
      release.sourceReleaseChecksum,
    ];
    const count = releaseParts.filter((part) => part !== undefined).length;
    if (count !== 0 && count !== 3) {
      context.addIssue({
        code: "custom",
        path: ["provenance"],
        message: "Source release identity must be complete",
      });
    }
  });

export const MemberArtifactDetailProjectionSchema = z
  .object({
    projectionVersion: z.literal("agng-member-artifact-detail-v1"),
    artifactId: UuidSchema,
    jobId: UuidSchema,
    type: ResultArtifactTypeSchema,
    displayName: SafeDisplayTextSchema,
    sha256: Sha256HexSchema,
    bytes: PositiveIntegerSchema.max(2 * 1024 * 1024),
    cloudProjectionState: z.enum(["available", "pending_deletion"]),
    pinned: z.boolean(),
    retainedUntil: IsoDateTimeSchema.optional(),
    rowVersion: NonNegativeIntegerSchema,
    createdAt: IsoDateTimeSchema,
    citations: z.array(SafeCitationProjectionSchema).max(64),
    provenance: SafeResultProjectionSchema.shape.provenance,
  })
  .strict();

export type StationAvailability = z.infer<typeof StationAvailabilitySchema>;
export type StationStatusProjection = z.infer<typeof StationStatusProjectionSchema>;
export type PublicProcessingProfileProjection = z.infer<
  typeof PublicProcessingProfileProjectionSchema
>;
export type MemberWorkspaceProjection = z.infer<typeof MemberWorkspaceProjectionSchema>;
export type MemberProfileProjection = z.infer<typeof MemberProfileProjectionSchema>;
export type MemberUploadProjection = z.infer<typeof MemberUploadProjectionSchema>;
export type ArtifactDownloadAuthorization = z.infer<typeof ArtifactDownloadAuthorizationSchema>;
export type PublicJobProjection = z.infer<typeof PublicJobProjectionSchema>;
export type PublicJobEventProjection = z.infer<typeof PublicJobEventProjectionSchema>;
export type PublicArtifactProjection = z.infer<typeof PublicArtifactProjectionSchema>;
export type PublicMemoryProjection = z.infer<typeof PublicMemoryProjectionSchema>;
export type SafeResultProjection = z.infer<typeof SafeResultProjectionSchema>;
export type MemberArtifactDetailProjection = z.infer<typeof MemberArtifactDetailProjectionSchema>;
