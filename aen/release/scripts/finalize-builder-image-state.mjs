#!/usr/bin/env node

import { Buffer } from "node:buffer";
import {
  chmodSync,
  closeSync,
  constants,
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
import { fileURLToPath } from "node:url";

import { canonicalReceipt } from "./scanner-capsule.mjs";
import {
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES,
  BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
} from "./builder-image-public-result-files.mjs";
import {
  verifyBuilderImageScannerResultState,
  verifyContainedBuilderImageScannerResultState,
} from "./builder-image-scanner-lane.mjs";
import {
  assertExactKeys,
  fail,
  inventoryRegularFiles,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const RESULT_DIRECTORY = "builder-scanner-results";
const PREPARATION_DIRECTORY = "preparation";
const MARKER_BASENAME = "completed-builder-image-state.v1.json";
const CLAIM_BASENAME = ".aen-d1a-builder-image-finalization-claim.v1.json";
const SCANNER_CLAIM_BASENAME = ".aen-d1a-scanner-claim.v1.json";
const FINALIZE_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "preparationStateRoot",
  "executionStateRoot",
  "completedStateRoot",
  "readOnlyCapsuleRoot",
]);
const VERIFY_KEYS = Object.freeze(["repository", "buildOutputRoot", "completedStateRoot"]);
const LIVE_FINALIZE_REQUIRES_MOUNT = true;
const DURABLE_VERIFY_REQUIRES_MOUNT = false;
const CURRENT_LICENSE_PENDING_PROJECTION_STATUSES = new Set([
  "PROJECTED_EXACT_SCAN_ZERO_FINDINGS_LICENSE_BINDING_PENDING_NON_ACTIVATING",
  "PROJECTED_EXACT_SCAN_NO_HIGHER_THAN_MODERATE_LICENSE_BINDING_PENDING_NON_ACTIVATING",
]);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_BUILDER_FINALIZE_PATH_INVALID", "finalization requires POSIX ownership");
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
    fail("AEN_D1A_BUILDER_FINALIZE_PATH_INVALID", `${label} must be a canonical absolute path`);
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

function ownerDirectory(value, label) {
  const directory = canonicalAbsolute(value, label);
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_PATH_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    modeOf(stat) !== OWNER_DIRECTORY_MODE ||
    realpathSync(directory) !== directory ||
    isSynchronizedPath(directory)
  ) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_PATH_INVALID",
      `${label} must be an owner-owned canonical non-synchronized 700 directory`,
    );
  }
  return Object.freeze({ directory, stat });
}

function sameDirectoryIdentity(initial, current) {
  return (
    initial.directory === current.directory &&
    initial.stat.dev === current.stat.dev &&
    initial.stat.ino === current.stat.ino &&
    initial.stat.uid === current.stat.uid &&
    initial.stat.mode === current.stat.mode
  );
}

function assertDirectoryIdentity(initial, label) {
  const current = ownerDirectory(initial.directory, label);
  if (!sameDirectoryIdentity(initial, current)) {
    fail("AEN_D1A_BUILDER_FINALIZE_DIRECTORY_SUBSTITUTED", `${label} directory identity changed`);
  }
  return current;
}

function assertDirectoryEntryAbsent(root, basename, code, label) {
  assertDirectoryIdentity(root, `${label} parent`);
  const entryPath = path.join(root.directory, basename);
  let present = false;
  try {
    lstatSync(entryPath);
    present = true;
  } catch (error) {
    if (error?.code !== "ENOENT") {
      fail(code, `${label} could not be inspected (${error.code ?? "unknown error"})`);
    }
  }
  if (present) fail(code, `${label} blocks completed builder evidence acceptance`);
  assertDirectoryIdentity(root, `${label} parent`);
}

function assertNoActiveBuilderScannerClaim(execution, label) {
  assertDirectoryEntryAbsent(
    execution,
    SCANNER_CLAIM_BASENAME,
    "AEN_D1A_BUILDER_SCANNER_CLAIM_ACTIVE",
    label,
  );
}

function completedAcceptanceBoundary(completedStateRoot) {
  const parent = ownerDirectory(
    path.dirname(completedStateRoot),
    "completed builder acceptance parent",
  );
  return Object.freeze({
    parent,
    pendingBasename: `.${path.basename(completedStateRoot)}.pending`,
  });
}

