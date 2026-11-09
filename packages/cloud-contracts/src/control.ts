import { z } from "zod";

import {
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  KeyVersionSchema,
  RowVersionSchema,
  SafeCodeSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { ProviderModelPolicySchema } from "./provider.js";
import { canonicalizeJson, sha256Hex, type JsonValue } from "./signing.js";

export const QuotaDefinitionSchema = z
  .object({
    quotaProfileId: UuidSchema,
    code: SafeCodeSchema,
    version: z.number().int().positive().max(1_000_000),
    definitionChecksum: Sha256HexSchema,
    targetState: z.enum(["draft", "active"]),
    maxFileBytes: z
      .number()
      .int()
      .positive()
      .max(10 * 1024 * 1024),
    maxFilesPerJob: z.number().int().positive().max(20),
    maxPendingIngressBytes: z
      .number()
      .int()
      .nonnegative()
      .max(100 * 1024 * 1024),
    maxRetainedSources: z.number().int().nonnegative().max(100),
    maxActiveJobs: z.number().int().nonnegative().max(10),
    maxQueuedOrRunningJobs: z.number().int().nonnegative().max(20),
    maxProviderJobsPerDay: z.number().int().nonnegative().max(100),
    maxResultBytes: z
      .number()
      .int()
      .min(1024)
      .max(2 * 1024 * 1024),
    providerTokenLimit: z.number().int().nonnegative().max(1_000_000),
    providerBudgetMicrousd: z.number().int().nonnegative().max(100_000_000),
  })
  .strict()
  .superRefine((definition, context) => {
    const providerLimits = [
      definition.maxProviderJobsPerDay,
      definition.providerTokenLimit,
      definition.providerBudgetMicrousd,
    ];
    const providerEnabled = providerLimits.every((value) => value > 0);
    const providerDisabled = providerLimits.every((value) => value === 0);
    if (!providerEnabled && !providerDisabled) {
      context.addIssue({
        code: "custom",
        path: ["providerTokenLimit"],
        message: "Provider job, token, and budget ceilings must be enabled or disabled together",
      });
    }
  });

export const ProcessingProfileDefinitionSchema = z
  .object({
    processingProfileId: UuidSchema,
    familyId: UuidSchema,
    version: z.number().int().positive().max(1_000_000),
    displayName: z.string().trim().min(1).max(120),
    definitionChecksum: Sha256HexSchema,
    targetState: z.enum(["draft", "published"]),
    allowedSourceModes: z
      .array(z.enum(["member_uploads", "published_corpus", "published_corpus_and_member_uploads"]))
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
    citationExcerptLimit: z.number().int().nonnegative().max(4_000),
    providerTokenLimit: z.number().int().nonnegative().max(1_000_000),
    providerBudgetMicrousd: z.number().int().nonnegative().max(100_000_000),
    semanticProcessingAllowed: z.boolean(),
    ontologyChecksum: Sha256HexSchema,
    terminologyChecksum: Sha256HexSchema,
    readingProtocolChecksum: Sha256HexSchema,
    systemPromptChecksum: Sha256HexSchema,
    modelPolicy: ProviderModelPolicySchema,
    maxInputTokens: z.number().int().positive().max(200_000),
    maxOutputTokens: z.number().int().positive().max(100_000),
  })
  .strict()
  .superRefine((definition, context) => {
    const providerLimits = [definition.providerTokenLimit, definition.providerBudgetMicrousd];
    const providerEnabled = providerLimits.every((value) => value > 0);
    const providerDisabled = providerLimits.every((value) => value === 0);
    if (!providerEnabled && !providerDisabled) {
      context.addIssue({
        code: "custom",
        path: ["providerTokenLimit"],
        message: "Profile provider token and budget ceilings must be enabled or disabled together",
      });
    }
    if (definition.semanticProcessingAllowed !== providerEnabled) {
      context.addIssue({
        code: "custom",
        path: ["semanticProcessingAllowed"],
        message: "Semantic provider processing must exactly follow nonzero provider ceilings",
      });
    }
    if (
      definition.semanticProcessingAllowed &&
      definition.providerTokenLimit < definition.maxInputTokens + definition.maxOutputTokens
    ) {
      context.addIssue({
        code: "custom",
        path: ["providerTokenLimit"],
        message: "Provider token ceiling must cover the profile input and output maxima",
      });
    }
    if (!definition.semanticProcessingAllowed && definition.modelPolicy.model !== "disabled") {
      context.addIssue({
        code: "custom",
        path: ["modelPolicy", "model"],
        message: "Provider-disabled profiles must use the disabled model policy",
      });
    }
  });

export const SourceReleaseDefinitionSchema = z
  .object({
    sourceReleaseId: UuidSchema,
    familyId: UuidSchema,
    processingProfileId: UuidSchema,
    version: z.number().int().positive().max(1_000_000),
    definitionChecksum: Sha256HexSchema,
    targetState: z.enum(["draft", "published"]),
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
            publicTitle: z.string().trim().min(1).max(240),
            revisionChecksum: Sha256HexSchema,
            citationExcerptLimit: z.number().int().nonnegative().max(4_000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const utf8LengthPrefix = (value: string): string =>
  `${new TextEncoder().encode(value).byteLength}:${value}`;

export type QuotaDefinitionChecksumInput = Omit<
  z.input<typeof QuotaDefinitionSchema>,
  "definitionChecksum" | "targetState"
>;
export type ProcessingProfileDefinitionChecksumInput = Omit<
  z.input<typeof ProcessingProfileDefinitionSchema>,
  "definitionChecksum" | "targetState"
>;
export type SourceReleaseDefinitionChecksumInput = Omit<
  z.input<typeof SourceReleaseDefinitionSchema>,
  "definitionChecksum" | "targetState"
>;

/** Canonical preimage whose SHA-256 is definitionChecksum; publication state is intentionally excluded. */
export function canonicalQuotaDefinition(input: QuotaDefinitionChecksumInput): string {
  const value = QuotaDefinitionSchema.parse({
    ...input,
    targetState: "draft",
    definitionChecksum: "0".repeat(64),
  });
  return [
    "agng-quota-definition-v1",
    value.quotaProfileId,
    value.code,
    value.version,
    value.maxFileBytes,
    value.maxFilesPerJob,
    value.maxPendingIngressBytes,
    value.maxRetainedSources,
    value.maxActiveJobs,
    value.maxQueuedOrRunningJobs,
    value.maxProviderJobsPerDay,
    value.maxResultBytes,
    value.providerTokenLimit,
    value.providerBudgetMicrousd,
  ].join("|");
}

/** Canonical preimage whose SHA-256 is definitionChecksum; array order is signed and immutable. */
export function canonicalProcessingProfileDefinition(
  input: ProcessingProfileDefinitionChecksumInput,
): string {
  const value = ProcessingProfileDefinitionSchema.parse({
    ...input,
    targetState: "draft",
    definitionChecksum: "0".repeat(64),
  });
  return [
    "agng-processing-profile-definition-v1",
    value.processingProfileId,
    value.familyId,
    value.version,
    utf8LengthPrefix(value.displayName),
    value.allowedSourceModes.join(","),
    value.allowedRequestKinds.join(","),
    value.retrievalLimit,
    value.outputCharacterLimit,
    value.citationExcerptLimit,
    value.providerTokenLimit,
    value.providerBudgetMicrousd,
    value.semanticProcessingAllowed,
    value.ontologyChecksum,
    value.terminologyChecksum,
    value.readingProtocolChecksum,
    value.systemPromptChecksum,
    value.modelPolicy.id,
    value.modelPolicy.checksum,
    value.modelPolicy.model,
    value.modelPolicy.inputMicrousdPerMillionTokens,
    value.modelPolicy.outputMicrousdPerMillionTokens,
    value.maxInputTokens,
    value.maxOutputTokens,
  ].join("|");
}

/** Canonical preimage whose SHA-256 is definitionChecksum; aliases retain signed array order. */
export function canonicalSourceReleaseDefinition(
  input: SourceReleaseDefinitionChecksumInput,
): string {
  const value = SourceReleaseDefinitionSchema.parse({
    ...input,
    targetState: "draft",
    definitionChecksum: "0".repeat(64),
  });
  const aliasFields = value.aliases.flatMap((alias) => [
    alias.aliasId,
    alias.opaqueAlias,
    utf8LengthPrefix(alias.publicTitle),
    alias.revisionChecksum,
    alias.citationExcerptLimit,
  ]);
  return [
    "agng-source-release-definition-v1",
    value.sourceReleaseId,
    value.familyId,
    value.processingProfileId,
    value.version,
    ...aliasFields,
  ].join("|");
}

export function withQuotaDefinitionChecksum(
  input: QuotaDefinitionChecksumInput & { readonly targetState: "draft" | "active" },
): z.output<typeof QuotaDefinitionSchema> {
  return QuotaDefinitionSchema.parse({
    ...input,
    definitionChecksum: sha256Hex(canonicalQuotaDefinition(input)),
  });
}

export function withProcessingProfileDefinitionChecksum(
  input: ProcessingProfileDefinitionChecksumInput & { readonly targetState: "draft" | "published" },
): z.output<typeof ProcessingProfileDefinitionSchema> {
  return ProcessingProfileDefinitionSchema.parse({
    ...input,
    definitionChecksum: sha256Hex(canonicalProcessingProfileDefinition(input)),
  });
}

export function withSourceReleaseDefinitionChecksum(
  input: SourceReleaseDefinitionChecksumInput & { readonly targetState: "draft" | "published" },
): z.output<typeof SourceReleaseDefinitionSchema> {
  return SourceReleaseDefinitionSchema.parse({
    ...input,
    definitionChecksum: sha256Hex(canonicalSourceReleaseDefinition(input)),
  });
}

const OwnerCommandBase = {
  commandVersion: z.literal("agng-owner-command-v1"),
  commandId: UuidSchema,
  idempotencyKey: IdempotencyKeySchema,
  commandSha256: Sha256HexSchema,
  actorEvidenceSha256: Sha256HexSchema,
  expectedBeforeSha256: Sha256HexSchema,
  intendedAfterSha256: Sha256HexSchema,
  reasonCode: SafeCodeSchema,
  issuedAt: IsoDateTimeSchema,
} as const;

export const OwnerControlCommandSchema = z
  .discriminatedUnion("commandKind", [
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("set_member_status"),
        memberId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        targetStatus: z.enum(["active", "suspended"]),
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("assign_quota_profile"),
        memberId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        quotaProfileId: UuidSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("publish_quota_definition"),
        expectedRowVersion: RowVersionSchema.or(z.literal(0)),
        definition: QuotaDefinitionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("publish_profile_definition"),
        expectedRowVersion: RowVersionSchema.or(z.literal(0)),
        definition: ProcessingProfileDefinitionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("publish_source_release_definition"),
        expectedRowVersion: RowVersionSchema.or(z.literal(0)),
        definition: SourceReleaseDefinitionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("set_global_intake"),
        expectedRowVersion: RowVersionSchema,
        intakeState: z.enum(["active", "paused", "maintenance", "read_only"]),
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("revoke_device"),
        targetDeviceId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        expectedKeyVersion: KeyVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("begin_device_rotation"),
        ceremonyId: UuidSchema,
        targetDeviceId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        expectedKeyVersion: KeyVersionSchema,
        ownerConfirmationSha256: Sha256HexSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["reconcile_job", "retry_delivery"]),
        jobId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("pair_station"),
        enrollmentId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("re_pair_station"),
        ceremonyId: UuidSchema,
        targetDeviceId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        expectedKeyVersion: KeyVersionSchema,
        ownerConfirmationSha256: Sha256HexSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("unpair_device"),
        targetDeviceId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        expectedKeyVersion: KeyVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["reject_member", "reactivate_member", "revoke_member"]),
        memberId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["publish_profile", "revoke_profile"]),
        processingProfileId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["publish_source_release", "revoke_source_release"]),
        sourceReleaseId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("inspect_bounded_audit"),
        targetKind: z.enum(["member", "upload", "job", "artifact", "device", "deletion"]),
        targetId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["quarantine_upload", "release_upload", "delete_upload"]),
        uploadId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["cancel_job", "retry_job"]),
        jobId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["pause_provider_spend", "resume_provider_spend"]),
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("resolve_provider_uncertainty"),
        providerAuthorizationId: UuidSchema,
        jobId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        resolutionBasis: z.enum(["exact_provider_dashboard", "conservative_maximum"]),
        inputTokens: z.number().int().nonnegative().nullable(),
        outputTokens: z.number().int().nonnegative().nullable(),
        totalTokens: z.number().int().nonnegative().nullable(),
        accountedMicrousd: z.number().int().nonnegative().nullable(),
        resolutionEvidenceSha256: Sha256HexSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("export_member_data"),
        memberId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
        exportFormat: z.literal("agng-member-export-v1"),
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("initiate_account_deletion"),
        memberId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.enum(["reconcile_cleanup", "reconcile_delivery", "reconcile_deletion"]),
        targetId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
    z
      .object({
        ...OwnerCommandBase,
        commandKind: z.literal("retry_deletion"),
        deletionId: UuidSchema,
        expectedRowVersion: RowVersionSchema,
      })
      .strict(),
  ])
  .superRefine((command, context) => {
    if (command.commandKind !== "resolve_provider_uncertainty") return;
    const usage = [
      command.inputTokens,
      command.outputTokens,
      command.totalTokens,
      command.accountedMicrousd,
    ];
    if (command.resolutionBasis === "exact_provider_dashboard") {
      if (usage.some((value) => value === null)) {
        context.addIssue({
          code: "custom",
          path: ["resolutionBasis"],
          message: "Exact provider reconciliation requires all exact usage fields",
        });
      } else if (command.totalTokens !== (command.inputTokens ?? 0) + (command.outputTokens ?? 0)) {
        context.addIssue({
          code: "custom",
          path: ["totalTokens"],
          message: "Exact provider reconciliation token totals must add exactly",
        });
      }
    } else if (usage.some((value) => value !== null)) {
      context.addIssue({
        code: "custom",
        path: ["resolutionBasis"],
        message: "Conservative provider reconciliation must not claim observed usage",
      });
    }
  });

