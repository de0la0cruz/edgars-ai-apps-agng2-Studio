import { z } from "zod";

import {
  IsoDateTimeSchema,
  NonNegativeIntegerSchema,
  OpaqueSignedTokenSchema,
  PositiveIntegerSchema,
  SafeCodeSchema,
  UuidSchema,
} from "./primitives.js";
import { OpaqueStorageObjectKeySchema } from "./jobs.js";

export const OrdinaryStorageCleanupBucketSchema = z.enum(["ingress", "egress"]);
export const OrdinaryStorageCleanupObjectTypeSchema = z.enum([
  "member_upload",
  "result_artifact",
  "member_export",
  "orphaned_delivery",
]);
export const OrdinaryStorageCleanupReasonSchema = z.enum([
  "import_completed",
  "retention_expired",
  "quarantined",
  "owner_requested",
  "orphaned_delivery",
]);
export const OrdinaryStorageCleanupPassSchema = z.enum(["prompt_delete", "barrier_sweep"]);

/** Exact private Storage work outside the account-deletion saga. */
export const OrdinaryStorageCleanupClaimSchema = z
  .object({
    claimVersion: z.literal("agng-ordinary-storage-cleanup-claim-v1"),
    claimId: UuidSchema,
    cleanupId: UuidSchema,
    internalMemberId: UuidSchema,
    resourceId: UuidSchema,
    storageBucket: OrdinaryStorageCleanupBucketSchema,
    objectType: OrdinaryStorageCleanupObjectTypeSchema,
    reason: OrdinaryStorageCleanupReasonSchema,
    pass: OrdinaryStorageCleanupPassSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema,
    writeBarrierNotBefore: IsoDateTimeSchema,
    expectedResourceRowVersion: PositiveIntegerSchema,
    expectedCleanupRowVersion: PositiveIntegerSchema,
    attempt: z.number().int().positive().max(10),
    claimToken: OpaqueSignedTokenSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((claim, context) => {
    const ingress = claim.storageBucket === "ingress";
    if (ingress !== (claim.objectType === "member_upload")) {
      context.addIssue({
        code: "custom",
        path: ["objectType"],
        message: "Ingress cleanup is restricted to member uploads",
      });
    }
    if (!ingress && claim.pass !== "barrier_sweep") {
      context.addIssue({
        code: "custom",
        path: ["pass"],
        message: "Egress cleanup is always a post-write-barrier sweep",
      });
    }
    if (Date.parse(claim.expiresAt) <= Date.parse(claim.writeBarrierNotBefore)) {
      context.addIssue({
        code: "custom",
        path: ["expiresAt"],
        message: "A cleanup claim must expire after its write barrier",
      });
    }
  });

export const OrdinaryStorageCleanupResultSchema = z
  .object({
    resultVersion: z.literal("agng-ordinary-storage-cleanup-result-v1"),
    claimId: UuidSchema,
    cleanupId: UuidSchema,
    resourceId: UuidSchema,
    storageBucket: OrdinaryStorageCleanupBucketSchema,
    objectType: OrdinaryStorageCleanupObjectTypeSchema,
    outcome: z.enum([
      "applied",
      "already_absent",
      "retry_scheduled",
      "failed_terminal",
      "idempotent",
    ]),
    safeCode: SafeCodeSchema,
    rowVersion: NonNegativeIntegerSchema,
    completedAt: IsoDateTimeSchema.optional(),
  })
  .strict();

export const DeletionMaintenancePhaseSchema = z.enum([
  "ingress_storage",
  "egress_storage",
  "identity_mapping",
]);

/** Private maintenance-only work. Never return this through member or device routes. */
export const DeletionMaintenanceClaimSchema = z
  .object({
    claimVersion: z.literal("agng-deletion-maintenance-claim-v1"),
    claimId: UuidSchema,
    deletionId: UuidSchema,
    internalMemberId: UuidSchema,
    phase: DeletionMaintenancePhaseSchema,
    opaqueObjectKey: OpaqueStorageObjectKeySchema.optional(),
    immutableIdentitySubject: z.string().min(8).max(512).optional(),
    expectedRowVersion: PositiveIntegerSchema,
    attempt: z.number().int().positive().max(10),
    claimToken: OpaqueSignedTokenSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .superRefine((claim, context) => {
    const needsObject = claim.phase !== "identity_mapping";
    if (needsObject !== (claim.opaqueObjectKey !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["opaqueObjectKey"],
        message: "Storage phases require exactly one opaque object key",
      });
    }
    if ((claim.phase === "identity_mapping") !== (claim.immutableIdentitySubject !== undefined)) {
      context.addIssue({
        code: "custom",
        path: ["immutableIdentitySubject"],
        message: "Only the identity phase may expose the immutable identity subject",
      });
    }
  });

export const DeletionMaintenanceResultSchema = z
  .object({
    resultVersion: z.literal("agng-deletion-maintenance-result-v1"),
    claimId: UuidSchema,
    deletionId: UuidSchema,
    phase: DeletionMaintenancePhaseSchema,
    outcome: z.enum([
      "applied",
      "already_absent",
      "retry_scheduled",
      "failed_terminal",
      "idempotent",
    ]),
    safeCode: SafeCodeSchema,
    rowVersion: NonNegativeIntegerSchema,
    completedAt: IsoDateTimeSchema.optional(),
  })
  .strict();

export type DeletionMaintenancePhase = z.infer<typeof DeletionMaintenancePhaseSchema>;
export type DeletionMaintenanceClaim = z.infer<typeof DeletionMaintenanceClaimSchema>;
export type DeletionMaintenanceResult = z.infer<typeof DeletionMaintenanceResultSchema>;
export type OrdinaryStorageCleanupBucket = z.infer<typeof OrdinaryStorageCleanupBucketSchema>;
export type OrdinaryStorageCleanupObjectType = z.infer<
  typeof OrdinaryStorageCleanupObjectTypeSchema
>;
export type OrdinaryStorageCleanupReason = z.infer<typeof OrdinaryStorageCleanupReasonSchema>;
export type OrdinaryStorageCleanupPass = z.infer<typeof OrdinaryStorageCleanupPassSchema>;
export type OrdinaryStorageCleanupClaim = z.infer<typeof OrdinaryStorageCleanupClaimSchema>;
export type OrdinaryStorageCleanupResult = z.infer<typeof OrdinaryStorageCleanupResultSchema>;
