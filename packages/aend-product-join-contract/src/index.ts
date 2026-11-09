/**
 * Source-implemented AEND product-join contract candidate.
 *
 * Semantics (source-derived, fail-closed):
 * - Binds public AEND canary evidence digests only.
 * - PRODUCT_ROUTE_ACTIVE is permanently false in this candidate.
 * - No provider, archive, Supabase, Netlify, or ledger mutation surface.
 * - Content-free canary is not PRODUCT_6 / functional product activation.
 */

export const AEND_PRODUCT_JOIN_CONTRACT_SCHEMA =
  "agng-aend-product-join-contract-candidate-v1" as const;

export const PRODUCT_ROUTE_ACTIVE = false as const;
export const PRODUCT_6 = false as const;
export const FUNCTIONAL_PRODUCT_ACTIVE = false as const;

export type AendCanaryJoinEvidence = {
  schemaVersion: typeof AEND_PRODUCT_JOIN_CONTRACT_SCHEMA;
  chainId: "agng-aen-devnet-1";
  cometbftVersion: string;
  effectId: string;
  payloadDigestSha256: string;
  effectHeight: number;
  hPlus1AppHash: string;
  signedTxSha256: string;
  oneShotConsumed: true;
  privateTransmissions: 1;
  productRouteActive: typeof PRODUCT_ROUTE_ACTIVE;
  product6: typeof PRODUCT_6;
  functionalProductActive: typeof FUNCTIONAL_PRODUCT_ACTIVE;
  nonclaims: readonly string[];
};

export const NONCLAIMS = [
  "Not PRODUCT_6",
  "Not functional product activation",
  "Not a principal transfer",
  "Not public RPC or public product route activation",
  "HTTP/UI badges are not AEN commits",
] as const;

export function sealAendProductJoinContract(
  input: Omit<
    AendCanaryJoinEvidence,
    | "schemaVersion"
    | "productRouteActive"
    | "product6"
    | "functionalProductActive"
    | "nonclaims"
    | "privateTransmissions"
    | "oneShotConsumed"
    | "chainId"
  > & { oneShotConsumed: true },
): AendCanaryJoinEvidence {
  if (!input.effectId.startsWith("aen-canary-")) {
    throw new Error("effectId must be an aen-canary-* identifier");
  }
  if (!/^[0-9a-f]{64}$/.test(input.payloadDigestSha256)) {
    throw new Error("payloadDigestSha256 must be 64 lower-hex");
  }
  if (!/^[0-9a-fA-F]{64}$/.test(input.hPlus1AppHash.replace(/^0x/, ""))) {
    throw new Error("hPlus1AppHash must be 32-byte hex");
  }
  if (!/^[0-9a-f]{64}$/.test(input.signedTxSha256)) {
    throw new Error("signedTxSha256 must be 64 lower-hex");
  }
  if (input.effectHeight <= 0) {
    throw new Error("effectHeight must be positive");
  }
  if (PRODUCT_ROUTE_ACTIVE !== false) {
    throw new Error("PRODUCT_ROUTE_ACTIVE must remain false");
  }
  return Object.freeze({
    schemaVersion: AEND_PRODUCT_JOIN_CONTRACT_SCHEMA,
    chainId: "agng-aen-devnet-1",
    cometbftVersion: input.cometbftVersion,
    effectId: input.effectId,
    payloadDigestSha256: input.payloadDigestSha256,
    effectHeight: input.effectHeight,
    hPlus1AppHash: input.hPlus1AppHash.toUpperCase(),
    signedTxSha256: input.signedTxSha256.toLowerCase(),
    oneShotConsumed: true,
    privateTransmissions: 1,
    productRouteActive: false,
    product6: false,
    functionalProductActive: false,
    nonclaims: NONCLAIMS,
  });
}

/** A1 interface projection: frozen public fields for UI truth surfaces only. */
export function projectA1ProductInterface(
  evidence: AendCanaryJoinEvidence,
): Record<string, unknown> {
  return Object.freeze({
    schemaVersion: "agng-a1-aend-product-interface-projection-v1",
    productRouteActive: false,
    product6: false,
    functionalProductActive: false,
    chainId: evidence.chainId,
    canary: {
      effectId: evidence.effectId,
      effectHeight: evidence.effectHeight,
      payloadDigestSha256: evidence.payloadDigestSha256,
      oneShotConsumed: evidence.oneShotConsumed,
      hPlus1AppHash: evidence.hPlus1AppHash,
    },
    disclosure:
      "AEN commit is proven only by committed code zero + required readback; HTTP/UI is not an AEN commit. Single-validator D1A — no BFT redundancy.",
  });
}