const LocalMailboxCommandBase = {
  commandVersion: z.literal("agng-local-mailbox-command-v1"),
  commandId: UuidSchema,
  jobId: UuidSchema,
  commandSha256: Sha256HexSchema,
  eventSequence: z.number().int().positive(),
  issuedAt: IsoDateTimeSchema,
  expiresAt: IsoDateTimeSchema,
} as const;

export const LocalMailboxOwnerCommandSchema = z
  .discriminatedUnion("commandKind", [
    z
      .object({
        ...LocalMailboxCommandBase,
        commandKind: z.enum(["reconcile_local_job", "retry_canonical_delivery"]),
      })
      .strict(),
    z
      .object({
        ...LocalMailboxCommandBase,
        commandKind: z.literal("cancel_local_job"),
        expectedJobRowVersion: RowVersionSchema,
        requestSha256: Sha256HexSchema,
      })
      .strict(),
  ])
  .refine((command) => Date.parse(command.expiresAt) > Date.parse(command.issuedAt), {
    path: ["expiresAt"],
    message: "Mailbox command expiry must follow issuance",
  });

export type OwnerControlCommand = z.infer<typeof OwnerControlCommandSchema>;
export type LocalMailboxOwnerCommand = z.infer<typeof LocalMailboxOwnerCommandSchema>;
export type QuotaDefinition = z.infer<typeof QuotaDefinitionSchema>;
export type ProcessingProfileDefinition = z.infer<typeof ProcessingProfileDefinitionSchema>;
export type SourceReleaseDefinition = z.infer<typeof SourceReleaseDefinitionSchema>;

