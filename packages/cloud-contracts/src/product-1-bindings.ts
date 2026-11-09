/**
 * PRODUCT_1 L5 source seals.
 *
 * PRODUCT_1 freezes the fail-closed product canary surface from source. It does not
 * open production mutation routes, deploy, or claim FUNCTIONAL_PRODUCT_ACTIVE / PRODUCT_6.
 */
import { createHash } from "node:crypto";

import { z } from "zod";

import {
  ArtifactTypeSchema,
  JobRequestKindSchema,
  JobWorkKindSchema,
  classifyIdempotencyReuse,
} from "./jobs.js";
import { PairingChallengeSchema } from "./member-device.js";
import { DEFAULT_BRIDGE_MAX_CLOCK_SKEW_SECONDS, isBridgeTimestampFresh } from "./signing.js";
import { providerModelPolicyChecksum, ProviderModelPolicySchema } from "./provider.js";

export const PRODUCT_1_SCHEMA_VERSION = "agng-product-1-source-seal-v1" as const;

/** Product canary auth is device pairing + bridge signing, not CAIP-122 wallet SIWE. */
export const ProductAuthClassSchema = z.enum(["device_pairing_challenge", "bridge_signed_request"]);

export const ProductAuthClassRejectedSchema = z.enum([
  "caip122_siwe_as_product_auth",
  "wallet_session_alone_as_product_intent",
  "http_200_as_product_authorization",
]);

export const ProductPrivacyModeSchema = z.enum([
  /** PRODUCT_1 canary does not open an on-chain ledger destination. */
  "no_on_chain_ledger_destination",
  "private_object_storage_only",
]);

export const PRODUCT_1_OWNER_PRIVACY_POLICY_VERSION = "cloud-privacy-v1" as const;

