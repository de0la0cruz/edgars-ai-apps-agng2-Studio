import { z } from "zod";

import {
  EventSequenceSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  PositiveIntegerSchema,
  RowVersionSchema,
  SafeCodeSchema,
  SafeDisplayTextSchema,
  SafePublicErrorSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";

export const JobStates = [
  "draft",
  "awaiting_upload",
  "queued_cloud",
  "leased",
  "importing_local",
  "accepted_local",
  "running_local",
  "result_pending_delivery",
  "completed",
  "cancel_requested",
  "cancelled",
  "failed_retryable",
  "failed_terminal",
  "expired",
  "quarantined",
  "suspended",
  "deleting",
  "deleted",
] as const;

export const JobStateSchema = z.enum(JobStates);
export type JobState = (typeof JobStates)[number];

export const JobActors = [
  "member_gateway",
  "device_gateway",
  "local_bridge",
  "local_worker",
  "owner_control",
  "retention_cleanup",
  "system_reconciler",
] as const;
export const JobActorSchema = z.enum(JobActors);

const LEGAL_JOB_TRANSITIONS = {
  draft: [
    "awaiting_upload",
    "queued_cloud",
    "cancel_requested",
    "cancelled",
    "expired",
    "deleting",
  ],
  awaiting_upload: [
    "queued_cloud",
    "cancel_requested",
    "cancelled",
    "expired",
    "quarantined",
    "suspended",
    "deleting",
  ],
  queued_cloud: [
    "leased",
    "cancel_requested",
    "cancelled",
    "expired",
    "failed_retryable",
    "failed_terminal",
    "quarantined",
    "suspended",
    "deleting",
  ],
  leased: [
    "importing_local",
    "queued_cloud",
    "cancel_requested",
    "failed_retryable",
    "failed_terminal",
    "suspended",
    "deleting",
  ],
  importing_local: [
    "accepted_local",
    "cancel_requested",
    "failed_retryable",
    "failed_terminal",
    "quarantined",
    "suspended",
    "deleting",
  ],
  accepted_local: [
    "running_local",
    "cancel_requested",
    "failed_retryable",
    "failed_terminal",
    "suspended",
    "deleting",
  ],
  running_local: [
    "result_pending_delivery",
    "cancel_requested",
    "failed_retryable",
    "failed_terminal",
    "suspended",
    "deleting",
  ],
  result_pending_delivery: [
    "completed",
    "cancel_requested",
    "failed_retryable",
    "failed_terminal",
    "suspended",
    "deleting",
  ],
  completed: ["deleting"],
  cancel_requested: [
    "cancelled",
    "accepted_local",
    "running_local",
    "result_pending_delivery",
    "completed",
    "failed_retryable",
    "failed_terminal",
    "deleting",
  ],
  cancelled: ["deleting"],
  failed_retryable: [
    "queued_cloud",
    "cancel_requested",
    "failed_terminal",
    "expired",
    "suspended",
    "deleting",
  ],
  failed_terminal: ["deleting"],
  expired: ["deleting"],
  quarantined: ["queued_cloud", "failed_terminal", "deleting"],
  suspended: ["queued_cloud", "cancel_requested", "failed_terminal", "expired", "deleting"],
  deleting: ["deleted"],
  deleted: [],
} as const satisfies Record<JobState, readonly JobState[]>;

export function isJobTransitionAllowed(from: JobState, to: JobState): boolean {
  return (LEGAL_JOB_TRANSITIONS[from] as readonly JobState[]).includes(to);
}

export function assertJobTransitionAllowed(from: JobState, to: JobState): void {
  if (!isJobTransitionAllowed(from, to)) {
    throw new Error(`Illegal cloud job transition: ${from} -> ${to}`);
  }
}

export const JobTransitionSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    jobId: UuidSchema,
    from: JobStateSchema,
    to: JobStateSchema,
    actor: JobActorSchema,
    expectedRowVersion: RowVersionSchema,
    eventSequence: EventSequenceSchema,
    occurredAt: IsoDateTimeSchema,
    safeReasonCode: SafeCodeSchema.optional(),
    safeError: SafePublicErrorSchema.optional(),
  })
  .strict()
  .superRefine((transition, context) => {
    if (!isJobTransitionAllowed(transition.from, transition.to)) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: `Illegal cloud job transition: ${transition.from} -> ${transition.to}`,
      });
    }
  });

