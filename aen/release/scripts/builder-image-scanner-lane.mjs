#!/usr/bin/env node

import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath } from "node:url";

import {
  BUILDER_IMAGE_SCANNER_ORDER,
  BUILDER_IMAGE_STATUS_POLICY,
  OFFLINE_SANDBOX_PROFILE,
  PINNED_DATABASE_ARCHIVES,
  PINNED_SCANNER_TOOLS,
  SCANNER_EXECUTOR_LIMITS,
  acquireScannerClaim,
  canonicalReceipt,
} from "./scanner-capsule.mjs";
import {
  captureProductionBuildBinding,
  sameProductionBuildBinding,
  verifyProductionReadOnlyCapsuleMount,
} from "./execute-scanners.mjs";
import { captureBuilderImageArchive } from "./builder-image-archive.mjs";
import { capturePinnedGoDistributionLicenseInventory } from "./builder-image-license-inventory.mjs";
import { BUILDER_IMAGE_PUBLIC_RESULT_FILES as NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES } from "./builder-image-public-result-files.mjs";
import {
  PINNED_BUILDER_TOOLCHAIN_LICENSE,
  deriveBuilderImageProjections,
  verifyBuilderImageProjections,
} from "./builder-image-projections.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
  reviewOsvEcosystemArchiveCandidate,
  verifyOsvAlpineCommittedPolicyAdoption,
} from "./scanner-database-capsule.mjs";
import { RESOLVED_SCANNER_POLICY_SHA256 } from "./verify-scanner-policy.mjs";
import {
  assertExactKeys,
  fail,
  inventoryRegularFiles,
  inventoryRegularFilesWithBodies,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_EXECUTABLE_MODE = 0o700;
const CLAIM_BASENAME = ".aen-d1a-scanner-claim.v1.json";
const ARCHIVE_BASENAME = "builder-image.tar";
const MANIFEST_BASENAME = "registry-manifest.json";
const ARCHIVE_RELATIVE_PATH = `subjects/${ARCHIVE_BASENAME}`;
const MANIFEST_RELATIVE_PATH = `subjects/${MANIFEST_BASENAME}`;
const TOOLCHAIN_LICENSE_RELATIVE_PATH = "license-inputs/stdlib/go1.25.12/LICENSE";
const TOOLCHAIN_LICENSE_INVENTORY_RELATIVE_PATH =
  "evidence/builder-image-go-license-input-inventory.v1.json";
const TOOLCHAIN_LICENSE = PINNED_BUILDER_TOOLCHAIN_LICENSE;
const RESULT_DIRECTORY = "builder-scanner-results";
const RESULT_PENDING_DIRECTORY = ".builder-scanner-results.pending";
const PREPARATION_FILES = Object.freeze(["builder-image-scanner-preparation.v1.json", "capsule"]);
const BUILDER_IMAGE_PRIVATE_RAW_RESULT_FILES = Object.freeze([
  "raw-builder-osv.json",
  "raw-builder-syft.json",
]);
export const BUILDER_IMAGE_PUBLIC_RESULT_FILES = NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES;
export const BUILDER_IMAGE_RESULT_FILES = Object.freeze(
  [...BUILDER_IMAGE_PUBLIC_RESULT_FILES, ...BUILDER_IMAGE_PRIVATE_RAW_RESULT_FILES].sort(),
);

const PREPARATION_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "preparationStateRoot",
  "readOnlyCapsuleRoot",
  "builderArchivePath",
  "rawManifestPath",
]);
const EXECUTION_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "preparationStateRoot",
  "executionStateRoot",
  "readOnlyCapsuleRoot",
]);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_BUILDER_SCANNER_OWNER_INVALID", "builder scanning requires POSIX ownership");
  }
  return BigInt(process.getuid());
}

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function canonicalAbsolute(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function isSynchronizedPath(value) {
  return [
    "/Library/Mobile Documents/",
    "/Mobile Documents/",
    "/iCloud Drive/",
    "/Dropbox/",
    "/Google Drive/",
    "/OneDrive/",
  ].some((marker) => value.includes(marker));
}

function ownerDirectory(value, label, { empty = false } = {}) {
  const directory = canonicalAbsolute(value, label);
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_DIRECTORY_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    modeOf(stat) !== OWNER_DIRECTORY_MODE ||
    realpathSync(directory) !== directory ||
    isSynchronizedPath(directory) ||
    (empty && readdirSync(directory).length !== 0)
  ) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_DIRECTORY_INVALID",
      `${label} must be an owner-owned canonical non-synchronized 700${empty ? " empty" : ""} directory`,
    );
  }
  return Object.freeze({ directory, stat });
}

function createOwnerDirectory(parent, basename) {
  ownerDirectory(parent, "builder scanner parent");
  if (!/^\.?[A-Za-z][A-Za-z0-9._-]{0,127}$/u.test(basename)) {
    fail("AEN_D1A_BUILDER_SCANNER_PATH_INVALID", "generated directory name is invalid");
  }
  const directory = path.join(parent, basename);
  try {
    mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
    chmodSync(directory, OWNER_DIRECTORY_MODE);
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_STATE_EXISTS",
      `${basename} could not be exclusively created (${error.code ?? "unknown error"})`,
    );
  }
  return ownerDirectory(directory, basename).directory;
}

export function createBuilderOwnerDirectoryForTestOnly(parent, basename) {
  return createOwnerDirectory(parent, basename);
}

function syncDirectory(directory) {
  const descriptor = openSync(
    directory,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function writeExclusive(filePath, body) {
  if (!Buffer.isBuffer(body)) {
    fail("AEN_D1A_BUILDER_SCANNER_OUTPUT_INVALID", "builder scanner output must be a Buffer");
  }
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      PRIVATE_FILE_MODE,
    );
    let offset = 0;
    while (offset < body.byteLength) {
      const written = writeSync(descriptor, body, offset, body.byteLength - offset);
      if (written <= 0) {
        fail("AEN_D1A_BUILDER_SCANNER_OUTPUT_INVALID", "builder scanner write was incomplete");
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  const observed = readStableRegularFile(filePath, "AEN_D1A_BUILDER_SCANNER_OUTPUT_INVALID");
  if (!observed.body.equals(body) || modeOf(observed.stat) !== PRIVATE_FILE_MODE) {
    fail("AEN_D1A_BUILDER_SCANNER_OUTPUT_INVALID", "builder scanner output changed after write");
  }
  return Object.freeze({ bytes: body.byteLength, sha256: sha256(body) });
}

function exactJsonFile(filePath, label) {
  const entry = readStableRegularFile(filePath, "AEN_D1A_BUILDER_SCANNER_STATE_INVALID");
  let value;
  try {
    value = JSON.parse(entry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_BUILDER_SCANNER_STATE_INVALID", `${label} is not JSON`);
  }
  return Object.freeze({
    value,
    body: entry.body,
    bytes: entry.body.byteLength,
    sha256: sha256(entry.body),
  });
}

function pathNeutral(value, label) {
  const visit = (entry) => {
    if (typeof entry === "string") {
      if (
        /^(?:\/Users\/|\/private\/|\/tmp\/|file:\/\/)/u.test(entry) ||
        /^docker-archive:\/(?:Users|private|tmp)\//u.test(entry)
      ) {
        fail("AEN_D1A_BUILDER_SCANNER_RECEIPT_INVALID", `${label} contains a host-local path`);
      }
      return;
    }
    if (Array.isArray(entry)) {
      entry.forEach(visit);
      return;
    }
    if (entry && typeof entry === "object") Object.values(entry).forEach(visit);
  };
  visit(value);
}

function sameValue(left, right) {
  const stable = (value) => {
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map((entry) => stable(entry));
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  };
  return JSON.stringify(stable(left)) === JSON.stringify(stable(right));
}

function projectedInventory(root) {
  const files = inventoryRegularFiles(root);
  return Object.freeze({
    fileCount: files.length,
    totalBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
    sourceSetSha256: sourceSetDigest(files),
    files: Object.freeze(files.map((entry) => Object.freeze({ ...entry }))),
  });
}

function copyPrivateExact(sourcePath, destinationPath, destinationMode = PRIVATE_FILE_MODE) {
  const before = readStableRegularFile(sourcePath, "AEN_D1A_BUILDER_SCANNER_INPUT_INVALID");
  try {
    copyFileSync(sourcePath, destinationPath, constants.COPYFILE_EXCL);
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_INPUT_INVALID",
      `builder input could not be copied exclusively (${error.code ?? "unknown error"})`,
    );
  }
  if (![PRIVATE_FILE_MODE, PRIVATE_EXECUTABLE_MODE].includes(destinationMode)) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_INVALID", "private copy mode is invalid");
  }
  chmodSync(destinationPath, destinationMode);
  const descriptor = openSync(destinationPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
  const after = readStableRegularFile(destinationPath, "AEN_D1A_BUILDER_SCANNER_INPUT_INVALID");
  const sourceAfter = readStableRegularFile(sourcePath, "AEN_D1A_BUILDER_SCANNER_INPUT_INVALID");
  if (
    !before.body.equals(sourceAfter.body) ||
    !before.body.equals(after.body) ||
    modeOf(after.stat) !== destinationMode
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "builder input changed during private capture");
  }
  return Object.freeze({ bytes: after.body.byteLength, sha256: sha256(after.body) });
}

function capsuleFileIdentity(root, relativePath, expected, executable = false) {
  const filePath = path.join(root, ...relativePath.split("/"));
  const observed = readStableRegularFile(filePath, "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID");
  const requiredMode = executable ? PRIVATE_EXECUTABLE_MODE : PRIVATE_FILE_MODE;
  if (
    observed.stat.uid !== currentUid() ||
    modeOf(observed.stat) !== requiredMode ||
    observed.body.byteLength !== expected.bytes ||
    sha256(observed.body) !== expected.sha256
  ) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      `${relativePath} differs from its exact pinned capsule identity`,
    );
  }
  return Object.freeze({
    absolutePath: filePath,
    relativePath,
    bytes: expected.bytes,
    sha256: expected.sha256,
    destinationMode: requiredMode,
  });
}

function inspectAlpinePolicyAdoption(root, review, reviewEntry) {
  const adoption = exactJsonFile(
    path.join(root, OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH),
    "OSV Alpine committed-policy adoption receipt",
  );
  if (adoption.value.scannerPolicySha256 !== RESOLVED_SCANNER_POLICY_SHA256) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "OSV Alpine adoption does not bind the active scanner policy",
    );
  }
  const verified = verifyOsvAlpineCommittedPolicyAdoption({
    adoption: adoption.value,
    candidateReview: review,
    candidateReviewReceipt: { bytes: reviewEntry.bytes, sha256: reviewEntry.sha256 },
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    scannerPolicySha256: RESOLVED_SCANNER_POLICY_SHA256,
    sourceCommit: adoption.value.sourceCommit,
    sourceTree: adoption.value.sourceTree,
    sourceSetSha256: adoption.value.sourceSetSha256,
  });
  const expected = canonicalReceipt(verified);
  if (!expected.body.equals(adoption.body)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "OSV Alpine committed-policy adoption receipt differs from its exact derivation",
    );
  }
  return Object.freeze({
    absolutePath: path.join(root, OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH),
    relativePath: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
    value: adoption.value,
    body: adoption.body,
    bytes: adoption.bytes,
    sha256: adoption.sha256,
    status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
    purpose: OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
    eligibleForBoundedD1aSnapshotScan: true,
  });
}

function alpineAdoptionProjection(adoption) {
  return {
    receipt: {
      bytes: adoption.bytes,
      relativePath: adoption.relativePath,
      sha256: adoption.sha256,
    },
    status: adoption.status,
    purpose: adoption.purpose,
    eligibleForBoundedD1aSnapshotScan: true,
    globalZeroAdvisoryClaim: false,
    activationAuthority: "NONE",
  };
}