export function canonicalOwnerControlCommandBody(input: OwnerControlCommand): string {
  const { commandSha256, ...body } = OwnerControlCommandSchema.parse(input);
  void commandSha256;
  return canonicalizeJson(body);
}

export function ownerControlCommandChecksum(input: OwnerControlCommand): string {
  return sha256Hex(canonicalOwnerControlCommandBody(input));
}

const OwnerActionResultBase = {
  resultVersion: z.literal("agng-owner-action-result-v1"),
  commandId: UuidSchema,
  resultSha256: Sha256HexSchema,
  completedAt: IsoDateTimeSchema,
} as const;

export const BoundedAuditFieldNameSchema = z.enum([
  "status",
  "state",
  "row_version",
  "created_at",
  "updated_at",
  "completed_at",
  "expires_at",
  "member_id",
  "job_id",
  "device_id",
  "account_status",
  "object_state",
  "request_kind",
  "artifact_type",
  "byte_count",
  "attempt_count",
  "key_version",
  "safe_failure_code",
]);

export const OwnerBoundedAuditResultSchema = z
  .object({
    ...OwnerActionResultBase,
    actionKind: z.literal("inspect_bounded_audit"),
    targetKind: z.enum(["member", "upload", "job", "artifact", "device", "deletion"]),
    targetId: UuidSchema,
    targetRowVersion: RowVersionSchema,
    safeFields: z
      .array(
        z
          .object({
            name: BoundedAuditFieldNameSchema,
            value: z.union([z.string().max(160), z.number().finite(), z.boolean(), z.null()]),
          })
          .strict(),
      )
      .max(24),
  })
  .strict();