function assertCompletedAcceptanceBoundaryClear(boundary, label) {
  assertDirectoryEntryAbsent(
    boundary.parent,
    CLAIM_BASENAME,
    "AEN_D1A_BUILDER_FINALIZE_INTERRUPTED",
    `${label} finalization claim`,
  );
  assertDirectoryEntryAbsent(
    boundary.parent,
    boundary.pendingBasename,
    "AEN_D1A_BUILDER_FINALIZE_INTERRUPTED",
    `${label} pending sibling`,
  );
  assertDirectoryIdentity(boundary.parent, `${label} parent`);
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
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_INVALID", "finalization receipt must be a Buffer");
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
        fail("AEN_D1A_BUILDER_FINALIZE_STATE_INVALID", "finalization write was incomplete");
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  const observed = readStableRegularFile(filePath, "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID");
  if (!observed.body.equals(body) || modeOf(observed.stat) !== PRIVATE_FILE_MODE) {
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_INVALID", "finalization receipt changed after write");
  }
  return Object.freeze({ path: filePath, body, bytes: body.byteLength, sha256: sha256(body) });
}

function createOwnerDirectory(parent, basename) {
  ownerDirectory(parent, "builder finalization parent");
  if (!/^\.?[a-z][a-z0-9._-]{0,127}$/u.test(basename)) {
    fail("AEN_D1A_BUILDER_FINALIZE_PATH_INVALID", "pending directory basename is invalid");
  }
  const directory = path.join(parent, basename);
  try {
    mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
    chmodSync(directory, OWNER_DIRECTORY_MODE);
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_ALREADY_CLAIMED",
      `pending finalization directory exists (${error.code ?? "unknown error"})`,
    );
  }
  return ownerDirectory(directory, "pending builder finalization root");
}

function payloadInventory(root) {
  const files = inventoryRegularFiles(root).filter((entry) => entry.path !== MARKER_BASENAME);
  return Object.freeze({
    fileCount: files.length,
    totalBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
    sourceSetSha256: sourceSetDigest(files),
    files: Object.freeze(files.map((entry) => Object.freeze({ ...entry }))),
  });
}

function exactOptions(value) {
  assertExactKeys(value, FINALIZE_KEYS, "builder image finalization options");
  return Object.fromEntries(FINALIZE_KEYS.map((key) => [key, canonicalAbsolute(value[key], key)]));
}

function exactVerifyOptions(value) {
  assertExactKeys(value, VERIFY_KEYS, "completed builder verification options");
  return Object.fromEntries(VERIFY_KEYS.map((key) => [key, canonicalAbsolute(value[key], key)]));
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

function completedStateStatus(projectionStatus) {
  if (CURRENT_LICENSE_PENDING_PROJECTION_STATUSES.has(projectionStatus)) {
    return "COMPLETED_BUILDER_IMAGE_STATE_AUDIT_PENDING_NON_ACTIVATING";
  }
  if (BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES.includes(projectionStatus)) {
    return BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS;
  }
  fail(
    "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
    "builder projection status cannot be mapped to a completed state",
  );
}

function completionReceipt(verification, inventory) {
  const status = completedStateStatus(verification.status);
  return canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.completed-builder-image-state.v1",
    status,
    projectionStatus: verification.status,
    preparationReceiptSha256: verification.preparationReceiptSha256,
    builderScannerCapsuleReceiptSha256: verification.builderScannerCapsuleReceiptSha256,
    builderScannerCapsuleInventorySha256: verification.builderScannerCapsuleInventorySha256,
    builderScannerCapsuleMountProofSha256: verification.builderScannerCapsuleMountProofSha256,
    scannerExecutionSha256: verification.scannerExecutionSha256,
    resultInventorySha256: verification.resultInventorySha256,
    builderImageClosureSha256: verification.builderImageClosureSha256,
    completedPayloadInventorySha256: inventory.sourceSetSha256,
    completedPayloadFileCount: inventory.fileCount,
    networkAuthority: "NONE_FINALIZATION_ONLY",
    runtimeAuthority: "NONE",
    activationAuthority: "NONE",
  });
}

