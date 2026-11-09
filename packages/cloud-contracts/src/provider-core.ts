import { z } from "zod";

import { NonNegativeIntegerSchema, Sha256HexSchema } from "./primitives.js";

const PolicyTokenSchema = z
  .string()
  .min(3)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

/** Browser-safe provider policy fields. Cryptographic verification belongs at a server boundary. */
export const ProviderModelPolicyCoreSchema = z
  .object({
    policyVersion: z.literal("agng-model-policy-v1"),
    id: PolicyTokenSchema,
    model: PolicyTokenSchema,
    inputMicrousdPerMillionTokens: NonNegativeIntegerSchema.max(100_000_000),
    outputMicrousdPerMillionTokens: NonNegativeIntegerSchema.max(100_000_000),
  })
  .strict();

/**
 * Browser projection validation deliberately verifies the checksum's shape only. The server-side
 * ProviderModelPolicySchema additionally verifies its value before a provider authorization can be
 * created.
 */
export const ProviderModelPolicyProjectionSchema = ProviderModelPolicyCoreSchema.extend({
  checksum: Sha256HexSchema,
}).strict();

export function canonicalProviderModelPolicy(
  input: z.input<typeof ProviderModelPolicyCoreSchema>,
): string {
  const policy = ProviderModelPolicyCoreSchema.parse(input);
  return JSON.stringify({
    policyVersion: policy.policyVersion,
    id: policy.id,
    model: policy.model,
    inputMicrousdPerMillionTokens: policy.inputMicrousdPerMillionTokens,
    outputMicrousdPerMillionTokens: policy.outputMicrousdPerMillionTokens,
  });
}

/** Cost uses one ceiling after both exact token dimensions are priced. */
export function providerUsageMicrousd(
  policyInput: z.input<typeof ProviderModelPolicyCoreSchema>,
  inputTokens: number,
  outputTokens: number,
): number {
  const policy = ProviderModelPolicyCoreSchema.parse(policyInput);
  if (
    !Number.isSafeInteger(inputTokens) ||
    inputTokens < 0 ||
    !Number.isSafeInteger(outputTokens) ||
    outputTokens < 0
  ) {
    throw new TypeError("Provider token usage must be nonnegative safe integers");
  }
  const numerator =
    BigInt(inputTokens) * BigInt(policy.inputMicrousdPerMillionTokens) +
    BigInt(outputTokens) * BigInt(policy.outputMicrousdPerMillionTokens);
  const microusd = (numerator + 999_999n) / 1_000_000n;
  if (microusd > BigInt(Number.MAX_SAFE_INTEGER))
    throw new RangeError("Provider cost exceeds safe integer range");
  return Number(microusd);
}

export type ProviderModelPolicyProjection = z.infer<typeof ProviderModelPolicyProjectionSchema>;