function databasePolicyAdoptionProjection(adoption) {
  return {
    bytes: adoption.bytes,
    sha256: adoption.sha256,
    kind: adoption.value.kind,
    status: adoption.status,
    purpose: adoption.purpose,
    eligibleForBoundedD1aSnapshotScan: true,
    globalZeroAdvisoryClaim: false,
    candidateReview: adoption.value.candidateReview,
    activationAuthority: "NONE",
  };
}

function inspectScannerCapsule(capsuleRoot) {
  const root = ownerDirectory(capsuleRoot, "read-only scanner capsule root").directory;
  const receiptEntry = exactJsonFile(
    path.join(root, "evidence/scanner-capsule.v1.json"),
    "scanner capsule receipt",
  );
  const receipt = receiptEntry.value;
  assertExactKeys(
    receipt,
    [
      "activationAuthority",
      "adoptedDatabaseSnapshots",
      "databases",
      "expandedDatabases",
      "kind",
      "license",
      "reviewedDatabaseCandidates",
      "schemaVersion",
      "sealedFiles",
      "status",
      "subjects",
      "tools",
    ],
    "scanner capsule receipt",
  );
  if (
    receipt.schemaVersion !== 1 ||
    receipt.kind !== "agng.aen.d1a.scanner-capsule.v1" ||
    receipt.status !== "PINNED_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN" ||
    receipt.activationAuthority !== "NONE" ||
    !Array.isArray(receipt.sealedFiles)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID", "scanner capsule receipt is not exact");
  }
  const inventory = inventoryRegularFilesWithBodies(root);
  const sealed = inventory
    .filter((entry) => entry.path !== "evidence/scanner-capsule.v1.json")
    .map((entry) => ({
      bytes: entry.bytes,
      destinationMode: modeOf({ mode: entry.mode }),
      relativePath: entry.path,
      sha256: entry.sha256,
    }));
  if (!sameValue(sealed, receipt.sealedFiles)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "scanner capsule inventory differs from its sealed receipt",
    );
  }
  const syft = capsuleFileIdentity(
    root,
    "tools/syft",
    {
      bytes: PINNED_SCANNER_TOOLS.syft.binaryBytes,
      sha256: PINNED_SCANNER_TOOLS.syft.binarySha256,
    },
    true,
  );
  const syftReceipt = capsuleFileIdentity(root, "tools/receipts/syft.INSTALL_RECEIPT.json", {
    bytes: PINNED_SCANNER_TOOLS.syft.receiptBytes,
    sha256: PINNED_SCANNER_TOOLS.syft.receiptSha256,
  });
  const osv = capsuleFileIdentity(
    root,
    "tools/osv-scanner",
    { bytes: PINNED_SCANNER_TOOLS.osv.binaryBytes, sha256: PINNED_SCANNER_TOOLS.osv.binarySha256 },
    true,
  );
  const osvReceipt = capsuleFileIdentity(root, "tools/receipts/osv-scanner.INSTALL_RECEIPT.json", {
    bytes: PINNED_SCANNER_TOOLS.osv.receiptBytes,
    sha256: PINNED_SCANNER_TOOLS.osv.receiptSha256,
  });
  const osvGo = capsuleFileIdentity(root, PINNED_DATABASE_ARCHIVES.osvGo.relativePath, {
    bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
    sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
  });
  const osvAlpine = capsuleFileIdentity(root, PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath, {
    bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
    sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
  });
  const toolchainLicense = capsuleFileIdentity(root, TOOLCHAIN_LICENSE_RELATIVE_PATH, {
    bytes: TOOLCHAIN_LICENSE.bytes,
    sha256: TOOLCHAIN_LICENSE.sha256,
  });
  const alpineReview = reviewOsvEcosystemArchiveCandidate({
    archivePath: osvAlpine.absolutePath,
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
  });
  const alpineReviewEntry = exactJsonFile(
    path.join(root, "evidence/osv-alpine-archive-review.v1.json"),
    "OSV Alpine review receipt",
  );
  if (
    !canonicalReceipt(alpineReview).body.equals(alpineReviewEntry.body) ||
    alpineReview.trustedProductionPin !== false ||
    alpineReview.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID", "OSV Alpine review receipt differs");
  }
  const alpinePolicyAdoption = inspectAlpinePolicyAdoption(root, alpineReview, alpineReviewEntry);
  if (
    !sameValue(receipt.adoptedDatabaseSnapshots, {
      osvAlpine: alpineAdoptionProjection(alpinePolicyAdoption),
    })
  ) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "scanner capsule does not bind the exact Alpine policy adoption",
    );
  }
  const inventoryProjection = projectedInventory(root);
  return Object.freeze({
    root,
    receipt: Object.freeze({ bytes: receiptEntry.bytes, sha256: receiptEntry.sha256 }),
    inventory: inventoryProjection,
    tools: Object.freeze({ syft, syftReceipt, osv, osvReceipt }),
    databases: Object.freeze({ osvGo, osvAlpine }),
    toolchainLicense,
    alpineReview: Object.freeze({
      bytes: alpineReviewEntry.bytes,
      sha256: alpineReviewEntry.sha256,
      status: alpineReview.status,
      trustedProductionPin: false,
    }),
    alpinePolicyAdoption,
  });
}

function mountProjection(mount) {
  return Object.freeze({
    device: mount.device,
    filesystem: mount.filesystem,
    inode: mount.inode,
    mountLineSha256: mount.mountLineSha256,
    options: mount.options,
  });
}

function capsuleProjectionParts(capsule) {
  return {
    tools: {
      syft: {
        name: "syft",
        version: PINNED_SCANNER_TOOLS.syft.version,
        bytes: capsule.tools.syft.bytes,
        sha256: capsule.tools.syft.sha256,
      },
      osv: {
        name: "osv-scanner",
        version: PINNED_SCANNER_TOOLS.osv.version,
        bytes: capsule.tools.osv.bytes,
        sha256: capsule.tools.osv.sha256,
      },
    },
    databases: {
      go: {
        id: "osv-go-all",
        ecosystem: "Go",
        bytes: capsule.databases.osvGo.bytes,
        sha256: capsule.databases.osvGo.sha256,
      },
      alpine: {
        id: "osv-alpine-all",
        ecosystem: "Alpine",
        bytes: capsule.databases.osvAlpine.bytes,
        sha256: capsule.databases.osvAlpine.sha256,
      },
    },
  };
}

export function deriveSyftScannerSourceManifest(archiveEvidence) {
  const binding = archiveEvidence?.imageBinding;
  if (
    archiveEvidence?.schemaVersion !== 1 ||
    archiveEvidence?.kind !== "agng.aen.d1a.builder-image-archive.v1" ||
    archiveEvidence?.status !== "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING" ||
    !binding?.config ||
    !Array.isArray(binding.layers) ||
    binding.layers.length === 0
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_ARCHIVE_INVALID", "builder archive evidence is not exact");
  }
  const manifest = {
    schemaVersion: 2,
    mediaType: "application/vnd.docker.distribution.manifest.v2+json",
    config: {
      mediaType: "application/vnd.docker.container.image.v1+json",
      size: binding.config.bytes,
      digest: `sha256:${binding.config.sha256}`,
    },
    layers: binding.layers.map((entry, index) => {
      if (
        entry.index !== index ||
        entry.diffId !== `sha256:${entry.uncompressedSha256}` ||
        entry.compressedBytes !== entry.distribution?.size
      ) {
        fail(
          "AEN_D1A_BUILDER_SCANNER_ARCHIVE_INVALID",
          "builder archive layer cannot form the exact scanner source manifest",
        );
      }
      return {
        mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
        size: entry.compressedBytes,
        digest: entry.diffId,
      };
    }),
  };
  const body = Buffer.from(JSON.stringify(manifest), "utf8");
  return Object.freeze({ body, bytes: body.byteLength, sha256: sha256(body) });
}

function receiptDescriptorProjection(value) {
  return {
    mediaType: value.mediaType,
    size: value.size,
    digest: value.digest,
  };
}

function archiveEvidenceReceiptProjection(archiveEvidence) {
  const binding = archiveEvidence.imageBinding;
  const registry = binding.registryManifest;
  const topology = binding.archiveTopology;
  const ociIndex = topology.ociIndex;
  const attestation = binding.auxiliaryAttestation;
  return {
    schemaVersion: archiveEvidence.schemaVersion,
    kind: archiveEvidence.kind,
    status: archiveEvidence.status,
    builderImageSubject: archiveEvidence.builderImageSubject,
    builderImageSubjectSha256: archiveEvidence.builderImageSubjectSha256,
    imageBinding: {
      repository: binding.repository,
      digestAlgorithm: binding.digestAlgorithm,
      digest: binding.digest,
      platform: binding.platform,
      provenanceSubjectSha256: binding.provenanceSubjectSha256,
      registryManifest: {
        bytes: registry.bytes,
        sha256: registry.sha256,
        mediaType: registry.mediaType,
        config: receiptDescriptorProjection(registry.config),
        layers: registry.layers.map(receiptDescriptorProjection),
        rawAnnotationsExcluded: true,
      },
      dockerArchive: { ...binding.dockerArchive },
      archiveTopology: {
        format: topology.format,
        regularFileCount: topology.regularFileCount,
        directoryCount: topology.directoryCount,
        manifestJson: { ...topology.manifestJson },
        ociIndex: {
          bytes: ociIndex.bytes,
          sha256: ociIndex.sha256,
          image: receiptDescriptorProjection(ociIndex.image),
          attestation: receiptDescriptorProjection(ociIndex.attestation),
          rawAnnotationsExcluded: true,
        },
        ociLayout: { ...topology.ociLayout },
      },
      config: {
        bytes: binding.config.bytes,
        sha256: binding.config.sha256,
        os: binding.config.os,
        architecture: binding.config.architecture,
        variant: binding.config.variant,
        goVersion: binding.config.goVersion,
        diffIds: [...binding.config.diffIds],
      },
      layers: binding.layers.map((layer) => ({
        index: layer.index,
        compressedBytes: layer.compressedBytes,
        compressedSha256: layer.compressedSha256,
        uncompressedBytes: layer.uncompressedBytes,
        uncompressedSha256: layer.uncompressedSha256,
        diffId: layer.diffId,
        distribution: receiptDescriptorProjection(layer.distribution),
      })),
      auxiliaryAttestation: {
        manifest: { ...attestation.manifest },
        config: {
          bytes: attestation.config.bytes,
          sha256: attestation.config.sha256,
          architecture: attestation.config.architecture,
          os: attestation.config.os,
          diffIds: [...attestation.config.diffIds],
        },
        layers: attestation.layers.map((layer) => ({ ...layer })),
        activationAuthority: attestation.activationAuthority,
      },
    },
    imageBindingSha256: archiveEvidence.imageBindingSha256,
    filesystemPathAuthority: archiveEvidence.filesystemPathAuthority,
    networkAuthority: archiveEvidence.networkAuthority,
    activationAuthority: archiveEvidence.activationAuthority,
  };
}

export function projectBuilderArchiveEvidenceForReceiptForTestOnly(archiveEvidence) {
  return archiveEvidenceReceiptProjection(archiveEvidence);
}

function acquisitionReceipt(buildBinding, archiveEvidence) {
  const scannerSourceManifest = deriveSyftScannerSourceManifest(archiveEvidence);
  const value = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-acquisition.v1",
    status: "PINNED_BUILDER_IMAGE_ARCHIVE_CAPTURED_PRIVATE_NON_ACTIVATING",
    sourceBindingSha256: buildBinding.sourceSha256,
    buildPlanSha256: buildBinding.planSha256,
    buildLineageSha256: buildBinding.buildLineageSha256,
    builderImageSubject: buildBinding.builderImageSubject,
    builderImageSubjectSha256: buildBinding.builderImageSubjectSha256,
    archiveEvidence: archiveEvidenceReceiptProjection(archiveEvidence),
    scannerSourceManifest: {
      bytes: scannerSourceManifest.bytes,
      sha256: scannerSourceManifest.sha256,
    },
    filesystemPathAuthority: "NONE_PATH_NEUTRAL",
    networkAuthority: "NONE",
    activationAuthority: "NONE",
  };
  pathNeutral(value, "builder image acquisition");
  return canonicalReceipt(value);
}

