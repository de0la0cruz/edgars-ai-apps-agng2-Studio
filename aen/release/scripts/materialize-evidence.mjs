#!/usr/bin/env node

import { Buffer } from "node:buffer";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  assertExactKeys,
  fail,
  inventoryRegularFiles,
  parseJsonFile,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
  validateRelativePath,
} from "./lib.mjs";
import { assertNoActiveBuildExecutionClaim } from "./execute-builds.mjs";
import { verifyCompletedScannerState } from "./finalize-scanner-state.mjs";
import {
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES,
  BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
  BUILDER_IMAGE_PUBLIC_RESULT_FILES,
} from "./builder-image-public-result-files.mjs";
import { verifyCompletedBuilderImageState } from "./finalize-builder-image-state.mjs";
import { deriveReleaseSecurityClosureFromComponents } from "./release-security-closure.mjs";
import {
  assertNoEvidencePublicationState,
  verifyCommittedBuilderImageProjectionCopies,
  verifyEvidence,
  verifyEvidenceInventory,
} from "./verify-evidence.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const OWNER_DIRECTORY_MODE = 0o700;
const COMMITTED_SCANNER_FILES = Object.freeze(
  [
    "binary.sbom.spdx.json",
    "closed-scanner-evidence.v1.json",
    "helper-binary-scanner-evidence.v1.json",
    "invocation-gitleaks.v1.json",
    "invocation-govuln.v1.json",
    "invocation-govuln-aen-process-probe.v1.json",
    "invocation-govuln-aen-provision.v1.json",
    "invocation-osv.v1.json",
    "invocation-syft.v1.json",
    "invocation-syft-aen-process-probe.v1.json",
    "invocation-syft-aen-provision.v1.json",
    "license-capsule.v1.json",
    "license-closure.v1.json",
    "osv-alpine-archive-review.v1.json",
    "scanner-capsule.v1.json",
    "scanner-database-capsule.v1.json",
    "scanner-execution.v1.json",
    "scanner-security-evidence.v1.json",
    "scanner-source-bundle.v1.json",
  ].sort(),
);
const COMMITTED_SCANNER_SET = new Set(COMMITTED_SCANNER_FILES);
const COMMITTED_BUILDER_IMAGE_FILES = Object.freeze([...BUILDER_IMAGE_PUBLIC_RESULT_FILES]);
const COMMITTED_BUILDER_IMAGE_SET = new Set(COMMITTED_BUILDER_IMAGE_FILES);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_EVIDENCE_OWNER_INVALID", "evidence materialization requires POSIX ownership");
  }
  return BigInt(process.getuid());
}

