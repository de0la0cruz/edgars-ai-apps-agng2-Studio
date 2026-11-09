#!/usr/bin/env node

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
  realpathSync,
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
} from "./lib.mjs";
import { verifyProductionReadOnlyCapsuleMount } from "./execute-scanners.mjs";
import { verifyScannerPreparationState } from "./finalize-scanner-state.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const HDIUTIL = "/usr/bin/hdiutil";
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const COMMAND_KIND = "agng.aen.d1a.scanner-capsule-mount-command.v1";
const RECEIPT_KIND = "agng.aen.d1a.scanner-capsule-image.v1";
const CREATE_KEYS = Object.freeze(["preparationStateRoot", "imagePath"]);
const MOUNT_KEYS = Object.freeze(["preparationStateRoot", "imagePath", "mountRoot"]);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_SCANNER_IMAGE_OWNER_INVALID", "scanner image workflow requires POSIX ownership");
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
    fail("AEN_D1A_SCANNER_IMAGE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function isSynchronized(value) {
  return ["/Library/Mobile Documents/", "/Dropbox/", "/Google Drive/", "/OneDrive/"].some(
    (marker) => value.includes(marker),
  );
}

function isInside(candidate, parent) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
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

function ownerDirectory(value, label, { empty = false } = {}) {
  const directory = canonicalAbsolute(value, label);
  const stat = lstatSync(directory, { bigint: true });
  if (
    realpathSync(directory) !== directory ||
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    Number(stat.mode & 0o777n) !== OWNER_DIRECTORY_MODE ||
    (empty && readdirSync(directory).length !== 0)
  ) {
    fail(
      "AEN_D1A_SCANNER_IMAGE_DIRECTORY_INVALID",
      `${label} must be an owner-owned non-symlink 700${empty ? " empty" : ""} directory`,
    );
  }
  return directory;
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

function writeExclusive(filePath, body) {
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
        fail("AEN_D1A_SCANNER_IMAGE_WRITE_INVALID", `${filePath} could not be written exactly`);
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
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

function hashOpenFile(descriptor, opened, label) {
  const digest = createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  let offset = 0;
  while (offset < Number(opened.size)) {
    const length = Math.min(buffer.byteLength, Number(opened.size) - offset);
    const read = readSync(descriptor, buffer, 0, length, offset);
    if (read <= 0) fail("AEN_D1A_SCANNER_IMAGE_RACE", `${label} ended during capture`);
    digest.update(buffer.subarray(0, read));
    offset += read;
  }
  if (!sameStat(opened, fstatSync(descriptor, { bigint: true }))) {
    fail("AEN_D1A_SCANNER_IMAGE_RACE", `${label} changed during capture`);
  }
  return Object.freeze({ bytes: Number(opened.size), sha256: digest.digest("hex") });
}

function stableFileIdentity(filePath, label, { synchronize = false } = {}) {
  const before = lstatSync(filePath, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.uid !== currentUid() ||
    Number(before.mode & 0o777n) !== PRIVATE_FILE_MODE ||
    before.size <= 0n ||
    before.size > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    fail(
      "AEN_D1A_SCANNER_IMAGE_FILE_INVALID",
      `${label} must be one nonempty owner-owned regular 600 file`,
    );
  }
  const descriptor = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail("AEN_D1A_SCANNER_IMAGE_RACE", `${label} changed before capture`);
    }
    if (synchronize) fsyncSync(descriptor);
    return hashOpenFile(descriptor, opened, label);
  } finally {
    closeSync(descriptor);
  }
}

function sealProducedImage(filePath) {
  const before = lstatSync(filePath, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.uid !== currentUid() ||
    before.size <= 0n ||
    before.size > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    fail(
      "AEN_D1A_SCANNER_IMAGE_FILE_INVALID",
      "produced scanner image must be one nonempty owner-owned regular file",
    );
  }
  const descriptor = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail("AEN_D1A_SCANNER_IMAGE_RACE", "produced scanner image changed before sealing");
    }
    fchmodSync(descriptor, PRIVATE_FILE_MODE);
    fsyncSync(descriptor);
    const sealed = fstatSync(descriptor, { bigint: true });
    const pathname = lstatSync(filePath, { bigint: true });
    if (
      !sameStat(sealed, pathname) ||
      sealed.dev !== opened.dev ||
      sealed.ino !== opened.ino ||
      sealed.nlink !== 1n ||
      sealed.uid !== currentUid() ||
      sealed.size !== opened.size ||
      Number(sealed.mode & 0o777n) !== PRIVATE_FILE_MODE
    ) {
      fail("AEN_D1A_SCANNER_IMAGE_RACE", "produced scanner image changed while sealing");
    }
    return hashOpenFile(descriptor, sealed, "scanner capsule image");
  } finally {
    closeSync(descriptor);
  }
}