function deriveToolchainLicenseInventory(archivePath, archiveEvidence) {
  const archive = readStableRegularFile(archivePath, "AEN_D1A_BUILDER_SCANNER_ARCHIVE_INVALID");
  if (
    archive.body.byteLength !== archiveEvidence.imageBinding.dockerArchive.bytes ||
    sha256(archive.body) !== archiveEvidence.imageBinding.dockerArchive.sha256
  ) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_ARCHIVE_INVALID",
      "builder archive changed before Go distribution license enumeration",
    );
  }
  const value = capturePinnedGoDistributionLicenseInventory({
    archiveBody: archive.body,
    archiveReceipt: archiveEvidence,
  });
  pathNeutral(value, "builder Go distribution license input inventory");
  return canonicalReceipt(value);
}

function toolchainLicenseInventoryProjection(inventory) {
  return Object.freeze({
    bytes: inventory.bytes,
    sha256: inventory.sha256,
    status: inventory.value.status,
    licenseInputCount: inventory.value.licenseInputCount,
    licenseInputBytes: inventory.value.licenseInputBytes,
    licenseInputSetSha256: inventory.value.licenseInputSetSha256,
    bodiesPublished: false,
    legalConclusion: false,
    distributionAuthorized: false,
    activationAuthority: "NONE",
  });
}

function createBuilderCapsuleLayout(preparationRoot) {
  const capsuleRoot = createOwnerDirectory(preparationRoot, "capsule");
  const subjects = createOwnerDirectory(capsuleRoot, "subjects");
  const tools = createOwnerDirectory(capsuleRoot, "tools");
  const toolReceipts = createOwnerDirectory(tools, "receipts");
  const databases = createOwnerDirectory(capsuleRoot, "databases");
  const osvRoot = createOwnerDirectory(databases, "osv-root");
  const osvScanner = createOwnerDirectory(osvRoot, "osv-scanner");
  const go = createOwnerDirectory(osvScanner, "Go");
  const alpine = createOwnerDirectory(osvScanner, "Alpine");
  const evidence = createOwnerDirectory(capsuleRoot, "evidence");
  const licenseInputs = createOwnerDirectory(capsuleRoot, "license-inputs");
  const stdlib = createOwnerDirectory(licenseInputs, "stdlib");
  const goLicense = createOwnerDirectory(stdlib, "go1.25.12");
  return Object.freeze({
    root: capsuleRoot,
    subjects,
    tools,
    toolReceipts,
    databases,
    osvRoot,
    osvScanner,
    go,
    alpine,
    evidence,
    licenseInputs,
    stdlib,
    goLicense,
  });
}

function sealedFileProjection(root, excludedPath) {
  return inventoryRegularFiles(root).filter((entry) => entry.path !== excludedPath);
}

function materializeBuilderCapsule({
  preparationRoot,
  sourceCapsule,
  sourceMount,
  buildBinding,
  builderArchivePath,
  rawManifestPath,
  expectedArchiveEvidence,
}) {
  const layout = createBuilderCapsuleLayout(preparationRoot);
  const copy = (sourcePath, relativePath, mode = PRIVATE_FILE_MODE) => {
    const destination = path.join(layout.root, ...relativePath.split("/"));
    copyPrivateExact(sourcePath, destination, mode);
    return Object.freeze({
      relativePath,
      ...inventoryRegularFiles(layout.root).find((entry) => entry.path === relativePath),
    });
  };
  copy(sourceCapsule.tools.syft.absolutePath, "tools/syft", PRIVATE_EXECUTABLE_MODE);
  copy(sourceCapsule.tools.syftReceipt.absolutePath, "tools/receipts/syft.INSTALL_RECEIPT.json");
  copy(sourceCapsule.tools.osv.absolutePath, "tools/osv-scanner", PRIVATE_EXECUTABLE_MODE);
  copy(
    sourceCapsule.tools.osvReceipt.absolutePath,
    "tools/receipts/osv-scanner.INSTALL_RECEIPT.json",
  );
  copy(sourceCapsule.databases.osvGo.absolutePath, PINNED_DATABASE_ARCHIVES.osvGo.relativePath);
  copy(
    sourceCapsule.databases.osvAlpine.absolutePath,
    PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
  );
  copy(
    path.join(sourceCapsule.root, "evidence/osv-alpine-archive-review.v1.json"),
    "evidence/osv-alpine-archive-review.v1.json",
  );
  copy(
    sourceCapsule.alpinePolicyAdoption.absolutePath,
    OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  );
  copy(sourceCapsule.toolchainLicense.absolutePath, TOOLCHAIN_LICENSE_RELATIVE_PATH);
  copy(builderArchivePath, ARCHIVE_RELATIVE_PATH);
  copy(rawManifestPath, MANIFEST_RELATIVE_PATH);
  const archivePath = path.join(layout.root, ARCHIVE_RELATIVE_PATH);
  const manifestPath = path.join(layout.root, MANIFEST_RELATIVE_PATH);
  const archiveEvidence = captureBuilderImageArchive({
    archivePath,
    rawManifestPath: manifestPath,
    builderImageSubject: buildBinding.builderImageSubject,
  });
  if (!sameValue(archiveEvidence, expectedArchiveEvidence)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
      "builder capsule archive differs from the verified source archive",
    );
  }
  const toolchainLicenseInventory = deriveToolchainLicenseInventory(archivePath, archiveEvidence);
  writeExclusive(
    path.join(layout.root, TOOLCHAIN_LICENSE_INVENTORY_RELATIVE_PATH),
    toolchainLicenseInventory.body,
  );
  const acquisition = acquisitionReceipt(buildBinding, archiveEvidence);
  writeExclusive(path.join(layout.evidence, "builder-image-acquisition.v1.json"), acquisition.body);
  const sourceMountProofSha256 = sha256(canonicalReceipt(mountProjection(sourceMount)).body);
  const parts = capsuleProjectionParts(sourceCapsule);
  const receiptPath = "evidence/builder-image-scanner-capsule.v1.json";
  const receipt = canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-capsule.v1",
    status: "BUILDER_IMAGE_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN",
    buildLineageSha256: buildBinding.buildLineageSha256,
    builderImageSubjectSha256: buildBinding.builderImageSubjectSha256,
    builderImageAcquisition: {
      bytes: acquisition.bytes,
      sha256: acquisition.sha256,
    },
    archive: {
      bytes: archiveEvidence.imageBinding.dockerArchive.bytes,
      sha256: archiveEvidence.imageBinding.dockerArchive.sha256,
    },
    registryManifest: {
      bytes: archiveEvidence.imageBinding.registryManifest.bytes,
      sha256: archiveEvidence.imageBinding.registryManifest.sha256,
    },
    scannerSourceManifest: acquisition.value.scannerSourceManifest,
    tools: parts.tools,
    databases: parts.databases,
    toolchainLicense: {
      ecosystem: TOOLCHAIN_LICENSE.ecosystem,
      version: TOOLCHAIN_LICENSE.version,
      spdxExpression: TOOLCHAIN_LICENSE.spdxExpression,
      sourceClassification: TOOLCHAIN_LICENSE.sourceClassification,
      bytes: sourceCapsule.toolchainLicense.bytes,
      sha256: sourceCapsule.toolchainLicense.sha256,
    },
    toolchainLicenseInventory: toolchainLicenseInventoryProjection(toolchainLicenseInventory),
    toolchainLicenseScope: toolchainLicenseInventory.value,
    reviewedDatabaseCandidate: sourceCapsule.alpineReview,
    alpinePolicyAdoption: {
      bytes: sourceCapsule.alpinePolicyAdoption.bytes,
      sha256: sourceCapsule.alpinePolicyAdoption.sha256,
      status: sourceCapsule.alpinePolicyAdoption.status,
      purpose: sourceCapsule.alpinePolicyAdoption.purpose,
      eligibleForBoundedD1aSnapshotScan: true,
    },
    invocationInputs: builderInvocationPolicy(),
    sourceScannerCapsule: {
      receiptSha256: sourceCapsule.receipt.sha256,
      inventorySha256: sourceCapsule.inventory.sourceSetSha256,
      readOnlyMountProofSha256: sourceMountProofSha256,
    },
    sealedFiles: sealedFileProjection(layout.root, receiptPath),
    networkAuthority: "NONE",
    activationAuthority: "NONE",
  });
  writeExclusive(path.join(layout.root, receiptPath), receipt.body);
  syncDirectory(layout.evidence);
  syncDirectory(layout.root);
  return inspectBuilderCapsule(layout.root);
}

