import { z } from "zod";

import type { RuntimeProfileManifest } from "./schemas.js";

const aenProfileSchema = z.enum(["disabled", "local_devnet"]);

export const AEN_BUILD_MARKER_KEY = "AGNG_AEN_ARCHITECTURE_ENABLED" as const;

export const AEN_DERIVED_OVERRIDE_KEYS = [
  "AGNG_AEN_PUBLIC_RPC",
  "AGNG_AEN_PUBLIC_TESTNET",
  "AGNG_AEN_MAINNET",
  "AGNG_AEN_REAL_VALUE",
  "AGNG_AEN_BRIDGE_ENABLED",
  "AGNG_AEN_CUSTODY_ENABLED",
  "AGNG_AEN_HOSTED_WALLET",
  "AGNG_AEN_SALE_ENABLED",
  "AGNG_AEN_AIRDROP_ENABLED",
  "AGNG_AEN_EXTERNAL_LIQUIDITY",
  "AGNG_AEN_CLOUD_LOOPBACK_PROXY",
  "AGNG_DEVNET_ENABLED",
  "AGNG_SINGLE_NODE_DEVNET_ENABLED",
  "AGNG_DEVNET_NATIVE_POS_ENABLED",
  "AGNG_DEVNET_WALLET_UI_ENABLED",
  "AGNG_DEVNET_EXTERNAL_WALLET_CONNECT_ENABLED",
  "AGNG_DEVNET_STAKING_UI_ENABLED",
  "AGNG_DEVNET_GOVERNANCE_UI_ENABLED",
  "AGNG_DEVNET_TOKEN_FACTORY_ENABLED",
  "AGNG_DEVNET_ONCHAIN_ART_ENABLED",
  "AGNG_DEVNET_DEX_ENABLED",
  "AGNG_DEVNET_ARTIFACT_EXCHANGE_ENABLED",
  "AGNG_DEVNET_STARK_ECONOMIC_PROOFS_ENABLED",
  "AGNG_DEVNET_EXACT_OUTPUT_SWAP_ENABLED",
  "AGNG_DEVNET_NATIVE_EVM_REPRESENTATION",
] as const;

export const AEN_LEGACY_FALSE_ONLY_KEYS = [
  "AGNG_ECONOMIC_ARCHITECTURE_RESERVED",
  "AGNG_NATIVE_POS_ENABLED",
  "AGNG_CONSENSUS_STAKING_ENABLED",
  "AGNG_APPLICATION_STAKING_ENABLED",
  "AGNG_TOKEN_DEPLOYMENT_ENABLED",
  "AGNG_ARTIFACT_MINTING_ENABLED",
  "AGNG_COMMERCIAL_ARTIFACTS_ENABLED",
  "AGNG_MARKETPLACE_ENABLED",
  "AGNG_PUBLIC_MARKETPLACE_ENABLED",
  "AGNG_LIQUIDITY_ENABLED",
  "AGNG_PUBLIC_RPC_ENABLED",
  "AGNG_PUBLIC_TESTNET_ENABLED",
  "AGNG_MAINNET_ENABLED",
  "AGNG_REAL_VALUE_ENABLED",
  "AGNG_EXTERNAL_BRIDGE_ENABLED",
  "AGNG_CUSTODY_ENABLED",
  "AGNG_HOSTED_WALLET_ENABLED",
  "AGNG_EXTERNAL_LIQUIDITY_ENABLED",
  "AGNG_PUBLIC_TOKEN_SALE_ENABLED",
  "AGNG_AIRDROP_ENABLED",
  "AGNG_FIAT_RAILS_ENABLED",
  "AGNG_FRACTIONALIZATION_ENABLED",
  "AGNG_LEVERAGE_ENABLED",
  "AGNG_LENDING_ENABLED",
  "AGNG_DERIVATIVES_ENABLED",
  "AGNG_THIRD_PARTY_APPS_ENABLED",
  "AGNG_THIRD_PARTY_CONTRACT_REGISTRATION_ENABLED",
] as const;

export interface ResolvedAenRuntimeProfile {
  profile: "disabled" | "local_devnet";
  executable: boolean;
  capabilities: RuntimeProfileManifest["effectiveCapabilities"];
}

export function resolveAenRuntimeProfile(
  environment: NodeJS.ProcessEnv,
  manifest: RuntimeProfileManifest,
): ResolvedAenRuntimeProfile {
  const architectureBuildMarker = environment[AEN_BUILD_MARKER_KEY];
  if (architectureBuildMarker !== undefined && architectureBuildMarker !== "true") {
    throw new Error(
      `AEN_BUILD_MARKER_INVALID: ${AEN_BUILD_MARKER_KEY} must be absent or literal true.`,
    );
  }

  for (const key of AEN_DERIVED_OVERRIDE_KEYS) {
    if (Object.hasOwn(environment, key)) {
      throw new Error(`AEN_DERIVED_OVERRIDE_FORBIDDEN: ${key} cannot override AGNG_AEN_PROFILE.`);
    }
  }
  for (const key of AEN_LEGACY_FALSE_ONLY_KEYS) {
    const value = environment[key];
    if (value !== undefined && value !== "false") {
      throw new Error(`AEN_FORBIDDEN_PUBLIC_FLAG: ${key} must be absent or literal false.`);
    }
  }

  const requestedProfile = environment.AGNG_AEN_PROFILE ?? manifest.defaultProfile;
  const parsedProfile = aenProfileSchema.safeParse(requestedProfile);
  if (!parsedProfile.success) {
    throw new Error("AEN_PROFILE_UNKNOWN: AGNG_AEN_PROFILE is not an allowed exact value.");
  }
  const profile = parsedProfile.data;
  if (profile === "local_devnet") {
    throw new Error(
      "AEN_A2_PROFILE_SCHEMA_REQUIRED: the A1-only v0 resolver cannot activate local_devnet; a separately verified A2 schema and resolver are required.",
    );
  }

  return {
    profile,
    executable: false,
    capabilities: manifest.effectiveCapabilities,
  };
}
