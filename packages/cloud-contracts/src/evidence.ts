import { z } from "zod";

import {
  IsoDateTimeSchema,
  KeyVersionSchema,
  PositiveIntegerSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";

export const LocalAcceptanceEvidenceSchema = z
  .object({
    evidenceVersion: z.literal("agng-local-acceptance-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    evidenceId: UuidSchema,
    jobId: UuidSchema,
    internalMemberId: UuidSchema,
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    leaseTokenSha256: Sha256HexSchema,
    jobEnvelopeSha256: Sha256HexSchema,
    localMappingKeySha256: Sha256HexSchema,
    outcome: z.enum(["accepted_local", "duplicate_local_mapping"]),
    acceptedAt: IsoDateTimeSchema,
  })
  .strict();

export const DeliveryEvidenceSchema = z
  .object({
    evidenceVersion: z.literal("agng-delivery-v1"),
    protocolVersion: SupportedProtocolVersionSchema,
    evidenceId: UuidSchema,
    deliveryId: UuidSchema,
    outboxId: UuidSchema,
    attempt: PositiveIntegerSchema.max(100),
    jobId: UuidSchema,
    internalMemberId: UuidSchema,
    deviceId: UuidSchema,
    keyVersion: KeyVersionSchema,
    leaseTokenSha256: Sha256HexSchema,
    acceptanceEvidenceSha256: Sha256HexSchema,
    canonicalLocalResultSha256: Sha256HexSchema,
    safeProjectionSha256: Sha256HexSchema,
    provenanceSha256: Sha256HexSchema,
    createdAt: IsoDateTimeSchema,
  })
  .strict();

export type LocalAcceptanceEvidence = z.infer<typeof LocalAcceptanceEvidenceSchema>;
export type DeliveryEvidence = z.infer<typeof DeliveryEvidenceSchema>;
