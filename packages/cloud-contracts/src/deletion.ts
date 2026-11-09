import { z } from "zod";

import {
  EventSequenceSchema,
  IdempotencyKeySchema,
  IsoDateTimeSchema,
  NonNegativeIntegerSchema,
  SafeCodeSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";

export const DeletionSagaStates = [
  "requested",
  "access_blocked",
  "cloud_deleting",
  "pending_local",
  "local_reconciling",
  "completed",
  "failed_retryable",
] as const;
export const DeletionSagaStateSchema = z.enum(DeletionSagaStates);
export type DeletionSagaState = (typeof DeletionSagaStates)[number];

const LEGAL_DELETION_TRANSITIONS = {
  requested: ["access_blocked", "failed_retryable"],
  access_blocked: ["cloud_deleting", "failed_retryable"],
  cloud_deleting: ["pending_local", "failed_retryable"],
  pending_local: ["local_reconciling", "failed_retryable"],
  local_reconciling: ["completed", "pending_local", "failed_retryable"],
  completed: [],
  failed_retryable: ["access_blocked", "cloud_deleting", "pending_local", "local_reconciling"],
} as const satisfies Record<DeletionSagaState, readonly DeletionSagaState[]>;

export function isDeletionTransitionAllowed(
  from: DeletionSagaState,
  to: DeletionSagaState,
): boolean {
  return (LEGAL_DELETION_TRANSITIONS[from] as readonly DeletionSagaState[]).includes(to);
}

export const DeletionPhaseStatusSchema = z.enum([
  "not_started",
  "pending",
  "complete",
  "failed_retryable",
]);

export const DeletionStatusProjectionSchema = z
  .object({
    projectionVersion: z.literal("agng-deletion-v1"),
    deletionId: UuidSchema,
    state: DeletionSagaStateSchema,
    access: DeletionPhaseStatusSchema,
    cloudMetadata: DeletionPhaseStatusSchema,
    cloudStorage: DeletionPhaseStatusSchema,
    identityAccount: DeletionPhaseStatusSchema,
    localData: DeletionPhaseStatusSchema,
    overallComplete: z.boolean(),
    safeStatusCode: SafeCodeSchema,
    requestedAt: IsoDateTimeSchema,
    updatedAt: IsoDateTimeSchema,
    completedAt: IsoDateTimeSchema.optional(),
  })
  .strict()
  .superRefine((projection, context) => {
    const allComplete = [
      projection.access,
      projection.cloudMetadata,
      projection.cloudStorage,
      projection.identityAccount,
      projection.localData,
    ].every((phase) => phase === "complete");
    if (
      projection.overallComplete !== allComplete ||
      projection.overallComplete !== (projection.state === "completed")
    ) {
      context.addIssue({
        code: "custom",
        path: ["overallComplete"],
        message:
          "Overall deletion is complete only after every cloud, Identity, and local phase completes",
      });
    }
    if (projection.state === "completed" && projection.completedAt === undefined) {
      context.addIssue({
        code: "custom",
        path: ["completedAt"],
        message: "A completed deletion requires a completion timestamp",
      });
    }
  });

export const PseudonymousLocalDeletionCommandSchema = z
  .object({
    commandVersion: z.literal("agng-local-deletion-command-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("delete_local_member_data"),
    deletionId: UuidSchema,
    internalMemberId: UuidSchema,
    idempotencyKey: IdempotencyKeySchema,
    eventSequence: EventSequenceSchema,
    commandSha256: Sha256HexSchema,
    requestedAt: IsoDateTimeSchema,
    expiresAt: IsoDateTimeSchema,
  })
  .strict()
  .refine((command) => Date.parse(command.expiresAt) > Date.parse(command.requestedAt), {
    path: ["expiresAt"],
    message: "Deletion command expiry must follow request time",
  });

export const LocalDeletionAcknowledgementSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    operation: z.literal("acknowledge_local_member_deletion"),
    deletionId: UuidSchema,
    internalMemberId: UuidSchema,
    idempotencyKey: IdempotencyKeySchema,
    deletedCounts: z
      .object({
        sources: NonNegativeIntegerSchema,
        normalizedObjects: NonNegativeIntegerSchema,
        conversations: NonNegativeIntegerSchema,
        artifacts: NonNegativeIntegerSchema,
        memories: NonNegativeIntegerSchema,
        providerMappings: NonNegativeIntegerSchema,
      })
      .strict(),
    inventoryChecksum: Sha256HexSchema,
    acknowledgedAt: IsoDateTimeSchema,
  })
  .strict();

export const DeviceRevocationSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    deviceId: UuidSchema,
    revocationId: UuidSchema,
    reasonCode: SafeCodeSchema,
    revokedAt: IsoDateTimeSchema,
    effectiveImmediately: z.literal(true),
  })
  .strict();

export type DeletionStatusProjection = z.infer<typeof DeletionStatusProjectionSchema>;