function verificationIdentity(verification) {
  return {
    status: verification.status,
    preparationReceiptSha256: verification.preparationReceiptSha256,
    builderScannerCapsuleReceiptSha256: verification.builderScannerCapsuleReceiptSha256,
    builderScannerCapsuleInventorySha256: verification.builderScannerCapsuleInventorySha256,
    builderScannerCapsuleMountProofSha256: verification.builderScannerCapsuleMountProofSha256,
    scannerExecutionSha256: verification.scannerExecutionSha256,
    resultInventorySha256: verification.resultInventorySha256,
    builderImageClosureSha256: verification.builderImageClosureSha256,
    rawResults: verification.rawResults,
    public: Object.fromEntries(
      Object.entries(verification.publicByPath).map(([basename, entry]) => [
        basename,
        { bytes: entry.bytes, sha256: entry.sha256 },
      ]),
    ),
  };
}

function verifyCompletedAt(options, completedRoot, { requireLiveMount }) {
  const completed = ownerDirectory(completedRoot, "completed builder image root");
  if (
    !sameValue(
      readdirSync(completed.directory).sort(),
      [MARKER_BASENAME, PREPARATION_DIRECTORY, RESULT_DIRECTORY].sort(),
    )
  ) {
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_INVALID", "completed builder topology is not exact");
  }
  const verification = requireLiveMount
    ? verifyBuilderImageScannerResultState({
        repository: options.repository,
        buildOutputRoot: options.buildOutputRoot,
        preparationStateRoot: path.join(completed.directory, PREPARATION_DIRECTORY),
        readOnlyCapsuleRoot: options.readOnlyCapsuleRoot,
        resultStateRoot: path.join(completed.directory, RESULT_DIRECTORY),
      })
    : verifyContainedBuilderImageScannerResultState({
        repository: options.repository,
        buildOutputRoot: options.buildOutputRoot,
        preparationStateRoot: path.join(completed.directory, PREPARATION_DIRECTORY),
        resultStateRoot: path.join(completed.directory, RESULT_DIRECTORY),
      });
  const inventory = payloadInventory(completed.directory);
  const expected = completionReceipt(verification, inventory);
  const observed = readStableRegularFile(
    path.join(completed.directory, MARKER_BASENAME),
    "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
  );
  if (!observed.body.equals(expected.body) || modeOf(observed.stat) !== PRIVATE_FILE_MODE) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "completed builder marker differs from freshly verified projections",
    );
  }
  assertDirectoryIdentity(completed, "completed builder root after semantic verification");
  return Object.freeze({ completed, verification, inventory, marker: expected });
}

function captureFinalizationTopology(options) {
  const preparation = ownerDirectory(options.preparationStateRoot, "builder preparation root");
  const execution = ownerDirectory(options.executionStateRoot, "builder execution root");
  const parent = ownerDirectory(
    path.dirname(options.completedStateRoot),
    "builder finalization parent",
  );
  const sourceResult = ownerDirectory(
    path.join(execution.directory, RESULT_DIRECTORY),
    "builder result root",
  );
  if (
    preparation.directory === execution.directory ||
    options.completedStateRoot === preparation.directory ||
    options.completedStateRoot === execution.directory ||
    path.dirname(preparation.directory) !== parent.directory ||
    path.dirname(execution.directory) !== parent.directory ||
    preparation.stat.dev !== parent.stat.dev ||
    execution.stat.dev !== parent.stat.dev ||
    sourceResult.stat.dev !== parent.stat.dev
  ) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_PATH_INVALID",
      "preparation, execution, result, pending, and completed roots must be distinct same-filesystem siblings",
    );
  }
  return Object.freeze({ preparation, execution, parent, sourceResult });
}

function acquireFinalizationClaim(parent, options, initialVerification) {
  const claim = canonicalReceipt({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-finalization-claim.v1",
    status: "BUILDER_IMAGE_FINALIZATION_CLAIMED_NOT_CLOSED",
    preparationReceiptSha256: initialVerification.preparationReceiptSha256,
    scannerExecutionSha256: initialVerification.scannerExecutionSha256,
    resultInventorySha256: initialVerification.resultInventorySha256,
    builderScannerCapsuleReceiptSha256: initialVerification.builderScannerCapsuleReceiptSha256,
    builderScannerCapsuleMountProofSha256:
      initialVerification.builderScannerCapsuleMountProofSha256,
    completedRootBasename: path.basename(options.completedStateRoot),
    activationAuthority: "NONE",
  });
  let written;
  try {
    written = writeExclusive(path.join(parent, CLAIM_BASENAME), claim.body);
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_BUILDER_FINALIZE_ALREADY_CLAIMED", "builder finalization is already claimed");
    }
    throw error;
  }
  syncDirectory(parent);
  return written;
}