function inspectBuilderCapsule(capsuleRoot) {
  const root = ownerDirectory(capsuleRoot, "builder scanner capsule root").directory;
  const receiptPath = "evidence/builder-image-scanner-capsule.v1.json";
  const receipt = exactJsonFile(path.join(root, receiptPath), "builder scanner capsule receipt");
  assertExactKeys(
    receipt.value,
    [
      "activationAuthority",
      "alpinePolicyAdoption",
      "archive",
      "buildLineageSha256",
      "builderImageAcquisition",
      "builderImageSubjectSha256",
      "databases",
      "kind",
      "invocationInputs",
      "networkAuthority",
      "registryManifest",
      "reviewedDatabaseCandidate",
      "scannerSourceManifest",
      "schemaVersion",
      "sealedFiles",
      "sourceScannerCapsule",
      "status",
      "toolchainLicense",
      "toolchainLicenseInventory",
      "toolchainLicenseScope",
      "tools",
    ],
    "builder scanner capsule receipt",
  );
  if (
    receipt.value.schemaVersion !== 1 ||
    receipt.value.kind !== "agng.aen.d1a.builder-image-scanner-capsule.v1" ||
    receipt.value.status !== "BUILDER_IMAGE_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN" ||
    receipt.value.activationAuthority !== "NONE" ||
    receipt.value.networkAuthority !== "NONE" ||
    !Array.isArray(receipt.value.sealedFiles) ||
    !sameValue(receipt.value.sealedFiles, sealedFileProjection(root, receiptPath))
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID", "builder scanner capsule is not exact");
  }
  const tools = Object.freeze({
    syft: capsuleFileIdentity(
      root,
      "tools/syft",
      {
        bytes: PINNED_SCANNER_TOOLS.syft.binaryBytes,
        sha256: PINNED_SCANNER_TOOLS.syft.binarySha256,
      },
      true,
    ),
    syftReceipt: capsuleFileIdentity(root, "tools/receipts/syft.INSTALL_RECEIPT.json", {
      bytes: PINNED_SCANNER_TOOLS.syft.receiptBytes,
      sha256: PINNED_SCANNER_TOOLS.syft.receiptSha256,
    }),
    osv: capsuleFileIdentity(
      root,
      "tools/osv-scanner",
      {
        bytes: PINNED_SCANNER_TOOLS.osv.binaryBytes,
        sha256: PINNED_SCANNER_TOOLS.osv.binarySha256,
      },
      true,
    ),
    osvReceipt: capsuleFileIdentity(root, "tools/receipts/osv-scanner.INSTALL_RECEIPT.json", {
      bytes: PINNED_SCANNER_TOOLS.osv.receiptBytes,
      sha256: PINNED_SCANNER_TOOLS.osv.receiptSha256,
    }),
  });
  const databases = Object.freeze({
    osvGo: capsuleFileIdentity(root, PINNED_DATABASE_ARCHIVES.osvGo.relativePath, {
      bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
    }),
    osvAlpine: capsuleFileIdentity(root, PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath, {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    }),
  });
  const toolchainLicense = capsuleFileIdentity(root, TOOLCHAIN_LICENSE_RELATIVE_PATH, {
    bytes: TOOLCHAIN_LICENSE.bytes,
    sha256: TOOLCHAIN_LICENSE.sha256,
  });
  const review = reviewOsvEcosystemArchiveCandidate({
    archivePath: databases.osvAlpine.absolutePath,
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
  });
  const reviewEntry = exactJsonFile(
    path.join(root, "evidence/osv-alpine-archive-review.v1.json"),
    "OSV Alpine review receipt",
  );
  if (!canonicalReceipt(review).body.equals(reviewEntry.body)) {
    fail("AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID", "builder Alpine review differs");
  }
  const alpinePolicyAdoption = inspectAlpinePolicyAdoption(root, review, reviewEntry);
  const acquisition = exactJsonFile(
    path.join(root, "evidence/builder-image-acquisition.v1.json"),
    "builder image acquisition",
  );
  const archivePath = path.join(root, ARCHIVE_RELATIVE_PATH);
  const manifestPath = path.join(root, MANIFEST_RELATIVE_PATH);
  const archiveEvidence = captureBuilderImageArchive({
    archivePath,
    rawManifestPath: manifestPath,
    builderImageSubject: acquisition.value.builderImageSubject,
  });
  const expectedToolchainLicenseInventory = deriveToolchainLicenseInventory(
    archivePath,
    archiveEvidence,
  );
  const observedToolchainLicenseInventory = exactJsonFile(
    path.join(root, TOOLCHAIN_LICENSE_INVENTORY_RELATIVE_PATH),
    "builder Go distribution license input inventory",
  );
  if (!observedToolchainLicenseInventory.body.equals(expectedToolchainLicenseInventory.body)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "builder Go distribution license input inventory differs from the exact archive",
    );
  }
  const toolchainLicenseInventory = Object.freeze({
    ...expectedToolchainLicenseInventory,
    absolutePath: path.join(root, TOOLCHAIN_LICENSE_INVENTORY_RELATIVE_PATH),
  });
  const expectedAcquisition = acquisitionReceipt(
    {
      sourceSha256: acquisition.value.sourceBindingSha256,
      planSha256: acquisition.value.buildPlanSha256,
      buildLineageSha256: acquisition.value.buildLineageSha256,
      builderImageSubject: acquisition.value.builderImageSubject,
      builderImageSubjectSha256: acquisition.value.builderImageSubjectSha256,
    },
    archiveEvidence,
  );
  const inventory = projectedInventory(root);
  const parts = capsuleProjectionParts({ tools, databases });
  if (
    !expectedAcquisition.body.equals(acquisition.body) ||
    receipt.value.builderImageAcquisition.sha256 !== acquisition.sha256 ||
    receipt.value.builderImageAcquisition.bytes !== acquisition.bytes ||
    receipt.value.buildLineageSha256 !== acquisition.value.buildLineageSha256 ||
    receipt.value.builderImageSubjectSha256 !== acquisition.value.builderImageSubjectSha256 ||
    !sameValue(receipt.value.tools, parts.tools) ||
    !sameValue(receipt.value.databases, parts.databases) ||
    !sameValue(receipt.value.toolchainLicense, TOOLCHAIN_LICENSE) ||
    !sameValue(
      receipt.value.toolchainLicenseInventory,
      toolchainLicenseInventoryProjection(toolchainLicenseInventory),
    ) ||
    !sameValue(receipt.value.toolchainLicenseScope, toolchainLicenseInventory.value) ||
    !sameValue(receipt.value.invocationInputs, builderInvocationPolicy()) ||
    !sameValue(receipt.value.reviewedDatabaseCandidate, {
      bytes: reviewEntry.bytes,
      sha256: reviewEntry.sha256,
      status: review.status,
      trustedProductionPin: false,
    }) ||
    !sameValue(receipt.value.alpinePolicyAdoption, {
      bytes: alpinePolicyAdoption.bytes,
      sha256: alpinePolicyAdoption.sha256,
      status: alpinePolicyAdoption.status,
      purpose: alpinePolicyAdoption.purpose,
      eligibleForBoundedD1aSnapshotScan: true,
    }) ||
    !sameValue(receipt.value.archive, {
      bytes: archiveEvidence.imageBinding.dockerArchive.bytes,
      sha256: archiveEvidence.imageBinding.dockerArchive.sha256,
    }) ||
    !sameValue(receipt.value.registryManifest, {
      bytes: archiveEvidence.imageBinding.registryManifest.bytes,
      sha256: archiveEvidence.imageBinding.registryManifest.sha256,
    }) ||
    !sameValue(receipt.value.scannerSourceManifest, acquisition.value.scannerSourceManifest)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID", "builder capsule bindings differ");
  }
  pathNeutral(receipt.value, "builder scanner capsule receipt");
  pathNeutral(acquisition.value, "builder image acquisition");
  return Object.freeze({
    root,
    receipt,
    inventory,
    acquisition,
    archiveEvidence,
    archivePath,
    manifestPath,
    tools,
    databases,
    toolchainLicense,
    toolchainLicenseInventory,
    review: Object.freeze({
      bytes: reviewEntry.bytes,
      sha256: reviewEntry.sha256,
      status: review.status,
      trustedProductionPin: false,
    }),
    alpinePolicyAdoption,
  });
}

function exactPreparationOptions(value) {
  assertExactKeys(value, PREPARATION_KEYS, "builder scanner preparation options");
  return Object.fromEntries(
    PREPARATION_KEYS.map((key) => [key, canonicalAbsolute(value[key], key)]),
  );
}

function exactExecutionOptions(value) {
  assertExactKeys(value, EXECUTION_KEYS, "builder scanner execution options");
  return Object.fromEntries(EXECUTION_KEYS.map((key) => [key, canonicalAbsolute(value[key], key)]));
}

export function prepareBuilderImageScannerState(value) {
  const options = exactPreparationOptions(value);
  const preparation = ownerDirectory(
    options.preparationStateRoot,
    "builder scanner preparation root",
    { empty: true },
  );
  ownerDirectory(path.dirname(preparation.directory), "builder scanner preparation parent");
  const initialBuild = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
  const initialArchive = captureBuilderImageArchive({
    archivePath: options.builderArchivePath,
    rawManifestPath: options.rawManifestPath,
    builderImageSubject: initialBuild.builderImageSubject,
  });
  const initialMount = verifyProductionReadOnlyCapsuleMount(options.readOnlyCapsuleRoot);
  const initialCapsule = inspectScannerCapsule(initialMount.root);
  const builderCapsule = materializeBuilderCapsule({
    preparationRoot: preparation.directory,
    sourceCapsule: initialCapsule,
    sourceMount: initialMount,
    buildBinding: initialBuild,
    builderArchivePath: options.builderArchivePath,
    rawManifestPath: options.rawManifestPath,
    expectedArchiveEvidence: initialArchive,
  });
  const afterBuild = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
  const afterMount = verifyProductionReadOnlyCapsuleMount(initialMount.root);
  const afterCapsule = inspectScannerCapsule(initialMount.root);
  if (
    !sameProductionBuildBinding(initialBuild, afterBuild) ||
    !sameValue(mountProjection(initialMount), mountProjection(afterMount)) ||
    !sameValue(initialCapsule.inventory, afterCapsule.inventory) ||
    initialCapsule.receipt.sha256 !== afterCapsule.receipt.sha256
  ) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
      "build or read-only scanner capsule changed during builder preparation",
    );
  }
  const receipt = canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-preparation.v1",
    status: "BUILDER_IMAGE_SCANNER_INPUTS_PREPARED_EXECUTION_REQUIRES_CLAIM",
    sourceBindingSha256: initialBuild.sourceSha256,
    buildPlanSha256: initialBuild.planSha256,
    buildLineageSha256: initialBuild.buildLineageSha256,
    builderImageSubjectSha256: initialBuild.builderImageSubjectSha256,
    builderImageAcquisitionSha256: builderCapsule.acquisition.sha256,
    builderImageArchiveBindingSha256: builderCapsule.archiveEvidence.imageBindingSha256,
    builderScannerCapsuleReceiptSha256: builderCapsule.receipt.sha256,
    builderScannerCapsuleInventorySha256: builderCapsule.inventory.sourceSetSha256,
    sourceScannerCapsuleReceiptSha256: initialCapsule.receipt.sha256,
    sourceScannerCapsuleInventorySha256: initialCapsule.inventory.sourceSetSha256,
    sourceScannerMountProofSha256: sha256(canonicalReceipt(mountProjection(initialMount)).body),
    executionOrder: BUILDER_IMAGE_SCANNER_ORDER,
    allowedExitStatuses: BUILDER_IMAGE_STATUS_POLICY,
    networkAuthority: "NONE",
    activationAuthority: "NONE",
  });
  writeExclusive(
    path.join(preparation.directory, "builder-image-scanner-preparation.v1.json"),
    receipt.body,
  );
  syncDirectory(preparation.directory);
  return Object.freeze({
    ...receipt.value,
    preparationReceiptSha256: receipt.sha256,
    preparationStateRoot: preparation.directory,
    builderCapsuleRoot: builderCapsule.root,
    executionAuthority: "NONE_UNTIL_CAPSULE_IS_SEPARATELY_MOUNTED_READ_ONLY_AND_CLAIMED",
  });
}

function verifyPreparationRoot(preparationStateRoot) {
  const root = ownerDirectory(preparationStateRoot, "builder scanner preparation root").directory;
  if (JSON.stringify(readdirSync(root).sort()) !== JSON.stringify([...PREPARATION_FILES].sort())) {
    fail("AEN_D1A_BUILDER_SCANNER_STATE_INVALID", "builder preparation topology is not exact");
  }
  const capsule = inspectBuilderCapsule(path.join(root, "capsule"));
  const receipt = exactJsonFile(
    path.join(root, "builder-image-scanner-preparation.v1.json"),
    "builder scanner preparation",
  );
  assertExactKeys(
    receipt.value,
    [
      "activationAuthority",
      "allowedExitStatuses",
      "buildLineageSha256",
      "buildPlanSha256",
      "builderImageAcquisitionSha256",
      "builderImageArchiveBindingSha256",
      "builderImageSubjectSha256",
      "builderScannerCapsuleInventorySha256",
      "builderScannerCapsuleReceiptSha256",
      "executionOrder",
      "kind",
      "networkAuthority",
      "schemaVersion",
      "sourceBindingSha256",
      "sourceScannerCapsuleInventorySha256",
      "sourceScannerCapsuleReceiptSha256",
      "sourceScannerMountProofSha256",
      "status",
    ],
    "builder scanner preparation",
  );
  if (
    receipt.value.schemaVersion !== 1 ||
    receipt.value.kind !== "agng.aen.d1a.builder-image-scanner-preparation.v1" ||
    receipt.value.status !== "BUILDER_IMAGE_SCANNER_INPUTS_PREPARED_EXECUTION_REQUIRES_CLAIM" ||
    receipt.value.activationAuthority !== "NONE" ||
    receipt.value.networkAuthority !== "NONE" ||
    !sameValue(receipt.value.executionOrder, BUILDER_IMAGE_SCANNER_ORDER) ||
    !sameValue(receipt.value.allowedExitStatuses, BUILDER_IMAGE_STATUS_POLICY) ||
    receipt.value.builderImageAcquisitionSha256 !== capsule.acquisition.sha256 ||
    receipt.value.builderScannerCapsuleReceiptSha256 !== capsule.receipt.sha256 ||
    receipt.value.builderScannerCapsuleInventorySha256 !== capsule.inventory.sourceSetSha256 ||
    receipt.value.builderImageArchiveBindingSha256 !== capsule.archiveEvidence.imageBindingSha256 ||
    receipt.value.builderImageSubjectSha256 !==
      capsule.acquisition.value.builderImageSubjectSha256 ||
    receipt.value.buildLineageSha256 !== capsule.acquisition.value.buildLineageSha256 ||
    receipt.value.sourceBindingSha256 !== capsule.acquisition.value.sourceBindingSha256 ||
    receipt.value.buildPlanSha256 !== capsule.acquisition.value.buildPlanSha256 ||
    receipt.value.sourceScannerCapsuleReceiptSha256 !==
      capsule.receipt.value.sourceScannerCapsule.receiptSha256 ||
    receipt.value.sourceScannerCapsuleInventorySha256 !==
      capsule.receipt.value.sourceScannerCapsule.inventorySha256 ||
    receipt.value.sourceScannerMountProofSha256 !==
      capsule.receipt.value.sourceScannerCapsule.readOnlyMountProofSha256
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_STATE_INVALID", "builder preparation bindings differ");
  }
  pathNeutral(receipt.value, "builder preparation receipt");
  const scannerSourceManifest = deriveSyftScannerSourceManifest(capsule.archiveEvidence);
  if (
    scannerSourceManifest.bytes !== capsule.acquisition.value.scannerSourceManifest?.bytes ||
    scannerSourceManifest.sha256 !== capsule.acquisition.value.scannerSourceManifest?.sha256
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_STATE_INVALID", "scanner source manifest binding differs");
  }
  return Object.freeze({
    root,
    capsule,
    archivePath: capsule.archivePath,
    manifestPath: capsule.manifestPath,
    acquisition: capsule.acquisition,
    receipt,
    archiveEvidence: capsule.archiveEvidence,
    scannerSourceManifest,
  });
}