function canonicalAbsolute(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_EVIDENCE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function canonicalExistingDirectory(value, label, { ownerOnly = false } = {}) {
  const directory = canonicalAbsolute(value, label);
  let canonical;
  let stat;
  try {
    canonical = realpathSync(directory);
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_EVIDENCE_DIRECTORY_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    canonical !== directory ||
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    (ownerOnly &&
      (stat.uid !== currentUid() || Number(stat.mode & 0o777n) !== OWNER_DIRECTORY_MODE))
  ) {
    fail(
      "AEN_D1A_EVIDENCE_DIRECTORY_INVALID",
      `${label} must be a canonical non-symlink${ownerOnly ? " owner-owned 700" : ""} directory`,
    );
  }
  return directory;
}

function isInside(candidate, parent) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isSynchronized(value) {
  return ["/Library/Mobile Documents/", "/Dropbox/", "/Google Drive/", "/OneDrive/"].some(
    (marker) => value.includes(marker),
  );
}

function pathEntryExists(value) {
  try {
    lstatSync(value);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function sameStat(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.uid === right.uid &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function sameDirectoryIdentity(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.uid === right.uid
  );
}

function readDescriptor(descriptor, size, label) {
  if (size < 0n || size > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail("AEN_D1A_EVIDENCE_SOURCE_INVALID", `${label} is too large to capture safely`);
  }
  const body = Buffer.alloc(Number(size));
  let offset = 0;
  while (offset < body.byteLength) {
    const read = readSync(descriptor, body, offset, body.byteLength - offset, offset);
    if (read <= 0) {
      fail("AEN_D1A_EVIDENCE_SOURCE_INVALID", `${label} ended during capture`);
    }
    offset += read;
  }
  return body;
}

function assertDirectoryChain(root, filePath, label) {
  let current = path.dirname(filePath);
  while (current !== root) {
    if (!isInside(current, root)) {
      fail("AEN_D1A_EVIDENCE_PATH_INVALID", `${label} escapes its trusted root`);
    }
    const stat = lstatSync(current, { bigint: true });
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      fail("AEN_D1A_EVIDENCE_PATH_INVALID", `${label} has an unsafe directory chain`);
    }
    current = path.dirname(current);
  }
}

function captureOpenFile(root, relativePath, label) {
  validateRelativePath(relativePath, "", label);
  const filePath = path.join(root, ...relativePath.split("/"));
  assertDirectoryChain(root, filePath, label);
  const before = lstatSync(filePath, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.uid !== currentUid()
  ) {
    fail("AEN_D1A_EVIDENCE_SOURCE_INVALID", `${label} must be owner-owned, regular, and unlinked`);
  }
  const descriptor = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const opened = fstatSync(descriptor, { bigint: true });
  if (!sameStat(before, opened)) {
    closeSync(descriptor);
    fail("AEN_D1A_EVIDENCE_SOURCE_RACE", `${label} changed before capture`);
  }
  const body = readDescriptor(descriptor, opened.size, label);
  if (!sameStat(opened, fstatSync(descriptor, { bigint: true }))) {
    closeSync(descriptor);
    fail("AEN_D1A_EVIDENCE_SOURCE_RACE", `${label} changed during capture`);
  }
  return { relativePath, filePath, descriptor, stat: opened, body, sha256: sha256(body) };
}

function recaptureOpenFile(captured, root, label) {
  const current = lstatSync(captured.filePath, { bigint: true });
  const opened = fstatSync(captured.descriptor, { bigint: true });
  assertDirectoryChain(root, captured.filePath, label);
  if (!sameStat(captured.stat, current) || !sameStat(captured.stat, opened)) {
    fail("AEN_D1A_EVIDENCE_SOURCE_RACE", `${label} was substituted before publication`);
  }
  const body = readDescriptor(captured.descriptor, opened.size, label);
  if (!body.equals(captured.body) || sha256(body) !== captured.sha256) {
    fail("AEN_D1A_EVIDENCE_SOURCE_RACE", `${label} bytes changed before publication`);
  }
}

function writeExclusive(filePath, body, mode) {
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      mode,
    );
    let offset = 0;
    while (offset < body.byteLength) {
      const written = writeSync(descriptor, body, offset, body.byteLength - offset);
      if (written <= 0) {
        fail("AEN_D1A_EVIDENCE_WRITE_INVALID", `${filePath} could not be written exactly`);
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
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

function canonicalJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function openPublishedDirectory(directory, label) {
  canonicalExistingDirectory(directory, label, { ownerOnly: true });
  const expected = lstatSync(directory, { bigint: true });
  const descriptor = openSync(
    directory,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  if (!sameDirectoryIdentity(expected, fstatSync(descriptor, { bigint: true }))) {
    closeSync(descriptor);
    fail("AEN_D1A_EVIDENCE_PUBLICATION_RACE", `${label} changed before it was opened`);
  }
  return { descriptor, stat: expected };
}

function assertPublishedDirectory(opened, directory, label) {
  canonicalExistingDirectory(directory, label, { ownerOnly: true });
  if (
    !sameDirectoryIdentity(opened.stat, lstatSync(directory, { bigint: true })) ||
    !sameDirectoryIdentity(opened.stat, fstatSync(opened.descriptor, { bigint: true }))
  ) {
    fail("AEN_D1A_EVIDENCE_PUBLICATION_RACE", `${label} was substituted during publication`);
  }
}

function capturePublishedDirectoryStat(opened, directory, label) {
  assertPublishedDirectory(opened, directory, label);
  return fstatSync(opened.descriptor, { bigint: true });
}

function assertPublishedDirectoryUnchanged(opened, expected, directory, label) {
  canonicalExistingDirectory(directory, label, { ownerOnly: true });
  const pathname = lstatSync(directory, { bigint: true });
  const descriptor = fstatSync(opened.descriptor, { bigint: true });
  if (!sameStat(expected, pathname) || !sameStat(expected, descriptor)) {
    fail("AEN_D1A_EVIDENCE_PUBLICATION_RACE", `${label} changed during semantic verification`);
  }
}

function classifySource(filePath) {
  if (COMMITTED_SCANNER_SET.has(filePath)) return "scanner";
  if (COMMITTED_BUILDER_IMAGE_SET.has(filePath)) return "builder-image-scanner";
  if (filePath === "release-security-closure.v1.json") return "derived";
  if (
    filePath.startsWith("raw-") ||
    filePath.startsWith("raw/") ||
    filePath.includes("scanner-private") ||
    filePath.includes("builder-image.tar") ||
    filePath.includes("registry-manifest") ||
    filePath.startsWith("raw-builder-") ||
    filePath === "completed-builder-image-state.v1.json" ||
    /(?:^|\/)builder-scanner-results(?:\/|$)/u.test(filePath) ||
    /(?:^|\/)builder-scanner-(?:private|state)(?:\/|$)/u.test(filePath)
  ) {
    fail(
      "AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN",
      "private raw scanner output cannot enter release evidence",
    );
  }
  return "build";
}

function evidenceKind(filePath) {
  if (COMMITTED_SCANNER_SET.has(filePath)) return "SCANNER_PROJECTION";
  if (COMMITTED_BUILDER_IMAGE_SET.has(filePath)) return "BUILDER_IMAGE_SCANNER_PROJECTION";
  if (filePath === "release-security-closure.v1.json") return "RELEASE_SECURITY_CLOSURE";
  if (filePath.startsWith("build-a/")) return "BUILD_A_ARTIFACT";
  if (filePath.startsWith("build-b/")) return "BUILD_B_ARTIFACT";
  return "RELEASE_RECEIPT";
}

function assertClosedBuilderVerification(verification) {
  if (
    !verification ||
    !BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES.includes(verification.status) ||
    verification.completedStatus !== BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS ||
    verification.evidence?.status !== verification.status ||
    verification.activationAuthority !== "NONE"
  ) {
    fail(
      "AEN_D1A_BUILDER_LICENSE_CLOSURE_REQUIRED",
      "builder evidence must have the exact completed engineering license-input closure",
    );
  }
  return verification;
}

function exactMaterializationOptions(value) {
  assertExactKeys(
    value,
    [
      "repository",
      "buildOutputRoot",
      "scannerStateRoot",
      "builderScannerStateRoot",
      "evidenceRoot",
    ],
    "positive evidence materialization options",
  );
  const repository = canonicalExistingDirectory(value.repository, "repository");
  const buildOutputRoot = canonicalExistingDirectory(value.buildOutputRoot, "build output root", {
    ownerOnly: true,
  });
  const scannerStateRoot = canonicalExistingDirectory(
    value.scannerStateRoot,
    "scanner state root",
    {
      ownerOnly: true,
    },
  );
  verifyCompletedScannerState(scannerStateRoot);
  const scannerResultsRoot = canonicalExistingDirectory(
    path.join(scannerStateRoot, "scanner-results"),
    "scanner results root",
    { ownerOnly: true },
  );
  const builderScannerStateRoot = canonicalExistingDirectory(
    value.builderScannerStateRoot,
    "builder scanner state root",
    { ownerOnly: true },
  );
  const builderVerification = assertClosedBuilderVerification(
    verifyCompletedBuilderImageState({
      repository,
      buildOutputRoot,
      completedStateRoot: builderScannerStateRoot,
    }),
  );
  const builderScannerResultsRoot = canonicalExistingDirectory(
    path.join(builderScannerStateRoot, "builder-scanner-results"),
    "builder scanner results root",
    { ownerOnly: true },
  );
  const evidenceRoot = canonicalAbsolute(value.evidenceRoot, "evidence root");
  const parent = canonicalExistingDirectory(path.dirname(evidenceRoot), "evidence parent", {
    ownerOnly: true,
  });
  if (
    pathEntryExists(evidenceRoot) ||
    isSynchronized(evidenceRoot) ||
    isSynchronized(parent) ||
    isSynchronized(buildOutputRoot) ||
    isSynchronized(scannerStateRoot) ||
    isSynchronized(builderScannerStateRoot) ||
    [repository, buildOutputRoot, scannerStateRoot, builderScannerStateRoot].some(
      (root) => isInside(evidenceRoot, root) || isInside(root, evidenceRoot),
    ) ||
    !/^[a-z][a-z0-9._-]{0,127}$/u.test(path.basename(evidenceRoot))
  ) {
    fail(
      "AEN_D1A_EVIDENCE_PATH_INVALID",
      "fresh evidence must be an owner-private, disjoint, nonsynchronized destination",
    );
  }
  return {
    repository,
    buildOutputRoot,
    scannerStateRoot,
    scannerResultsRoot,
    builderScannerStateRoot,
    builderScannerResultsRoot,
    builderVerification,
    evidenceRoot,
    parent,
  };
}

function verifyBuilderState(options) {
  return assertClosedBuilderVerification(
    verifyCompletedBuilderImageState({
      repository: options.repository,
      buildOutputRoot: options.buildOutputRoot,
      completedStateRoot: options.builderScannerStateRoot,
    }),
  );
}

function materializeIntoPending(options, mandatoryEvidence) {
  assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "evidence source capture");
  const expected = mandatoryEvidence
    .filter((filePath) => filePath !== "evidence-manifest.v1.json")
    .sort((left, right) => left.localeCompare(right));
  if (
    expected.length !== mandatoryEvidence.length - 1 ||
    new Set(expected).size !== expected.length ||
    COMMITTED_SCANNER_FILES.some((filePath) => !expected.includes(filePath)) ||
    COMMITTED_BUILDER_IMAGE_FILES.some((filePath) => !expected.includes(filePath)) ||
    expected.filter((filePath) => filePath === "release-security-closure.v1.json").length !== 1
  ) {
    fail("AEN_D1A_RELEASE_CONTRACT_INVALID", "mandatory evidence inventory is not exact");
  }
  for (const filePath of expected) validateRelativePath(filePath, "", "mandatory evidence path");
  const captured = [];
  try {
    for (const filePath of expected) {
      const source = classifySource(filePath);
      if (source === "derived") continue;
      const root =
        source === "scanner"
          ? options.scannerResultsRoot
          : source === "builder-image-scanner"
            ? options.builderScannerResultsRoot
            : options.buildOutputRoot;
      captured.push({
        source,
        ...captureOpenFile(root, filePath, `evidence source ${filePath}`),
      });
    }
    const capturedByPath = new Map(
      captured.map((entry) => [
        entry.relativePath,
        {
          path: entry.relativePath,
          body: entry.body,
          bytes: entry.body.byteLength,
          sha256: entry.sha256,
        },
      ]),
    );
    const builderVerification = verifyBuilderState(options);
    verifyCommittedBuilderImageProjectionCopies(capturedByPath, builderVerification);
    const closureBody = canonicalJson(
      deriveReleaseSecurityClosureFromComponents({ captured: capturedByPath, builderVerification }),
    );
    captured.push({
      source: "derived",
      relativePath: "release-security-closure.v1.json",
      body: closureBody,
      sha256: sha256(closureBody),
    });
    captured.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  } catch (error) {
    captured.forEach((entry) => {
      if (entry.descriptor !== undefined) closeSync(entry.descriptor);
    });
    throw error;
  }
  const pending = path.join(options.parent, `.${path.basename(options.evidenceRoot)}.pending`);
  const claimPath = path.join(
    options.parent,
    `.${path.basename(options.evidenceRoot)}.claim.v1.json`,
  );
  if (pathEntryExists(pending) || pathEntryExists(claimPath)) {
    captured.forEach((entry) => {
      if (entry.descriptor !== undefined) closeSync(entry.descriptor);
    });
    fail("AEN_D1A_EVIDENCE_ALREADY_CLAIMED", "evidence materialization is already claimed");
  }
  const claimBody = canonicalJson({
    schemaVersion: 1,
    kind: "agng.aen.d1a.evidence-materialization-claim.v1",
    status: "POSITIVE_ONLY_PUBLICATION_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
    mandatoryPathCount: expected.length,
    sourceIdentitiesSha256: sha256(
      Buffer.from(
        JSON.stringify(
          captured.map((entry) => ({
            path: entry.relativePath,
            bytes: entry.body.byteLength,
            sha256: entry.sha256,
          })),
        ),
        "utf8",
      ),
    ),
    activationAuthority: "NONE",
  });
  try {
    writeExclusive(claimPath, claimBody, 0o600);
    mkdirSync(pending, { mode: OWNER_DIRECTORY_MODE });
    syncDirectory(options.parent);
  } catch (error) {
    captured.forEach((entry) => {
      if (entry.descriptor !== undefined) closeSync(entry.descriptor);
    });
    throw error;
  }
  try {
    for (const directory of ["build-a", "build-b"]) {
      if (expected.some((filePath) => filePath.startsWith(`${directory}/`))) {
        mkdirSync(path.join(pending, directory), { mode: OWNER_DIRECTORY_MODE });
      }
    }
    for (const entry of captured) {
      const destination = path.join(pending, ...entry.relativePath.split("/"));
      writeExclusive(
        destination,
        entry.body,
        /^build-[ab]\/(?:aend|aen-process-probe|aen-provision)$/u.test(entry.relativePath)
          ? 0o700
          : 0o600,
      );
    }
    for (const directory of ["build-a", "build-b"]) {
      const target = path.join(pending, directory);
      if (pathEntryExists(target)) syncDirectory(target);
    }
    syncDirectory(pending);
    for (const entry of captured) {
      if (entry.source === "derived") continue;
      recaptureOpenFile(
        entry,
        entry.source === "scanner"
          ? options.scannerResultsRoot
          : entry.source === "builder-image-scanner"
            ? options.builderScannerResultsRoot
            : options.buildOutputRoot,
        `evidence source ${entry.relativePath}`,
      );
    }
    assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "completed evidence source capture");
    verifyCompletedScannerState(options.scannerStateRoot);
    verifyBuilderState(options);
  } finally {
    captured.forEach((entry) => {
      if (entry.descriptor !== undefined) closeSync(entry.descriptor);
    });
  }
  const sourceBinding = parseJsonFile(path.join(pending, "source-binding.v1.json")).value;
  const buildA = parseJsonFile(path.join(pending, "build-a.v1.json")).value;
  const files = inventoryRegularFiles(pending).map((entry) => ({
    ...entry,
    kind: evidenceKind(entry.path),
  }));
  if (JSON.stringify(files.map((entry) => entry.path)) !== JSON.stringify(expected)) {
    fail("AEN_D1A_EVIDENCE_INVENTORY_MISMATCH", "pending evidence inventory is not exact");
  }
  const manifest = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.evidence-manifest.v1",
    status: "CLOSED_DIRECTORY_INVENTORY_EXCLUDING_SELF",
    releaseId: `d1a-${sourceBinding.sourceCommit.slice(0, 12)}-${buildA.binarySha256.slice(0, 12)}`,
    sourceCommit: sourceBinding.sourceCommit,
    sourceTree: sourceBinding.sourceTree,
    sourceSetSha256: sourceBinding.sourceSetSha256,
    files,
    activationAuthority: "NONE_UNTIL_HIGHER_LEVEL_ATTESTATION",
  };
  writeExclusive(path.join(pending, "evidence-manifest.v1.json"), canonicalJson(manifest), 0o600);
  syncDirectory(pending);
  assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "pending evidence publication");
  return {
    pending,
    claimPath,
    claimBody,
    manifest,
    publishedInventorySha256: sourceSetDigest(inventoryRegularFiles(pending)),
  };
}

function releaseClaimThenVerify({ claimPath, claimBody, evidenceRoot, verifyPublished }) {
  if (!readStableRegularFile(claimPath).body.equals(claimBody)) {
    fail("AEN_D1A_EVIDENCE_CLAIM_INVALID", "evidence claim changed before successful release");
  }
  unlinkSync(claimPath);
  syncDirectory(path.dirname(evidenceRoot));
  if (pathEntryExists(claimPath)) {
    fail("AEN_D1A_EVIDENCE_CLAIM_INVALID", "evidence claim remains after successful publish");
  }
  assertNoEvidencePublicationState(evidenceRoot, "published evidence verification");
  return verifyPublished(evidenceRoot);
}

/**
 * Materializes only the contract's positive scanner projections and exact build evidence into a
 * fresh owner-private directory, validates its exact pending inventory, atomically publishes it,
 * releases the durable publication claim, and then runs the complete semantic verifier.
 */
export function materializePositiveEvidence(value) {
  const options = exactMaterializationOptions(value);
  const contract = parseJsonFile(
    path.join(options.repository, "aen/release/contracts/d1a-release-contract.v1.json"),
    "AEN_D1A_RELEASE_CONTRACT_INVALID",
  ).value;
  const { pending, claimPath, claimBody, manifest, publishedInventorySha256 } =
    materializeIntoPending(options, contract.mandatoryEvidence);
  const opened = openPublishedDirectory(pending, "pending evidence root");
  let finalVerification;
  try {
    verifyEvidenceInventory(pending, contract.mandatoryEvidence);
    assertPublishedDirectory(opened, pending, "pending evidence root");
    if (pathEntryExists(options.evidenceRoot)) {
      fail("AEN_D1A_EVIDENCE_PUBLICATION_RACE", "evidence destination appeared before publish");
    }
    renameSync(pending, options.evidenceRoot);
    syncDirectory(options.parent);
    syncDirectory(options.evidenceRoot);
    assertPublishedDirectory(opened, options.evidenceRoot, "published evidence root");
    const publishedStat = capturePublishedDirectoryStat(
      opened,
      options.evidenceRoot,
      "published evidence root",
    );
    assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "published evidence claim release");
    verifyCompletedScannerState(options.scannerStateRoot);
    verifyBuilderState(options);
    finalVerification = releaseClaimThenVerify({
      claimPath,
      claimBody,
      evidenceRoot: options.evidenceRoot,
      verifyPublished: (evidenceRoot) =>
        verifyEvidence(evidenceRoot, {
          repository: options.repository,
          buildOutputRoot: options.buildOutputRoot,
          scannerStateRoot: options.scannerStateRoot,
          builderScannerStateRoot: options.builderScannerStateRoot,
        }),
    });
    if (finalVerification.evidenceInventorySha256 !== publishedInventorySha256) {
      fail(
        "AEN_D1A_EVIDENCE_PUBLICATION_RACE",
        "semantic verifier observed a different evidence inventory",
      );
    }
    assertPublishedDirectoryUnchanged(
      opened,
      publishedStat,
      options.evidenceRoot,
      "verified evidence root",
    );
    if (sourceSetDigest(inventoryRegularFiles(options.evidenceRoot)) !== publishedInventorySha256) {
      fail("AEN_D1A_EVIDENCE_PUBLICATION_RACE", "published evidence bytes changed after verify");
    }
  } finally {
    closeSync(opened.descriptor);
  }
  assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "completed evidence verification");
  verifyCompletedScannerState(options.scannerStateRoot);
  verifyBuilderState(options);
  assertNoActiveBuildExecutionClaim(options.buildOutputRoot, "evidence materializer return");
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.positive-evidence-materialization.v1",
    status: "EXACT_POSITIVE_EVIDENCE_VERIFIED_NON_ACTIVATING",
    evidenceRoot: options.evidenceRoot,
    releaseId: manifest.releaseId,
    verification: finalVerification,
    activationAuthority: "NONE",
  });
}