export const OwnerMemberExportReceiptSchema = z
  .object({
    ...OwnerActionResultBase,
    actionKind: z.literal("export_member_data"),
    memberId: UuidSchema,
    exportId: UuidSchema,
    state: z.enum(["prepared", "finalized"]),
    opaqueObjectKey: z
      .string()
      .min(20)
      .max(512)
      .regex(/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/),
    mediaType: z.literal("application/json"),
    documentSha256: Sha256HexSchema,
    documentBytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
    recordCount: z.number().int().nonnegative().max(10_000),
    writeNotAfter: IsoDateTimeSchema,
    rowVersion: RowVersionSchema,
  })
  .strict();

export const OwnerCleanupReconciliationResultSchema = z
  .object({
    ...OwnerActionResultBase,
    actionKind: z.literal("reconcile_cleanup"),
    targetId: UuidSchema,
    outcome: z.enum(["completed", "retry_scheduled", "failed_terminal", "idempotent"]),
    rowVersion: RowVersionSchema,
    safeCode: SafeCodeSchema,
  })
  .strict();

export const OwnerDeletionInitiationResultSchema = z
  .object({
    ...OwnerActionResultBase,
    actionKind: z.literal("initiate_account_deletion"),
    memberId: UuidSchema,
    deletionId: UuidSchema,
    created: z.boolean(),
    memberRowVersion: RowVersionSchema,
    status: z.literal("deletion_pending"),
  })
  .strict();