function buildEnvironment(name, capsuleRoot, scratchRoot) {
  const tool = name === "builderImageSbom" ? "syft" : "osv";
  const home = ownerDirectory(path.join(scratchRoot, "home", tool), `${tool} private home`, {
    empty: true,
  }).directory;
  const tmp = ownerDirectory(path.join(scratchRoot, "tmp", tool), `${tool} private tmp`, {
    empty: true,
  }).directory;
  const base = {
    HOME: home,
    LANG: "C",
    LC_ALL: "C",
    NO_COLOR: "1",
    PATH: "/usr/bin:/bin",
    TERM: "dumb",
    TMPDIR: tmp,
    TZ: "UTC",
  };
  if (name === "builderImageSbom") {
    return Object.freeze({
      ...base,
      SYFT_CHECK_FOR_APP_UPDATE: "false",
      SYFT_CPP_VCPKG_ALLOW_GIT_CLONE: "false",
      SYFT_ENRICH: "",
      SYFT_GOLANG_SEARCH_REMOTE_LICENSES: "false",
      SYFT_GOLANG_USE_PACKAGES_LIB: "false",
      SYFT_JAVA_USE_NETWORK: "false",
      SYFT_JAVASCRIPT_SEARCH_REMOTE_LICENSES: "false",
      SYFT_LICENSE_CONTENT: "all",
      SYFT_PYTHON_SEARCH_REMOTE_LICENSES: "false",
    });
  }
  return Object.freeze({
    ...base,
    OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: path.join(capsuleRoot, "databases/osv-root"),
  });
}

function builderInvocationPolicy() {
  const privateEnvironment = (tool) => ({
    HOME: `\${SCRATCH}/home/${tool}`,
    LANG: "C",
    LC_ALL: "C",
    NO_COLOR: "1",
    PATH: "/usr/bin:/bin",
    TERM: "dumb",
    TMPDIR: `\${SCRATCH}/tmp/${tool}`,
    TZ: "UTC",
  });
  return {
    executionOrder: [...BUILDER_IMAGE_SCANNER_ORDER],
    allowedExitStatuses: Object.fromEntries(
      BUILDER_IMAGE_SCANNER_ORDER.map((name) => [name, [...BUILDER_IMAGE_STATUS_POLICY[name]]]),
    ),
    invocations: {
      builderImageSbom: {
        toolId: "syft",
        inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
        argv: [
          "docker-archive:${BUILDER_CAPSULE}/subjects/builder-image.tar",
          "--quiet",
          "--output",
          "syft-json",
        ],
        environment: {
          ...privateEnvironment("syft"),
          SYFT_CHECK_FOR_APP_UPDATE: "false",
          SYFT_CPP_VCPKG_ALLOW_GIT_CLONE: "false",
          SYFT_ENRICH: "",
          SYFT_GOLANG_SEARCH_REMOTE_LICENSES: "false",
          SYFT_GOLANG_USE_PACKAGES_LIB: "false",
          SYFT_JAVA_USE_NETWORK: "false",
          SYFT_JAVASCRIPT_SEARCH_REMOTE_LICENSES: "false",
          SYFT_LICENSE_CONTENT: "all",
          SYFT_PYTHON_SEARCH_REMOTE_LICENSES: "false",
        },
        inheritProcessEnvironment: false,
        networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
        standardInput: "NONE",
      },
      builderImageAdvisoryScan: {
        toolId: "osv-scanner",
        inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
        argv: [
          "scan",
          "image",
          "--archive",
          "${BUILDER_CAPSULE}/subjects/builder-image.tar",
          "--offline",
          "--offline-vulnerabilities",
          "--no-resolve",
          "--no-call-analysis=go",
          "--experimental-no-default-plugins",
          "--experimental-plugins=artifact",
          "--config=/dev/null",
          "--format=json",
          "--all-packages",
          "--all-vulns",
          "--verbosity=error",
        ],
        environment: {
          ...privateEnvironment("osv"),
          OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "${BUILDER_CAPSULE}/databases/osv-root",
        },
        inheritProcessEnvironment: false,
        networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
        standardInput: "NONE",
      },
    },
  };
}

function createScratch(executionRoot) {
  const scratch = createOwnerDirectory(executionRoot, "scratch");
  for (const category of ["home", "tmp"]) {
    const categoryRoot = createOwnerDirectory(scratch, category);
    for (const tool of ["syft", "osv"]) createOwnerDirectory(categoryRoot, tool);
  }
  return scratch;
}

function projectRuntime(value, roots) {
  return value
    .split(roots.capsule)
    .join("${BUILDER_CAPSULE}")
    .split(roots.scratch)
    .join("${SCRATCH}");
}

function invocationReceipt(name, capsule) {
  const policy = builderInvocationPolicy().invocations[name];
  if (!policy) {
    fail("AEN_D1A_BUILDER_SCANNER_PLAN_INVALID", `${name} is not a tracked builder stage`);
  }
  const isSyft = name === "builderImageSbom";
  const tool = isSyft ? capsule.tools.syft : capsule.tools.osv;
  const toolReceipt = isSyft ? capsule.tools.syftReceipt : capsule.tools.osvReceipt;
  const databases = isSyft ? [] : [capsule.databases.osvGo, capsule.databases.osvAlpine];
  return canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-invocation.v1",
    name,
    toolId: policy.toolId,
    inputSubject: policy.inputSubject,
    argv: policy.argv,
    environment: policy.environment,
    inheritProcessEnvironment: policy.inheritProcessEnvironment,
    networkPolicy: policy.networkPolicy,
    standardInput: policy.standardInput,
    tool: {
      bytes: tool.bytes,
      sha256: tool.sha256,
      receiptBytes: toolReceipt.bytes,
      receiptSha256: toolReceipt.sha256,
    },
    databases: databases.map(({ bytes, sha256: digest }) => ({ bytes, sha256: digest })),
    databasePolicyAdoption: isSyft
      ? null
      : {
          bytes: capsule.alpinePolicyAdoption.bytes,
          sha256: capsule.alpinePolicyAdoption.sha256,
          status: capsule.alpinePolicyAdoption.status,
          purpose: capsule.alpinePolicyAdoption.purpose,
        },
    builderImageAcquisitionSha256: capsule.acquisition.sha256,
    builderScannerCapsuleReceiptSha256: capsule.receipt.sha256,
    activationAuthority: "NONE",
  });
}

function makeInvocations(capsule, scratchRoot) {
  const syftEnvironment = buildEnvironment("builderImageSbom", capsule.root, scratchRoot);
  const osvEnvironment = buildEnvironment("builderImageAdvisoryScan", capsule.root, scratchRoot);
  const invocations = [
    {
      name: "builderImageSbom",
      toolId: "syft",
      inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
      tool: capsule.tools.syft,
      toolReceipt: capsule.tools.syftReceipt,
      databases: [],
      argv: [`docker-archive:${capsule.archivePath}`, "--quiet", "--output", "syft-json"],
      environment: syftEnvironment,
    },
    {
      name: "builderImageAdvisoryScan",
      toolId: "osv-scanner",
      inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
      tool: capsule.tools.osv,
      toolReceipt: capsule.tools.osvReceipt,
      databases: [capsule.databases.osvGo, capsule.databases.osvAlpine],
      argv: [
        "scan",
        "image",
        "--archive",
        capsule.archivePath,
        "--offline",
        "--offline-vulnerabilities",
        "--no-resolve",
        "--no-call-analysis=go",
        "--experimental-no-default-plugins",
        "--experimental-plugins=artifact",
        "--config=/dev/null",
        "--format=json",
        "--all-packages",
        "--all-vulns",
        "--verbosity=error",
      ],
      environment: osvEnvironment,
    },
  ];
  return Object.freeze(
    invocations.map((invocation) => {
      const roots = {
        capsule: capsule.root,
        scratch: scratchRoot,
      };
      const receipt = invocationReceipt(invocation.name, capsule);
      const policy = builderInvocationPolicy().invocations[invocation.name];
      const projectedPolicy = {
        toolId: invocation.toolId,
        inputSubject: invocation.inputSubject,
        argv: invocation.argv.map((entry) => projectRuntime(entry, roots)),
        environment: Object.fromEntries(
          Object.entries(invocation.environment)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([key, entry]) => [key, projectRuntime(entry, roots)]),
        ),
        inheritProcessEnvironment: false,
        networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
        standardInput: "NONE",
      };
      if (!sameValue(projectedPolicy, policy)) {
        fail(
          "AEN_D1A_BUILDER_SCANNER_PLAN_INVALID",
          `${invocation.name} differs from the exact tracked invocation inputs`,
        );
      }
      pathNeutral(receipt.value, `${invocation.name} receipt`);
      return Object.freeze({ ...invocation, receipt });
    }),
  );
}

function normalizeResult(value, name) {
  if (
    !value ||
    typeof value !== "object" ||
    !Number.isSafeInteger(value.status) ||
    !Buffer.isBuffer(value.stdout) ||
    !Buffer.isBuffer(value.stderr)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", `${name} returned an invalid result`);
  }
  if (!BUILDER_IMAGE_STATUS_POLICY[name].includes(value.status)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_STATUS_INVALID",
      `${name} returned ${value.status}; allowed statuses are ${BUILDER_IMAGE_STATUS_POLICY[name].join(",")}`,
    );
  }
  if (
    value.stdout.byteLength === 0 ||
    value.stdout.byteLength > SCANNER_EXECUTOR_LIMITS.stdoutBytes ||
    value.stderr.byteLength > SCANNER_EXECUTOR_LIMITS.stderrBytes
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", `${name} output exceeds exact bounds`);
  }
  if (value.stderr.byteLength !== 0) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
      `${name} emitted stderr; exact offline execution requires empty stderr`,
    );
  }
  return Object.freeze({
    status: value.status,
    stdout: Buffer.from(value.stdout),
    stderr: Buffer.from(value.stderr),
    identity: Object.freeze({
      status: value.status,
      stdoutBytes: value.stdout.byteLength,
      stdoutSha256: sha256(value.stdout),
      stderrBytes: value.stderr.byteLength,
      stderrSha256: sha256(value.stderr),
    }),
  });
}

function scannerFailure(code, message) {
  try {
    fail(code, message);
  } catch (error) {
    return error;
  }
}