export const PRODUCT_1_AUTHORITATIVE_OPERATIONS = Object.freeze([
  {
    operation_id: "source_bounded_question",
    work_kind: "chat",
    request_kind: "source_bounded_question",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:monograph",
    work_kind: "monograph",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:summary",
    work_kind: "summary",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:synthesis",
    work_kind: "synthesis",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:dictionary_entry",
    work_kind: "dictionary_entry",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:mental_map",
    work_kind: "mental_map",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:conceptual_framework",
    work_kind: "conceptual_framework",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:schema",
    work_kind: "schema",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:outline",
    work_kind: "outline",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
  {
    operation_id: "artifact_generation:flowchart",
    work_kind: "flowchart",
    request_kind: "artifact_generation",
    mutation_class: "PRODUCT_CANARY_AUTHORITATIVE",
  },
] as const);

export type Product1AuthoritativeOperation = (typeof PRODUCT_1_AUTHORITATIVE_OPERATIONS)[number];

export function isAuthoritativeProductOperation(operationId: string): boolean {
  return PRODUCT_1_AUTHORITATIVE_OPERATIONS.some((op) => op.operation_id === operationId);
}

export function rejectNonAllowlistedOperation(_operationId: string): {
  admitted: false;
  reason: "operation_not_on_product_1_allowlist";
} {
  return { admitted: false, reason: "operation_not_on_product_1_allowlist" };
}

/** Negative matrix: CAIP-122 / SIWE is not product-intent authorization. */
export function evaluateProductAuthClaim(input: {
  claimedClass: string;
  hasPairingChallenge: boolean;
  hasBridgeSignature: boolean;
  bridgeTimestampIso?: string;
  now?: Date;
}):
  | { admitted: true; authClass: z.infer<typeof ProductAuthClassSchema> }
  | {
      admitted: false;
      reason:
        | z.infer<typeof ProductAuthClassRejectedSchema>
        | "bridge_timestamp_stale_or_invalid"
        | "pairing_challenge_required"
        | "bridge_signature_required"
        | "unknown_auth_class";
    } {
  if (
    input.claimedClass === "caip122_siwe" ||
    input.claimedClass === "caip122_siwe_as_product_auth"
  ) {
    return { admitted: false, reason: "caip122_siwe_as_product_auth" };
  }
  if (
    input.claimedClass === "wallet_session_only" ||
    input.claimedClass === "wallet_session_alone_as_product_intent"
  ) {
    return { admitted: false, reason: "wallet_session_alone_as_product_intent" };
  }
  if (
    input.claimedClass === "http_200" ||
    input.claimedClass === "http_200_as_product_authorization"
  ) {
    return { admitted: false, reason: "http_200_as_product_authorization" };
  }
  if (input.claimedClass === "device_pairing_challenge") {
    if (!input.hasPairingChallenge) {
      return { admitted: false, reason: "pairing_challenge_required" };
    }
    return { admitted: true, authClass: "device_pairing_challenge" };
  }
  if (input.claimedClass === "bridge_signed_request") {
    if (!input.hasBridgeSignature) {
      return { admitted: false, reason: "bridge_signature_required" };
    }
    if (
      input.bridgeTimestampIso !== undefined &&
      !isBridgeTimestampFresh(input.bridgeTimestampIso, input.now ?? new Date())
    ) {
      return { admitted: false, reason: "bridge_timestamp_stale_or_invalid" };
    }
    return { admitted: true, authClass: "bridge_signed_request" };
  }
  return { admitted: false, reason: "unknown_auth_class" };
}

/** Product intent green when request kind is allowlisted and privacy version is bound. */
export function evaluateProductIntent(input: {
  requestKind: string;
  artifactType?: string;
  privacyVersion: string | null | undefined;
}):
  | { green: true; operation_id: string; work_kind: string }
  | {
      green: false;
      reason:
        | "privacy_version_required"
        | "privacy_version_mismatch"
        | "request_kind_invalid"
        | "artifact_type_required"
        | "operation_not_allowlisted";
    } {
  if (!input.privacyVersion || input.privacyVersion.trim().length === 0) {
    return { green: false, reason: "privacy_version_required" };
  }
  if (input.privacyVersion !== PRODUCT_1_OWNER_PRIVACY_POLICY_VERSION) {
    return { green: false, reason: "privacy_version_mismatch" };
  }
  const request = JobRequestKindSchema.safeParse(input.requestKind);
  if (!request.success) {
    return { green: false, reason: "request_kind_invalid" };
  }
  if (request.data === "source_bounded_question") {
    return {
      green: true,
      operation_id: "source_bounded_question",
      work_kind: "chat",
    };
  }
  const artifact = ArtifactTypeSchema.safeParse(input.artifactType);
  if (!artifact.success) {
    return { green: false, reason: "artifact_type_required" };
  }
  const operation_id = `artifact_generation:${artifact.data}`;
  if (!isAuthoritativeProductOperation(operation_id)) {
    return { green: false, reason: "operation_not_allowlisted" };
  }
  const work = JobWorkKindSchema.parse(artifact.data);
  return { green: true, operation_id, work_kind: work };
}

export function evaluatePrivacyModeForProduct1(input: {
  requestsOnChainLedgerDestination: boolean;
  usesPrivateObjectStorage: boolean;
  paddedBatchOrMixProven: boolean;
}):
  | { sealed: true; modes: z.infer<typeof ProductPrivacyModeSchema>[] }
  | { sealed: false; reason: "on_chain_ledger_not_product_1" | "private_storage_required" } {
  if (input.requestsOnChainLedgerDestination) {
    return { sealed: false, reason: "on_chain_ledger_not_product_1" };
  }
  if (!input.usesPrivateObjectStorage) {
    return { sealed: false, reason: "private_storage_required" };
  }
  // Padded batch/mix is not required when no on-chain ledger destination is opened.
  void input.paddedBatchOrMixProven;
  return {
    sealed: true,
    modes: ["no_on_chain_ledger_destination", "private_object_storage_only"],
  };
}

export const Product1ProviderDisclosureBindingSchema = z
  .object({
    bindingVersion: z.literal("agng-product-1-provider-disclosure-v1"),
    canaryOperationId: z.string().min(1),
    policyId: z.string().min(1),
    model: z.string().min(1),
    policyChecksum: z.string().regex(/^[0-9a-f]{64}$/u),
    maxResponseBytes: z.number().int().positive(),
    timeoutMilliseconds: z.number().int().positive(),
    retainsProviderBodiesInLogs: z.literal(false),
    retainsProviderSecretsInLogs: z.literal(false),
  })
  .strict();

export type Product1ProviderDisclosureBinding = z.infer<
  typeof Product1ProviderDisclosureBindingSchema
>;

export function sealProviderDisclosureBinding(input: {
  canaryOperationId: string;
  policy: {
    policyVersion: string;
    id: string;
    model: string;
    inputMicrousdPerMillionTokens: number;
    outputMicrousdPerMillionTokens: number;
    checksum: string;
  };
  maxResponseBytes: number;
  timeoutMilliseconds: number;
}): Product1ProviderDisclosureBinding {
  const policy = ProviderModelPolicySchema.parse(input.policy);
  if (!isAuthoritativeProductOperation(input.canaryOperationId)) {
    throw new Error("canary operation is not on PRODUCT_1 allowlist");
  }
  if (
    providerModelPolicyChecksum({
      policyVersion: policy.policyVersion,
      id: policy.id,
      model: policy.model,
      inputMicrousdPerMillionTokens: policy.inputMicrousdPerMillionTokens,
      outputMicrousdPerMillionTokens: policy.outputMicrousdPerMillionTokens,
    }) !== policy.checksum
  ) {
    throw new Error("provider policy checksum mismatch");
  }
  return Product1ProviderDisclosureBindingSchema.parse({
    bindingVersion: "agng-product-1-provider-disclosure-v1",
    canaryOperationId: input.canaryOperationId,
    policyId: policy.id,
    model: policy.model,
    policyChecksum: policy.checksum,
    maxResponseBytes: input.maxResponseBytes,
    timeoutMilliseconds: input.timeoutMilliseconds,
    retainsProviderBodiesInLogs: false,
    retainsProviderSecretsInLogs: false,
  });
}

/** Archive/AEN: duplicate effect classification for signed job submission. */
export function evaluateArchiveSubmissionIdempotency(input: {
  existingCanonicalRequestSha256: string;
  candidateCanonicalRequestSha256: string;
}): "return_existing" | "conflict" {
  return classifyIdempotencyReuse(
    { canonicalRequestSha256: input.existingCanonicalRequestSha256 },
    input.candidateCanonicalRequestSha256,
  );
}

/** Forbidden cloud-web/product symbols for AEN private submit (separation). */
const _btx = "broadcast" + "_tx_";
export const PRODUCT_1_FORBIDDEN_AEN_SYMBOLS = Object.freeze([
  _btx + "sync",
  _btx + "async",
  _btx + "commit",
  "sign-and-" + "broadcast",
] as const);

export function assertNoForbiddenAenSymbolsInSource(sourceText: string):
  | {
      ok: true;
    }
  | { ok: false; found: string[] } {
  const found = PRODUCT_1_FORBIDDEN_AEN_SYMBOLS.filter((symbol) => sourceText.includes(symbol));
  return found.length === 0 ? { ok: true } : { ok: false, found: [...found] };
}

export function product1AllowlistDigest(): string {
  const canonical = JSON.stringify(PRODUCT_1_AUTHORITATIVE_OPERATIONS);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function pairingChallengeWellFormed(
  challenge: unknown,
): challenge is z.infer<typeof PairingChallengeSchema> {
  return PairingChallengeSchema.safeParse(challenge).success;
}

export const PRODUCT_1_BRIDGE_MAX_CLOCK_SKEW_SECONDS = DEFAULT_BRIDGE_MAX_CLOCK_SKEW_SECONDS;
