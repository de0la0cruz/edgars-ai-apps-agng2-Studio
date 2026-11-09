#!/usr/bin/env node

import { Buffer } from "node:buffer";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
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

import {
  assertExactKeys,
  fail,
  inventoryRegularFiles,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";
import { canonicalReceipt } from "./scanner-capsule.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const OWNER_DIRECTORY_MODE = 0o700;
const PREPARATION_TOPOLOGY = Object.freeze([
  "capsule",
  "scanner-capsule-preparation.v1.json",
  "staging",
]);
const EXECUTION_TOPOLOGY = Object.freeze(["scanner-results", "scratch"]);
const COMPLETED_TOPOLOGY = Object.freeze([
  "capsule",
  "completed-scanner-state.v1.json",
  "scanner-capsule-preparation.v1.json",
  "scanner-results",
  "staging",
]);
const PRIVATE_SCANNER_RESULT_FILES = Object.freeze(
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
    "raw-gitleaks.json",
    "raw-govuln.json",
    "raw-govuln-aen-process-probe.json",
    "raw-govuln-aen-provision.json",
    "raw-osv.json",
    "raw-syft-spdx.json",
    "raw-syft-aen-process-probe-spdx.json",
    "raw-syft-aen-provision-spdx.json",
    "scanner-capsule.v1.json",
    "scanner-database-capsule.v1.json",
    "scanner-execution.v1.json",
    "scanner-security-evidence.v1.json",
    "scanner-source-bundle.v1.json",
  ].sort(),
);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_SCANNER_ARCHIVE_OWNER_INVALID", "scanner archive requires POSIX ownership");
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
    fail("AEN_D1A_SCANNER_ARCHIVE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function isSynchronizedPath(value) {
  return ["/Library/Mobile Documents/", "/Dropbox/", "/Google Drive/", "/OneDrive/"].some(
    (marker) => value.includes(marker),
  );
}