async function executeSandboxed(invocation, archivePath) {
  const snapshot = readStableRegularFile(archivePath, "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT");
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(
        "/usr/bin/sandbox-exec",
        ["-p", OFFLINE_SANDBOX_PROFILE, invocation.tool.absolutePath, ...invocation.argv],
        {
          cwd: path.dirname(archivePath),
          env: { ...invocation.environment },
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        },
      );
    } catch (error) {
      reject(
        scannerFailure(
          "AEN_D1A_BUILDER_SCANNER_EXECUTOR_FAILED",
          `${invocation.name} could not start (${error.code ?? "unknown error"})`,
        ),
      );
      return;
    }
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let failure = null;
    let settled = false;
    const stop = (error) => {
      if (!failure) failure = error;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      stop(
        scannerFailure("AEN_D1A_BUILDER_SCANNER_EXECUTOR_TIMEOUT", `${invocation.name} timed out`),
      );
    }, SCANNER_EXECUTOR_LIMITS.milliseconds);
    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > SCANNER_EXECUTOR_LIMITS.stdoutBytes) {
        stop(
          scannerFailure(
            "AEN_D1A_BUILDER_SCANNER_OUTPUT_LIMIT",
            `${invocation.name} stdout exceeded its limit`,
          ),
        );
      } else stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > SCANNER_EXECUTOR_LIMITS.stderrBytes) {
        stop(
          scannerFailure(
            "AEN_D1A_BUILDER_SCANNER_OUTPUT_LIMIT",
            `${invocation.name} stderr exceeded its limit`,
          ),
        );
      } else stderr.push(chunk);
    });
    child.on("error", (error) =>
      stop(
        scannerFailure(
          "AEN_D1A_BUILDER_SCANNER_EXECUTOR_FAILED",
          `${invocation.name} failed (${error.code ?? "unknown error"})`,
        ),
      ),
    );
    child.on("close", (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        const after = readStableRegularFile(archivePath, "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT");
        if (
          after.stat.dev !== snapshot.stat.dev ||
          after.stat.ino !== snapshot.stat.ino ||
          after.stat.ctimeNs !== snapshot.stat.ctimeNs ||
          after.stat.mtimeNs !== snapshot.stat.mtimeNs ||
          !after.body.equals(snapshot.body)
        ) {
          fail(
            "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
            "builder archive changed during scanner execution",
          );
        }
        if (failure) throw failure;
        if (!Number.isSafeInteger(status) || signal !== null) {
          fail(
            "AEN_D1A_BUILDER_SCANNER_EXECUTOR_FAILED",
            `${invocation.name} ended without an exact status`,
          );
        }
        resolve({
          status,
          stdout: Buffer.concat(stdout, stdoutBytes),
          stderr: Buffer.concat(stderr, stderrBytes),
        });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function projectionBindings(prepared, capsule, invocations) {
  const archive = capsule.archiveEvidence.imageBinding;
  const parts = capsuleProjectionParts(capsule);
  const toolchainLicense = {
    ecosystem: PINNED_BUILDER_TOOLCHAIN_LICENSE.ecosystem,
    version: PINNED_BUILDER_TOOLCHAIN_LICENSE.version,
    spdxExpression: PINNED_BUILDER_TOOLCHAIN_LICENSE.spdxExpression,
    sourceClassification: PINNED_BUILDER_TOOLCHAIN_LICENSE.sourceClassification,
    bytes: capsule.toolchainLicense.bytes,
    sha256: capsule.toolchainLicense.sha256,
  };
  if (!sameValue(toolchainLicense, PINNED_BUILDER_TOOLCHAIN_LICENSE)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CAPSULE_INVALID",
      "verified capsule toolchain license differs from the projection pin",
    );
  }
  const scannerSourceManifest = deriveSyftScannerSourceManifest(capsule.archiveEvidence);
  return Object.freeze({
    buildLineageSha256: prepared.receipt.value.buildLineageSha256,
    tools: parts.tools,
    databases: parts.databases,
    databasePolicyAdoption: databasePolicyAdoptionProjection(capsule.alpinePolicyAdoption),
    invocations: {
      syft: { bytes: invocations[0].receipt.bytes, sha256: invocations[0].receipt.sha256 },
      osv: { bytes: invocations[1].receipt.bytes, sha256: invocations[1].receipt.sha256 },
    },
    toolchainLicense,
    toolchainLicenseScope: capsule.toolchainLicenseInventory.value,
    toolchainLicenseScopeReceipt: {
      bytes: capsule.toolchainLicenseInventory.bytes,
      sha256: capsule.toolchainLicenseInventory.sha256,
    },
    image: {
      subject: capsule.acquisition.value.builderImageSubject,
      archive: {
        bytes: archive.dockerArchive.bytes,
        sha256: archive.dockerArchive.sha256,
      },
      provenanceManifest: {
        bytes: archive.registryManifest.bytes,
        sha256: archive.registryManifest.sha256,
      },
      scannerSourceManifest: {
        bytes: scannerSourceManifest.bytes,
        sha256: scannerSourceManifest.sha256,
      },
      config: { bytes: archive.config.bytes, sha256: archive.config.sha256 },
      layers: archive.layers.map((entry) => ({
        mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
        digest: entry.diffId,
        compressedBytes: entry.compressedBytes,
        uncompressedBytes: entry.uncompressedBytes,
        diffId: entry.diffId,
      })),
      rootfsDiffIds: archive.config.diffIds,
    },
  });
}

function licenseInventory(evidence) {
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-license-inventory.v1",
    status: evidence.projectionDocuments.syft.licenseCoverage.status,
    packages: evidence.projectionDocuments.syft.packages,
    toolchain: evidence.projectionDocuments.syft.toolchain,
    licenseCoverage: evidence.projectionDocuments.syft.licenseCoverage,
    distributionLicenseInputInventory: evidence.toolchainLicenseScope,
    distributionLicenseInputInventoryReceipt: evidence.toolchainLicenseScopeReceipt,
    bodiesPublished: false,
    artifactSpdxConjunctionClaim: false,
    legalAdvice: false,
    legalConclusion: false,
    distributionAuthorized: false,
    publicReleaseAllowed: false,
    activationAuthority: "NONE",
  };
}

function sbomDocument(evidence) {
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-sbom.v1",
    status: evidence.status,
    projection: evidence.projectionDocuments.syft,
    activationAuthority: "NONE",
  };
}

function advisoryClosure(evidence, capsule) {
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-advisory-closure.v1",
    status: evidence.status,
    projection: evidence.projectionDocuments.osv,
    databasePolicyAdoption: {
      bytes: capsule.alpinePolicyAdoption.bytes,
      sha256: capsule.alpinePolicyAdoption.sha256,
      status: capsule.alpinePolicyAdoption.status,
      purpose: capsule.alpinePolicyAdoption.purpose,
    },
    historicalCandidateReview: {
      bytes: capsule.review.bytes,
      sha256: capsule.review.sha256,
      status: capsule.review.status,
      trustedProductionPin: false,
    },
    globalZeroAdvisoryClaim: false,
    activationAuthority: "NONE",
  };
}

function persistResults({
  executionRoot,
  prepared,
  capsule,
  builderScannerCapsuleMountProofSha256,
  invocations,
  completed,
  evidence,
}) {
  const pending = createOwnerDirectory(executionRoot, RESULT_PENDING_DIRECTORY);
  const written = [];
  const persist = (basename, body) => {
    const identity = writeExclusive(path.join(pending, basename), body);
    written.push({ basename, ...identity });
  };
  persist("raw-builder-syft.json", completed[0].stdout);
  persist("raw-builder-osv.json", completed[1].stdout);
  persist("invocation-builder-image-sbom.v1.json", invocations[0].receipt.body);
  persist("invocation-builder-image-advisory-scan.v1.json", invocations[1].receipt.body);
  persist("builder-image-acquisition.v1.json", capsule.acquisition.body);
  persist("builder-image-scanner-capsule.v1.json", capsule.receipt.body);
  persist("builder-image.sbom.v1.json", canonicalReceipt(sbomDocument(evidence)).body);
  persist(
    "builder-image-license-inventory.v1.json",
    canonicalReceipt(licenseInventory(evidence)).body,
  );
  persist(
    "builder-image-advisory-closure.v1.json",
    canonicalReceipt(advisoryClosure(evidence, capsule)).body,
  );
  persist("builder-image-closed-scanner-evidence.v1.json", canonicalReceipt(evidence).body);
  const execution = canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-execution.v1",
    status: "BUILDER_IMAGE_SCANNERS_EXECUTED_PROJECTED_NON_ACTIVATING",
    projectionStatus: evidence.status,
    preparationReceiptSha256: prepared.receipt.sha256,
    builderImageAcquisitionSha256: prepared.acquisition.sha256,
    builderImageArchiveBindingSha256: prepared.archiveEvidence.imageBindingSha256,
    builderScannerCapsuleReceiptSha256: capsule.receipt.sha256,
    builderScannerCapsuleInventorySha256: capsule.inventory.sourceSetSha256,
    builderScannerCapsuleMountProofSha256,
    invocations: completed.map((result, index) => ({
      name: invocations[index].name,
      invocationSha256: invocations[index].receipt.sha256,
      result: result.identity,
    })),
    outputs: written
      .map(({ basename, bytes, sha256: digest }) => ({ basename, bytes, sha256: digest }))
      .sort((left, right) => left.basename.localeCompare(right.basename)),
    networkAuthority: "SCANNER_SUBPROCESSES_NETWORK_DENIED_ONLY",
    activationAuthority: "NONE",
  });
  persist("builder-image-scanner-execution.v1.json", execution.body);
  const inventory = projectedInventory(pending);
  if (
    JSON.stringify(inventory.files.map((entry) => entry.path)) !==
    JSON.stringify(BUILDER_IMAGE_RESULT_FILES)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", "builder result inventory is not exact");
  }
  return Object.freeze({ pending, execution, inventory });
}

function assertCurrentBuildMatchesPreparation(repository, buildOutputRoot, prepared) {
  const build = captureProductionBuildBinding(repository, buildOutputRoot);
  if (
    build.sourceSha256 !== prepared.receipt.value.sourceBindingSha256 ||
    build.planSha256 !== prepared.receipt.value.buildPlanSha256 ||
    build.buildLineageSha256 !== prepared.receipt.value.buildLineageSha256 ||
    build.builderImageSubjectSha256 !== prepared.receipt.value.builderImageSubjectSha256 ||
    !sameValue(build.builderImageSubject, prepared.acquisition.value.builderImageSubject)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "current exact build differs from preparation");
  }
  return build;
}