function receiptPaths(imagePath) {
  return Object.freeze({
    receiptPath: `${imagePath}.receipt.v1.json`,
    claimPath: `${imagePath}.claim.v1.json`,
  });
}

function exactOptions(value, action) {
  const keys = action === "create" ? CREATE_KEYS : MOUNT_KEYS;
  assertExactKeys(value, keys, `${action} scanner image options`);
  const options = Object.fromEntries(
    keys.map((key) => [key, canonicalAbsolute(value[key], `${action} scanner image ${key}`)]),
  );
  if (path.extname(options.imagePath) !== ".dmg") {
    fail("AEN_D1A_SCANNER_IMAGE_PATH_INVALID", "scanner image path must end in .dmg");
  }
  return Object.freeze(options);
}

export function parseScannerCapsuleMountCommand(value) {
  assertExactKeys(value, ["schemaVersion", "kind", "action", "options"], "scanner image command");
  if (
    value.schemaVersion !== 1 ||
    value.kind !== COMMAND_KIND ||
    !["create", "mount", "unmount"].includes(value.action)
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_COMMAND_INVALID", "scanner image command identity is invalid");
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: COMMAND_KIND,
    action: value.action,
    options: exactOptions(value.options, value.action),
  });
}

function runHdiutil(argv, label) {
  const result = spawnSync(HDIUTIL, argv, {
    encoding: null,
    env: { LANG: "C", LC_ALL: "C", PATH: "/usr/bin:/bin:/sbin" },
    maxBuffer: 1024 * 1024,
    shell: false,
    timeout: 120_000,
    windowsHide: true,
  });
  if (
    result.error ||
    result.status !== 0 ||
    result.signal !== null ||
    !Buffer.isBuffer(result.stdout) ||
    !Buffer.isBuffer(result.stderr)
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_HDIUTIL_FAILED", `${label} failed without granting authority`);
  }
}

function createImageArgv(options) {
  return Object.freeze([
    "create",
    "-quiet",
    "-srcfolder",
    path.join(options.preparationStateRoot, "capsule"),
    "-format",
    "UDRO",
    "-fs",
    "APFS",
    "-volname",
    "AGNG-D1A-Scanner-Capsule",
    options.imagePath,
  ]);
}

function verifyImageArgv(options) {
  return Object.freeze(["verify", "-quiet", options.imagePath]);
}

function attachImageArgv(options) {
  return Object.freeze([
    "attach",
    "-quiet",
    "-readonly",
    "-nobrowse",
    "-noautoopen",
    "-owners",
    "on",
    "-mountpoint",
    options.mountRoot,
    options.imagePath,
  ]);
}

function detachImageArgv(options) {
  return Object.freeze(["detach", "-quiet", options.mountRoot]);
}

function readImageReceipt(options) {
  const parent = ownerDirectory(path.dirname(options.imagePath), "scanner image parent");
  const { receiptPath, claimPath } = receiptPaths(options.imagePath);
  if (isSynchronized(parent) || isSynchronized(options.imagePath) || pathEntryExists(claimPath)) {
    fail(
      "AEN_D1A_SCANNER_IMAGE_STATE_INVALID",
      "scanner image is synchronized or has an active creation claim",
    );
  }
  const preparation = verifyScannerPreparationState(options.preparationStateRoot);
  const image = stableFileIdentity(options.imagePath, "scanner capsule image");
  const entry = readStableRegularFile(receiptPath, "AEN_D1A_SCANNER_IMAGE_STATE_INVALID");
  const receipt = JSON.parse(entry.body.toString("utf8"));
  assertExactKeys(
    receipt,
    [
      "schemaVersion",
      "kind",
      "status",
      "imageBytes",
      "imageSha256",
      "preparationReceiptSha256",
      "capsuleReceiptSha256",
      "capsuleInventorySha256",
      "activationAuthority",
    ],
    "scanner image receipt",
  );
  if (
    receipt.schemaVersion !== 1 ||
    receipt.kind !== RECEIPT_KIND ||
    receipt.status !== "SEALED_APFS_READ_ONLY_IMAGE_REQUIRES_VERIFIED_MOUNT" ||
    receipt.activationAuthority !== "NONE" ||
    receipt.imageBytes !== image.bytes ||
    receipt.imageSha256 !== image.sha256 ||
    receipt.preparationReceiptSha256 !== preparation.preparationReceiptSha256 ||
    receipt.capsuleReceiptSha256 !== preparation.capsuleReceiptSha256 ||
    receipt.capsuleInventorySha256 !== preparation.capsuleInventorySha256
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_STATE_INVALID", "scanner image receipt binding differs");
  }
  return Object.freeze({
    parent,
    receiptPath,
    receipt,
    receiptSha256: sha256(entry.body),
    preparation,
  });
}

