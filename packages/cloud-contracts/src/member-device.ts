import { createHash } from "node:crypto";

import { z } from "zod";

import { LocalMailboxOwnerCommandSchema, OwnerControlCommandSchema } from "./control.js";
import { PseudonymousLocalDeletionCommandSchema } from "./deletion.js";
import {
  ClaimedJobPayloadSchema,
  FrozenProcessingProfileSchema,
  JobStateSchema,
  JobRequestKindSchema,
  JobSubmissionSchema,
  OpaqueStorageObjectKeySchema,
  PolicyAcceptanceSchema,
} from "./jobs.js";
import {
  Base64UrlSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  KeyVersionSchema,
  NonceSchema,
  NonNegativeIntegerSchema,
  OpaqueSignedTokenSchema,
  SafeCodeSchema,
  SafeDisplayTextSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";
import { ProviderModelPolicySchema } from "./provider.js";
import { SafeResultProjectionSchema } from "./public-models.js";
import { canonicalizeJson, type JsonValue } from "./signing.js";

export const AccountStatusSchema = z.enum([
  "pending_owner_approval",
  "active",
  "suspended",
  "deletion_pending",
  "deleted",
]);

export const DeviceStatusSchema = z.enum([
  "enrollment_pending",
  "active",
  "revoked",
  "rotation_pending",
]);

export const VerifiedMemberContextSchema = z
  .object({
    internalMemberId: UuidSchema,
    immutableIdentitySubjectSha256: Sha256HexSchema,
    accountStatus: AccountStatusSchema,
    identityConfirmed: z.literal(true),
    currentPolicyAccepted: z.boolean(),
  })
  .strict();

const InitiateUploadMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("initiate_upload"),
    idempotencyKey: IdempotencyKeySchema,
    uploadId: UuidSchema,
    displayName: SafeDisplayTextSchema,
    declaredBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    declaredSha256: Sha256HexSchema,
    declaredMediaType: z.string().min(1).max(100),
    uploadRightsAffirmation: z.literal("I_HAVE_RIGHTS_TO_UPLOAD_THIS_CONTENT"),
    policyAcceptance: PolicyAcceptanceSchema,
  })
  .strict();

const CancelJobMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("cancel_job"),
    idempotencyKey: IdempotencyKeySchema,
    jobId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
    reasonCode: SafeCodeSchema,
  })
  .strict();

const CompleteUploadMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("complete_upload"),
    idempotencyKey: IdempotencyKeySchema,
    uploadId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
  })
  .strict();

const SaveMemoryMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("save_named_memory"),
    idempotencyKey: IdempotencyKeySchema,
    memoryId: UuidSchema,
    artifactId: UuidSchema,
    displayName: SafeDisplayTextSchema,
  })
  .strict();

const ForgetMemoryMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("forget_named_memory"),
    idempotencyKey: IdempotencyKeySchema,
    memoryId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
  })
  .strict();

const PinArtifactMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("pin_artifact"),
    idempotencyKey: IdempotencyKeySchema,
    artifactId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
  })
  .strict();

const UnpinArtifactMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("unpin_artifact"),
    idempotencyKey: IdempotencyKeySchema,
    artifactId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
  })
  .strict();

const RequestArtifactDeletionMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("request_artifact_deletion"),
    idempotencyKey: IdempotencyKeySchema,
    artifactId: UuidSchema,
    expectedRowVersion: NonNegativeIntegerSchema,
    confirmation: z.literal("DELETE_THIS_ARTIFACT"),
  })
  .strict();

const AcceptPoliciesMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("accept_policies"),
    idempotencyKey: IdempotencyKeySchema,
    acceptance: PolicyAcceptanceSchema,
  })
  .strict();

const DeleteAccountMutationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("request_account_deletion"),
    idempotencyKey: IdempotencyKeySchema,
    confirmation: z.literal("DELETE_MY_ACCOUNT_AND_DATA"),
  })
  .strict();

export const MemberMutationEnvelopeSchema = z.union([
  JobSubmissionSchema,
  InitiateUploadMutationSchema,
  CompleteUploadMutationSchema,
  CancelJobMutationSchema,
  SaveMemoryMutationSchema,
  ForgetMemoryMutationSchema,
  PinArtifactMutationSchema,
  UnpinArtifactMutationSchema,
  RequestArtifactDeletionMutationSchema,
  AcceptPoliciesMutationSchema,
  DeleteAccountMutationSchema,
]);

export const PairingDisplayIdentitySchema = z.string().trim().min(8).max(128);

export const PairingEnrollmentSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    enrollmentId: UuidSchema,
    deviceId: UuidSchema,
    oneTimeCode: z
      .string()
      .min(24)
      .max(128)
      .regex(/^[A-Za-z0-9_-]+$/),
    expiresAt: IsoDateTimeSchema,
    localDisplayIdentity: PairingDisplayIdentitySchema,
    publicKeyAlgorithm: z.literal("Ed25519"),
    publicKey: Base64UrlSchema,
    publicKeySha256: Sha256HexSchema,
    keyVersion: KeyVersionSchema,
    buildIdentity: z.string().min(8).max(128),
  })
  .strict()
  .superRefine((enrollment, context) => {
    const publicKey = Buffer.from(enrollment.publicKey, "base64url");
    if (publicKey.byteLength !== 32 || publicKey.toString("base64url") !== enrollment.publicKey) {
      context.addIssue({
        code: "custom",
        path: ["publicKey"],
        message: "Ed25519 public keys must be canonical 32-byte base64url values",
      });
    }
    if (createHash("sha256").update(publicKey).digest("hex") !== enrollment.publicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["publicKeySha256"],
        message: "Public key fingerprint mismatch",
      });
    }
  });

