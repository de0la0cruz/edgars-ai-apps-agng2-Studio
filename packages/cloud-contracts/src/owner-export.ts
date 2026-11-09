import { z } from "zod";

import { OpaqueStorageObjectKeySchema } from "./jobs.js";
import { OwnerActionResultSchema, OwnerMemberExportReceiptSchema } from "./control.js";
import {
  IsoDateTimeSchema,
  OpaqueSignedTokenSchema,
  PositiveIntegerSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { canonicalizeJson, sha256Hex } from "./signing.js";

const NullableIsoDateTimeSchema = IsoDateTimeSchema.nullable();
const BoundedJsonObjectSchema = z.record(z.string(), z.json());

export const OwnerMemberExportDocumentSchema = z
  .object({
    exportVersion: z.literal("agng-member-export-v1"),
    exportId: UuidSchema,
    internalMemberId: UuidSchema,
    generatedAt: IsoDateTimeSchema,
    profile: z
      .object({
        displayName: z.string().max(120),
        locale: z.string().min(2).max(64),
        timezone: z.string().min(1).max(64),
        accessibilityPreferences: BoundedJsonObjectSchema,
      })
      .strict(),
    settings: z
      .object({
        conversationProjectionEnabled: z.boolean(),
        memoryEnabled: z.boolean(),
        defaultRetentionDays: z.number().int().min(1).max(365),
        preferences: BoundedJsonObjectSchema,
      })
      .strict(),
    policyAcceptance: z
      .object({
        privacyVersionAccepted: z.string().max(64).nullable(),
        termsVersionAccepted: z.string().max(64).nullable(),
        acceptedAt: NullableIsoDateTimeSchema,
      })
      .strict(),
    uploads: z
      .array(
        z
          .object({
            uploadId: UuidSchema,
            displayName: z.string().min(1).max(240),
            declaredMediaType: z.string().min(3).max(120),
            detectedMediaType: z.string().min(3).max(120).nullable(),
            declaredBytes: z
              .number()
              .int()
              .positive()
              .max(10 * 1024 * 1024),
            actualBytes: z
              .number()
              .int()
              .nonnegative()
              .max(10 * 1024 * 1024)
              .nullable(),
            contentSha256: Sha256HexSchema.nullable(),
            state: z.string().min(1).max(64),
            retentionExpiresAt: IsoDateTimeSchema,
            createdAt: IsoDateTimeSchema,
            updatedAt: IsoDateTimeSchema,
            manifest: z
              .object({
                expectedSha256: Sha256HexSchema,
                expectedBytes: z
                  .number()
                  .int()
                  .positive()
                  .max(10 * 1024 * 1024),
                validationState: z.string().min(1).max(64),
                validatedAt: NullableIsoDateTimeSchema,
              })
              .strict()
              .nullable(),
          })
          .strict(),
      )
      .max(10_000),
    jobs: z
      .array(
        z
          .object({
            jobId: UuidSchema,
            requestKind: z.string().min(1).max(64),
            providerBearing: z.boolean(),
            status: z.string().min(1).max(64),
            attemptCount: z.number().int().nonnegative().max(10),
            safeErrorCode: z.string().max(80).nullable(),
            createdAt: IsoDateTimeSchema,
            updatedAt: IsoDateTimeSchema,
            completedAt: NullableIsoDateTimeSchema,
          })
          .strict(),
      )
      .max(10_000),
    artifacts: z
      .array(
        z
          .object({
            artifactId: UuidSchema,
            jobId: UuidSchema,
            artifactType: z.string().min(1).max(64),
            documentSha256: Sha256HexSchema,
            documentBytes: z
              .number()
              .int()
              .positive()
              .max(2 * 1024 * 1024),
            provenanceSummary: BoundedJsonObjectSchema,
            state: z.string().min(1).max(64),
            createdAt: IsoDateTimeSchema,
            deletedAt: NullableIsoDateTimeSchema,
          })
          .strict(),
      )
      .max(10_000),
    namedMemory: z
      .array(
        z
          .object({
            memoryId: UuidSchema,
            artifactId: UuidSchema.nullable(),
            label: z.string().min(1).max(160),
            state: z.string().min(1).max(64),
            projectionSha256: Sha256HexSchema.nullable(),
            savedAt: IsoDateTimeSchema,
            forgottenAt: NullableIsoDateTimeSchema,
          })
          .strict(),
      )
      .max(10_000),
    deletionState: z
      .array(
        z
          .object({
            deletionId: UuidSchema,
            requestKind: z.string().min(1).max(64),
            cloudState: z.string().min(1).max(64),
            storageState: z.string().min(1).max(64),
            identityState: z.string().min(1).max(64),
            localState: z.string().min(1).max(64),
            requestedAt: IsoDateTimeSchema,
            completedAt: NullableIsoDateTimeSchema,
          })
          .strict(),
      )
      .max(1_000),
    safeAuditHistory: z
      .array(
        z
          .object({
            action: z.string().min(1).max(80),
            resourceKind: z.string().min(1).max(80),
            resourceId: UuidSchema.nullable(),
            reasonCode: z.string().max(80).nullable(),
            occurredAt: IsoDateTimeSchema,
          })
          .strict(),
      )
      .max(10_000),
    localItemsDisclosure: z.literal(
      "Canonical local-only request, source, and result bodies are unavailable while the owner station is offline.",
    ),
  })
  .strict();

function validateCanonicalExportDocument(
  binding: {
    readonly canonicalDocument: string;
    readonly documentSha256: string;
    readonly documentBytes: number;
    readonly recordCount: number;
    readonly exportId: string;
    readonly internalMemberId: string;
  },
  context: z.RefinementCtx,
): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(binding.canonicalDocument);
  } catch {
    context.addIssue({
      code: "custom",
      path: ["canonicalDocument"],
      message: "Export document must be JSON",
    });
    return;
  }
  const documentResult = OwnerMemberExportDocumentSchema.safeParse(parsed);
  if (!documentResult.success) {
    context.addIssue({
      code: "custom",
      path: ["canonicalDocument"],
      message: "Export document violates its strict schema",
    });
    return;
  }
  const canonical = canonicalizeJson(documentResult.data);
  if (canonical !== binding.canonicalDocument) {
    context.addIssue({
      code: "custom",
      path: ["canonicalDocument"],
      message: "Export document must use canonical JSON",
    });
  }
  if (Buffer.byteLength(canonical, "utf8") !== binding.documentBytes) {
    context.addIssue({
      code: "custom",
      path: ["documentBytes"],
      message: "Export byte count does not match the canonical document",
    });
  }
  if (sha256Hex(canonical) !== binding.documentSha256) {
    context.addIssue({
      code: "custom",
      path: ["documentSha256"],
      message: "Export digest does not match the canonical document",
    });
  }
  const expectedRecordCount =
    4 +
    documentResult.data.uploads.length +
    documentResult.data.jobs.length +
    documentResult.data.artifacts.length +
    documentResult.data.namedMemory.length +
    documentResult.data.deletionState.length +
    documentResult.data.safeAuditHistory.length;
  if (binding.recordCount !== expectedRecordCount) {
    context.addIssue({
      code: "custom",
      path: ["recordCount"],
      message: "Export record count does not match the strict document",
    });
  }
  if (
    binding.exportId !== documentResult.data.exportId ||
    binding.internalMemberId !== documentResult.data.internalMemberId
  ) {
    context.addIssue({
      code: "custom",
      path: ["canonicalDocument"],
      message: "Export document identity does not match its envelope",
    });
  }
}

