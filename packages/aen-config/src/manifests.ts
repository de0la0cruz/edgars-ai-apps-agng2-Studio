import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, open, readdir, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";

import {
  a1EvidenceManifestSchema,
  a0CheckpointManifestSchema,
  buildToolchainManifestSchema,
  deploymentRatchetManifestSchema,
  economicParametersManifestSchema,
  executionAllowlistManifestSchema,
  genesisAllocationManifestSchema,
  manifestSetManifestSchema,
  nativeAssetManifestSchema,
  networkManifestSchema,
  runtimeProfileManifestSchema,
  stackManifestSchema,
  starkReservationManifestSchema,
  type A1EvidenceManifest,
  type A0CheckpointManifest,
  type BuildToolchainManifest,
  type DeploymentRatchetManifest,
  type EconomicParametersManifest,
  type ExecutionAllowlistManifest,
  type GenesisAllocationManifest,
  type ManifestSetManifest,
  type NativeAssetManifest,
  type NetworkManifest,
  type RuntimeProfileManifest,
  type StackManifest,
  type StarkReservationManifest,
} from "./schemas.js";
import {
  AenVerificationError,
  assertAen,
  failAen,
  type AenVerificationErrorCode,
} from "./errors.js";

export const AEN_MANIFEST_PATHS = {
  checkpoint: "aen/manifests/a0-checkpoint.v0.json",
  stack: "aen/manifests/stack.v0.json",
  deploymentRatchet: "aen/manifests/deployment-ratchet.v1.json",
  buildToolchain: "aen/manifests/build-toolchain.v1.json",
  a1Evidence: "aen/manifests/a1-evidence.v1.json",
  profile: "aen/manifests/runtime-profile.v0.json",
  network: "aen/manifests/network.v0.json",
  nativeAsset: "aen/manifests/native-asset.v0.json",
  allowlist: "aen/manifests/execution-allowlist.v0.json",
  economic: "aen/manifests/economic-parameters.v0.json",
  genesis: "aen/manifests/genesis/GENESIS_ALLOCATION.json",
  stark: "aen/manifests/stark-reservation.v0.json",
  valueProfile: "aen/manifests/value-profile.v1.json",
  manifestSet: "aen/manifests/manifest-set.v0.json",
} as const;

export const AEN_MANIFEST_INVENTORY_PATHS = [
  AEN_MANIFEST_PATHS.checkpoint,
  AEN_MANIFEST_PATHS.stack,
  AEN_MANIFEST_PATHS.deploymentRatchet,
  AEN_MANIFEST_PATHS.buildToolchain,
  AEN_MANIFEST_PATHS.a1Evidence,
  AEN_MANIFEST_PATHS.profile,
  AEN_MANIFEST_PATHS.network,
  AEN_MANIFEST_PATHS.nativeAsset,
  AEN_MANIFEST_PATHS.allowlist,
  AEN_MANIFEST_PATHS.economic,
  AEN_MANIFEST_PATHS.genesis,
  "aen/manifests/genesis/GENESIS_ALLOCATION.schema.json",
  "aen/manifests/genesis/GENESIS_ALLOCATION.md",
  AEN_MANIFEST_PATHS.stark,
  AEN_MANIFEST_PATHS.valueProfile,
] as const;

export const AEN_A1_EVIDENCE_PATHS = [
  "aen/evidence/a1/policy-pin-v1/build-image.sbom.cdx.json.gz",
  "aen/evidence/a1/policy-pin-v1/builder-security-summary.v1.json",
  "aen/evidence/a1/policy-pin-v1/evidence-manifest.v1.json",
  "aen/evidence/a1/policy-pin-v1/license-summary.v1.json",
  "aen/evidence/a1/policy-pin-v1/reproducibility-receipt.v1.json",
  "aen/evidence/a1/policy-pin-v1/source-acquisition-receipt.v1.json",
  "aen/evidence/a1/policy-pin-v1/source-security-summary.v1.json",
  "aen/evidence/a1/policy-pin-v1/upstream-source.sbom.spdx.json.gz",
] as const;

export const AEN_A1_BUILD_POLICY_PATHS = [
  "aen/build/Dockerfile.a1-toolchain",
  "aen/build/README.md",
] as const;

export const AEN_MANIFEST_DIRECTORY_PATHS = [
  ...AEN_MANIFEST_INVENTORY_PATHS,
  AEN_MANIFEST_PATHS.manifestSet,
] as const;

export interface AenManifestBundle {
  checkpoint: A0CheckpointManifest;
  stack: StackManifest;
  deploymentRatchet: DeploymentRatchetManifest;
  buildToolchain: BuildToolchainManifest;
  a1Evidence: A1EvidenceManifest;
  profile: RuntimeProfileManifest;
  network: NetworkManifest;
  nativeAsset: NativeAssetManifest;
  allowlist: ExecutionAllowlistManifest;
  economic: EconomicParametersManifest;
  genesis: GenesisAllocationManifest;
  stark: StarkReservationManifest;
  manifestSet: ManifestSetManifest;
}