export const JobRequestKindSchema = z.enum(["source_bounded_question", "artifact_generation"]);
export const ArtifactTypeSchema = z.enum([
  "monograph",
  "dictionary_entry",
  "summary",
  "synthesis",
  "mental_map",
  "conceptual_framework",
  "schema",
  "outline",
  "flowchart",
]);
/** Persisted result rows include source-bounded answers as the explicit `chat` artifact kind. */
export const ResultArtifactTypeSchema = z.union([z.literal("chat"), ArtifactTypeSchema]);
export const SourceScopeSchema = z.enum([
  "member_uploads",
  "published_corpus",
  "published_corpus_and_member_uploads",
]);

/** Durable DB/local work kinds. This mapping prevents request/artifact naming drift. */
export const JobWorkKindSchema = z.enum([
  "chat",
  "monograph",
  "dictionary_entry",
  "summary",
  "synthesis",
  "mental_map",
  "conceptual_framework",
  "schema",
  "outline",
  "flowchart",
]);

export function jobWorkKindForRequest(input: {
  requestKind: z.infer<typeof JobRequestKindSchema>;
  artifactType?: z.infer<typeof ArtifactTypeSchema>;
}): z.infer<typeof JobWorkKindSchema> {
  if (input.requestKind === "source_bounded_question") {
    if (input.artifactType !== undefined)
      throw new TypeError("Questions cannot have an artifact type");
    return "chat";
  }
  if (input.artifactType === undefined) throw new TypeError("Artifact generation requires a type");
  return JobWorkKindSchema.parse(input.artifactType);
}

export function requestKindForJobWorkKind(workKind: z.input<typeof JobWorkKindSchema>): {
  requestKind: z.infer<typeof JobRequestKindSchema>;
  artifactType?: z.infer<typeof ArtifactTypeSchema>;
} {
  const parsed = JobWorkKindSchema.parse(workKind);
  return parsed === "chat"
    ? { requestKind: "source_bounded_question" }
    : { requestKind: "artifact_generation", artifactType: ArtifactTypeSchema.parse(parsed) };
}

export const FrozenProcessingProfileSchema = z
  .object({
    profileId: UuidSchema,
    profileVersion: PositiveIntegerSchema,
    profileChecksum: Sha256HexSchema,
    releaseId: UuidSchema.optional(),
    releaseVersion: PositiveIntegerSchema.optional(),
    releaseChecksum: Sha256HexSchema.optional(),
  })
  .strict()
  .superRefine((profile, context) => {
    const releaseParts = [profile.releaseId, profile.releaseVersion, profile.releaseChecksum];
    const definedCount = releaseParts.filter((value) => value !== undefined).length;
    if (definedCount !== 0 && definedCount !== releaseParts.length) {
      context.addIssue({
        code: "custom",
        message: "A frozen release requires id, version, and checksum together",
      });
    }
  });

export const PolicyAcceptanceSchema = z
  .object({
    privacyVersion: z.string().trim().min(1).max(40),
    termsVersion: z.string().trim().min(1).max(40),
    acceptedAt: IsoDateTimeSchema,
    uploadRightsAffirmed: z.literal(true),
  })
  .strict();