/**
 * Exercises the exact publish -> claim release -> verifier ordering without granting evidence.
 * Production callers cannot inject a verifier into materializePositiveEvidence.
 */
export function completeEvidencePublicationForTestOnly({
  pendingRoot,
  evidenceRoot,
  verifyPublished,
}) {
  if (typeof verifyPublished !== "function") {
    fail("AEN_D1A_EVIDENCE_TEST_INVALID", "test-only publication requires a verifier callback");
  }
  const pending = canonicalExistingDirectory(pendingRoot, "test-only pending root", {
    ownerOnly: true,
  });
  const destination = canonicalAbsolute(evidenceRoot, "test-only evidence root");
  const parent = canonicalExistingDirectory(
    path.dirname(destination),
    "test-only evidence parent",
    {
      ownerOnly: true,
    },
  );
  const expectedPending = path.join(parent, `.${path.basename(destination)}.pending`);
  const claimPath = path.join(parent, `.${path.basename(destination)}.claim.v1.json`);
  if (
    pending !== expectedPending ||
    pathEntryExists(destination) ||
    pathEntryExists(claimPath) ||
    isSynchronized(parent)
  ) {
    fail("AEN_D1A_EVIDENCE_TEST_INVALID", "test-only publication topology is invalid");
  }
  const claimBody = canonicalJson({
    schemaVersion: 1,
    kind: "agng.aen.d1a.test-only-evidence-publication-claim.v1",
    status: "TEST_ONLY_CLAIM_NO_EVIDENCE_AUTHORITY",
    activationAuthority: "NONE",
  });
  writeExclusive(claimPath, claimBody, 0o600);
  syncDirectory(parent);
  const opened = openPublishedDirectory(pending, "test-only pending evidence root");
  try {
    renameSync(pending, destination);
    syncDirectory(parent);
    syncDirectory(destination);
    assertPublishedDirectory(opened, destination, "test-only published evidence root");
    const publishedStat = capturePublishedDirectoryStat(
      opened,
      destination,
      "test-only published evidence root",
    );
    const publishedInventorySha256 = sourceSetDigest(inventoryRegularFiles(destination));
    const verification = releaseClaimThenVerify({
      claimPath,
      claimBody,
      evidenceRoot: destination,
      verifyPublished,
    });
    if (verification?.evidenceInventorySha256 !== publishedInventorySha256) {
      fail(
        "AEN_D1A_EVIDENCE_TEST_INVALID",
        "test-only verifier did not bind the published inventory",
      );
    }
    assertPublishedDirectoryUnchanged(
      opened,
      publishedStat,
      destination,
      "test-only verified evidence root",
    );
    if (sourceSetDigest(inventoryRegularFiles(destination)) !== publishedInventorySha256) {
      fail("AEN_D1A_EVIDENCE_TEST_INVALID", "test-only evidence changed during verification");
    }
  } finally {
    closeSync(opened.descriptor);
  }
  return Object.freeze({
    status: "TEST_ONLY_PUBLICATION_AND_VERIFIER_ORDER_EXERCISED",
    evidenceAuthority: "NONE_TEST_ONLY_INJECTED_VERIFIER",
    activationAuthority: "NONE",
  });
}

export function classifyEvidenceSourceForTestOnly(filePath) {
  validateRelativePath(filePath, "evidence-manifest.v1.json", "test-only evidence path");
  return Object.freeze({
    source: classifySource(filePath),
    evidenceAuthority: "NONE_TEST_ONLY_SOURCE_CLASSIFICATION",
    activationAuthority: "NONE",
  });
}

export function parseMaterializeEvidenceArguments(argv) {
  if (!Array.isArray(argv) || argv.length !== 5) {
    fail(
      "AEN_D1A_EVIDENCE_ARGUMENTS_INVALID",
      "materialize-evidence requires repository, build-output, completed binary scanner state, completed builder scanner state, and fresh evidence absolute paths",
    );
  }
  return Object.freeze({
    repository: canonicalAbsolute(argv[0], "repository"),
    buildOutputRoot: canonicalAbsolute(argv[1], "build output root"),
    scannerStateRoot: canonicalAbsolute(argv[2], "scanner state root"),
    builderScannerStateRoot: canonicalAbsolute(argv[3], "builder scanner state root"),
    evidenceRoot: canonicalAbsolute(argv[4], "evidence root"),
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const options = parseMaterializeEvidenceArguments(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(materializePositiveEvidence(options), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