export const PairingChallengeSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    enrollmentId: UuidSchema,
    challengeId: UuidSchema,
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    challenge: NonceSchema,
    challengeSha256: Sha256HexSchema,
    issuedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((challenge) => Date.parse(challenge.expiresAt) > Date.parse(challenge.issuedAt), {
    path: ["expiresAt"],
    message: "Pairing challenge expiry must follow issuance",
  });

export const PairingProofSigningFieldsSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    enrollmentId: UuidSchema,
    challengeId: UuidSchema,
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    publicKey: Base64UrlSchema,
    publicKeySha256: Sha256HexSchema,
    proofTimestamp: IsoDateTimeSchema,
  })
  .strict();

export const PairingProofSchema = PairingProofSigningFieldsSchema.extend({
  oneTimeCode: z
    .string()
    .min(24)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
  signature: Base64UrlSchema,
})
  .strict()
  .superRefine((proof, context) => {
    const publicKey = Buffer.from(proof.publicKey, "base64url");
    if (publicKey.byteLength !== 32 || publicKey.toString("base64url") !== proof.publicKey) {
      context.addIssue({
        code: "custom",
        path: ["publicKey"],
        message: "Ed25519 public keys must be canonical 32-byte base64url values",
      });
    }
    if (createHash("sha256").update(publicKey).digest("hex") !== proof.publicKeySha256) {
      context.addIssue({
        code: "custom",
        path: ["publicKeySha256"],
        message: "Public key fingerprint mismatch",
      });
    }
    const signature = Buffer.from(proof.signature, "base64url");
    if (signature.byteLength !== 64 || signature.toString("base64url") !== proof.signature) {
      context.addIssue({
        code: "custom",
        path: ["signature"],
        message: "Ed25519 signatures must be canonical 64-byte base64url values",
      });
    }
  });

export const BridgeOperations = [
  "heartbeat",
  "claim_job",
  "authorize_ingress_download",
  "authorize_provider_execution",
  "begin_provider_execution",
  "report_provider_execution_uncertain",
  "abort_provider_execution_before_call",
  "release_provider_authorization",
  "settle_provider_execution",
  "fetch_control_snapshot",
  "renew_lease",
  "acknowledge_local_acceptance",
  "append_progress",
  "deliver_result",
  "execute_owner_command",
  "acknowledge_deletion",
  "acknowledge_owner_command",
] as const;
export const BridgeOperationSchema = z.enum(BridgeOperations);

const BridgeOperationBaseFields = {
  protocolVersion: SupportedProtocolVersionSchema,
  deviceId: UuidSchema,
  operationId: UuidSchema,
  idempotencyKey: IdempotencyKeySchema,
} as const;

const HeartbeatOperationEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("heartbeat"),
    buildIdentity: z.string().trim().min(8).max(128),
    availability: z.enum(["online", "offline", "paused", "degraded", "incompatible_protocol"]),
    capacity: z.enum(["available", "busy", "paused"]),
    queueSummary: z
      .object({
        queued: NonNegativeIntegerSchema,
        leased: NonNegativeIntegerSchema,
        running: NonNegativeIntegerSchema,
        deliveryPending: NonNegativeIntegerSchema,
      })
      .strict(),
    heartbeatAt: IsoDateTimeSchema,
  })
  .strict();

const ClaimJobOperationEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("claim_job"),
    leaseSeconds: z.number().int().min(60).max(600),
  })
  .strict();

const LeaseBoundOperationFields = {
  ...BridgeOperationBaseFields,
  jobId: UuidSchema,
  leaseTokenSha256: Sha256HexSchema,
  expectedRowVersion: NonNegativeIntegerSchema,
} as const;

const RenewLeaseOperationEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("renew_lease"),
    leaseSeconds: z.number().int().min(60).max(600),
  })
  .strict();

const AuthorizeIngressDownloadEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("authorize_ingress_download"),
    uploadId: UuidSchema,
    objectId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    expectedBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    expectedSha256: Sha256HexSchema,
    expectedMediaType: z.string().min(1).max(100),
    capabilityLifetimeSeconds: z.number().int().min(30).max(120),
  })
  .strict()
  .refine((request) => request.objectId === request.uploadId, {
    path: ["objectId"],
    message: "Ingress object identity must match its upload identity",
  });

const AuthorizeProviderExecutionEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("authorize_provider_execution"),
    claimEnvelopeSha256: Sha256HexSchema,
    frozenProfile: FrozenProcessingProfileSchema,
    requestKind: JobRequestKindSchema,
    modelPolicyId: z
      .string()
      .min(3)
      .max(128)
      .regex(/^[A-Za-z0-9._:-]+$/),
    modelPolicyChecksum: Sha256HexSchema,
    maximumInputTokens: z.number().int().positive().max(200_000),
    maximumOutputTokens: z.number().int().positive().max(100_000),
    maximumTotalTokens: z.number().int().positive().max(300_000),
    maximumMicrousd: z.number().int().positive().max(100_000_000),
    authorizationLifetimeSeconds: z.number().int().min(30).max(120),
  })
  .strict()
  .refine(
    (request) =>
      request.maximumTotalTokens === request.maximumInputTokens + request.maximumOutputTokens,
    {
      path: ["maximumTotalTokens"],
      message: "Total token ceiling must equal the input and output ceilings",
    },
  );

const SettleProviderExecutionEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("settle_provider_execution"),
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    providerAuthorizationId: UuidSchema,
    providerAuthorizationSha256: Sha256HexSchema,
    providerRequestSha256: Sha256HexSchema,
    modelPolicyChecksum: Sha256HexSchema,
    inputTokens: NonNegativeIntegerSchema,
    outputTokens: NonNegativeIntegerSchema,
    totalTokens: NonNegativeIntegerSchema,
    actualMicrousd: NonNegativeIntegerSchema,
    providerResultSha256: Sha256HexSchema,
  })
  .strict()
  .refine(
    (settlement) => settlement.totalTokens === settlement.inputTokens + settlement.outputTokens,
    {
      path: ["totalTokens"],
      message: "Provider total tokens must equal input plus output tokens",
    },
  );

const BeginProviderExecutionEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("begin_provider_execution"),
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    providerAuthorizationId: UuidSchema,
    providerAuthorizationSha256: Sha256HexSchema,
    providerRequestSha256: Sha256HexSchema,
  })
  .strict()
  .refine((request) => request.expectedRowVersion === request.authorizedJobRowVersion, {
    path: ["authorizedJobRowVersion"],
    message: "Provider start must bind the authorization's job row version",
  });

export const ProviderExecutionUncertaintyReasonSchema = z.enum([
  "network_or_timeout_after_start",
  "provider_usage_missing",
  "provider_usage_outside_authorization",
  "provider_response_lost_after_start",
  "local_crash_after_provider_response",
  "canonical_persistence_failed_after_response",
]);

/**
 * Terminates the callable path when a provider attempt crossed the durable start fence but exact
 * billable usage and a canonical result cannot both be proven. It carries evidence only—never a
 * guessed usage value—and requires a separate owner-authorized reconciliation.
 */
const ReportProviderExecutionUncertainEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("report_provider_execution_uncertain"),
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    providerAuthorizationId: UuidSchema,
    providerAuthorizationSha256: Sha256HexSchema,
    providerRequestSha256: Sha256HexSchema,
    uncertaintyReason: ProviderExecutionUncertaintyReasonSchema,
    uncertaintyEvidenceSha256: Sha256HexSchema,
  })
  .strict()
  .refine((request) => request.expectedRowVersion >= request.authorizedJobRowVersion, {
    path: ["expectedRowVersion"],
    message: "Provider uncertainty must bind a current or later job row version",
  });

const ReleaseProviderAuthorizationEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("release_provider_authorization"),
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    providerAuthorizationId: UuidSchema,
    providerAuthorizationSha256: Sha256HexSchema,
    releaseReason: z.literal("expired_unused"),
    releaseEvidenceSha256: Sha256HexSchema,
  })
  .strict()
  .refine((request) => request.expectedRowVersion === request.authorizedJobRowVersion, {
    path: ["authorizedJobRowVersion"],
    message: "Provider release must bind the authorization's job row version",
  });

/**
 * Reconciles the narrow race where cloud persisted the start fence but the local station's
 * final pre-provider check failed. This never represents a provider call or a settlement.
 */
const AbortProviderExecutionBeforeCallEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("abort_provider_execution_before_call"),
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    providerAuthorizationId: UuidSchema,
    providerAuthorizationSha256: Sha256HexSchema,
    providerRequestSha256: Sha256HexSchema,
    abortReason: z.literal("aborted_before_provider_call"),
    abortEvidenceSha256: Sha256HexSchema,
  })
  .strict()
  .refine((request) => request.expectedRowVersion === request.authorizedJobRowVersion, {
    path: ["authorizedJobRowVersion"],
    message: "Provider abort must bind the authorization's original job row version",
  });

const FetchControlSnapshotEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("fetch_control_snapshot"),
    cursor: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,18})$/)
      .optional(),
    limit: z.number().int().min(1).max(50),
  })
  .strict();

const AcknowledgeLocalAcceptanceEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("acknowledge_local_acceptance"),
    acceptance: z.enum(["accepted_local", "duplicate_local_mapping"]),
    acceptanceEvidenceSha256: Sha256HexSchema,
    localMappingKeySha256: Sha256HexSchema,
  })
  .strict();

const AppendProgressOperationEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("append_progress"),
    eventSequence: NonNegativeIntegerSchema,
    state: z.enum([
      "importing_local",
      "accepted_local",
      "running_local",
      "result_pending_delivery",
      "failed_terminal",
    ]),
    safeCode: SafeCodeSchema,
    progressPercent: z.number().int().min(0).max(100).optional(),
    occurredAt: IsoDateTimeSchema,
  })
  .strict();