function assertMountBindings(options, imageState) {
  const mount = verifyProductionReadOnlyCapsuleMount(options.mountRoot);
  const inventory = inventoryRegularFiles(options.mountRoot);
  if (
    JSON.stringify(inventory) !== JSON.stringify(imageState.preparation.capsuleInventory.files) ||
    sourceSetDigest(inventory) !== imageState.preparation.capsuleInventorySha256 ||
    sha256(
      readStableRegularFile(path.join(options.mountRoot, "evidence/scanner-capsule.v1.json")).body,
    ) !== imageState.preparation.capsuleReceiptSha256
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_MOUNT_INVALID", "mounted capsule differs from preparation");
  }
  return mount;
}

function assertImageStateUnchanged(initial, current, stage) {
  if (
    initial.receiptSha256 !== current.receiptSha256 ||
    JSON.stringify(initial.receipt) !== JSON.stringify(current.receipt) ||
    JSON.stringify(initial.preparation) !== JSON.stringify(current.preparation)
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_RACE", `scanner image binding changed ${stage}`);
  }
}

export function createScannerCapsuleImage(value) {
  const options = exactOptions(value, "create");
  const preparation = verifyScannerPreparationState(options.preparationStateRoot);
  const parent = ownerDirectory(path.dirname(options.imagePath), "scanner image parent");
  const { receiptPath, claimPath } = receiptPaths(options.imagePath);
  if (
    isSynchronized(parent) ||
    isSynchronized(options.imagePath) ||
    pathEntryExists(options.imagePath) ||
    pathEntryExists(receiptPath) ||
    pathEntryExists(claimPath) ||
    isInside(parent, options.preparationStateRoot) ||
    isInside(options.preparationStateRoot, parent)
  ) {
    fail(
      "AEN_D1A_SCANNER_IMAGE_PATH_INVALID",
      "scanner image destination must be fresh and disjoint",
    );
  }
  const claimBody = canonicalJson({
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-capsule-image-claim.v1",
    status: "IMAGE_CREATION_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
    preparationReceiptSha256: preparation.preparationReceiptSha256,
    capsuleInventorySha256: preparation.capsuleInventorySha256,
    activationAuthority: "NONE",
  });
  writeExclusive(claimPath, claimBody);
  syncDirectory(parent);
  runHdiutil(createImageArgv(options), "scanner capsule image creation");
  const image = sealProducedImage(options.imagePath);
  const recaptured = verifyScannerPreparationState(options.preparationStateRoot);
  if (JSON.stringify(preparation) !== JSON.stringify(recaptured)) {
    fail("AEN_D1A_SCANNER_IMAGE_RACE", "scanner preparation changed during image creation");
  }
  const receipt = Object.freeze({
    schemaVersion: 1,
    kind: RECEIPT_KIND,
    status: "SEALED_APFS_READ_ONLY_IMAGE_REQUIRES_VERIFIED_MOUNT",
    imageBytes: image.bytes,
    imageSha256: image.sha256,
    preparationReceiptSha256: preparation.preparationReceiptSha256,
    capsuleReceiptSha256: preparation.capsuleReceiptSha256,
    capsuleInventorySha256: preparation.capsuleInventorySha256,
    activationAuthority: "NONE",
  });
  writeExclusive(receiptPath, canonicalJson(receipt));
  syncDirectory(parent);
  if (!readStableRegularFile(claimPath).body.equals(claimBody)) {
    fail("AEN_D1A_SCANNER_IMAGE_RACE", "scanner image claim changed before release");
  }
  unlinkSync(claimPath);
  syncDirectory(parent);
  readImageReceipt(options);
  return receipt;
}

