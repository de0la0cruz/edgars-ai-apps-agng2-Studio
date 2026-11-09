import { createHash } from "node:crypto";

import type { z } from "zod";

import { Sha256HexSchema } from "./primitives.js";
import { canonicalProviderModelPolicy, ProviderModelPolicyCoreSchema } from "./provider-core.js";

export {
  canonicalProviderModelPolicy,
  ProviderModelPolicyCoreSchema,
  providerUsageMicrousd,
} from "./provider-core.js";

export function providerModelPolicyChecksum(
  input: z.input<typeof ProviderModelPolicyCoreSchema>,
): string {
  return createHash("sha256").update(canonicalProviderModelPolicy(input), "utf8").digest("hex");
}

export const ProviderModelPolicySchema = ProviderModelPolicyCoreSchema.extend({
  checksum: Sha256HexSchema,
})
  .strict()
  .superRefine((policy, context) => {
    if (
      providerModelPolicyChecksum({
        policyVersion: policy.policyVersion,
        id: policy.id,
        model: policy.model,
        inputMicrousdPerMillionTokens: policy.inputMicrousdPerMillionTokens,
        outputMicrousdPerMillionTokens: policy.outputMicrousdPerMillionTokens,
      }) !== policy.checksum
    ) {
      context.addIssue({
        code: "custom",
        path: ["checksum"],
        message: "Provider model policy checksum mismatch",
      });
    }
  });

export type ProviderModelPolicy = z.infer<typeof ProviderModelPolicySchema>;
