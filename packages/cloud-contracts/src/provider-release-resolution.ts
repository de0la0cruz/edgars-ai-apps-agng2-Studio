import { z } from "zod";

import { ProviderAuthorizationReleaseSchema } from "./member-device.js";
import { IsoDateTimeSchema, Sha256HexSchema, UuidSchema } from "./primitives.js";

/** Typed reconciliation when cloud maintenance released an unstarted authorization first. */
export const ProviderAuthorizationAlreadyReleasedUnusedSchema = z
  .object({
    releaseVersion: z.literal("agng-provider-authorization-release-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    outcome: z.literal("already_released_unused"),
    releaseReason: z.literal("expired_unused"),
    releaseEvidenceSha256: Sha256HexSchema,
    releasedAt: IsoDateTimeSchema,
  })
  .strict();

export const ProviderAuthorizationReleaseResolutionSchema = z.union([
  ProviderAuthorizationReleaseSchema,
  ProviderAuthorizationAlreadyReleasedUnusedSchema,
]);

export type ProviderAuthorizationReleaseResolution = z.infer<
  typeof ProviderAuthorizationReleaseResolutionSchema
>;
