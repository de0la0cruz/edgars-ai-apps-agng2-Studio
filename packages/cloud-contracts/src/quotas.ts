import { z } from "zod";

import {
  IsoDateTimeSchema,
  NonNegativeIntegerSchema,
  PositiveIntegerSchema,
  UuidSchema,
} from "./primitives.js";

export const MEBIBYTE = 1024 * 1024;

export const CloudQuotaLimitsSchema = z
  .object({
    maxFileBytes: PositiveIntegerSchema.max(10 * MEBIBYTE),
    maxFilesPerJob: PositiveIntegerSchema,
    maxPendingIngressBytesPerMember: PositiveIntegerSchema,
    maxRetainedSourceFilesPerMember: PositiveIntegerSchema,
    maxConcurrentLocalAiJobsPerMember: PositiveIntegerSchema,
    maxQueuedOrRunningJobsPerMember: PositiveIntegerSchema,
    maxProviderJobsPerMemberPerDay: NonNegativeIntegerSchema,
    maxCloudResultBytes: PositiveIntegerSchema.max(2 * MEBIBYTE),
    maxGlobalConcurrentProviderJobs: PositiveIntegerSchema,
    monthlyProviderAllowanceCents: NonNegativeIntegerSchema,
    dailyProviderTokenAllowance: NonNegativeIntegerSchema,
  })
  .strict();

export const INITIAL_CLOSED_BETA_QUOTA_LIMITS = CloudQuotaLimitsSchema.parse({
  maxFileBytes: 10 * MEBIBYTE,
  maxFilesPerJob: 5,
  maxPendingIngressBytesPerMember: 25 * MEBIBYTE,
  maxRetainedSourceFilesPerMember: 5,
  maxConcurrentLocalAiJobsPerMember: 1,
  maxQueuedOrRunningJobsPerMember: 2,
  maxProviderJobsPerMemberPerDay: 3,
  maxCloudResultBytes: 2 * MEBIBYTE,
  maxGlobalConcurrentProviderJobs: 1,
  monthlyProviderAllowanceCents: 0,
  dailyProviderTokenAllowance: 0,
});

export const VersionedQuotaProfileSchema = z
  .object({
    quotaProfileId: UuidSchema,
    version: PositiveIntegerSchema,
    effectiveAt: IsoDateTimeSchema,
    limits: CloudQuotaLimitsSchema,
  })
  .strict();

export const CloudWatermarkStateSchema = z.enum([
  "healthy",
  "informational",
  "warning",
  "intake_paused",
  "exhausted",
]);

export const CloudAllocationUsageSchema = z
  .object({
    resource: z.enum([
      "netlify_credits",
      "supabase_database_bytes",
      "supabase_storage_bytes",
      "supabase_egress_bytes",
      "provider_allocation_cents",
    ]),
    used: NonNegativeIntegerSchema,
    allocation: PositiveIntegerSchema,
    measuredAt: IsoDateTimeSchema,
  })
  .strict();

export type CloudWatermarkState = z.infer<typeof CloudWatermarkStateSchema>;
export type CloudAllocationUsage = z.infer<typeof CloudAllocationUsageSchema>;

export function evaluateCloudWatermark(
  usage: Pick<CloudAllocationUsage, "used" | "allocation">,
): CloudWatermarkState {
  const ratio = usage.used / usage.allocation;
  if (ratio >= 1) return "exhausted";
  if (ratio >= 0.9) return "intake_paused";
  if (ratio >= 0.75) return "warning";
  if (ratio >= 0.5) return "informational";
  return "healthy";
}

export const GlobalAdmissionStateSchema = z
  .object({
    intakeMode: z.enum(["active", "read_only", "maintenance", "budget_paused"]),
    providerSpendPaused: z.boolean(),
    watermarks: z.array(
      CloudAllocationUsageSchema.extend({ state: CloudWatermarkStateSchema }).strict(),
    ),
    evaluatedAt: IsoDateTimeSchema,
  })
  .strict();

export type CloudQuotaLimits = z.infer<typeof CloudQuotaLimitsSchema>;