function verifyResultRoot({ prepared, capsule, mountProofSha256, resultRoot }) {
  const root = ownerDirectory(resultRoot, "builder scanner result root").directory;
  const inventory = projectedInventory(root);
  if (
    !sameValue(
      inventory.files.map((entry) => entry.path),
      BUILDER_IMAGE_RESULT_FILES,
    )
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", "builder result topology is not exact");
  }
  const file = (basename, label = basename) => exactJsonFile(path.join(root, basename), label);
  const rawSyft = readStableRegularFile(
    path.join(root, "raw-builder-syft.json"),
    "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
  );
  const rawOsv = readStableRegularFile(
    path.join(root, "raw-builder-osv.json"),
    "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
  );
  const invocationReceipts = BUILDER_IMAGE_SCANNER_ORDER.map((name) =>
    invocationReceipt(name, capsule),
  );
  for (const [basename, expected] of [
    ["invocation-builder-image-sbom.v1.json", invocationReceipts[0]],
    ["invocation-builder-image-advisory-scan.v1.json", invocationReceipts[1]],
  ]) {
    const observed = file(basename, `${basename} invocation receipt`);
    if (!observed.body.equals(expected.body)) {
      fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", `${basename} differs from exact inputs`);
    }
  }
  for (const [basename, expected] of [
    ["builder-image-acquisition.v1.json", capsule.acquisition],
    ["builder-image-scanner-capsule.v1.json", capsule.receipt],
  ]) {
    const observed = file(basename);
    if (!observed.body.equals(expected.body)) {
      fail(
        "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
        `${basename} differs from the mounted capsule`,
      );
    }
  }
  const bindings = projectionBindings(
    prepared,
    capsule,
    invocationReceipts.map((receipt) => ({
      receipt,
    })),
  );
  const projectionContext = { rawSyft: rawSyft.body, rawOsv: rawOsv.body, bindings };
  const evidence = deriveBuilderImageProjections(projectionContext);
  verifyBuilderImageProjections(evidence, projectionContext);
  const expectedDocuments = new Map([
    ["builder-image.sbom.v1.json", canonicalReceipt(sbomDocument(evidence))],
    ["builder-image-license-inventory.v1.json", canonicalReceipt(licenseInventory(evidence))],
    [
      "builder-image-advisory-closure.v1.json",
      canonicalReceipt(advisoryClosure(evidence, capsule)),
    ],
    ["builder-image-closed-scanner-evidence.v1.json", canonicalReceipt(evidence)],
  ]);
  for (const [basename, expected] of expectedDocuments) {
    const observed = file(basename);
    if (!observed.body.equals(expected.body)) {
      fail(
        "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
        `${basename} differs from freshly derived raw projections`,
      );
    }
  }
  const execution = file(
    "builder-image-scanner-execution.v1.json",
    "builder image scanner execution receipt",
  );
  const observedMountProofSha256 = execution.value.builderScannerCapsuleMountProofSha256;
  if (!/^[a-f0-9]{64}$/u.test(observedMountProofSha256)) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", "builder mount proof identity is invalid");
  }
  const requiredMountProofSha256 = mountProofSha256 ?? observedMountProofSha256;
  assertExactKeys(
    execution.value,
    [
      "activationAuthority",
      "builderImageAcquisitionSha256",
      "builderImageArchiveBindingSha256",
      "builderScannerCapsuleInventorySha256",
      "builderScannerCapsuleMountProofSha256",
      "builderScannerCapsuleReceiptSha256",
      "invocations",
      "kind",
      "networkAuthority",
      "outputs",
      "preparationReceiptSha256",
      "projectionStatus",
      "schemaVersion",
      "status",
    ],
    "builder scanner execution receipt",
  );
  const expectedOutputNames = BUILDER_IMAGE_RESULT_FILES.filter(
    (basename) => basename !== "builder-image-scanner-execution.v1.json",
  );
  const expectedOutputs = expectedOutputNames
    .map((basename) => {
      const observed = readStableRegularFile(
        path.join(root, basename),
        "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
      );
      return { basename, bytes: observed.body.byteLength, sha256: sha256(observed.body) };
    })
    .sort((left, right) => left.basename.localeCompare(right.basename));
  const expectedEmptyStderr = { bytes: 0, sha256: sha256(Buffer.alloc(0)) };
  if (
    execution.value.schemaVersion !== 1 ||
    execution.value.kind !== "agng.aen.d1a.builder-image-scanner-execution.v1" ||
    execution.value.status !== "BUILDER_IMAGE_SCANNERS_EXECUTED_PROJECTED_NON_ACTIVATING" ||
    execution.value.projectionStatus !== evidence.status ||
    execution.value.preparationReceiptSha256 !== prepared.receipt.sha256 ||
    execution.value.builderImageAcquisitionSha256 !== capsule.acquisition.sha256 ||
    execution.value.builderImageArchiveBindingSha256 !==
      capsule.archiveEvidence.imageBindingSha256 ||
    execution.value.builderScannerCapsuleReceiptSha256 !== capsule.receipt.sha256 ||
    execution.value.builderScannerCapsuleInventorySha256 !== capsule.inventory.sourceSetSha256 ||
    execution.value.builderScannerCapsuleMountProofSha256 !== requiredMountProofSha256 ||
    execution.value.networkAuthority !== "SCANNER_SUBPROCESSES_NETWORK_DENIED_ONLY" ||
    execution.value.activationAuthority !== "NONE" ||
    !sameValue(execution.value.outputs, expectedOutputs) ||
    !Array.isArray(execution.value.invocations) ||
    execution.value.invocations.length !== BUILDER_IMAGE_SCANNER_ORDER.length
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", "builder execution receipt differs");
  }
  for (const [index, name] of BUILDER_IMAGE_SCANNER_ORDER.entries()) {
    const invocation = execution.value.invocations[index];
    assertExactKeys(
      invocation,
      ["invocationSha256", "name", "result"],
      `${name} execution invocation`,
    );
    assertExactKeys(
      invocation.result,
      ["status", "stderrBytes", "stderrSha256", "stdoutBytes", "stdoutSha256"],
      `${name} execution result`,
    );
    const raw = index === 0 ? rawSyft.body : rawOsv.body;
    if (
      !invocation ||
      invocation.name !== name ||
      invocation.invocationSha256 !== invocationReceipts[index].sha256 ||
      !BUILDER_IMAGE_STATUS_POLICY[name].includes(invocation.result?.status) ||
      invocation.result.stdoutBytes !== raw.byteLength ||
      invocation.result.stdoutSha256 !== sha256(raw) ||
      invocation.result.stderrBytes !== expectedEmptyStderr.bytes ||
      invocation.result.stderrSha256 !== expectedEmptyStderr.sha256
    ) {
      fail("AEN_D1A_BUILDER_SCANNER_RESULT_INVALID", `${name} execution binding differs`);
    }
  }
  pathNeutral(execution.value, "builder scanner execution receipt");
  return Object.freeze({
    root,
    inventory,
    execution,
    evidence,
    projectionContext,
    invocationReceipts,
    rawSyft: Object.freeze({ bytes: rawSyft.body.byteLength, sha256: sha256(rawSyft.body) }),
    rawOsv: Object.freeze({ bytes: rawOsv.body.byteLength, sha256: sha256(rawOsv.body) }),
    mountProofSha256: requiredMountProofSha256,
  });
}

function resultVerificationView(prepared, capsule, result) {
  const publicByPath = Object.fromEntries(
    BUILDER_IMAGE_PUBLIC_RESULT_FILES.map((basename) => {
      const observed = readStableRegularFile(
        path.join(result.root, basename),
        "AEN_D1A_BUILDER_SCANNER_RESULT_INVALID",
      );
      return [
        basename,
        Object.freeze({
          body: Buffer.from(observed.body),
          bytes: observed.body.byteLength,
          sha256: sha256(observed.body),
        }),
      ];
    }),
  );
  const parts = capsuleProjectionParts(capsule);
  const statuses = Object.freeze(
    Object.fromEntries(
      result.execution.value.invocations.map((invocation) => [
        invocation.name,
        invocation.result.status,
      ]),
    ),
  );
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-result-verification.v1",
    status: result.evidence.status,
    resultRoot: result.root,
    publicByPath: Object.freeze(publicByPath),
    preparation: Object.freeze({
      value: prepared.receipt.value,
      bytes: prepared.receipt.bytes,
      sha256: prepared.receipt.sha256,
    }),
    acquisition: Object.freeze({
      value: capsule.acquisition.value,
      bytes: capsule.acquisition.bytes,
      sha256: capsule.acquisition.sha256,
    }),
    archiveEvidence: capsule.archiveEvidence,
    capsule: Object.freeze({
      value: capsule.receipt.value,
      bytes: capsule.receipt.bytes,
      sha256: capsule.receipt.sha256,
      inventory: capsule.inventory,
    }),
    execution: Object.freeze({
      value: result.execution.value,
      bytes: result.execution.bytes,
      sha256: result.execution.sha256,
    }),
    evidence: result.evidence,
    mountBinding: Object.freeze({ proofSha256: result.mountProofSha256 }),
    rawResults: Object.freeze({
      builderImageSbom: Object.freeze({ ...result.rawSyft, status: statuses.builderImageSbom }),
      builderImageAdvisoryScan: Object.freeze({
        ...result.rawOsv,
        status: statuses.builderImageAdvisoryScan,
      }),
    }),
    tools: Object.freeze(parts.tools),
    databases: Object.freeze(parts.databases),
    reviewedDatabaseCandidate: capsule.review,
    databasePolicyAdoption: Object.freeze({
      value: capsule.alpinePolicyAdoption.value,
      bytes: capsule.alpinePolicyAdoption.bytes,
      sha256: capsule.alpinePolicyAdoption.sha256,
      status: capsule.alpinePolicyAdoption.status,
      purpose: capsule.alpinePolicyAdoption.purpose,
    }),
    toolchainLicense: Object.freeze({
      ...PINNED_BUILDER_TOOLCHAIN_LICENSE,
      bytes: capsule.toolchainLicense.bytes,
      sha256: capsule.toolchainLicense.sha256,
    }),
    toolchainLicenseInventory: Object.freeze({
      value: capsule.toolchainLicenseInventory.value,
      bytes: capsule.toolchainLicenseInventory.bytes,
      sha256: capsule.toolchainLicenseInventory.sha256,
    }),
    resultInventory: result.inventory,
    preparationReceiptSha256: prepared.receipt.sha256,
    builderScannerCapsuleReceiptSha256: capsule.receipt.sha256,
    builderScannerCapsuleInventorySha256: capsule.inventory.sourceSetSha256,
    builderScannerCapsuleMountProofSha256: result.mountProofSha256,
    scannerExecutionSha256: result.execution.sha256,
    resultInventorySha256: result.inventory.sourceSetSha256,
    builderImageClosureSha256: result.evidence.builderImageClosureSha256,
    activationAuthority: "NONE",
  });
}

function releaseClaim(claim) {
  const observed = readStableRegularFile(claim.path, "AEN_D1A_BUILDER_SCANNER_CLAIM_INVALID");
  if (!observed.body.equals(claim.body) || sha256(observed.body) !== claim.sha256) {
    fail("AEN_D1A_BUILDER_SCANNER_CLAIM_INVALID", "builder scanner claim changed before release");
  }
  unlinkSync(claim.path);
  if (existsSync(claim.path)) {
    fail("AEN_D1A_BUILDER_SCANNER_CLAIM_INVALID", "builder scanner claim remains after release");
  }
}

function sameBuilderCapsule(left, right) {
  return (
    left.receipt.sha256 === right.receipt.sha256 &&
    left.receipt.body.equals(right.receipt.body) &&
    left.acquisition.sha256 === right.acquisition.sha256 &&
    left.acquisition.body.equals(right.acquisition.body) &&
    sameValue(left.inventory, right.inventory) &&
    sameValue(left.archiveEvidence, right.archiveEvidence)
  );
}

function recaptureMountedBuilderCapsule(initialMount) {
  const mount = verifyProductionReadOnlyCapsuleMount(initialMount.root);
  if (!sameValue(mountProjection(mount), mountProjection(initialMount))) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "read-only builder capsule mount changed");
  }
  return Object.freeze({ mount, capsule: inspectBuilderCapsule(mount.root) });
}

