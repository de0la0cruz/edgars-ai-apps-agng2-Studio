import { describe, expect, it } from "vitest";

import {
  AEN_BUILD_MARKER_KEY,
  AEN_DERIVED_OVERRIDE_KEYS,
  AEN_LEGACY_FALSE_ONLY_KEYS,
  findAenRepositoryRoot,
  loadAenManifestBundle,
  resolveAenRuntimeProfile,
} from "../src/index.js";

async function loadProfile() {
  return (await loadAenManifestBundle(await findAenRepositoryRoot())).profile;
}

describe("AEN runtime selector", () => {
  it("defaults to a completely disabled profile", async () => {
    const profile = await loadProfile();

    expect(resolveAenRuntimeProfile({}, profile)).toEqual({
      profile: "disabled",
      executable: false,
      capabilities: profile.effectiveCapabilities,
    });
  });

  it("fails closed when local_devnet is selected before A2 is executable", async () => {
    const profile = await loadProfile();

    expect(() => resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "local_devnet" }, profile)).toThrow(
      /AEN_A2_PROFILE_SCHEMA_REQUIRED/u,
    );
  });

  it("rejects subordinate legacy switches even when they say false", async () => {
    const profile = await loadProfile();

    expect(() =>
      resolveAenRuntimeProfile(
        { AGNG_AEN_PROFILE: "disabled", AGNG_AEN_PUBLIC_RPC: "false" },
        profile,
      ),
    ).toThrow(/AEN_DERIVED_OVERRIDE_FORBIDDEN/u);
  });

  it("rejects an unknown profile", async () => {
    const profile = await loadProfile();

    expect(() => resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "mainnet" }, profile)).toThrow();
  });

  it("rejects an exact public-network legacy flag when enabled", async () => {
    const profile = await loadProfile();

    expect(() => resolveAenRuntimeProfile({ AGNG_PUBLIC_RPC_ENABLED: "true" }, profile)).toThrow(
      /AEN_FORBIDDEN_PUBLIC_FLAG/u,
    );
  });

  it("tolerates an explicitly false legacy flag without granting authority", async () => {
    const profile = await loadProfile();

    expect(resolveAenRuntimeProfile({ AGNG_PUBLIC_RPC_ENABLED: "false" }, profile)).toEqual({
      profile: "disabled",
      executable: false,
      capabilities: profile.effectiveCapabilities,
    });
  });

  it("accepts only the non-authorizing architecture build marker", async () => {
    const profile = await loadProfile();

    expect(resolveAenRuntimeProfile({ [AEN_BUILD_MARKER_KEY]: "true" }, profile).executable).toBe(
      false,
    );
    for (const invalidValue of ["false", "1", "TRUE", ""] as const) {
      expect(() =>
        resolveAenRuntimeProfile({ [AEN_BUILD_MARKER_KEY]: invalidValue }, profile),
      ).toThrow(/AEN_BUILD_MARKER_INVALID/u);
    }
  });

  it("rejects every derived override for every allowed profile and value", async () => {
    const manifest = await loadProfile();

    for (const profile of ["disabled", "local_devnet"] as const) {
      for (const key of AEN_DERIVED_OVERRIDE_KEYS) {
        for (const value of ["false", "true"] as const) {
          expect(() =>
            resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: profile, [key]: value }, manifest),
          ).toThrow(new RegExp(`AEN_DERIVED_OVERRIDE_FORBIDDEN: ${key}`, "u"));
        }
      }
    }
  });

  it("exercises every legacy false-only alias against both profiles", async () => {
    const manifest = await loadProfile();

    for (const key of AEN_LEGACY_FALSE_ONLY_KEYS) {
      expect(
        resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "disabled", [key]: "false" }, manifest)
          .executable,
      ).toBe(false);
      expect(() =>
        resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "disabled", [key]: "true" }, manifest),
      ).toThrow(new RegExp(`AEN_FORBIDDEN_PUBLIC_FLAG: ${key}`, "u"));
      expect(() =>
        resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "local_devnet", [key]: "false" }, manifest),
      ).toThrow(/AEN_A2_PROFILE_SCHEMA_REQUIRED/u);
      expect(() =>
        resolveAenRuntimeProfile({ AGNG_AEN_PROFILE: "local_devnet", [key]: "true" }, manifest),
      ).toThrow(new RegExp(`AEN_FORBIDDEN_PUBLIC_FLAG: ${key}`, "u"));
    }
  });
});
