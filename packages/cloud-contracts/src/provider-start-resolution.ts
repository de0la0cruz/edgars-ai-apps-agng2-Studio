import { z } from "zod";

import { ProviderExecutionStartSchema } from "./member-device.js";
import { IsoDateTimeSchema, Sha256HexSchema, UuidSchema } from "./primitives.js";

/**
 * Exact reconciliation result for a begin-provider request retried after authorization expiry.
 * A committed start is returned as the original receipt. `expired_unused` is returned only when
 * the same operation never crossed the cloud start fence, allowing the local station to release
 * the unused authorization without guessing after a lost HTTP response.
 */
export const ProviderExecutionExpiredUnusedSchema = z
  .object({
    startVersion: z.literal("agng-provider-execution-start-resolution-v1"),
    authorizationId: UuidSchema,
    jobId: UuidSchema,
    providerRequestSha256: Sha256HexSchema,
    outcome: z.literal("expired_unused"),
    resolvedAt: IsoDateTimeSchema,
  })
  .strict();

export const ProviderExecutionStartResolutionSchema = z.union([
  ProviderExecutionStartSchema,
  ProviderExecutionExpiredUnusedSchema,
]);

export type ProviderExecutionExpiredUnused = z.infer<typeof ProviderExecutionExpiredUnusedSchema>;
export type ProviderExecutionStartResolution = z.infer<
  typeof ProviderExecutionStartResolutionSchema
>;