async function executeLane(options) {
  const execution = ownerDirectory(options.executionStateRoot, "builder scanner execution root", {
    empty: true,
  });
  const prepared = verifyPreparationRoot(options.preparationStateRoot);
  const build = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
  if (
    build.sourceSha256 !== prepared.receipt.value.sourceBindingSha256 ||
    build.planSha256 !== prepared.receipt.value.buildPlanSha256 ||
    build.buildLineageSha256 !== prepared.receipt.value.buildLineageSha256 ||
    build.builderImageSubjectSha256 !== prepared.receipt.value.builderImageSubjectSha256 ||
    !sameValue(build.builderImageSubject, prepared.acquisition.value.builderImageSubject)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "current exact build differs from preparation");
  }
  const mount = verifyProductionReadOnlyCapsuleMount(options.readOnlyCapsuleRoot);
  if (mount.root === prepared.capsule.root) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_READ_ONLY_MOUNT_INVALID",
      "execution requires the prepared builder capsule to be mounted at a distinct read-only root",
    );
  }
  const capsule = inspectBuilderCapsule(mount.root);
  if (!sameBuilderCapsule(capsule, prepared.capsule)) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
      "read-only builder capsule differs from the prepared builder capsule",
    );
  }
  const builderScannerCapsuleMountProofSha256 = sha256(
    canonicalReceipt(mountProjection(mount)).body,
  );
  const binding = {
    preparationReceiptSha256: prepared.receipt.sha256,
    buildLineageSha256: build.buildLineageSha256,
    builderImageBindingSha256: prepared.archiveEvidence.imageBindingSha256,
    builderScannerCapsuleReceiptSha256: capsule.receipt.sha256,
    builderScannerCapsuleMountProofSha256,
    runId: sha256(
      Buffer.from(
        `${prepared.receipt.sha256}\0${build.buildLineageSha256}\0${prepared.archiveEvidence.imageBindingSha256}\0${capsule.receipt.sha256}`,
      ),
    ).slice(0, 32),
  };
  const claim = acquireScannerClaim({
    claimPath: path.join(execution.directory, CLAIM_BASENAME),
    binding,
    executionMode: "PRODUCTION_SANDBOX_EXEC",
  });
  const scratch = createScratch(execution.directory);
  const invocations = makeInvocations(capsule, scratch);
  const completed = [];
  for (const [index, expectedName] of BUILDER_IMAGE_SCANNER_ORDER.entries()) {
    const invocation = invocations[index];
    if (invocation.name !== expectedName) {
      fail("AEN_D1A_BUILDER_SCANNER_PLAN_INVALID", "builder scanner order is not exact");
    }
    const mountedBefore = recaptureMountedBuilderCapsule(mount);
    const preparationBefore = verifyPreparationRoot(prepared.root);
    if (
      !sameBuilderCapsule(mountedBefore.capsule, capsule) ||
      preparationBefore.receipt.sha256 !== prepared.receipt.sha256 ||
      !sameBuilderCapsule(preparationBefore.capsule, prepared.capsule)
    ) {
      fail(
        "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
        "builder scanner inputs changed before execution",
      );
    }
    const result = normalizeResult(
      await executeSandboxed(invocation, capsule.archivePath),
      invocation.name,
    );
    const mountedAfter = recaptureMountedBuilderCapsule(mount);
    const preparationAfter = verifyPreparationRoot(prepared.root);
    if (
      !sameBuilderCapsule(mountedAfter.capsule, capsule) ||
      preparationAfter.receipt.sha256 !== prepared.receipt.sha256 ||
      !sameBuilderCapsule(preparationAfter.capsule, prepared.capsule)
    ) {
      fail(
        "AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT",
        "builder scanner inputs changed during execution",
      );
    }
    completed.push(result);
  }
  const bindings = projectionBindings(prepared, capsule, invocations);
  const projectionContext = {
    rawSyft: completed[0].stdout,
    rawOsv: completed[1].stdout,
    bindings,
  };
  const evidence = deriveBuilderImageProjections(projectionContext);
  verifyBuilderImageProjections(evidence, projectionContext);
  const persisted = persistResults({
    executionRoot: execution.directory,
    prepared,
    capsule,
    builderScannerCapsuleMountProofSha256,
    invocations,
    completed,
    evidence,
  });
  const finalPreparation = verifyPreparationRoot(prepared.root);
  const finalMounted = recaptureMountedBuilderCapsule(mount);
  if (
    finalPreparation.receipt.sha256 !== prepared.receipt.sha256 ||
    !sameBuilderCapsule(finalPreparation.capsule, prepared.capsule) ||
    !sameBuilderCapsule(finalMounted.capsule, capsule)
  ) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "builder inputs changed before publication");
  }
  const finalRoot = path.join(execution.directory, RESULT_DIRECTORY);
  if (existsSync(finalRoot)) {
    fail("AEN_D1A_BUILDER_SCANNER_STATE_EXISTS", "builder scanner results already exist");
  }
  renameSync(persisted.pending, finalRoot);
  syncDirectory(execution.directory);
  const published = projectedInventory(finalRoot);
  if (!sameValue(published, persisted.inventory)) {
    fail("AEN_D1A_BUILDER_SCANNER_RESULT_DRIFT", "published builder scanner results changed");
  }
  const verifiedPublished = verifyResultRoot({
    prepared,
    capsule,
    mountProofSha256: builderScannerCapsuleMountProofSha256,
    resultRoot: finalRoot,
  });
  releaseClaim(claim);
  syncDirectory(execution.directory);
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-scanner-coordination.v1",
    status: "BUILDER_IMAGE_SCANNERS_EXECUTED_PROJECTED_NON_ACTIVATING",
    projectionStatus: verifiedPublished.evidence.status,
    resultRoot: finalRoot,
    scannerExecutionSha256: persisted.execution.sha256,
    publishedInventory: published,
    executionMode: "PRODUCTION_SANDBOX_EXEC",
    networkAuthority: "SCANNER_SUBPROCESSES_NETWORK_DENIED_ONLY",
    activationAuthority: "NONE",
  });
}

export async function executeBuilderImageScanners(value) {
  const options = exactExecutionOptions(value);
  return executeLane(options);
}

export function verifyBuilderImageScannerResultState(value) {
  assertExactKeys(
    value,
    [
      "buildOutputRoot",
      "preparationStateRoot",
      "readOnlyCapsuleRoot",
      "repository",
      "resultStateRoot",
    ],
    "builder scanner result verification options",
  );
  const repository = canonicalAbsolute(value.repository, "repository");
  const buildOutputRoot = canonicalAbsolute(value.buildOutputRoot, "buildOutputRoot");
  const preparationStateRoot = canonicalAbsolute(
    value.preparationStateRoot,
    "preparationStateRoot",
  );
  const readOnlyCapsuleRoot = canonicalAbsolute(value.readOnlyCapsuleRoot, "readOnlyCapsuleRoot");
  const resultStateRoot = canonicalAbsolute(value.resultStateRoot, "resultStateRoot");
  const prepared = verifyPreparationRoot(preparationStateRoot);
  assertCurrentBuildMatchesPreparation(repository, buildOutputRoot, prepared);
  const mount = verifyProductionReadOnlyCapsuleMount(readOnlyCapsuleRoot);
  if (mount.root === prepared.capsule.root) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_READ_ONLY_MOUNT_INVALID",
      "result verification requires the distinct read-only builder capsule mount",
    );
  }
  const capsule = inspectBuilderCapsule(mount.root);
  if (!sameBuilderCapsule(capsule, prepared.capsule)) {
    fail("AEN_D1A_BUILDER_SCANNER_INPUT_DRIFT", "mounted builder capsule differs");
  }
  const mountProofSha256 = sha256(canonicalReceipt(mountProjection(mount)).body);
  const result = verifyResultRoot({
    prepared,
    capsule,
    mountProofSha256,
    resultRoot: resultStateRoot,
  });
  return resultVerificationView(prepared, capsule, result);
}

export function verifyContainedBuilderImageScannerResultState(value) {
  assertExactKeys(
    value,
    ["buildOutputRoot", "preparationStateRoot", "repository", "resultStateRoot"],
    "contained builder scanner result verification options",
  );
  const repository = canonicalAbsolute(value.repository, "repository");
  const buildOutputRoot = canonicalAbsolute(value.buildOutputRoot, "buildOutputRoot");
  const preparationStateRoot = canonicalAbsolute(
    value.preparationStateRoot,
    "preparationStateRoot",
  );
  const resultStateRoot = canonicalAbsolute(value.resultStateRoot, "resultStateRoot");
  const prepared = verifyPreparationRoot(preparationStateRoot);
  assertCurrentBuildMatchesPreparation(repository, buildOutputRoot, prepared);
  const result = verifyResultRoot({
    prepared,
    capsule: prepared.capsule,
    resultRoot: resultStateRoot,
  });
  return resultVerificationView(prepared, prepared.capsule, result);
}

export function verifyBuilderImageScannerPreparation(preparationStateRoot) {
  const prepared = verifyPreparationRoot(preparationStateRoot);
  return Object.freeze({
    preparationStateRoot: prepared.root,
    builderCapsuleRoot: prepared.capsule.root,
    preparationReceiptSha256: prepared.receipt.sha256,
    builderImageAcquisitionSha256: prepared.acquisition.sha256,
    builderImageArchiveBindingSha256: prepared.archiveEvidence.imageBindingSha256,
    builderScannerCapsuleReceiptSha256: prepared.capsule.receipt.sha256,
    builderScannerCapsuleInventorySha256: prepared.capsule.inventory.sourceSetSha256,
    builderScannerCapsuleInventory: prepared.capsule.inventory,
    activationAuthority: "NONE",
  });
}

export function builderScannerEnvironmentForTestOnly(name, capsuleRoot, scratchRoot) {
  return buildEnvironment(name, capsuleRoot, scratchRoot);
}

export function builderProjectionBindingsForTestOnly(prepared, capsule, invocations) {
  return projectionBindings(prepared, capsule, invocations);
}

export function builderInvocationPolicyForTestOnly() {
  return builderInvocationPolicy();
}

export async function exerciseBuilderScannerClaimForTestOnly(value, testOnlyInvoke) {
  assertExactKeys(value, ["binding", "claimPath"], "test-only builder scanner claim options");
  if (typeof testOnlyInvoke !== "function") {
    fail("AEN_D1A_BUILDER_SCANNER_EXECUTOR_FAILED", "test-only claim exercise needs an invoker");
  }
  const claimPath = canonicalAbsolute(value.claimPath, "test-only claimPath");
  if (path.basename(claimPath) !== CLAIM_BASENAME) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_CLAIM_INVALID",
      `test-only claim basename must be ${CLAIM_BASENAME}`,
    );
  }
  const claim = acquireScannerClaim({
    claimPath,
    binding: value.binding,
    executionMode: "TEST_ONLY_INJECTED_EXECUTOR_NO_EVIDENCE",
  });
  const policy = builderInvocationPolicy();
  const statuses = [];
  for (const name of policy.executionOrder) {
    const invocation = policy.invocations[name];
    const result = normalizeResult(
      await testOnlyInvoke({
        name,
        argv: [...invocation.argv],
        env: { ...invocation.environment },
        inheritProcessEnvironment: invocation.inheritProcessEnvironment,
        networkPolicy: invocation.networkPolicy,
      }),
      name,
    );
    statuses.push({ name, status: result.status });
  }
  releaseClaim(claim);
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-scanner-claim-test-only.v1",
    status: "TEST_ONLY_CLAIM_SEQUENCE_COMPLETED_NO_EVIDENCE",
    stages: Object.freeze(statuses),
    activationAuthority: "NONE",
  });
}

export function parseBuilderScannerArguments(argv) {
  if (!Array.isArray(argv) || !["prepare", "execute"].includes(argv[0])) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_ARGUMENTS_INVALID",
      "builder-image-scanner-lane mode must be prepare or execute",
    );
  }
  const mode = argv[0];
  if (mode === "prepare") {
    if (argv.length !== 7) {
      fail(
        "AEN_D1A_BUILDER_SCANNER_ARGUMENTS_INVALID",
        "prepare requires repository, build output, preparation state, source scanner capsule mount, builder archive, and raw manifest paths",
      );
    }
    const [
      ,
      repository,
      buildOutputRoot,
      preparationStateRoot,
      readOnlyCapsuleRoot,
      builderArchivePath,
      rawManifestPath,
    ] = argv;
    return {
      mode,
      value: {
        repository,
        buildOutputRoot,
        preparationStateRoot,
        readOnlyCapsuleRoot,
        builderArchivePath,
        rawManifestPath,
      },
    };
  }
  if (argv.length !== 6) {
    fail(
      "AEN_D1A_BUILDER_SCANNER_ARGUMENTS_INVALID",
      "execute requires repository, build output, preparation state, execution state, and read-only builder capsule mount paths",
    );
  }
  const [
    ,
    repository,
    buildOutputRoot,
    preparationStateRoot,
    executionStateRoot,
    readOnlyCapsuleRoot,
  ] = argv;
  return {
    mode,
    value: {
      repository,
      buildOutputRoot,
      preparationStateRoot,
      executionStateRoot,
      readOnlyCapsuleRoot,
    },
  };
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const parsed = parseBuilderScannerArguments(process.argv.slice(2));
    const result =
      parsed.mode === "prepare"
        ? prepareBuilderImageScannerState(parsed.value)
        : await executeBuilderImageScanners(parsed.value);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