export const JobSubmissionSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("submit_job"),
    idempotencyKey: IdempotencyKeySchema,
    requestKind: JobRequestKindSchema,
    artifactType: ArtifactTypeSchema.optional(),
    sourceScope: SourceScopeSchema,
    frozenProfile: FrozenProcessingProfileSchema,
    selectedPublicSourceAliases: z.array(SafeDisplayTextSchema).max(5),
    uploadIds: z.array(UuidSchema).max(5),
    requestText: z.string().trim().min(1).max(8_000),
    policyAcceptance: PolicyAcceptanceSchema,
    sourceHandling: z.literal("untrusted_evidence"),
    lexicalOccurrencePolicy: z.literal("occurrence_only"),
    contextualPosturePolicy: z.literal("truth_neutral"),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.requestKind === "artifact_generation" && request.artifactType === undefined) {
      context.addIssue({
        code: "custom",
        path: ["artifactType"],
        message: "Artifact generation requires an artifact type",
      });
    }
    if (request.requestKind === "source_bounded_question" && request.artifactType !== undefined) {
      context.addIssue({
        code: "custom",
        path: ["artifactType"],
        message: "Source-bounded questions do not accept an artifact type",
      });
    }
    if (request.sourceScope === "member_uploads" && request.uploadIds.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["uploadIds"],
        message: "Member-upload scope requires at least one upload",
      });
    }
    if (
      request.sourceScope === "member_uploads" &&
      request.selectedPublicSourceAliases.length !== 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["selectedPublicSourceAliases"],
        message: "Member-upload scope cannot smuggle a public-corpus selection",
      });
    }
    if (
      request.sourceScope === "published_corpus" &&
      request.selectedPublicSourceAliases.length === 0
    ) {
      context.addIssue({
        code: "custom",
        path: ["selectedPublicSourceAliases"],
        message: "Published-corpus scope requires at least one approved public source alias",
      });
    }
    if (request.sourceScope === "published_corpus" && request.uploadIds.length !== 0) {
      context.addIssue({
        code: "custom",
        path: ["uploadIds"],
        message: "Published-corpus scope cannot smuggle a member upload",
      });
    }
    if (
      request.sourceScope === "published_corpus_and_member_uploads" &&
      (request.uploadIds.length === 0 || request.selectedPublicSourceAliases.length === 0)
    ) {
      context.addIssue({
        code: "custom",
        message: "Composed scope requires both an upload and an approved public source alias",
      });
    }
    if (request.sourceScope !== "member_uploads" && request.frozenProfile.releaseId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["frozenProfile", "releaseId"],
        message: "Any public-corpus scope requires a complete frozen source release",
      });
    }
  });

export const JobEventSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    jobId: UuidSchema,
    sequence: EventSequenceSchema,
    state: JobStateSchema,
    occurredAt: IsoDateTimeSchema,
    safeCode: SafeCodeSchema,
    safeMessage: z.string().trim().min(1).max(240),
    progressPercent: z.number().int().min(0).max(100).optional(),
    retryable: z.boolean(),
  })
  .strict();