export function mountScannerCapsuleImage(value) {
  const options = exactOptions(value, "mount");
  const imageState = readImageReceipt(options);
  const mountRoot = ownerDirectory(options.mountRoot, "scanner capsule mount root", {
    empty: true,
  });
  if (
    isSynchronized(mountRoot) ||
    isInside(mountRoot, options.preparationStateRoot) ||
    isInside(options.preparationStateRoot, mountRoot) ||
    isInside(mountRoot, imageState.parent) ||
    isInside(imageState.parent, mountRoot)
  ) {
    fail("AEN_D1A_SCANNER_IMAGE_PATH_INVALID", "mount root must be nonsynchronized and disjoint");
  }
  runHdiutil(verifyImageArgv(options), "scanner capsule image verification");
  runHdiutil(attachImageArgv(options), "scanner capsule image mount");
  try {
    const mount = assertMountBindings(options, imageState);
    assertImageStateUnchanged(imageState, readImageReceipt(options), "during mount");
    return Object.freeze({
      schemaVersion: 1,
      kind: "agng.aen.d1a.verified-read-only-scanner-capsule-mount.v1",
      status: "APFS_IMAGE_MOUNTED_READ_ONLY_AND_CAPSULE_BOUND",
      imageReceiptSha256: imageState.receiptSha256,
      capsuleInventorySha256: imageState.preparation.capsuleInventorySha256,
      mount,
      executionAuthority: "SCANNER_COORDINATOR_MUST_REVERIFY",
      activationAuthority: "NONE",
    });
  } catch (error) {
    runHdiutil(detachImageArgv(options), "unsafe scanner capsule mount cleanup");
    throw error;
  }
}

export function unmountScannerCapsuleImage(value) {
  const options = exactOptions(value, "unmount");
  const imageState = readImageReceipt(options);
  const mount = assertMountBindings(options, imageState);
  runHdiutil(detachImageArgv(options), "scanner capsule image unmount");
  ownerDirectory(options.mountRoot, "detached scanner capsule mount root", { empty: true });
  assertImageStateUnchanged(imageState, readImageReceipt(options), "during unmount");
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-capsule-unmount.v1",
    status: "VERIFIED_SCANNER_CAPSULE_DETACHED",
    imageReceiptSha256: imageState.receiptSha256,
    mountLineSha256: mount.mountLineSha256,
    activationAuthority: "NONE",
  });
}

export function runScannerCapsuleMountCommand(value) {
  const command = parseScannerCapsuleMountCommand(value);
  if (command.action === "create") return createScannerCapsuleImage(command.options);
  if (command.action === "mount") return mountScannerCapsuleImage(command.options);
  return unmountScannerCapsuleImage(command.options);
}

export function deriveScannerCapsuleHdiutilPlanForTestOnly(value) {
  const command = parseScannerCapsuleMountCommand(value);
  const argv =
    command.action === "create"
      ? [createImageArgv(command.options)]
      : command.action === "mount"
        ? [verifyImageArgv(command.options), attachImageArgv(command.options)]
        : [detachImageArgv(command.options)];
  return Object.freeze({
    executable: HDIUTIL,
    argv: Object.freeze(argv),
    evidenceAuthority: "NONE_TEST_ONLY_ARGV_DERIVATION",
    activationAuthority: "NONE",
  });
}

export function sealProducedImageForTestOnly(filePath) {
  const imagePath = canonicalAbsolute(filePath, "test-only produced image");
  const identity = sealProducedImage(imagePath);
  return Object.freeze({
    identity,
    evidenceAuthority: "NONE_TEST_ONLY_IMAGE_SEAL",
    activationAuthority: "NONE",
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    if (process.argv.length !== 3) {
      fail(
        "AEN_D1A_SCANNER_IMAGE_COMMAND_INVALID",
        "usage: run-scanner-capsule-mount.mjs /canonical/absolute/path/to/image-command.json",
      );
    }
    const commandPath = canonicalAbsolute(process.argv[2], "scanner image command file");
    if (path.extname(commandPath) !== ".json") {
      fail("AEN_D1A_SCANNER_IMAGE_COMMAND_INVALID", "scanner image command must be JSON");
    }
    const command = parseJsonFile(commandPath, "AEN_D1A_SCANNER_IMAGE_COMMAND_INVALID").value;
    process.stdout.write(`${JSON.stringify(runScannerCapsuleMountCommand(command), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
