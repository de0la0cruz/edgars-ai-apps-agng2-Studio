import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  findAenRepositoryRoot,
  loadAenManifestBundle,
  verifyAenManifestBundle,
} from "../src/index.js";

async function loadBundle() {
  return loadAenManifestBundle(await findAenRepositoryRoot());
}

describe("AEN constitutional separation", () => {
  it("keeps every repository-local AEN runtime fallback denied by Git", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const ignored = new Set(
      (await readFile(path.join(repositoryRoot, ".gitignore"), "utf8"))
        .split(/\r?\n/u)
        .filter(Boolean),
    );

    for (const denied of [
      "/.aen/",
      "/aen/runtime/",
      "/aen/runtime.local/",
      "/aen/keys/",
      "/aen/state/",
      "/aen/cache/",
      "/aen/db/",
      "/aen/wal/",
      "/aen/snapshots/",
      "/aen/backups/",
      "/aen/witnesses/",
      "/aen/prover-traces/",
      "/aen/proof-tmp/",
      "/aen/secret-broadcasts/",
    ]) {
      expect(ignored.has(denied), `missing deny pattern: ${denied}`).toBe(true);
    }
  });

  it("rejects every public endpoint mutation", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    const endpoint = mutated.network.endpoints[0];
    if (!endpoint) {
      throw new Error("Fixture has no endpoint");
    }
    Object.assign(endpoint, { host: "0.0.0.0", public: true });

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/loopback/u);
  });

  it("rejects activation of a forbidden module", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.allowlist.targetModules.push({
      name: "ibc",
      purpose: "forbidden test mutation",
      sourcePackage: "github.com/cosmos/ibc-go/v11",
    });

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/must not overlap/u);
  });

  it("rejects drift from the exact reviewed upstream stack tuple", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.stack.upstream.commit = "0".repeat(40);
    mutated.stack.dependencies[0]!.compiledIntoNode = false;

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/reviewed upstream release/u);
  });

  it("rejects drift from the pinned upstream source acquisition manifest", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.buildToolchain.source.acquisitions[0].locator =
      "https://example.invalid/cosmos-evm.tar.gz";

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/AEN_SOURCE_ACQUISITION_MISMATCH/u);
  });

  it("rejects duplicate cloud lesson identities", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.checkpoint.cloudLessons.lessons[1]!.id = mutated.checkpoint.cloudLessons.lessons[0]!.id;

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/must not contain duplicates/u);
  });

  it("rejects drift in the exact blockchain instruction hash stack", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.checkpoint.blockchainInstructionStack[2].sha256 = "0".repeat(64);

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/exact identity and SHA-256/u);
  });

  it("rejects drift in the resource-allocation correction hash", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.checkpoint.correctionSha256 = "0".repeat(64);

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/correction SHA-256/u);
  });

  it("rejects a cloud lesson lifecycle that contradicts the preserved ledger", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.checkpoint.cloudLessons.lessons[0]!.lifecycle = "LIVE_VERIFIED";

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/lifecycle must remain/u);
  });

  it("rejects a supply mismatch", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.genesis.allocations[0]!.amountBaseUnits = "1";

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/sum to minted genesis supply/u);
  });

  it("rejects shared founder and validator control roles", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    const founder = mutated.genesis.allocations.find(
      (allocation) => allocation.allocationClass === "FOUNDER_ORIGINATOR_ALLOCATION",
    );
    const validator = mutated.genesis.allocations.find(
      (allocation) => allocation.allocationClass === "GENESIS_VALIDATOR_BOOTSTRAP_STAKE",
    );
    if (!founder || !validator) {
      throw new Error("Fixture is missing required roles");
    }
    founder.symbolicRole = validator.symbolicRole;

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/roles must be separate/u);
  });

  it("rejects duplicate symbolic roles across genesis allocation classes", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.genesis.allocations[2]!.symbolicRole = mutated.genesis.allocations[0]!.symbolicRole;

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/symbolic roles/u);
  });

  it("rejects a native activation binding to a different allowlist digest", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.nativeAsset.activationBindings.executionAllowlistSha256 = "0".repeat(64);

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/inventoried execution allowlist/u);
  });

  it("rejects a STARK statement assigned to the wrong input domain", async () => {
    const bundle = await loadBundle();
    const mutated = structuredClone(bundle);
    mutated.stark.reservedStatements[0]!.inputPolicy = "PUBLIC_AEN_CHAIN_STATE";

    expect(() => verifyAenManifestBundle(mutated)).toThrow(/exact STARK input policy/u);
  });
});