function releaseClaim(claim) {
  const observed = readStableRegularFile(claim.path, "AEN_D1A_BUILDER_FINALIZE_CLAIM_INVALID");
  if (!observed.body.equals(claim.body) || sha256(observed.body) !== claim.sha256) {
    fail("AEN_D1A_BUILDER_FINALIZE_CLAIM_INVALID", "finalization claim changed");
  }
  unlinkSync(claim.path);
  if (existsSync(claim.path)) {
    fail("AEN_D1A_BUILDER_FINALIZE_CLAIM_INVALID", "finalization claim remains after release");
  }
}

export function finalizeBuilderImageState(value) {
  const options = exactOptions(value);
  const { preparation, execution, parent, sourceResult } = captureFinalizationTopology(options);
  const sourceResultRoot = sourceResult.directory;
  assertNoActiveBuilderScannerClaim(
    execution,
    "builder scanner execution claim before finalization",
  );
  const initial = verifyBuilderImageScannerResultState({
    repository: options.repository,
    buildOutputRoot: options.buildOutputRoot,
    preparationStateRoot: preparation.directory,
    readOnlyCapsuleRoot: options.readOnlyCapsuleRoot,
    resultStateRoot: sourceResultRoot,
  });
  const claim = acquireFinalizationClaim(parent.directory, options, initial);
  const pendingBasename = `.${path.basename(options.completedStateRoot)}.pending`;
  const pending = createOwnerDirectory(parent.directory, pendingBasename);
  if (existsSync(options.completedStateRoot)) {
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_EXISTS", "completed builder state already exists");
  }
  assertDirectoryIdentity(preparation, "builder preparation root before finalization move");
  assertDirectoryIdentity(execution, "builder execution root before finalization move");
  assertDirectoryIdentity(sourceResult, "builder result root before finalization move");
  assertNoActiveBuilderScannerClaim(execution, "builder scanner execution claim before state move");
  const movedPreparation = path.join(pending.directory, PREPARATION_DIRECTORY);
  const movedResults = path.join(pending.directory, RESULT_DIRECTORY);
  renameSync(preparation.directory, movedPreparation);
  syncDirectory(pending.directory);
  syncDirectory(parent.directory);
  renameSync(sourceResultRoot, movedResults);
  syncDirectory(pending.directory);
  syncDirectory(execution.directory);
  const movedVerification = verifyBuilderImageScannerResultState({
    repository: options.repository,
    buildOutputRoot: options.buildOutputRoot,
    preparationStateRoot: movedPreparation,
    readOnlyCapsuleRoot: options.readOnlyCapsuleRoot,
    resultStateRoot: movedResults,
  });
  if (!sameValue(verificationIdentity(initial), verificationIdentity(movedVerification))) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "builder evidence changed across the atomic finalization move",
    );
  }
  const inventory = payloadInventory(pending.directory);
  const marker = completionReceipt(movedVerification, inventory);
  writeExclusive(path.join(pending.directory, MARKER_BASENAME), marker.body);
  syncDirectory(movedPreparation);
  syncDirectory(movedResults);
  syncDirectory(pending.directory);
  renameSync(pending.directory, options.completedStateRoot);
  syncDirectory(parent.directory);
  const completed = verifyCompletedAt(options, options.completedStateRoot, {
    requireLiveMount: LIVE_FINALIZE_REQUIRES_MOUNT,
  });
  assertNoActiveBuilderScannerClaim(
    execution,
    "builder scanner execution claim after completed publication",
  );
  releaseClaim(claim);
  syncDirectory(parent.directory);
  assertNoActiveBuilderScannerClaim(
    execution,
    "builder scanner execution claim after finalization release",
  );
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-finalization.v1",
    status: completed.marker.value.status,
    projectionStatus: completed.verification.status,
    completedStateRoot: completed.completed.directory,
    completedMarkerSha256: completed.marker.sha256,
    completedPayloadInventorySha256: completed.inventory.sourceSetSha256,
    activationAuthority: "NONE",
  });
}

