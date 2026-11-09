import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  PRODUCT_1_AUTHORITATIVE_OPERATIONS,
  PRODUCT_1_OWNER_PRIVACY_POLICY_VERSION,
  assertNoForbiddenAenSymbolsInSource,
  evaluateArchiveSubmissionIdempotency,
  evaluatePrivacyModeForProduct1,
  evaluateProductAuthClaim,
  evaluateProductIntent,
  isAuthoritativeProductOperation,
  product1AllowlistDigest,
  rejectNonAllowlistedOperation,
  sealProviderDisclosureBinding,
} from "../src/product-1-bindings.js";

const hex = (label: string) => createHash("sha256").update(label).digest("hex");

describe("PRODUCT_1 authoritative allowlist", () => {
  it("freezes exactly the chat + artifact_generation surface", () => {
    expect(PRODUCT_1_AUTHORITATIVE_OPERATIONS).toHaveLength(10);
    expect(isAuthoritativeProductOperation("source_bounded_question")).toBe(true);
    expect(isAuthoritativeProductOperation("artifact_generation:monograph")).toBe(true);
    expect(isAuthoritativeProductOperation("wallet_transfer")).toBe(false);
    expect(rejectNonAllowlistedOperation("wallet_transfer").admitted).toBe(false);
    expect(product1AllowlistDigest()).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("PRODUCT_1 product intent", () => {
  it("is green only with privacy version and allowlisted request", () => {
    expect(
      evaluateProductIntent({
        requestKind: "source_bounded_question",
        privacyVersion: PRODUCT_1_OWNER_PRIVACY_POLICY_VERSION,
      }),
    ).toEqual({
      green: true,
      operation_id: "source_bounded_question",
      work_kind: "chat",
    });
  });

  it("rejects missing privacy, wrong privacy, and non-allowlisted kinds", () => {
    expect(
      evaluateProductIntent({
        requestKind: "source_bounded_question",
        privacyVersion: null,
      }).green,
    ).toBe(false);
    expect(
      evaluateProductIntent({
        requestKind: "source_bounded_question",
        privacyVersion: "other-policy",
      }).green,
    ).toBe(false);
    expect(
      evaluateProductIntent({
        requestKind: "not_a_kind",
        privacyVersion: PRODUCT_1_OWNER_PRIVACY_POLICY_VERSION,
      }).green,
    ).toBe(false);
  });
});

describe("PRODUCT_1 wallet/auth negative matrix", () => {
  it("rejects CAIP-122, wallet-session-alone, and HTTP-200 as product auth", () => {
    expect(
      evaluateProductAuthClaim({
        claimedClass: "caip122_siwe",
        hasPairingChallenge: true,
        hasBridgeSignature: true,
      }).admitted,
    ).toBe(false);
    expect(
      evaluateProductAuthClaim({
        claimedClass: "wallet_session_only",
        hasPairingChallenge: false,
        hasBridgeSignature: false,
      }).admitted,
    ).toBe(false);
    expect(
      evaluateProductAuthClaim({
        claimedClass: "http_200",
        hasPairingChallenge: false,
        hasBridgeSignature: false,
      }).admitted,
    ).toBe(false);
  });

  it("admits device pairing and fresh bridge signatures only", () => {
    expect(
      evaluateProductAuthClaim({
        claimedClass: "device_pairing_challenge",
        hasPairingChallenge: true,
        hasBridgeSignature: false,
      }),
    ).toEqual({ admitted: true, authClass: "device_pairing_challenge" });
    const now = new Date("2026-08-07T12:00:00.000Z");
    expect(
      evaluateProductAuthClaim({
        claimedClass: "bridge_signed_request",
        hasPairingChallenge: false,
        hasBridgeSignature: true,
        bridgeTimestampIso: "2026-08-07T11:59:00.000Z",
        now,
      }).admitted,
    ).toBe(true);
    expect(
      evaluateProductAuthClaim({
        claimedClass: "bridge_signed_request",
        hasPairingChallenge: false,
        hasBridgeSignature: true,
        bridgeTimestampIso: "2026-08-07T10:00:00.000Z",
        now,
      }).admitted,
    ).toBe(false);
  });
});

describe("PRODUCT_1 privacy mode", () => {
  it("seals private-storage-only with no on-chain ledger destination", () => {
    expect(
      evaluatePrivacyModeForProduct1({
        requestsOnChainLedgerDestination: false,
        usesPrivateObjectStorage: true,
        paddedBatchOrMixProven: false,
      }).sealed,
    ).toBe(true);
    expect(
      evaluatePrivacyModeForProduct1({
        requestsOnChainLedgerDestination: true,
        usesPrivateObjectStorage: true,
        paddedBatchOrMixProven: true,
      }).sealed,
    ).toBe(false);
  });
});

describe("PRODUCT_1 provider disclosure binding", () => {
  it("seals canary disclosure with policy checksum and no log retention of bodies/secrets", async () => {
    const { providerModelPolicyChecksum } = await import("../src/provider.js");
    const core = {
      policyVersion: "agng-model-policy-v1" as const,
      id: "canary-model-1",
      model: "test-model",
      inputMicrousdPerMillionTokens: 100,
      outputMicrousdPerMillionTokens: 200,
    };
    const realChecksum = providerModelPolicyChecksum(core);
    const binding = sealProviderDisclosureBinding({
      canaryOperationId: "source_bounded_question",
      policy: { ...core, checksum: realChecksum },
      maxResponseBytes: 65_536,
      timeoutMilliseconds: 5_000,
    });
    expect(binding.retainsProviderBodiesInLogs).toBe(false);
    expect(binding.retainsProviderSecretsInLogs).toBe(false);
    expect(binding.policyChecksum).toBe(realChecksum);
  });
});

describe("PRODUCT_1 archive/AEN idempotency and separation", () => {
  it("classifies identical requests as return_existing and divergent as conflict", () => {
    const a = hex("request-a");
    const b = hex("request-b");
    expect(
      evaluateArchiveSubmissionIdempotency({
        existingCanonicalRequestSha256: a,
        candidateCanonicalRequestSha256: a,
      }),
    ).toBe("return_existing");
    expect(
      evaluateArchiveSubmissionIdempotency({
        existingCanonicalRequestSha256: a,
        candidateCanonicalRequestSha256: b,
      }),
    ).toBe("conflict");
  });

  it("forbids AEN broadcast symbols in product source text", () => {
    expect(assertNoForbiddenAenSymbolsInSource("safe product code").ok).toBe(true);
    expect(assertNoForbiddenAenSymbolsInSource("call broadcast_tx_sync now").ok).toBe(false);
  });
});