export interface AenManifestEvidence {
  relativePath: string;
  sha256: string;
  bytes: number;
}

const MANIFEST_MAX_BYTES = 262_144;
const A1_EVIDENCE_MAX_BYTES = 16_777_216;
const RELEASE_INPUT_MAX_BYTES = 2_097_152;

interface StrictJsonSchema<T> {
  parse(value: unknown): T;
}

async function readRegularFile(
  repositoryRoot: string,
  relativePath: string,
  maximumBytes: number,
  errorCode: AenVerificationErrorCode,
): Promise<Buffer> {
  const absolutePath = path.join(repositoryRoot, relativePath);
  let handle: FileHandle | undefined;
  try {
    const canonicalRoot = await realpath(repositoryRoot);
    const expectedCanonicalPath = path.join(canonicalRoot, relativePath);
    const canonicalPathBeforeOpen = await realpath(absolutePath);
    assertAen(
      canonicalPathBeforeOpen === expectedCanonicalPath,
      errorCode,
      `path traverses a symbolic-link component: ${relativePath}`,
    );
    handle = await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    assertAen(
      before.isFile() && before.nlink === 1n,
      errorCode,
      `expected a single-linked regular file: ${relativePath}`,
    );
    assertAen(
      before.size > 0n && before.size <= BigInt(maximumBytes),
      errorCode,
      `file size is outside bounds: ${relativePath}`,
    );
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    const canonicalPathAfterRead = await realpath(absolutePath);
    assertAen(
      before.dev === after.dev &&
        before.ino === after.ino &&
        before.size === after.size &&
        before.mtimeNs === after.mtimeNs &&
        canonicalPathAfterRead === expectedCanonicalPath &&
        BigInt(bytes.length) === after.size,
      errorCode,
      `file changed while it was being read: ${relativePath}`,
    );
    return bytes;
  } catch (error) {
    if (error instanceof AenVerificationError) {
      throw error;
    }
    return failAen(errorCode, `could not read closed-inventory file: ${relativePath}`);
  } finally {
    await handle?.close();
  }
}

async function readJson(repositoryRoot: string, relativePath: string): Promise<unknown> {
  const bytes = await readRegularFile(
    repositoryRoot,
    relativePath,
    MANIFEST_MAX_BYTES,
    "AEN_MANIFEST_READ_INVALID",
  );
  try {
    return JSON.parse(bytes.toString("utf8")) as unknown;
  } catch {
    failAen("AEN_MANIFEST_READ_INVALID", `manifest is not valid JSON: ${relativePath}`);
  }
}

function parseManifest<T>(schema: StrictJsonSchema<T>, value: unknown, relativePath: string): T {
  try {
    return schema.parse(value);
  } catch {
    failAen("AEN_SCHEMA_INVALID", `strict schema rejected ${relativePath}`);
  }
}

export async function findAenRepositoryRoot(startDirectory = process.cwd()): Promise<string> {
  let current = path.resolve(startDirectory);
  for (;;) {
    try {
      await Promise.all([
        access(path.join(current, "pnpm-workspace.yaml")),
        access(path.join(current, "package.json")),
      ]);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        failAen("AEN_MANIFEST_READ_INVALID", "repository root could not be located");
      }
      current = parent;
    }
  }
}