export function verifyCompletedBuilderImageState(value) {
  const options = exactVerifyOptions(value);
  const boundary = completedAcceptanceBoundary(options.completedStateRoot);
  assertCompletedAcceptanceBoundaryClear(boundary, "completed builder verification start");
  const completed = verifyCompletedAt(options, options.completedStateRoot, {
    requireLiveMount: DURABLE_VERIFY_REQUIRES_MOUNT,
  });
  assertCompletedAcceptanceBoundaryClear(boundary, "completed builder verification return");
  return Object.freeze({
    ...completed.verification,
    kind: "agng.aen.d1a.completed-builder-image-verification.v1",
    publicByPath: Object.freeze({
      ...completed.verification.publicByPath,
      [MARKER_BASENAME]: Object.freeze({
        body: Buffer.from(completed.marker.body),
        bytes: completed.marker.bytes,
        sha256: completed.marker.sha256,
      }),
    }),
    completedStateRoot: completed.completed.directory,
    completedStatus: completed.marker.value.status,
    completedMarkerSha256: completed.marker.sha256,
    completedPayloadInventorySha256: completed.inventory.sourceSetSha256,
  });
}

export async function exerciseBuilderCompletedAcceptanceBoundaryForTestOnly(
  completedStateRoot,
  testOnlyOperation,
) {
  if (typeof testOnlyOperation !== "function") {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "test-only completed acceptance boundary needs an operation",
    );
  }
  const canonicalCompleted = canonicalAbsolute(completedStateRoot, "completedStateRoot");
  const boundary = completedAcceptanceBoundary(canonicalCompleted);
  assertCompletedAcceptanceBoundaryClear(boundary, "test-only completed acceptance start");
  await testOnlyOperation({
    claimPath: path.join(boundary.parent.directory, CLAIM_BASENAME),
    pendingPath: path.join(boundary.parent.directory, boundary.pendingBasename),
  });
  assertCompletedAcceptanceBoundaryClear(boundary, "test-only completed acceptance return");
  return Object.freeze({
    status: "TEST_ONLY_COMPLETED_ACCEPTANCE_BOUNDARY_CLEAR_NO_EVIDENCE",
    activationAuthority: "NONE",
  });
}

export async function exerciseBuilderExecutionClaimBoundaryForTestOnly(
  executionStateRoot,
  testOnlyOperation,
) {
  if (typeof testOnlyOperation !== "function") {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "test-only builder execution claim boundary needs an operation",
    );
  }
  const execution = ownerDirectory(executionStateRoot, "test-only builder execution root");
  assertNoActiveBuilderScannerClaim(execution, "test-only builder scanner execution start");
  await testOnlyOperation({ claimPath: path.join(execution.directory, SCANNER_CLAIM_BASENAME) });
  assertNoActiveBuilderScannerClaim(execution, "test-only builder scanner execution return");
  return Object.freeze({
    status: "TEST_ONLY_BUILDER_EXECUTION_CLAIM_ABSENT_NO_EVIDENCE",
    activationAuthority: "NONE",
  });
}

export function builderFinalizationPolicyForTestOnly() {
  return Object.freeze({
    liveFinalizeRequiresReadOnlyCapsuleMount: LIVE_FINALIZE_REQUIRES_MOUNT,
    durableVerificationRequiresReadOnlyCapsuleMount: DURABLE_VERIFY_REQUIRES_MOUNT,
    durableVerificationInputs: Object.freeze([...VERIFY_KEYS]),
    currentLicensePendingProjectionStatuses: Object.freeze([
      ...CURRENT_LICENSE_PENDING_PROJECTION_STATUSES,
    ]),
    closedProjectionStatuses: BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES,
    closedCompletedStatus: BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
    activationAuthority: "NONE",
  });
}

export function deriveBuilderCompletedStatusForTestOnly(projectionStatus) {
  return Object.freeze({
    status: completedStateStatus(projectionStatus),
    evidenceAuthority: "NONE_TEST_ONLY_STATUS_DERIVATION",
    activationAuthority: "NONE",
  });
}

export function verifyBuilderFinalizationTopologyForTestOnly(value) {
  assertExactKeys(
    value,
    ["completedStateRoot", "executionStateRoot", "preparationStateRoot"],
    "test-only builder finalization topology",
  );
  const options = Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, canonicalAbsolute(entry, key)]),
  );
  const topology = captureFinalizationTopology(options);
  return Object.freeze({
    preparation: topology.preparation.directory,
    execution: topology.execution.directory,
    result: topology.sourceResult.directory,
    parent: topology.parent.directory,
    evidenceAuthority: "NONE_TEST_ONLY_TOPOLOGY_VERIFICATION",
    activationAuthority: "NONE",
  });
}