export const OwnerMemberExportClaimSchema = z
  .object({
    claimVersion: z.literal("agng-owner-member-export-claim-v1"),
    claimId: UuidSchema,
    commandId: UuidSchema,
    exportId: UuidSchema,
    internalMemberId: UuidSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    mediaType: z.literal("application/json"),
    canonicalDocument: z
      .string()
      .min(2)
      .max(2 * 1024 * 1024),
    documentSha256: Sha256HexSchema,
    documentBytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
    recordCount: z.number().int().nonnegative().max(10_000),
    expectedActionRowVersion: PositiveIntegerSchema,
    expectedMemberRowVersion: PositiveIntegerSchema,
    attempt: z.number().int().positive().max(10),
    claimToken: OpaqueSignedTokenSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((claim, context) => {
    validateCanonicalExportDocument(claim, context);
  });

export const OwnerMemberExportRetrievalSchema = z
  .object({
    resultVersion: z.literal("agng-owner-member-export-retrieval-v1"),
    commandId: UuidSchema,
    exportId: UuidSchema,
    internalMemberId: UuidSchema,
    state: z.literal("finalized"),
    canonicalDocument: z
      .string()
      .min(2)
      .max(2 * 1024 * 1024),
    documentSha256: Sha256HexSchema,
    documentBytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
    recordCount: z.number().int().nonnegative().max(10_000),
    rowVersion: PositiveIntegerSchema,
    finalizedAt: IsoDateTimeSchema,
    retentionExpiresAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((result, context) => {
    validateCanonicalExportDocument(result, context);
    if (Date.parse(result.retentionExpiresAt) <= Date.parse(result.finalizedAt)) {
      context.addIssue({
        code: "custom",
        path: ["retentionExpiresAt"],
        message: "Export retention must extend beyond finalization",
      });
    }
  });

export const OwnerMemberExportFinalizeResultSchema = z
  .object({
    resultVersion: z.literal("agng-owner-member-export-finalize-v1"),
    commandId: UuidSchema,
    exportId: UuidSchema,
    internalMemberId: UuidSchema,
    outcome: z.enum([
      "finalized",
      "idempotent",
      "deletion_cleanup_required",
      "retry_scheduled",
      "failed_terminal",
    ]),
    state: z.enum(["finalized", "deleting", "failed_retryable", "failed_terminal"]),
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    mediaType: z.literal("application/json"),
    documentSha256: Sha256HexSchema,
    documentBytes: z
      .number()
      .int()
      .positive()
      .max(2 * 1024 * 1024),
    recordCount: z.number().int().nonnegative().max(10_000),
    actionRowVersion: PositiveIntegerSchema,
    preparationRowVersion: PositiveIntegerSchema,
    ownerActionResult: OwnerMemberExportReceiptSchema.optional(),
    completedAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((result, context) => {
    const needsReceipt = result.state === "finalized";
    if (needsReceipt !== (result.ownerActionResult !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["ownerActionResult"],
        message: "Only a finalized export has a digest-valid owner action receipt",
      });
    }
    if (
      (result.outcome === "finalized" || result.outcome === "idempotent") &&
      result.state !== "finalized"
    ) {
      context.addIssue({
        code: "custom",
        path: ["state"],
        message: "A finalized or idempotent outcome requires finalized state",
      });
    }
    if (result.outcome === "deletion_cleanup_required" && result.state !== "deleting") {
      context.addIssue({
        code: "custom",
        path: ["state"],
        message: "Deletion cleanup requires deleting state",
      });
    }
    if (result.outcome === "retry_scheduled" && result.state !== "failed_retryable") {
      context.addIssue({
        code: "custom",
        path: ["state"],
        message: "A scheduled retry requires failed-retryable state",
      });
    }
    if (result.outcome === "failed_terminal" && result.state !== "failed_terminal") {
      context.addIssue({
        code: "custom",
        path: ["state"],
        message: "A terminal failure requires terminal state",
      });
    }
    if (result.ownerActionResult !== undefined) {
      const digestResult = OwnerActionResultSchema.safeParse(result.ownerActionResult);
      if (!digestResult.success) {
        context.addIssue({
          code: "custom",
          path: ["ownerActionResult", "resultSha256"],
          message: "Export receipt must have a valid canonical checksum",
        });
        return;
      }
      if (
        result.ownerActionResult.commandId !== result.commandId ||
        result.ownerActionResult.exportId !== result.exportId ||
        result.ownerActionResult.memberId !== result.internalMemberId ||
        result.ownerActionResult.state !== "finalized" ||
        result.ownerActionResult.opaqueObjectKey !== result.opaqueObjectKey ||
        result.ownerActionResult.mediaType !== result.mediaType ||
        result.ownerActionResult.documentSha256 !== result.documentSha256 ||
        result.ownerActionResult.documentBytes !== result.documentBytes ||
        result.ownerActionResult.recordCount !== result.recordCount
      ) {
        context.addIssue({
          code: "custom",
          path: ["ownerActionResult"],
          message: "Export receipt binding mismatch",
        });
      }
    }
  });

export type OwnerMemberExportDocument = z.infer<typeof OwnerMemberExportDocumentSchema>;
export type OwnerMemberExportClaim = z.infer<typeof OwnerMemberExportClaimSchema>;
export type OwnerMemberExportRetrieval = z.infer<typeof OwnerMemberExportRetrievalSchema>;
export type OwnerMemberExportFinalizeResult = z.infer<typeof OwnerMemberExportFinalizeResultSchema>;