export async function loadAenManifestBundle(repositoryRoot: string): Promise<AenManifestBundle> {
  const [
    checkpoint,
    stack,
    deploymentRatchet,
    buildToolchain,
    a1Evidence,
    profile,
    network,
    nativeAsset,
    allowlist,
    economic,
    genesis,
    stark,
    manifestSet,
  ] = await Promise.all([
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.checkpoint),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.stack),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.deploymentRatchet),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.buildToolchain),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.a1Evidence),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.profile),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.network),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.nativeAsset),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.allowlist),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.economic),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.genesis),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.stark),
    readJson(repositoryRoot, AEN_MANIFEST_PATHS.manifestSet),
  ]);

  return {
    checkpoint: parseManifest(
      a0CheckpointManifestSchema,
      checkpoint,
      AEN_MANIFEST_PATHS.checkpoint,
    ),
    stack: parseManifest(stackManifestSchema, stack, AEN_MANIFEST_PATHS.stack),
    deploymentRatchet: parseManifest(
      deploymentRatchetManifestSchema,
      deploymentRatchet,
      AEN_MANIFEST_PATHS.deploymentRatchet,
    ),
    buildToolchain: parseManifest(
      buildToolchainManifestSchema,
      buildToolchain,
      AEN_MANIFEST_PATHS.buildToolchain,
    ),
    a1Evidence: parseManifest(a1EvidenceManifestSchema, a1Evidence, AEN_MANIFEST_PATHS.a1Evidence),
    profile: parseManifest(runtimeProfileManifestSchema, profile, AEN_MANIFEST_PATHS.profile),
    network: parseManifest(networkManifestSchema, network, AEN_MANIFEST_PATHS.network),
    nativeAsset: parseManifest(
      nativeAssetManifestSchema,
      nativeAsset,
      AEN_MANIFEST_PATHS.nativeAsset,
    ),
    allowlist: parseManifest(
      executionAllowlistManifestSchema,
      allowlist,
      AEN_MANIFEST_PATHS.allowlist,
    ),
    economic: parseManifest(
      economicParametersManifestSchema,
      economic,
      AEN_MANIFEST_PATHS.economic,
    ),
    genesis: parseManifest(genesisAllocationManifestSchema, genesis, AEN_MANIFEST_PATHS.genesis),
    stark: parseManifest(starkReservationManifestSchema, stark, AEN_MANIFEST_PATHS.stark),
    manifestSet: parseManifest(
      manifestSetManifestSchema,
      manifestSet,
      AEN_MANIFEST_PATHS.manifestSet,
    ),
  };
}

export async function collectAenManifestEvidence(
  repositoryRoot: string,
): Promise<AenManifestEvidence[]> {
  return Promise.all(
    AEN_MANIFEST_INVENTORY_PATHS.map(async (relativePath) => {
      const bytes = await readRegularFile(
        repositoryRoot,
        relativePath,
        MANIFEST_MAX_BYTES,
        "AEN_MANIFEST_INVENTORY_MISMATCH",
      );
      return {
        relativePath,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      };
    }),
  );
}

export async function collectAenA1Evidence(repositoryRoot: string): Promise<AenManifestEvidence[]> {
  return Promise.all(
    AEN_A1_EVIDENCE_PATHS.map(async (relativePath) => {
      const bytes = await readRegularFile(
        repositoryRoot,
        relativePath,
        A1_EVIDENCE_MAX_BYTES,
        "AEN_A1_EVIDENCE_FILE_INVALID",
      );
      return {
        relativePath,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      };
    }),
  );
}

export async function collectAenA1BuildPolicyEvidence(
  repositoryRoot: string,
): Promise<AenManifestEvidence[]> {
  return Promise.all(
    AEN_A1_BUILD_POLICY_PATHS.map(async (relativePath) => {
      const bytes = await readRegularFile(
        repositoryRoot,
        relativePath,
        MANIFEST_MAX_BYTES,
        "AEN_A1_EVIDENCE_FILE_INVALID",
      );
      return {
        relativePath,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        bytes: bytes.length,
      };
    }),
  );
}

export async function collectAenCurrentReleaseLockEvidence(
  repositoryRoot: string,
): Promise<AenManifestEvidence> {
  const relativePath = "pnpm-lock.yaml";
  const bytes = await readRegularFile(
    repositoryRoot,
    relativePath,
    RELEASE_INPUT_MAX_BYTES,
    "AEN_LOCK_IDENTITY_MISMATCH",
  );
  return {
    relativePath,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    bytes: bytes.length,
  };
}

async function discoverFiles(
  repositoryRoot: string,
  relativeRoot: string,
  errorCode: AenVerificationErrorCode,
): Promise<string[]> {
  const directoryRoot = path.join(repositoryRoot, relativeRoot);
  const discovered: string[] = [];

  async function visit(directory: string): Promise<void> {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolutePath = path.join(directory, entry.name);
      const relativePath = path.relative(repositoryRoot, absolutePath).split(path.sep).join("/");
      if (entry.isSymbolicLink()) {
        failAen(errorCode, `symlink found in closed inventory: ${relativePath}`);
      }
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile()) {
        discovered.push(relativePath);
      } else {
        failAen(errorCode, `special file found in closed inventory: ${relativePath}`);
      }
    }
  }

  await visit(directoryRoot);
  return discovered.sort();
}

export async function discoverAenManifestFiles(repositoryRoot: string): Promise<string[]> {
  return discoverFiles(repositoryRoot, "aen/manifests", "AEN_MANIFEST_INVENTORY_MISMATCH");
}

export async function discoverAenA1EvidenceFiles(repositoryRoot: string): Promise<string[]> {
  return discoverFiles(
    repositoryRoot,
    "aen/evidence/a1/policy-pin-v1",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
}

export async function discoverAenA1BuildPolicyFiles(repositoryRoot: string): Promise<string[]> {
  return discoverFiles(repositoryRoot, "aen/build", "AEN_A1_EVIDENCE_INVENTORY_MISMATCH");
}