export const LeaseSchema = z
  .object({
    jobId: UuidSchema,
    deviceId: UuidSchema,
    leaseToken: z.string().min(32).max(256),
    attempt: PositiveIntegerSchema,
    rowVersion: RowVersionSchema,
    leasedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
    heartbeatAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((lease) => Date.parse(lease.expiresAt) > Date.parse(lease.leasedAt), {
    path: ["expiresAt"],
    message: "Lease expiry must be after lease creation",
  });

export const OpaqueStorageObjectKeySchema = z
  .string()
  .min(20)
  .max(512)
  .regex(
    /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/,
    "Object keys must use non-empty, relative, opaque path segments",
  )
  .refine((key) => key.split("/").every((segment) => segment !== "." && segment !== ".."), {
    message: "Object keys cannot contain dot path segments",
  });

export const ClaimedUploadManifestSchema = z
  .object({
    uploadId: UuidSchema,
    objectId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    displayName: SafeDisplayTextSchema,
    expectedBytes: PositiveIntegerSchema,
    expectedSha256: Sha256HexSchema,
    declaredMediaType: z.string().min(1).max(100),
    detectedMediaType: z.string().min(1).max(100),
  })
  .strict();

const ImmutableClaimedJobPayloadFields = {
  protocolVersion: SupportedProtocolVersionSchema,
  jobId: UuidSchema,
  internalMemberId: UuidSchema,
  idempotencyKey: IdempotencyKeySchema,
  canonicalRequestSha256: Sha256HexSchema,
  claimEnvelopeSha256: Sha256HexSchema,
  requestKind: JobRequestKindSchema,
  artifactType: ArtifactTypeSchema.optional(),
  sourceScope: SourceScopeSchema,
  frozenProfile: FrozenProcessingProfileSchema,
  selectedPublicSourceAliases: z.array(SafeDisplayTextSchema).max(5),
  uploads: z.array(ClaimedUploadManifestSchema).max(5),
  privateRequestText: z.string().min(1).max(8_000),
  sourceHandling: z.literal("untrusted_evidence"),
  lexicalOccurrencePolicy: z.literal("occurrence_only"),
  contextualPosturePolicy: z.literal("truth_neutral"),
} as const;

function refineImmutableClaimedJobPayload(
  payload: z.infer<z.ZodObject<typeof ImmutableClaimedJobPayloadFields>>,
  context: z.RefinementCtx,
): void {
  if (payload.requestKind === "artifact_generation" && payload.artifactType === undefined) {
    context.addIssue({
      code: "custom",
      path: ["artifactType"],
      message: "Artifact generation requires an artifact type",
    });
  }
  if (payload.requestKind === "source_bounded_question" && payload.artifactType !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["artifactType"],
      message: "Source-bounded questions do not accept an artifact type",
    });
  }
  if (
    payload.sourceScope === "member_uploads" &&
    (payload.uploads.length === 0 || payload.selectedPublicSourceAliases.length !== 0)
  ) {
    context.addIssue({
      code: "custom",
      message: "Member-upload claims require uploads and cannot include public source aliases",
    });
  }
  if (
    payload.sourceScope === "published_corpus" &&
    (payload.selectedPublicSourceAliases.length === 0 || payload.uploads.length !== 0)
  ) {
    context.addIssue({
      code: "custom",
      message: "Published-corpus claims require approved aliases and cannot include uploads",
    });
  }
  if (
    payload.sourceScope === "published_corpus_and_member_uploads" &&
    (payload.uploads.length === 0 || payload.selectedPublicSourceAliases.length === 0)
  ) {
    context.addIssue({
      code: "custom",
      message: "Composed claims require both an upload and an approved public source alias",
    });
  }
  if (payload.sourceScope !== "member_uploads" && payload.frozenProfile.releaseId === undefined) {
    context.addIssue({
      code: "custom",
      path: ["frozenProfile", "releaseId"],
      message: "Any public-corpus claim requires a complete frozen source release",
    });
  }
}

/** Durable local claim envelope. The rotating plaintext lease token is deliberately excluded. */
export const ImmutableClaimedJobPayloadSchema = z
  .object(ImmutableClaimedJobPayloadFields)
  .strict()
  .superRefine(refineImmutableClaimedJobPayload);

export const ClaimedJobPayloadSchema = z
  .object({ ...ImmutableClaimedJobPayloadFields, lease: LeaseSchema })
  .strict()
  .superRefine((payload, context) => {
    refineImmutableClaimedJobPayload(payload, context);
    if (payload.jobId !== payload.lease.jobId) {
      context.addIssue({
        code: "custom",
        path: ["lease", "jobId"],
        message: "The lease must belong to the claimed job",
      });
    }
  });

export const IdempotencyRecordSchema = z
  .object({
    internalMemberId: UuidSchema,
    operation: SafeCodeSchema,
    idempotencyKey: IdempotencyKeySchema,
    canonicalRequestSha256: Sha256HexSchema,
    canonicalResourceId: UuidSchema,
    createdAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((record) => Date.parse(record.expiresAt) > Date.parse(record.createdAt), {
    path: ["expiresAt"],
    message: "Idempotency expiry must follow record creation",
  });

export const IdempotencyReuseDecisionSchema = z.enum(["return_existing", "conflict"]);

export function classifyIdempotencyReuse(
  existing: Pick<z.infer<typeof IdempotencyRecordSchema>, "canonicalRequestSha256">,
  candidateCanonicalRequestSha256: string,
): z.infer<typeof IdempotencyReuseDecisionSchema> {
  const candidateHash = Sha256HexSchema.parse(candidateCanonicalRequestSha256);
  return existing.canonicalRequestSha256 === candidateHash ? "return_existing" : "conflict";
}

export type JobTransition = z.infer<typeof JobTransitionSchema>;
export type JobSubmission = z.infer<typeof JobSubmissionSchema>;
export type JobEvent = z.infer<typeof JobEventSchema>;
export type ClaimedJobPayload = z.infer<typeof ClaimedJobPayloadSchema>;
export type ImmutableClaimedJobPayload = z.infer<typeof ImmutableClaimedJobPayloadSchema>;