function finalizationPaths(completedRoot) {
  const parent = path.dirname(completedRoot);
  const basename = path.basename(completedRoot);
  return {
    parent,
    claimPath: path.join(parent, `.${basename}.claim.v1.json`),
    pendingPath: path.join(parent, `.${basename}.pending`),
  };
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

function assertNoFinalizationState(completedRoot, stage) {
  const { claimPath, pendingPath } = finalizationPaths(completedRoot);
  if (pathEntryExists(claimPath) || pathEntryExists(pendingPath)) {
    fail("AEN_D1A_SCANNER_ARCHIVE_ACTIVE", `active scanner-state finalization blocks ${stage}`);
  }
}

function ownerDirectory(value, label) {
  const directory = canonicalAbsolute(value, label);
  const stat = lstatSync(directory, { bigint: true });
  if (
    realpathSync(directory) !== directory ||
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    Number(stat.mode & 0o777n) !== OWNER_DIRECTORY_MODE
  ) {
    fail(
      "AEN_D1A_SCANNER_ARCHIVE_DIRECTORY_INVALID",
      `${label} must be an owner-owned non-symlink 700 directory`,
    );
  }
  return { directory, stat };
}

function openOwnerDirectory(value, label) {
  const observed = ownerDirectory(value, label);
  const descriptor = openSync(
    observed.directory,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  const opened = fstatSync(descriptor, { bigint: true });
  if (opened.dev !== observed.stat.dev || opened.ino !== observed.stat.ino) {
    closeSync(descriptor);
    fail("AEN_D1A_SCANNER_ARCHIVE_RACE", `${label} changed before it was opened`);
  }
  return { ...observed, descriptor };
}

function assertDescriptorAt(descriptor, value, label) {
  const observed = ownerDirectory(value, label);
  const opened = fstatSync(descriptor, { bigint: true });
  if (opened.dev !== observed.stat.dev || opened.ino !== observed.stat.ino) {
    fail("AEN_D1A_SCANNER_ARCHIVE_RACE", `${label} was substituted during finalization`);
  }
}

function canonicalJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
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

function writeClaim(filePath, value) {
  const body = canonicalJson(value);
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    let offset = 0;
    while (offset < body.byteLength) {
      const written = writeSync(descriptor, body, offset, body.byteLength - offset);
      if (written <= 0) {
        fail("AEN_D1A_SCANNER_ARCHIVE_CLAIM_INVALID", "scanner claim write was incomplete");
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_SCANNER_ARCHIVE_ALREADY_CLAIMED", "scanner-state finalization is claimed");
    }
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  if (!readStableRegularFile(filePath).body.equals(body)) {
    fail("AEN_D1A_SCANNER_ARCHIVE_CLAIM_INVALID", "scanner archive claim changed after write");
  }
  return body;
}

function exactInventory(root, expectedPaths, label) {
  const inventory = inventoryRegularFiles(root);
  if (
    expectedPaths &&
    JSON.stringify(inventory.map((entry) => entry.path)) !== JSON.stringify(expectedPaths)
  ) {
    fail("AEN_D1A_SCANNER_ARCHIVE_INVENTORY_INVALID", `${label} inventory is not exact`);
  }
  return inventory;
}

function validatePreparation(preparationRoot) {
  const receiptEntry = readStableRegularFile(
    path.join(preparationRoot, "scanner-capsule-preparation.v1.json"),
  );
  const preparation = JSON.parse(receiptEntry.body.toString("utf8"));
  assertExactKeys(
    preparation,
    [
      "activationAuthority",
      "binarySha256",
      "capsuleInventory",
      "capsuleReceiptSha256",
      "kind",
      "schemaVersion",
      "sourceBindingSha256",
      "status",
    ],
    "scanner capsule preparation",
  );
  if (
    preparation.schemaVersion !== 1 ||
    preparation.kind !== "agng.aen.d1a.production-scanner-capsule-preparation.v1" ||
    preparation.status !== "CAPSULE_PREPARED_EXECUTION_REQUIRES_VERIFIED_READ_ONLY_MOUNT" ||
    preparation.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_SCANNER_ARCHIVE_PREPARATION_INVALID", "scanner preparation is not exact");
  }
  const capsuleInventory = exactInventory(path.join(preparationRoot, "capsule"), null, "capsule");
  const projected = {
    fileCount: capsuleInventory.length,
    totalBytes: capsuleInventory.reduce((sum, entry) => sum + entry.bytes, 0),
    sourceSetSha256: sourceSetDigest(capsuleInventory),
    files: capsuleInventory,
  };
  // Preparation receipts are key-stable (canonicalReceipt / stableJsonValue). Recompute with the
  // same projection before byte equality so object key insertion order cannot false-fail.
  if (
    JSON.stringify(canonicalReceipt(projected).value) !==
    JSON.stringify(canonicalReceipt(preparation.capsuleInventory).value)
  ) {
    fail("AEN_D1A_SCANNER_ARCHIVE_PREPARATION_INVALID", "capsule differs from its preparation");
  }
  const capsuleReceipt = readStableRegularFile(
    path.join(preparationRoot, "capsule/evidence/scanner-capsule.v1.json"),
  ).body;
  if (sha256(capsuleReceipt) !== preparation.capsuleReceiptSha256) {
    fail("AEN_D1A_SCANNER_ARCHIVE_PREPARATION_INVALID", "capsule receipt identity differs");
  }
  return {
    value: preparation,
    receiptSha256: sha256(receiptEntry.body),
    capsuleInventory: projected,
  };
}

function validateResults(resultRoot, preparation) {
  const inventory = exactInventory(resultRoot, PRIVATE_SCANNER_RESULT_FILES, "scanner results");
  const executionEntry = readStableRegularFile(path.join(resultRoot, "scanner-execution.v1.json"));
  const execution = JSON.parse(executionEntry.body.toString("utf8"));
  if (
    execution?.schemaVersion !== 1 ||
    execution?.kind !== "agng.aen.d1a.scanner-execution.v1" ||
    execution?.status !== "SCANNERS_EXECUTED_SEMANTICALLY_CLOSED_NON_ACTIVATING" ||
    execution?.activationAuthority !== "NONE" ||
    execution?.capsuleReceiptSha256 !== preparation.capsuleReceiptSha256 ||
    execution?.binarySha256 !== preparation.binarySha256 ||
    execution?.sourceBindingSha256 !== preparation.sourceBindingSha256 ||
    inventory.find((entry) => entry.path === "scanner-capsule.v1.json")?.sha256 !==
      preparation.capsuleReceiptSha256
  ) {
    fail("AEN_D1A_SCANNER_ARCHIVE_RESULT_INVALID", "scanner results differ from preparation");
  }
  return {
    inventory,
    inventorySha256: sourceSetDigest(inventory),
    executionSha256: sha256(executionEntry.body),
  };
}

export function verifyScannerPreparationState(preparationStateRoot) {
  const observed = ownerDirectory(preparationStateRoot, "preparation state root");
  const parent = ownerDirectory(path.dirname(observed.directory), "scanner preparation parent");
  if (
    isSynchronizedPath(observed.directory) ||
    isSynchronizedPath(parent.directory) ||
    JSON.stringify(readdirSync(observed.directory).sort()) !== JSON.stringify(PREPARATION_TOPOLOGY)
  ) {
    fail(
      "AEN_D1A_SCANNER_ARCHIVE_INVENTORY_INVALID",
      "scanner preparation must be exact and outside synchronized storage",
    );
  }
  const verified = validatePreparation(observed.directory);
  return Object.freeze({
    preparationStateRoot: observed.directory,
    preparationReceiptSha256: verified.receiptSha256,
    capsuleReceiptSha256: verified.value.capsuleReceiptSha256,
    capsuleInventorySha256: sourceSetDigest(verified.capsuleInventory.files),
    binarySha256: verified.value.binarySha256,
    sourceBindingSha256: verified.value.sourceBindingSha256,
    capsuleInventory: verified.capsuleInventory,
    activationAuthority: "NONE",
  });
}

export function verifyCompletedScannerState(completedStateRoot) {
  const completed = ownerDirectory(completedStateRoot, "completed scanner state root");
  const parent = ownerDirectory(path.dirname(completed.directory), "completed scanner parent");
  if (
    isSynchronizedPath(completed.directory) ||
    isSynchronizedPath(parent.directory) ||
    JSON.stringify(readdirSync(completed.directory).sort()) !== JSON.stringify(COMPLETED_TOPOLOGY)
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      "completed scanner state must be exact and outside synchronized storage",
    );
  }
  assertNoFinalizationState(completed.directory, "completed scanner-state acceptance");
  const preparation = validatePreparation(completed.directory);
  const results = validateResults(
    path.join(completed.directory, "scanner-results"),
    preparation.value,
  );
  const completionEntry = readStableRegularFile(
    path.join(completed.directory, "completed-scanner-state.v1.json"),
    "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
  );
  let completion;
  try {
    completion = JSON.parse(completionEntry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_PRIVATE_SCANNER_STATE_INVALID", "completed scanner receipt is not JSON");
  }
  assertExactKeys(
    completion,
    [
      "schemaVersion",
      "kind",
      "status",
      "preparationReceiptSha256",
      "capsuleInventorySha256",
      "scannerExecutionSha256",
      "scannerResultsInventorySha256",
      "activationAuthority",
    ],
    "completed scanner state",
  );
  if (
    completion.schemaVersion !== 1 ||
    completion.kind !== "agng.aen.d1a.completed-private-scanner-state.v1" ||
    completion.status !== "PREPARATION_AND_RESULTS_ARCHIVED_NON_ACTIVATING" ||
    completion.activationAuthority !== "NONE" ||
    completion.preparationReceiptSha256 !== preparation.receiptSha256 ||
    completion.capsuleInventorySha256 !== sourceSetDigest(preparation.capsuleInventory.files) ||
    completion.scannerExecutionSha256 !== results.executionSha256 ||
    completion.scannerResultsInventorySha256 !== results.inventorySha256
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      "completed scanner receipt differs from its archived preparation, capsule, or results",
    );
  }
  assertNoFinalizationState(completed.directory, "completed scanner-state return");
  return Object.freeze({
    ...completion,
    completedStateRoot: completed.directory,
    completionReceiptSha256: sha256(completionEntry.body),
  });
}

/**
 * Moves (never copies) one sealed preparation tree and one exact scanner-result directory into a
 * single owner-private completed state root. All three roots must be siblings on one filesystem.
 */
export function finalizeScannerState(preparationStateRoot, executionStateRoot, completedStateRoot) {
  let preparation;
  let execution;
  let results;
  try {
    preparation = openOwnerDirectory(preparationStateRoot, "preparation state root");
    execution = openOwnerDirectory(executionStateRoot, "execution state root");
    results = openOwnerDirectory(
      path.join(execution.directory, "scanner-results"),
      "scanner results",
    );
    const completed = canonicalAbsolute(completedStateRoot, "completed state root");
    const parent = ownerDirectory(path.dirname(completed), "scanner archive parent");
    if (
      path.dirname(preparation.directory) !== parent.directory ||
      path.dirname(execution.directory) !== parent.directory ||
      preparation.directory === execution.directory ||
      completed === preparation.directory ||
      completed === execution.directory ||
      pathEntryExists(completed) ||
      preparation.stat.dev !== execution.stat.dev ||
      preparation.stat.dev !== parent.stat.dev ||
      preparation.stat.dev !== results.stat.dev ||
      isSynchronizedPath(preparation.directory) ||
      isSynchronizedPath(execution.directory) ||
      isSynchronizedPath(completed) ||
      isSynchronizedPath(parent.directory) ||
      !/^[a-z][a-z0-9._-]{0,127}$/u.test(path.basename(completed))
    ) {
      fail(
        "AEN_D1A_SCANNER_ARCHIVE_PATH_INVALID",
        "preparation, execution, and fresh completed roots must be distinct same-filesystem siblings",
      );
    }
    if (
      JSON.stringify(readdirSync(preparation.directory).sort()) !==
        JSON.stringify(PREPARATION_TOPOLOGY) ||
      JSON.stringify(readdirSync(execution.directory).sort()) !== JSON.stringify(EXECUTION_TOPOLOGY)
    ) {
      fail(
        "AEN_D1A_SCANNER_ARCHIVE_INVENTORY_INVALID",
        "preparation and execution roots must have their exact completed topologies",
      );
    }
    const preparationBinding = validatePreparation(preparation.directory);
    const resultBinding = validateResults(results.directory, preparationBinding.value);
    assertDescriptorAt(preparation.descriptor, preparation.directory, "preparation state root");
    assertDescriptorAt(results.descriptor, results.directory, "scanner results");
    const preparationInventory = inventoryRegularFiles(preparation.directory);
    const { pendingPath: pending, claimPath } = finalizationPaths(completed);
    assertNoFinalizationState(completed, "scanner-state finalization start");
    const claim = {
      schemaVersion: 1,
      kind: "agng.aen.d1a.scanner-state-finalization-claim.v1",
      status: "ATOMIC_RENAME_SEQUENCE_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
      preparationInventorySha256: sourceSetDigest(preparationInventory),
      scannerResultsInventorySha256: resultBinding.inventorySha256,
      activationAuthority: "NONE",
    };
    const claimBody = writeClaim(claimPath, claim);
    syncDirectory(parent.directory);
    renameSync(preparation.directory, pending);
    syncDirectory(parent.directory);
    syncDirectory(pending);
    assertDescriptorAt(preparation.descriptor, pending, "pending completed state root");
    renameSync(results.directory, path.join(pending, "scanner-results"));
    syncDirectory(execution.directory);
    syncDirectory(pending);
    assertDescriptorAt(
      results.descriptor,
      path.join(pending, "scanner-results"),
      "archived scanner results",
    );
    const completion = {
      schemaVersion: 1,
      kind: "agng.aen.d1a.completed-private-scanner-state.v1",
      status: "PREPARATION_AND_RESULTS_ARCHIVED_NON_ACTIVATING",
      preparationReceiptSha256: preparationBinding.receiptSha256,
      capsuleInventorySha256: sourceSetDigest(preparationBinding.capsuleInventory.files),
      scannerExecutionSha256: resultBinding.executionSha256,
      scannerResultsInventorySha256: resultBinding.inventorySha256,
      activationAuthority: "NONE",
    };
    const completionBody = canonicalJson(completion);
    let completionDescriptor;
    try {
      completionDescriptor = openSync(
        path.join(pending, "completed-scanner-state.v1.json"),
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      let offset = 0;
      while (offset < completionBody.byteLength) {
        const written = writeSync(
          completionDescriptor,
          completionBody,
          offset,
          completionBody.byteLength - offset,
        );
        if (written <= 0) {
          fail("AEN_D1A_SCANNER_ARCHIVE_RACE", "completion receipt write was incomplete");
        }
        offset += written;
      }
      fsyncSync(completionDescriptor);
    } finally {
      if (completionDescriptor !== undefined) closeSync(completionDescriptor);
    }
    const archivedPreparation = inventoryRegularFiles(pending).filter(
      (entry) =>
        entry.path !== "completed-scanner-state.v1.json" &&
        !entry.path.startsWith("scanner-results/"),
    );
    if (
      JSON.stringify(archivedPreparation) !== JSON.stringify(preparationInventory) ||
      JSON.stringify(inventoryRegularFiles(path.join(pending, "scanner-results"))) !==
        JSON.stringify(resultBinding.inventory) ||
      !readStableRegularFile(path.join(pending, "completed-scanner-state.v1.json")).body.equals(
        completionBody,
      )
    ) {
      fail(
        "AEN_D1A_SCANNER_ARCHIVE_RACE",
        "completed private scanner state changed before publish",
      );
    }
    syncDirectory(pending);
    renameSync(pending, completed);
    syncDirectory(parent.directory);
    syncDirectory(completed);
    assertDescriptorAt(preparation.descriptor, completed, "completed scanner state root");
    assertDescriptorAt(
      results.descriptor,
      path.join(completed, "scanner-results"),
      "completed scanner results",
    );
    const finalPreparation = inventoryRegularFiles(completed).filter(
      (entry) =>
        entry.path !== "completed-scanner-state.v1.json" &&
        !entry.path.startsWith("scanner-results/"),
    );
    if (
      JSON.stringify(finalPreparation) !== JSON.stringify(preparationInventory) ||
      JSON.stringify(inventoryRegularFiles(path.join(completed, "scanner-results"))) !==
        JSON.stringify(resultBinding.inventory) ||
      !readStableRegularFile(path.join(completed, "completed-scanner-state.v1.json")).body.equals(
        completionBody,
      ) ||
      !readStableRegularFile(claimPath).body.equals(claimBody)
    ) {
      fail("AEN_D1A_SCANNER_ARCHIVE_RACE", "completed private scanner state changed after publish");
    }
    unlinkSync(claimPath);
    syncDirectory(parent.directory);
    if (pathEntryExists(claimPath)) {
      fail("AEN_D1A_SCANNER_ARCHIVE_CLAIM_INVALID", "scanner archive claim remains after success");
    }
    return verifyCompletedScannerState(completed);
  } finally {
    if (results) closeSync(results.descriptor);
    if (execution) closeSync(execution.descriptor);
    if (preparation) closeSync(preparation.descriptor);
  }
}

export function parseFinalizeScannerStateArguments(argv) {
  if (!Array.isArray(argv) || argv.length !== 3) {
    fail(
      "AEN_D1A_SCANNER_ARCHIVE_ARGUMENTS_INVALID",
      "finalize-scanner-state requires preparation, execution, and completed absolute paths",
    );
  }
  return Object.freeze({
    preparationStateRoot: canonicalAbsolute(argv[0], "preparation state root"),
    executionStateRoot: canonicalAbsolute(argv[1], "execution state root"),
    completedStateRoot: canonicalAbsolute(argv[2], "completed state root"),
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const options = parseFinalizeScannerStateArguments(process.argv.slice(2));
    process.stdout.write(
      `${JSON.stringify(
        finalizeScannerState(
          options.preparationStateRoot,
          options.executionStateRoot,
          options.completedStateRoot,
        ),
        null,
        2,
      )}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