const OwnerActionResultUnionSchema = z.discriminatedUnion("actionKind", [
  OwnerBoundedAuditResultSchema,
  OwnerMemberExportReceiptSchema,
  OwnerCleanupReconciliationResultSchema,
  OwnerDeletionInitiationResultSchema,
]);

export function canonicalOwnerActionResultBody(input: Record<string, unknown>): string {
  const body = { ...input };
  delete body.resultSha256;
  return canonicalizeJson(body as JsonValue);
}

export function ownerActionResultChecksum(input: Record<string, unknown>): string {
  return sha256Hex(canonicalOwnerActionResultBody(input));
}

export const OwnerActionResultSchema = OwnerActionResultUnionSchema.superRefine(
  (result, context) => {
    if (ownerActionResultChecksum(result) !== result.resultSha256) {
      context.addIssue({
        code: "custom",
        path: ["resultSha256"],
        message: "Owner action result checksum does not match its canonical body",
      });
    }
  },
);

export type OwnerActionResult = z.infer<typeof OwnerActionResultSchema>;
export type OwnerBoundedAuditResult = z.infer<typeof OwnerBoundedAuditResultSchema>;
export type OwnerMemberExportReceipt = z.infer<typeof OwnerMemberExportReceiptSchema>;
export type OwnerCleanupReconciliationResult = z.infer<
  typeof OwnerCleanupReconciliationResultSchema
>;
export type OwnerDeletionInitiationResult = z.infer<typeof OwnerDeletionInitiationResultSchema>;
