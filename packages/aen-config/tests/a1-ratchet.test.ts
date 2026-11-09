import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  AEN_A1_EVIDENCE_PATHS,
  AEN_A1_BUILD_POLICY_PATHS,
  buildToolchainManifestSchema,
  collectAenA1Evidence,
  collectAenA1BuildPolicyEvidence,
  findAenRepositoryRoot,
  loadAenManifestBundle,
  verifyAenA1EvidenceDirectory,
  verifyAenA1BuildPolicyDirectory,
  verifyAenA1BuildPolicyInventory,
  verifyAenA1EvidenceInventory,
  verifyAenManifestBundle,
} from "../src/index.js";

async function loadBundle() {
  return loadAenManifestBundle(await findAenRepositoryRoot());
}

describe("AEN A1 source, toolchain, and evidence ratchets", () => {
  it("rejects drift in either steering document identity with a stable code", async () => {
    const bundle = structuredClone(await loadBundle());
    bundle.deploymentRatchet.instruction.addendum.sha256 = "0".repeat(64);

    expect(() => verifyAenManifestBundle(bundle)).toThrow(/AEN_RATCHET_IDENTITY_MISMATCH/u);
  });

  it("rejects a codeload observation promoted into build authority", async () => {
    const bundle = structuredClone(await loadBundle());
    const codeload = bundle.buildToolchain.source.acquisitions[0];
    Object.assign(codeload, {
      reproducibility: "THREE_BYTE_IDENTICAL_ARCHIVE_RUNS",
      trustedForBuild: true,
      disposition: "TRUSTED_REPRODUCIBLE_BUILD_SOURCE",
    });

    expect(() => verifyAenManifestBundle(bundle)).toThrow(/AEN_SOURCE_ACQUISITION_MISMATCH/u);
  });

  it("rejects the superseded packaging observation as a trust anchor", async () => {
    const bundle = structuredClone(await loadBundle());
    const prior = bundle.buildToolchain.source.acquisitions[2];
    Object.assign(prior, {
      reproducibility: "THREE_BYTE_IDENTICAL_ARCHIVE_RUNS",
      trustedForBuild: true,
      disposition: "TRUSTED_REPRODUCIBLE_BUILD_SOURCE",
    });

    expect(() => verifyAenManifestBundle(bundle)).toThrow(/AEN_SOURCE_ACQUISITION_MISMATCH/u);
  });

  it("rejects drift in the selected arm64 build image identity", async () => {
    const bundle = structuredClone(await loadBundle());
    bundle.buildToolchain.go.platformManifestSha256 = "0".repeat(64);

    expect(() => verifyAenManifestBundle(bundle)).toThrow(/AEN_TOOLCHAIN_IDENTITY_MISMATCH/u);
  });

  it("rejects substitution of the historical lock for the current release lock", async () => {
    const bundle = structuredClone(await loadBundle());
    bundle.checkpoint.currentReleasePnpmLockSha256 = bundle.checkpoint.pnpmLockSha256;

    expect(() => verifyAenManifestBundle(bundle)).toThrow(/AEN_LOCK_IDENTITY_MISMATCH/u);
  });

  it("rejects changed A1 evidence bytes and untracked evidence paths", async () => {
    const bundle = await loadBundle();
    const evidence = bundle.a1Evidence.entries.map((entry) => ({
      relativePath: entry.path,
      sha256: entry.sha256,
      bytes: entry.bytes,
    }));
    evidence[0]!.bytes += 1;

    expect(() => verifyAenA1EvidenceInventory(bundle, evidence)).toThrow(
      /AEN_A1_EVIDENCE_INVENTORY_MISMATCH/u,
    );
    expect(() =>
      verifyAenA1EvidenceDirectory([...AEN_A1_EVIDENCE_PATHS, "aen/evidence/a1/extra.json"]),
    ).toThrow(/AEN_A1_EVIDENCE_INVENTORY_MISMATCH/u);
  });

  it("binds the exact build policy bytes and rejects untracked build files", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const bundle = await loadAenManifestBundle(repositoryRoot);
    const evidence = await collectAenA1BuildPolicyEvidence(repositoryRoot);

    expect(() => verifyAenA1BuildPolicyInventory(bundle, evidence)).not.toThrow();
    expect(() =>
      verifyAenA1BuildPolicyDirectory([...AEN_A1_BUILD_POLICY_PATHS, "aen/build/extra.sh"]),
    ).toThrow(/AEN_A1_EVIDENCE_INVENTORY_MISMATCH/u);
  });

  it("rejects unknown build-toolchain fields", async () => {
    const bundle = await loadBundle();

    expect(() =>
      buildToolchainManifestSchema.parse({
        ...bundle.buildToolchain,
        hiddenBuildAuthority: true,
      }),
    ).toThrow();
  });

  it("rejects symlink and hardlink substitutions before hashing evidence", async () => {
    const fixtureRoot = await mkdtemp(path.join(tmpdir(), "agng-a1-evidence-"));
    const evidenceRoot = path.join(fixtureRoot, "aen/evidence/a1/policy-pin-v1");
    const external = path.join(fixtureRoot, "outside.json");
    const first = path.join(fixtureRoot, AEN_A1_EVIDENCE_PATHS[0]);
    try {
      await mkdir(evidenceRoot, { recursive: true });
      await writeFile(external, "untrusted");
      for (const relativePath of AEN_A1_EVIDENCE_PATHS.slice(1)) {
        await writeFile(path.join(fixtureRoot, relativePath), `expected ${relativePath}`);
      }
      await symlink(external, first);
      await expect(collectAenA1Evidence(fixtureRoot)).rejects.toThrow(
        /AEN_A1_EVIDENCE_FILE_INVALID/u,
      );

      await rm(first);
      await link(external, first);
      await expect(collectAenA1Evidence(fixtureRoot)).rejects.toThrow(
        /AEN_A1_EVIDENCE_FILE_INVALID/u,
      );
    } finally {
      await rm(fixtureRoot, { recursive: true, force: true });
    }
  });
});
