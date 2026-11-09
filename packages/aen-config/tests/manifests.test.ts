import { describe, expect, it } from "vitest";

import {
  AEN_MANIFEST_INVENTORY_PATHS,
  collectAenManifestEvidence,
  discoverAenManifestFiles,
  findAenRepositoryRoot,
  loadAenManifestBundle,
  runtimeProfileManifestSchema,
  verifyAenManifestBundle,
  verifyAenManifestDirectory,
  verifyAenManifestInventory,
  verifyAenCurrentReleaseLock,
} from "../src/index.js";

describe("AEN manifest bundle", () => {
  it("loads strict manifests and satisfies every A1 cross-file invariant", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const bundle = await loadAenManifestBundle(repositoryRoot);

    expect(() => verifyAenManifestBundle(bundle)).not.toThrow();
    expect(bundle.profile.localDevnetActivation.state).toBe("BLOCKED_A1");
    expect(bundle.allowlist.activatedModules).toEqual([]);
    expect(bundle.allowlist.activatedPrecompiles).toEqual([]);
  });

  it("produces content-only evidence for the closed manifest inventory", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const evidence = await collectAenManifestEvidence(repositoryRoot);

    const bundle = await loadAenManifestBundle(repositoryRoot);
    expect(() => verifyAenManifestInventory(bundle, evidence)).not.toThrow();
    expect(evidence).toHaveLength(AEN_MANIFEST_INVENTORY_PATHS.length);
    expect(new Set(evidence.map((item) => item.relativePath))).toEqual(
      new Set(AEN_MANIFEST_INVENTORY_PATHS),
    );
    for (const item of evidence) {
      expect(item.sha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(item.bytes).toBeGreaterThan(0);
    }
  });

  it("preserves the immutable A1 release-lock identity as historical evidence", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const bundle = await loadAenManifestBundle(repositoryRoot);
    const releaseLock = bundle.buildToolchain.lockfiles.currentRelease;
    const evidence = {
      relativePath: releaseLock.path,
      sha256: releaseLock.sha256,
      bytes: releaseLock.bytes,
    };

    expect(() => verifyAenCurrentReleaseLock(bundle, evidence)).not.toThrow();
    expect(evidence.sha256).toBe(
      "c28129f1c2ae5b21350ac0fdcc954e6983e336ffe6005739d1288c88fc745faf",
    );
    expect(evidence.bytes).toBe(493_877);
  });

  it("rejects missing or extra files in the manifest directory", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const discovered = await discoverAenManifestFiles(repositoryRoot);

    expect(() => verifyAenManifestDirectory(discovered)).not.toThrow();
    expect(() => verifyAenManifestDirectory([...discovered, "aen/manifests/extra.json"])).toThrow(
      /missing or untracked/u,
    );
  });

  it("rejects unknown fields instead of silently widening authority", () => {
    expect(() =>
      runtimeProfileManifestSchema.parse({
        schemaVersion: "agng-aen-runtime-profile-v0",
        selector: "AGNG_AEN_PROFILE",
        architectureBuildMarker: true,
        defaultProfile: "disabled",
        allowedProfiles: ["disabled", "local_devnet"],
        localDevnetActivation: {
          state: "BLOCKED_A1",
          testAttestationSha256: null,
          nodeBinarySha256: null,
          instanceGenesisSha256: null,
        },
        implementationStage: "A1_POLICY_PIN_PARTIAL",
        effectiveCapabilities: {
          node: false,
          rpc: false,
          wallet: false,
          externalWallet: false,
          signing: false,
          nativePos: false,
          stakingActions: false,
          stakingUi: false,
          governanceActions: false,
          governanceUi: false,
          tokenFactory: false,
          onChainArt: false,
          dex: false,
          artifactExchange: false,
          exactOutputSwap: false,
          nativeEvmRepresentation: false,
          stark: false,
          hiddenAuthority: true,
        },
        externalAuthoritiesEnabled: {
          publicRpc: false,
          publicTestnet: false,
          mainnet: false,
          realValue: false,
          bridge: false,
          custody: false,
          hostedWallet: false,
          sale: false,
          airdrop: false,
          externalLiquidity: false,
          cloudLoopbackProxy: false,
        },
        runtimeRootPolicy: {
          requiredAtA2: true,
          absolutePathRequired: true,
          ownerOnlyPermissionsRequired: true,
          outsideRepositoryRequired: true,
          outsideSyncedRootsRequired: true,
        },
      }),
    ).toThrow();
  });

  it("rejects a hash-shaped VERIFIED_A2 claim in the A1-only profile schema", async () => {
    const profile = (await loadAenManifestBundle(await findAenRepositoryRoot())).profile;

    expect(() =>
      runtimeProfileManifestSchema.parse({
        ...profile,
        implementationStage: "A2_LOCAL_DEVNET",
        localDevnetActivation: {
          state: "VERIFIED_A2",
          testAttestationSha256: "a".repeat(64),
          nodeBinarySha256: "b".repeat(64),
          instanceGenesisSha256: "c".repeat(64),
        },
      }),
    ).toThrow();
  });
});