const DeliverResultOperationEnvelopeSchema = z
  .object({
    ...LeaseBoundOperationFields,
    operation: z.literal("deliver_result"),
    deliveryId: UuidSchema,
    resultSha256: Sha256HexSchema,
    acceptanceEvidenceSha256: Sha256HexSchema,
    deliveryEvidenceSha256: Sha256HexSchema,
    safeProjectionSha256: Sha256HexSchema,
    safeProjection: SafeResultProjectionSchema,
    resultBytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
  })
  .strict()
  .superRefine((delivery, context) => {
    if (delivery.safeProjection.deliveryId !== delivery.deliveryId) {
      context.addIssue({
        code: "custom",
        path: ["safeProjection", "deliveryId"],
        message: "Delivery identity mismatch",
      });
    }
    if (delivery.safeProjection.jobId !== delivery.jobId) {
      context.addIssue({
        code: "custom",
        path: ["safeProjection", "jobId"],
        message: "Job identity mismatch",
      });
    }
    if (
      delivery.safeProjection.resultSha256 !== delivery.resultSha256 ||
      delivery.safeProjection.resultBytes !== delivery.resultBytes
    ) {
      context.addIssue({
        code: "custom",
        path: ["safeProjection"],
        message: "Result checksum or byte count mismatch",
      });
    }
  });

const ExecuteOwnerCommandOperationEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("execute_owner_command"),
    command: OwnerControlCommandSchema,
  })
  .strict();

const AcknowledgeDeletionOperationEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("acknowledge_deletion"),
    deletionId: UuidSchema,
    commandSha256: Sha256HexSchema,
    acknowledgementSha256: Sha256HexSchema,
  })
  .strict();

const AcknowledgeOwnerCommandOperationEnvelopeSchema = z
  .object({
    ...BridgeOperationBaseFields,
    operation: z.literal("acknowledge_owner_command"),
    commandId: UuidSchema,
    commandSha256: Sha256HexSchema,
    outcome: z.enum(["applied", "idempotent", "rejected"]),
    safeReasonCode: SafeCodeSchema,
  })
  .strict();

export const BridgeOperationEnvelopeSchema = z.discriminatedUnion("operation", [
  HeartbeatOperationEnvelopeSchema,
  ClaimJobOperationEnvelopeSchema,
  RenewLeaseOperationEnvelopeSchema,
  AuthorizeIngressDownloadEnvelopeSchema,
  AuthorizeProviderExecutionEnvelopeSchema,
  BeginProviderExecutionEnvelopeSchema,
  ReportProviderExecutionUncertainEnvelopeSchema,
  AbortProviderExecutionBeforeCallEnvelopeSchema,
  ReleaseProviderAuthorizationEnvelopeSchema,
  SettleProviderExecutionEnvelopeSchema,
  FetchControlSnapshotEnvelopeSchema,
  AcknowledgeLocalAcceptanceEnvelopeSchema,
  AppendProgressOperationEnvelopeSchema,
  DeliverResultOperationEnvelopeSchema,
  ExecuteOwnerCommandOperationEnvelopeSchema,
  AcknowledgeDeletionOperationEnvelopeSchema,
  AcknowledgeOwnerCommandOperationEnvelopeSchema,
]);