export async function exerciseBuilderFinalizationDirectoryIdentityForTestOnly(
  directory,
  testOnlyOperation,
) {
  if (typeof testOnlyOperation !== "function") {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "test-only directory identity exercise needs an operation",
    );
  }
  const captured = ownerDirectory(directory, "test-only builder finalization directory");
  await testOnlyOperation();
  assertDirectoryIdentity(captured, "test-only builder finalization directory");
  return Object.freeze({
    status: "TEST_ONLY_DIRECTORY_IDENTITY_PRESERVED_NO_EVIDENCE",
    activationAuthority: "NONE",
  });
}

export async function exerciseBuilderFinalizationClaimForTestOnly(value, testOnlyOperation) {
  assertExactKeys(value, ["binding", "completedStateRoot"], "test-only builder finalization claim");
  if (typeof testOnlyOperation !== "function") {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_STATE_INVALID",
      "test-only finalization claim needs an operation",
    );
  }
  assertExactKeys(
    value.binding,
    [
      "builderScannerCapsuleMountProofSha256",
      "builderScannerCapsuleReceiptSha256",
      "preparationReceiptSha256",
      "resultInventorySha256",
      "scannerExecutionSha256",
    ],
    "test-only builder finalization claim binding",
  );
  if (Object.values(value.binding).some((entry) => !/^[a-f0-9]{64}$/u.test(entry))) {
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_INVALID", "test-only finalization claim binding differs");
  }
  const completedStateRoot = canonicalAbsolute(value.completedStateRoot, "completedStateRoot");
  const parent = ownerDirectory(
    path.dirname(completedStateRoot),
    "test-only builder finalization parent",
  );
  if (existsSync(completedStateRoot)) {
    fail("AEN_D1A_BUILDER_FINALIZE_STATE_EXISTS", "completed builder state already exists");
  }
  const claim = acquireFinalizationClaim(parent.directory, { completedStateRoot }, value.binding);
  await testOnlyOperation();
  releaseClaim(claim);
  syncDirectory(parent.directory);
  return Object.freeze({
    status: "TEST_ONLY_FINALIZATION_CLAIM_COMPLETED_NO_EVIDENCE",
    activationAuthority: "NONE",
  });
}

export function parseBuilderFinalizationArguments(argv) {
  if (!Array.isArray(argv) || !["finalize", "verify"].includes(argv[0])) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_ARGUMENTS_INVALID",
      "finalize-builder-image-state mode must be finalize or verify",
    );
  }
  if (argv[0] === "verify") {
    if (argv.length !== 4) {
      fail(
        "AEN_D1A_BUILDER_FINALIZE_ARGUMENTS_INVALID",
        "verify requires repository, build output, and completed state paths",
      );
    }
    const [mode, repository, buildOutputRoot, completedStateRoot] = argv;
    return { mode, value: { repository, buildOutputRoot, completedStateRoot } };
  }
  if (argv.length !== 7) {
    fail(
      "AEN_D1A_BUILDER_FINALIZE_ARGUMENTS_INVALID",
      "finalize requires repository, build output, preparation, execution, completed, and read-only builder capsule paths",
    );
  }
  const [
    mode,
    repository,
    buildOutputRoot,
    preparationStateRoot,
    executionStateRoot,
    completedStateRoot,
    readOnlyCapsuleRoot,
  ] = argv;
  return {
    mode,
    value: {
      repository,
      buildOutputRoot,
      preparationStateRoot,
      executionStateRoot,
      completedStateRoot,
      readOnlyCapsuleRoot,
    },
  };
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const parsed = parseBuilderFinalizationArguments(process.argv.slice(2));
    const result =
      parsed.mode === "finalize"
        ? finalizeBuilderImageState(parsed.value)
        : verifyCompletedBuilderImageState(parsed.value);
    const summary = {
      schemaVersion: result.schemaVersion,
      kind: result.kind,
      status: result.completedStatus ?? result.status,
      projectionStatus: result.projectionStatus ?? result.status,
      completedStateRoot: result.completedStateRoot,
      completedMarkerSha256: result.completedMarkerSha256,
      completedPayloadInventorySha256: result.completedPayloadInventorySha256,
      builderImageClosureSha256: result.builderImageClosureSha256,
      activationAuthority: "NONE",
    };
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