export function bridgePathForEnvelope(input: BridgeOperationEnvelope): string {
  const envelope = BridgeOperationEnvelopeSchema.parse(input);
  switch (envelope.operation) {
    case "heartbeat":
      return "/bridge/v1/heartbeat";
    case "claim_job":
      return "/bridge/v1/jobs/claim";
    case "authorize_ingress_download":
      return `/bridge/v1/jobs/${envelope.jobId}/uploads/${envelope.uploadId}/download-authorizations`;
    case "authorize_provider_execution":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-authorizations`;
    case "begin_provider_execution":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-starts`;
    case "report_provider_execution_uncertain":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-incidents`;
    case "abort_provider_execution_before_call":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-starts/${envelope.providerAuthorizationId}/abort`;
    case "release_provider_authorization":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-authorizations/${envelope.providerAuthorizationId}/release`;
    case "settle_provider_execution":
      return `/bridge/v1/jobs/${envelope.jobId}/provider-settlements`;
    case "fetch_control_snapshot":
      return "/bridge/v1/control/snapshot";
    case "renew_lease":
      return `/bridge/v1/jobs/${envelope.jobId}/lease`;
    case "acknowledge_local_acceptance":
      return `/bridge/v1/jobs/${envelope.jobId}/accept`;
    case "append_progress":
      return `/bridge/v1/jobs/${envelope.jobId}/progress`;
    case "deliver_result":
      return `/bridge/v1/jobs/${envelope.jobId}/complete`;
    case "execute_owner_command":
      return "/bridge/v1/commands/execute";
    case "acknowledge_deletion":
      return `/bridge/v1/deletions/${envelope.deletionId}/ack`;
    case "acknowledge_owner_command":
      return `/bridge/v1/commands/${envelope.commandId}/ack`;
  }
}

export const ClaimMailboxResponseSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    serverTime: IsoDateTimeSchema,
    claimedJob: ClaimedJobPayloadSchema.nullable(),
    ownerCommands: z.array(LocalMailboxOwnerCommandSchema).max(8),
    deletionCommands: z.array(PseudonymousLocalDeletionCommandSchema).max(8),
  })
  .strict();

export const DeviceHeartbeatResultSchema = z
  .object({
    resultVersion: z.literal("agng-device-heartbeat-result-v1"),
    deviceId: UuidSchema,
    acceptedAt: IsoDateTimeSchema,
    nextHeartbeatSeconds: z.number().int().min(5).max(600),
  })
  .strict();

export const DeviceMutationResultSchema = z
  .object({
    resultVersion: z.literal("agng-device-mutation-result-v1"),
    operationId: UuidSchema,
    outcome: z.enum(["applied", "idempotent", "rejected"]),
    safeCode: SafeCodeSchema,
    rowVersion: NonNegativeIntegerSchema.optional(),
  })
  .strict();

export const LeaseRenewalResultSchema = z
  .object({
    resultVersion: z.literal("agng-lease-renewal-result-v1"),
    deviceId: UuidSchema,
    jobId: UuidSchema,
    leaseTokenSha256: Sha256HexSchema,
    rowVersion: NonNegativeIntegerSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict();

export const JobAdvanceResultSchema = z
  .object({
    resultVersion: z.literal("agng-job-advance-result-v1"),
    operation: z.enum(["acknowledge_local_acceptance", "append_progress"]),
    jobId: UuidSchema,
    state: JobStateSchema,
    rowVersion: NonNegativeIntegerSchema,
  })
  .strict();

export const JobDeliveryResultSchema = z
  .object({
    resultVersion: z.literal("agng-job-delivery-result-v1"),
    jobId: UuidSchema,
    artifactId: UuidSchema,
    rowVersion: NonNegativeIntegerSchema,
    created: z.boolean(),
  })
  .strict();

/**
 * Durable first half of the signed result-delivery operation. The device gateway must write
 * exactly these bytes to exactly this private object key, or inspect an existing object and
 * prove it is identical, before asking the database to finalize the artifact.
 */
export const JobDeliveryPreparationSchema = z
  .object({
    preparationVersion: z.literal("agng-egress-delivery-preparation-v1"),
    operationId: UuidSchema,
    requestSha256: Sha256HexSchema,
    deliveryId: UuidSchema,
    artifactId: UuidSchema,
    jobId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    contentType: z.literal("text/markdown"),
    bytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
    sha256: Sha256HexSchema,
    state: z.enum(["pending_write", "finalized"]),
    preparedAt: IsoDateTimeSchema,
    writeNotAfter: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((preparation, context) => {
    if (preparation.artifactId !== preparation.deliveryId) {
      context.addIssue({
        code: "custom",
        path: ["artifactId"],
        message: "Prepared artifact identity must equal the signed delivery identity",
      });
    }
    if (Date.parse(preparation.writeNotAfter) <= Date.parse(preparation.preparedAt)) {
      context.addIssue({
        code: "custom",
        path: ["writeNotAfter"],
        message: "Prepared object write window must end after preparation",
      });
    }
  });

export const PairingConfirmationResultSchema = z
  .object({
    resultVersion: z.literal("agng-pairing-confirmation-v1"),
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    publicKeySha256: Sha256HexSchema,
    status: z.literal("active"),
    pairedAt: IsoDateTimeSchema,
    requiresSessionRefresh: z.literal(true),
  })
  .strict();

export const IngressUploadCapabilitySchema = z
  .object({
    capabilityVersion: z.literal("agng-ingress-upload-capability-v1"),
    method: z.literal("PUT"),
    url: z.url({ protocol: /^https$/ }).max(2_048),
    token: OpaqueSignedTokenSchema,
    expiresAt: IsoDateTimeSchema,
    contentType: z.string().min(3).max(100),
    maximumBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
  })
  .strict();

/** Server-only pre-provider authorization. Persisted not-after must be armed before minting. */
export const IngressUploadCapabilityAuthorizationSchema = z
  .object({
    authorizationVersion: z.literal("agng-ingress-upload-capability-authorization-v1"),
    uploadId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    rowVersion: NonNegativeIntegerSchema,
    contentType: z.string().min(3).max(100),
    maximumBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    providerWriteCapabilityNotAfter: IsoDateTimeSchema,
  })
  .strict();

export const PendingUploadValidationAuthorizationSchema = z
  .object({
    authorizationVersion: z.literal("agng-upload-validation-authorization-v1"),
    uploadId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    expectedBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    expectedSha256: Sha256HexSchema,
    declaredMediaType: z.string().min(3).max(100),
    rowVersion: NonNegativeIntegerSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict();

/** Server-only descriptor consumed by the storage adapter to mint one read-only capability. */
export const IngressDownloadAuthorizationSchema = z
  .object({
    authorizationVersion: z.literal("agng-ingress-download-authorization-v1"),
    authorizationId: UuidSchema,
    deviceId: UuidSchema,
    jobId: UuidSchema,
    uploadId: UuidSchema,
    objectId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    expectedBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    expectedSha256: Sha256HexSchema,
    expectedMediaType: z.string().min(1).max(100),
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((authorization) => authorization.objectId === authorization.uploadId, {
    path: ["objectId"],
    message: "Ingress authorization object identity mismatch",
  });

/** Exact bridge response after the storage adapter mints a one-object signed read URL. */
export const IngressDownloadCapabilitySchema = z
  .object({
    capabilityVersion: z.literal("agng-ingress-download-capability-v1"),
    authorizationId: UuidSchema,
    method: z.literal("GET"),
    url: z.url({ protocol: /^https$/ }).max(2_048),
    expiresAt: IsoDateTimeSchema,
    jobId: UuidSchema,
    uploadId: UuidSchema,
    objectId: UuidSchema,
    expectedBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    expectedSha256: Sha256HexSchema,
    expectedMediaType: z.string().min(1).max(100),
  })
  .strict()
  .refine((capability) => capability.objectId === capability.uploadId, {
    path: ["objectId"],
    message: "Ingress capability object identity mismatch",
  });

/** One-job, one-use provider descriptor. It intentionally contains no provider credential. */
export const ProviderExecutionAuthorizationSchema = z
  .object({
    authorizationVersion: z.literal("agng-provider-execution-authorization-v1"),
    authorizationId: UuidSchema,
    deviceId: UuidSchema,
    jobId: UuidSchema,
    internalMemberId: UuidSchema,
    leaseTokenSha256: Sha256HexSchema,
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    claimEnvelopeSha256: Sha256HexSchema,
    frozenProfile: FrozenProcessingProfileSchema,
    requestKind: JobRequestKindSchema,
    modelPolicy: ProviderModelPolicySchema,
    maximumInputTokens: z.number().int().positive().max(200_000),
    maximumOutputTokens: z.number().int().positive().max(100_000),
    maximumTotalTokens: z.number().int().positive().max(300_000),
    maximumMicrousd: z.number().int().positive().max(100_000_000),
    authorizationSha256: Sha256HexSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(
    (authorization) =>
      authorization.maximumTotalTokens ===
      authorization.maximumInputTokens + authorization.maximumOutputTokens,
    {
      path: ["maximumTotalTokens"],
      message: "Total token ceiling must equal the input and output ceilings",
    },
  );

export const ProviderExecutionSettlementSchema = z
  .object({
    settlementVersion: z.literal("agng-provider-execution-settlement-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    authorizationSha256: Sha256HexSchema,
    authorizedJobRowVersion: NonNegativeIntegerSchema,
    settlementJobRowVersion: NonNegativeIntegerSchema,
    /** Exact cloud job state observed under the settlement transaction's job lock. */
    authoritativeJobState: JobStateSchema,
    outcome: z.enum(["settled", "idempotent"]),
    inputTokens: NonNegativeIntegerSchema,
    outputTokens: NonNegativeIntegerSchema,
    totalTokens: NonNegativeIntegerSchema,
    actualMicrousd: NonNegativeIntegerSchema,
    providerResultSha256: Sha256HexSchema,
    settledAt: IsoDateTimeSchema,
  })
  .strict()
  .refine(
    (settlement) => settlement.totalTokens === settlement.inputTokens + settlement.outputTokens,
    {
      path: ["totalTokens"],
      message: "Provider total tokens must equal input plus output tokens",
    },
  );

export const ProviderExecutionStartSchema = z
  .object({
    startVersion: z.literal("agng-provider-execution-start-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    outcome: z.enum(["started", "idempotent"]),
    providerRequestSha256: Sha256HexSchema,
    startedAt: IsoDateTimeSchema,
  })
  .strict();

export const ProviderAuthorizationReleaseSchema = z
  .object({
    releaseVersion: z.literal("agng-provider-authorization-release-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    outcome: z.enum(["released", "idempotent"]),
    releaseReason: z.literal("expired_unused"),
    releaseEvidenceSha256: Sha256HexSchema,
    releasedAt: IsoDateTimeSchema,
  })
  .strict();

export const ProviderExecutionAbortSchema = z
  .object({
    abortVersion: z.literal("agng-provider-execution-abort-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    outcome: z.enum(["aborted", "idempotent"]),
    abortReason: z.literal("aborted_before_provider_call"),
    abortEvidenceSha256: Sha256HexSchema,
    abortedAt: IsoDateTimeSchema,
  })
  .strict();

export const ProviderExecutionUncertaintySchema = z
  .object({
    uncertaintyVersion: z.literal("agng-provider-execution-uncertainty-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    incidentId: UuidSchema,
    jobRowVersion: NonNegativeIntegerSchema,
    outcome: z.enum(["recorded", "idempotent"]),
    uncertaintyReason: ProviderExecutionUncertaintyReasonSchema,
    uncertaintyEvidenceSha256: Sha256HexSchema,
    providerSpendPaused: z.literal(true),
    recordedAt: IsoDateTimeSchema,
  })
  .strict();

const SnapshotBaseSchema = z
  .object({
    id: UuidSchema,
    rowVersion: NonNegativeIntegerSchema,
    updatedAt: IsoDateTimeSchema,
  })
  .strict();

export const ControlSnapshotBodySchema = z
  .object({
    snapshotVersion: z.literal("agng-control-snapshot-v1"),
    generatedAt: IsoDateTimeSchema,
    nextCursor: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
    globalControls: z
      .object({
        rowVersion: NonNegativeIntegerSchema,
        intakeState: z.enum(["active", "paused", "maintenance", "read_only"]),
        providerSpendPaused: z.boolean(),
        safetyState: z.enum(["healthy", "informational", "warning", "intake_paused", "exhausted"]),
        usageAllocationUnits: NonNegativeIntegerSchema,
        usageConsumedUnits: NonNegativeIntegerSchema,
        currentPrivacyVersion: z.string().min(1).max(64).optional(),
        currentTermsVersion: z.string().min(1).max(64).optional(),
        updatedAt: IsoDateTimeSchema,
      })
      .strict(),
    quotaProfiles: z
      .array(
        SnapshotBaseSchema.extend({
          code: SafeCodeSchema,
          version: z.number().int().positive(),
          state: z.enum(["draft", "active", "retired"]),
          definitionChecksum: Sha256HexSchema,
          maxFileBytes: z
            .number()
            .int()
            .positive()
            .max(10 * 1024 * 1024),
          maxFilesPerJob: z.number().int().positive(),
          maxPendingIngressBytes: NonNegativeIntegerSchema,
          maxRetainedSources: NonNegativeIntegerSchema,
          maxActiveJobs: NonNegativeIntegerSchema,
          maxQueuedOrRunningJobs: NonNegativeIntegerSchema,
          maxProviderJobsPerDay: NonNegativeIntegerSchema,
          maxResultBytes: z
            .number()
            .int()
            .positive()
            .max(2 * 1024 * 1024),
          providerTokenLimit: NonNegativeIntegerSchema,
          providerBudgetMicrousd: NonNegativeIntegerSchema,
        }).strict(),
      )
      .max(50),
    members: z
      .array(
        SnapshotBaseSchema.extend({
          status: AccountStatusSchema,
          quotaProfileId: UuidSchema.optional(),
          quotaProfileVersion: z.number().int().positive().optional(),
          quotaDefinitionChecksum: Sha256HexSchema.optional(),
          providerAllowance: z
            .object({
              jobsPerDay: NonNegativeIntegerSchema,
              tokensPerDay: NonNegativeIntegerSchema,
              budgetMicrousd: NonNegativeIntegerSchema,
              enabled: z.boolean(),
            })
            .strict()
            .optional(),
        }).strict(),
      )
      .max(50),
    uploads: z
      .array(
        SnapshotBaseSchema.extend({
          memberId: UuidSchema,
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
        }).strict(),
      )
      .max(50),
    jobs: z
      .array(
        SnapshotBaseSchema.extend({
          memberId: UuidSchema,
          state: z.enum([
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
          ]),
          providerBearing: z.boolean(),
        }).strict(),
      )
      .max(50),
    devices: z
      .array(
        SnapshotBaseSchema.extend({
          status: DeviceStatusSchema,
          keyVersion: KeyVersionSchema,
        }).strict(),
      )
      .max(50),
    processingProfiles: z
      .array(
        SnapshotBaseSchema.extend({
          familyId: UuidSchema,
          version: z.number().int().positive(),
          state: z.enum(["draft", "published", "revoked"]),
          checksum: Sha256HexSchema,
          displayName: z.string().min(1).max(120),
          allowedSourceModes: z
            .array(
              z.enum(["member_uploads", "published_corpus", "published_corpus_and_member_uploads"]),
            )
            .min(1)
            .max(3),
          allowedRequestKinds: z
            .array(
              z.enum([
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
              ]),
            )
            .min(1)
            .max(10),
          retrievalLimit: z.number().int().min(1).max(40),
          outputCharacterLimit: z.number().int().min(256).max(200_000),
          citationExcerptLimit: NonNegativeIntegerSchema.max(4_000),
          providerTokenLimit: NonNegativeIntegerSchema,
          providerBudgetMicrousd: NonNegativeIntegerSchema,
          semanticProcessingAllowed: z.boolean(),
          ontologyChecksum: Sha256HexSchema,
          terminologyChecksum: Sha256HexSchema,
          readingProtocolChecksum: Sha256HexSchema,
          systemPromptChecksum: Sha256HexSchema,
          modelPolicy: ProviderModelPolicySchema,
          maxInputTokens: z.number().int().positive().max(200_000),
          maxOutputTokens: z.number().int().positive().max(100_000),
        }).strict(),
      )
      .max(50),
    sourceReleases: z
      .array(
        SnapshotBaseSchema.extend({
          familyId: UuidSchema,
          processingProfileId: UuidSchema,
          version: z.number().int().positive(),
          state: z.enum(["draft", "published", "revoked"]),
          checksum: Sha256HexSchema,
          sourceCount: NonNegativeIntegerSchema.max(100),
          aliases: z
            .array(
              z
                .object({
                  aliasId: UuidSchema,
                  opaqueAlias: z
                    .string()
                    .min(1)
                    .max(128)
                    .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/),
                  publicTitle: z.string().min(1).max(240),
                  revisionChecksum: Sha256HexSchema,
                  citationExcerptLimit: NonNegativeIntegerSchema.max(4_000),
                })
                .strict(),
            )
            .max(100),
        }).strict(),
      )
      .max(50),
    deletions: z
      .array(
        SnapshotBaseSchema.extend({
          memberId: UuidSchema,
          cloudState: z.enum(["pending", "running", "complete", "failed_retryable"]),
          storageState: z.enum(["pending", "running", "complete", "failed_retryable"]),
          identityState: z.enum([
            "not_applicable",
            "pending",
            "running",
            "complete",
            "failed_retryable",
          ]),
          localState: z.enum([
            "not_applicable",
            "pending",
            "sent",
            "acknowledged",
            "failed_retryable",
          ]),
        }).strict(),
      )
      .max(50),
    outbox: z
      .array(
        SnapshotBaseSchema.extend({
          commandKind: z.enum([
            "reconcile_local_job",
            "retry_canonical_delivery",
            "cancel_local_job",
            "delete_local_member_data",
          ]),
          state: z.enum(["pending", "leased", "acknowledged", "expired"]),
          targetId: UuidSchema,
        }).strict(),
      )
      .max(50),
    tombstones: z
      .array(
        z
          .object({
            sequence: z.string().regex(/^[1-9][0-9]{0,18}$/),
            resourceKind: z.enum([
              "member",
              "upload",
              "job",
              "device",
              "quota_profile",
              "processing_profile",
              "source_release",
              "deletion",
              "outbox",
            ]),
            resourceId: UuidSchema,
            rowVersion: NonNegativeIntegerSchema,
            changedAt: IsoDateTimeSchema,
          })
          .strict(),
      )
      .max(50),
  })
  .strict();

export function canonicalControlSnapshotBody(
  input: z.input<typeof ControlSnapshotBodySchema>,
): string {
  const body = ControlSnapshotBodySchema.parse(input);
  return canonicalizeJson(body as JsonValue);
}

export function controlSnapshotChecksum(input: z.input<typeof ControlSnapshotBodySchema>): string {
  return createHash("sha256").update(canonicalControlSnapshotBody(input), "utf8").digest("hex");
}

export const ControlSnapshotProjectionSchema = ControlSnapshotBodySchema.extend({
  snapshotChecksum: Sha256HexSchema,
})
  .strict()
  .superRefine((snapshot, context) => {
    const { snapshotChecksum, ...body } = snapshot;
    if (controlSnapshotChecksum(body) !== snapshotChecksum) {
      context.addIssue({
        code: "custom",
        path: ["snapshotChecksum"],
        message: "Control snapshot checksum does not match its canonical body",
      });
    }
  });

export const MemberMutationResultSchema = z.discriminatedUnion("operation", [
  z
    .object({
      operation: z.literal("initiate_upload"),
      uploadId: UuidSchema,
      created: z.boolean(),
      rowVersion: NonNegativeIntegerSchema,
      ingress: IngressUploadCapabilitySchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("complete_upload"),
      uploadId: UuidSchema,
      state: z.enum(["ready", "quarantined"]),
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("accept_policies"),
      currentPolicyAccepted: z.literal(true),
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({ operation: z.literal("submit_job"), jobId: UuidSchema, created: z.boolean() })
    .strict(),
  z
    .object({
      operation: z.literal("cancel_job"),
      jobId: UuidSchema,
      state: z.enum(["cancel_requested", "cancelled"]),
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("save_named_memory"),
      memoryId: UuidSchema,
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("forget_named_memory"),
      memoryId: UuidSchema,
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.enum(["pin_artifact", "unpin_artifact"]),
      artifactId: UuidSchema,
      pinned: z.boolean(),
      state: z.literal("available"),
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("request_artifact_deletion"),
      artifactId: UuidSchema,
      state: z.literal("deleting"),
      rowVersion: NonNegativeIntegerSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal("request_account_deletion"),
      deletionId: UuidSchema,
      created: z.boolean(),
    })
    .strict(),
]);

export type AccountStatus = z.infer<typeof AccountStatusSchema>;
export type DeviceStatus = z.infer<typeof DeviceStatusSchema>;
export type MemberMutationEnvelope = z.infer<typeof MemberMutationEnvelopeSchema>;
export type BridgeOperation = z.infer<typeof BridgeOperationSchema>;
export type BridgeOperationEnvelope = z.infer<typeof BridgeOperationEnvelopeSchema>;
export type PairingEnrollment = z.infer<typeof PairingEnrollmentSchema>;
export type PairingChallenge = z.infer<typeof PairingChallengeSchema>;
export type PairingProof = z.infer<typeof PairingProofSchema>;
export type ClaimMailboxResponse = z.infer<typeof ClaimMailboxResponseSchema>;
export type IngressUploadCapability = z.infer<typeof IngressUploadCapabilitySchema>;
export type IngressUploadCapabilityAuthorization = z.infer<
  typeof IngressUploadCapabilityAuthorizationSchema
>;
export type PendingUploadValidationAuthorization = z.infer<
  typeof PendingUploadValidationAuthorizationSchema
>;
export type IngressDownloadAuthorization = z.infer<typeof IngressDownloadAuthorizationSchema>;
export type IngressDownloadCapability = z.infer<typeof IngressDownloadCapabilitySchema>;
export type ProviderExecutionAuthorization = z.infer<typeof ProviderExecutionAuthorizationSchema>;
export type ProviderExecutionStart = z.infer<typeof ProviderExecutionStartSchema>;
export type ProviderAuthorizationRelease = z.infer<typeof ProviderAuthorizationReleaseSchema>;
export type ProviderExecutionAbort = z.infer<typeof ProviderExecutionAbortSchema>;
export type ProviderExecutionUncertainty = z.infer<typeof ProviderExecutionUncertaintySchema>;
export type ProviderExecutionSettlement = z.infer<typeof ProviderExecutionSettlementSchema>;
export type ControlSnapshotProjection = z.infer<typeof ControlSnapshotProjectionSchema>;
export type MemberMutationResult = z.infer<typeof MemberMutationResultSchema>;
export type DeviceHeartbeatResult = z.infer<typeof DeviceHeartbeatResultSchema>;
export type DeviceMutationResult = z.infer<typeof DeviceMutationResultSchema>;
export type LeaseRenewalResult = z.infer<typeof LeaseRenewalResultSchema>;
export type JobAdvanceResult = z.infer<typeof JobAdvanceResultSchema>;
export type JobDeliveryResult = z.infer<typeof JobDeliveryResultSchema>;
export type JobDeliveryPreparation = z.infer<typeof JobDeliveryPreparationSchema>;
export type PairingConfirmationResult = z.infer<typeof PairingConfirmationResultSchema>;
