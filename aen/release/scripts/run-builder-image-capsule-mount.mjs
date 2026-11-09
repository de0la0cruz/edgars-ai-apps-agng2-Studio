#!/usr/bin/env node

import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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

import { verifyProductionReadOnlyCapsuleMount } from "./execute-scanners.mjs";
import { verifyBuilderImageScannerPreparation } from "./builder-image-scanner-lane.mjs";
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

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const HDIUTIL = "/usr/bin/hdiutil";
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const COMMAND_KIND = "agng.aen.d1a.builder-image-capsule-mount-command.v1";
const RECEIPT_KIND = "agng.aen.d1a.builder-image-capsule-image.v1";
const CREATE_KEYS = Object.freeze(["imagePath", "preparationStateRoot"]);
const MOUNT_KEYS = Object.freeze(["imagePath", "mountRoot", "preparationStateRoot"]);

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail(
      "AEN_D1A_BUILDER_IMAGE_OWNER_INVALID",
      "builder capsule image workflow requires POSIX ownership",
    );
  }
  return BigInt(process.getuid());
}

function assertOwnerMac() {
  if (process.platform !== "darwin") {
    fail(
      "AEN_D1A_BUILDER_IMAGE_OWNER_INVALID",
      "production builder capsule image operations require the owner Mac",
    );
  }
}

function canonicalAbsolute(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function isSynchronized(value) {
  return [
    "/Library/Mobile Documents/",
    "/Mobile Documents/",
    "/iCloud Drive/",
    "/Dropbox/",
    "/Google Drive/",
    "/OneDrive/",
  ].some((marker) => value.includes(marker));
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
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_DIRECTORY_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    realpathSync(directory) !== directory ||
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    Number(stat.mode & 0o777n) !== OWNER_DIRECTORY_MODE ||
    isSynchronized(directory) ||
    (empty && readdirSync(directory).length !== 0)
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_DIRECTORY_INVALID",
      `${label} must be an owner-owned canonical non-synchronized 700${empty ? " empty" : ""} directory`,
    );
  }
  return Object.freeze({ directory, stat });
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
  const stable = (entry) => {
    if (entry === null || typeof entry !== "object") return entry;
    if (Array.isArray(entry)) return entry.map((child) => stable(child));
    return Object.fromEntries(
      Object.keys(entry)
        .sort()
        .map((key) => [key, stable(entry[key])]),
    );
  };
  return Buffer.from(`${JSON.stringify(stable(value))}\n`, "utf8");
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
        fail("AEN_D1A_BUILDER_IMAGE_WRITE_INVALID", "builder capsule state write was incomplete");
      }
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  const observed = readStableRegularFile(filePath, "AEN_D1A_BUILDER_IMAGE_WRITE_INVALID");
  if (!observed.body.equals(body) || Number(observed.stat.mode & 0o777n) !== PRIVATE_FILE_MODE) {
    fail("AEN_D1A_BUILDER_IMAGE_WRITE_INVALID", "builder capsule state changed after write");
  }
  return Object.freeze({ path: filePath, body, bytes: body.byteLength, sha256: sha256(body) });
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
    if (read <= 0) fail("AEN_D1A_BUILDER_IMAGE_RACE", `${label} ended during capture`);
    digest.update(buffer.subarray(0, read));
    offset += read;
  }
  if (!sameStat(opened, fstatSync(descriptor, { bigint: true }))) {
    fail("AEN_D1A_BUILDER_IMAGE_RACE", `${label} changed during capture`);
  }
  return Object.freeze({ bytes: Number(opened.size), sha256: digest.digest("hex") });
}

function stableImageIdentity(filePath, label, { seal = false } = {}) {
  const before = lstatSync(filePath, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.uid !== currentUid() ||
    before.size <= 0n ||
    before.size > BigInt(Number.MAX_SAFE_INTEGER) ||
    (!seal && Number(before.mode & 0o777n) !== PRIVATE_FILE_MODE)
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_FILE_INVALID",
      `${label} must be one nonempty owner-owned regular${seal ? "" : " 600"} file`,
    );
  }
  const descriptor = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail("AEN_D1A_BUILDER_IMAGE_RACE", `${label} changed before capture`);
    }
    if (seal) fchmodSync(descriptor, PRIVATE_FILE_MODE);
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
      fail("AEN_D1A_BUILDER_IMAGE_RACE", `${label} changed while sealing`);
    }
    return hashOpenFile(descriptor, sealed, label);
  } finally {
    closeSync(descriptor);
  }
}

function statePaths(imagePath) {
  return Object.freeze({
    receiptPath: `${imagePath}.builder-receipt.v1.json`,
    createClaimPath: `${imagePath}.builder-create-claim.v1.json`,
    operationClaimPath: `${imagePath}.builder-operation-claim.v1.json`,
  });
}

function exactOptions(value, action) {
  const keys = action === "create" ? CREATE_KEYS : MOUNT_KEYS;
  assertExactKeys(value, keys, `${action} builder capsule image options`);
  const options = Object.fromEntries(
    keys.map((key) => [key, canonicalAbsolute(value[key], `${action} ${key}`)]),
  );
  if (path.extname(options.imagePath) !== ".dmg") {
    fail("AEN_D1A_BUILDER_IMAGE_PATH_INVALID", "builder capsule image must end in .dmg");
  }
  return Object.freeze(options);
}

export function parseBuilderImageCapsuleMountCommand(value) {
  assertExactKeys(value, ["action", "kind", "options", "schemaVersion"], "builder image command");
  if (
    value.schemaVersion !== 1 ||
    value.kind !== COMMAND_KIND ||
    !["create", "mount", "unmount"].includes(value.action)
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_COMMAND_INVALID", "builder image command identity is invalid");
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: COMMAND_KIND,
    action: value.action,
    options: exactOptions(value.options, value.action),
  });
}

function runHdiutil(argv, label) {
  assertOwnerMac();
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
    !Buffer.isBuffer(result.stderr) ||
    result.stdout.byteLength !== 0 ||
    result.stderr.byteLength !== 0
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_HDIUTIL_FAILED", `${label} failed without granting authority`);
  }
}

function createImageArgv(options, preparation) {
  return Object.freeze([
    "create",
    "-quiet",
    "-srcfolder",
    preparation.builderCapsuleRoot,
    "-format",
    "UDRO",
    "-fs",
    "APFS",
    "-volname",
    "AGNG-D1A-Builder-Image-Capsule",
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

function preparationBinding(preparation) {
  return Object.freeze({
    preparationReceiptSha256: preparation.preparationReceiptSha256,
    builderImageAcquisitionSha256: preparation.builderImageAcquisitionSha256,
    builderImageArchiveBindingSha256: preparation.builderImageArchiveBindingSha256,
    builderScannerCapsuleReceiptSha256: preparation.builderScannerCapsuleReceiptSha256,
    builderScannerCapsuleInventorySha256: preparation.builderScannerCapsuleInventorySha256,
  });
}

function receiptBinding(receipt) {
  return Object.freeze({
    preparationReceiptSha256: receipt.preparationReceiptSha256,
    builderImageAcquisitionSha256: receipt.builderImageAcquisitionSha256,
    builderImageArchiveBindingSha256: receipt.builderImageArchiveBindingSha256,
    builderScannerCapsuleReceiptSha256: receipt.builderScannerCapsuleReceiptSha256,
    builderScannerCapsuleInventorySha256: receipt.builderScannerCapsuleInventorySha256,
  });
}

function verifyReceiptInventory(value) {
  assertExactKeys(
    value,
    ["fileCount", "files", "sourceSetSha256", "totalBytes"],
    "builder capsule image receipt inventory",
  );
  if (!Array.isArray(value.files)) {
    fail("AEN_D1A_BUILDER_IMAGE_STATE_INVALID", "builder capsule inventory files differ");
  }
  let previous = null;
  const files = value.files.map((entry) => {
    assertExactKeys(entry, ["bytes", "path", "sha256"], "builder capsule inventory file");
    if (
      typeof entry.path !== "string" ||
      entry.path.length === 0 ||
      entry.path.includes("\0") ||
      path.isAbsolute(entry.path) ||
      path.posix.normalize(entry.path) !== entry.path ||
      entry.path === "." ||
      entry.path.startsWith("../") ||
      (previous !== null && previous >= entry.path) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes < 0 ||
      !/^[0-9a-f]{64}$/u.test(entry.sha256)
    ) {
      fail("AEN_D1A_BUILDER_IMAGE_STATE_INVALID", "builder capsule inventory file differs");
    }
    previous = entry.path;
    return Object.freeze({ path: entry.path, bytes: entry.bytes, sha256: entry.sha256 });
  });
  const totalBytes = files.reduce((sum, entry) => sum + entry.bytes, 0);
  if (
    value.fileCount !== files.length ||
    value.totalBytes !== totalBytes ||
    value.sourceSetSha256 !== sourceSetDigest(files)
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_STATE_INVALID", "builder capsule inventory binding differs");
  }
  return Object.freeze({
    fileCount: files.length,
    totalBytes,
    sourceSetSha256: value.sourceSetSha256,
    files: Object.freeze(files),
  });
}

function sameValue(left, right) {
  return canonicalJson(left).equals(canonicalJson(right));
}

function readImageReceipt(
  options,
  { allowOperationClaim = false, requirePreparation = true } = {},
) {
  const parent = ownerDirectory(path.dirname(options.imagePath), "builder capsule image parent");
  const paths = statePaths(options.imagePath);
  if (
    isSynchronized(options.imagePath) ||
    pathEntryExists(paths.createClaimPath) ||
    (!allowOperationClaim && pathEntryExists(paths.operationClaimPath))
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_STATE_INVALID",
      "builder capsule image is synchronized or has an active claim",
    );
  }
  const preparationAvailable = pathEntryExists(options.preparationStateRoot);
  if (requirePreparation && !preparationAvailable) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_STATE_INVALID",
      "builder preparation is unavailable before image mounting",
    );
  }
  const preparation = preparationAvailable
    ? verifyBuilderImageScannerPreparation(options.preparationStateRoot)
    : null;
  const image = stableImageIdentity(options.imagePath, "builder capsule image");
  const entry = readStableRegularFile(paths.receiptPath, "AEN_D1A_BUILDER_IMAGE_STATE_INVALID");
  let receipt;
  try {
    receipt = JSON.parse(entry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_BUILDER_IMAGE_STATE_INVALID", "builder capsule image receipt is not JSON");
  }
  assertExactKeys(
    receipt,
    [
      "activationAuthority",
      "builderImageAcquisitionSha256",
      "builderImageArchiveBindingSha256",
      "builderScannerCapsuleInventory",
      "builderScannerCapsuleInventorySha256",
      "builderScannerCapsuleReceiptSha256",
      "imageBytes",
      "imageSha256",
      "kind",
      "preparationReceiptSha256",
      "schemaVersion",
      "status",
    ],
    "builder capsule image receipt",
  );
  const inventory = verifyReceiptInventory(receipt.builderScannerCapsuleInventory);
  if (
    receipt.schemaVersion !== 1 ||
    receipt.kind !== RECEIPT_KIND ||
    receipt.status !== "SEALED_BUILDER_APFS_READ_ONLY_IMAGE_REQUIRES_VERIFIED_MOUNT" ||
    receipt.imageBytes !== image.bytes ||
    receipt.imageSha256 !== image.sha256 ||
    receipt.activationAuthority !== "NONE" ||
    receipt.builderScannerCapsuleInventorySha256 !== inventory.sourceSetSha256 ||
    (preparation !== null &&
      (!sameValue(preparationBinding(preparation), receiptBinding(receipt)) ||
        !sameValue(preparation.builderScannerCapsuleInventory, inventory)))
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_STATE_INVALID", "builder capsule image binding differs");
  }
  return Object.freeze({
    parent,
    paths,
    receipt,
    receiptSha256: sha256(entry.body),
    preparation,
    inventory,
  });
}

function assertMountBindings(options, imageState) {
  const mount = verifyProductionReadOnlyCapsuleMount(options.mountRoot);
  const inventory = inventoryRegularFiles(options.mountRoot);
  const mountedReceipt = readStableRegularFile(
    path.join(options.mountRoot, "evidence/builder-image-scanner-capsule.v1.json"),
    "AEN_D1A_BUILDER_IMAGE_MOUNT_INVALID",
  );
  if (
    !sameValue(inventory, imageState.inventory.files) ||
    sourceSetDigest(inventory) !== imageState.receipt.builderScannerCapsuleInventorySha256 ||
    sha256(mountedReceipt.body) !== imageState.receipt.builderScannerCapsuleReceiptSha256
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_MOUNT_INVALID", "mounted builder capsule differs");
  }
  return mount;
}

function acquireClaim(claimPath, value) {
  const receipt = canonicalJson(value);
  try {
    const claim = writeExclusive(claimPath, receipt);
    syncDirectory(path.dirname(claimPath));
    return claim;
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_BUILDER_IMAGE_ALREADY_CLAIMED", "builder image operation is claimed");
    }
    throw error;
  }
}

function releaseClaim(claim) {
  const observed = readStableRegularFile(claim.path, "AEN_D1A_BUILDER_IMAGE_CLAIM_INVALID");
  if (!observed.body.equals(claim.body) || sha256(observed.body) !== claim.sha256) {
    fail("AEN_D1A_BUILDER_IMAGE_CLAIM_INVALID", "builder image claim changed");
  }
  unlinkSync(claim.path);
  if (pathEntryExists(claim.path)) {
    fail("AEN_D1A_BUILDER_IMAGE_CLAIM_INVALID", "builder image claim remains after release");
  }
  syncDirectory(path.dirname(claim.path));
}

function assertStateUnchanged(initial, current, stage) {
  if (
    initial.receiptSha256 !== current.receiptSha256 ||
    !sameValue(initial.receipt, current.receipt) ||
    !sameValue(initial.inventory, current.inventory) ||
    (initial.preparation === null) !== (current.preparation === null) ||
    (initial.preparation !== null &&
      current.preparation !== null &&
      !sameValue(preparationBinding(initial.preparation), preparationBinding(current.preparation)))
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_RACE", `builder capsule image changed ${stage}`);
  }
}

export function createBuilderImageCapsuleImage(value) {
  const options = exactOptions(value, "create");
  const preparation = verifyBuilderImageScannerPreparation(options.preparationStateRoot);
  const parent = ownerDirectory(path.dirname(options.imagePath), "builder capsule image parent");
  const paths = statePaths(options.imagePath);
  if (
    isSynchronized(options.imagePath) ||
    Object.values(paths).some(pathEntryExists) ||
    pathEntryExists(options.imagePath) ||
    isInside(parent.directory, options.preparationStateRoot) ||
    isInside(options.preparationStateRoot, parent.directory)
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_PATH_INVALID",
      "builder image destination must be fresh and disjoint",
    );
  }
  const claim = acquireClaim(paths.createClaimPath, {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-creation-claim.v1",
    status: "BUILDER_IMAGE_CAPSULE_CREATION_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
    ...preparationBinding(preparation),
    activationAuthority: "NONE",
  });
  runHdiutil(createImageArgv(options, preparation), "builder capsule image creation");
  const image = stableImageIdentity(options.imagePath, "produced builder capsule image", {
    seal: true,
  });
  const recaptured = verifyBuilderImageScannerPreparation(options.preparationStateRoot);
  if (!sameValue(preparationBinding(preparation), preparationBinding(recaptured))) {
    fail("AEN_D1A_BUILDER_IMAGE_RACE", "builder preparation changed during image creation");
  }
  const receipt = Object.freeze({
    schemaVersion: 1,
    kind: RECEIPT_KIND,
    status: "SEALED_BUILDER_APFS_READ_ONLY_IMAGE_REQUIRES_VERIFIED_MOUNT",
    imageBytes: image.bytes,
    imageSha256: image.sha256,
    ...preparationBinding(preparation),
    builderScannerCapsuleInventory: preparation.builderScannerCapsuleInventory,
    activationAuthority: "NONE",
  });
  writeExclusive(paths.receiptPath, canonicalJson(receipt));
  syncDirectory(parent.directory);
  releaseClaim(claim);
  readImageReceipt(options);
  return receipt;
}

export function mountBuilderImageCapsuleImage(value) {
  const options = exactOptions(value, "mount");
  const imageState = readImageReceipt(options);
  const mountRoot = ownerDirectory(options.mountRoot, "builder capsule mount root", {
    empty: true,
  });
  if (
    isInside(mountRoot.directory, options.preparationStateRoot) ||
    isInside(options.preparationStateRoot, mountRoot.directory) ||
    isInside(mountRoot.directory, imageState.parent.directory) ||
    isInside(imageState.parent.directory, mountRoot.directory)
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_PATH_INVALID", "builder mount root must be disjoint");
  }
  const claim = acquireClaim(imageState.paths.operationClaimPath, {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-operation-claim.v1",
    status: "BUILDER_IMAGE_CAPSULE_MOUNT_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
    action: "mount",
    imageReceiptSha256: imageState.receiptSha256,
    ...receiptBinding(imageState.receipt),
    activationAuthority: "NONE",
  });
  runHdiutil(verifyImageArgv(options), "builder capsule image verification");
  try {
    runHdiutil(attachImageArgv(options), "builder capsule image mount");
    const mount = assertMountBindings(options, imageState);
    assertStateUnchanged(
      imageState,
      readImageReceipt(options, { allowOperationClaim: true }),
      "during mount",
    );
    releaseClaim(claim);
    return Object.freeze({
      schemaVersion: 1,
      kind: "agng.aen.d1a.verified-read-only-builder-image-capsule-mount.v1",
      status: "BUILDER_APFS_IMAGE_MOUNTED_READ_ONLY_AND_CAPSULE_BOUND",
      imageReceiptSha256: imageState.receiptSha256,
      builderScannerCapsuleReceiptSha256: imageState.receipt.builderScannerCapsuleReceiptSha256,
      builderScannerCapsuleInventorySha256: imageState.receipt.builderScannerCapsuleInventorySha256,
      mount,
      executionAuthority: "BUILDER_SCANNER_COORDINATOR_MUST_REVERIFY",
      activationAuthority: "NONE",
    });
  } catch (error) {
    try {
      runHdiutil(detachImageArgv(options), "unsafe builder capsule mount cleanup");
    } catch {
      fail(
        "AEN_D1A_BUILDER_IMAGE_MOUNT_INVALID",
        "builder capsule mount failed and cleanup could not be verified",
      );
    }
    throw error;
  }
}

export function unmountBuilderImageCapsuleImage(value) {
  const options = exactOptions(value, "unmount");
  const imageState = readImageReceipt(options, { requirePreparation: false });
  const claim = acquireClaim(imageState.paths.operationClaimPath, {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-operation-claim.v1",
    status: "BUILDER_IMAGE_CAPSULE_UNMOUNT_CLAIMED_FAIL_CLOSED_ON_INTERRUPTION",
    action: "unmount",
    imageReceiptSha256: imageState.receiptSha256,
    ...receiptBinding(imageState.receipt),
    activationAuthority: "NONE",
  });
  const mount = assertMountBindings(options, imageState);
  runHdiutil(detachImageArgv(options), "builder capsule image unmount");
  ownerDirectory(options.mountRoot, "detached builder capsule mount root", { empty: true });
  assertStateUnchanged(
    imageState,
    readImageReceipt(options, { allowOperationClaim: true, requirePreparation: false }),
    "during unmount",
  );
  releaseClaim(claim);
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-unmount.v1",
    status: "VERIFIED_BUILDER_IMAGE_CAPSULE_DETACHED",
    imageReceiptSha256: imageState.receiptSha256,
    mountLineSha256: mount.mountLineSha256,
    activationAuthority: "NONE",
  });
}

export function runBuilderImageCapsuleMountCommand(value) {
  const command = parseBuilderImageCapsuleMountCommand(value);
  if (command.action === "create") return createBuilderImageCapsuleImage(command.options);
  if (command.action === "mount") return mountBuilderImageCapsuleImage(command.options);
  return unmountBuilderImageCapsuleImage(command.options);
}

export function deriveBuilderImageCapsuleHdiutilPlanForTestOnly(value) {
  const command = parseBuilderImageCapsuleMountCommand(value);
  const preparation =
    command.action === "create"
      ? { builderCapsuleRoot: path.join(command.options.preparationStateRoot, "capsule") }
      : null;
  const argv =
    command.action === "create"
      ? [createImageArgv(command.options, preparation)]
      : command.action === "mount"
        ? [verifyImageArgv(command.options), attachImageArgv(command.options)]
        : [detachImageArgv(command.options)];
  return Object.freeze({
    executable: HDIUTIL,
    argv: Object.freeze(argv),
    shell: false,
    inheritedEnvironment: false,
    evidenceAuthority: "NONE_TEST_ONLY_ARGV_DERIVATION",
    activationAuthority: "NONE",
  });
}

export function sealProducedBuilderImageCapsuleForTestOnly(filePath) {
  const identity = stableImageIdentity(
    canonicalAbsolute(filePath, "test-only builder capsule image"),
    "test-only builder capsule image",
    { seal: true },
  );
  return Object.freeze({
    identity,
    evidenceAuthority: "NONE_TEST_ONLY_IMAGE_SEAL",
    activationAuthority: "NONE",
  });
}

export function verifyBuilderCapsuleImageInventoryForTestOnly(value) {
  const inventory = verifyReceiptInventory(value);
  return Object.freeze({
    ...inventory,
    evidenceAuthority: "NONE_TEST_ONLY_INVENTORY_VERIFICATION",
    activationAuthority: "NONE",
  });
}

export async function exerciseBuilderImageMountClaimForTestOnly(value, testOnlyOperation) {
  assertExactKeys(value, ["binding", "claimPath"], "test-only builder mount claim options");
  if (typeof testOnlyOperation !== "function") {
    fail("AEN_D1A_BUILDER_IMAGE_COMMAND_INVALID", "test-only mount claim needs an operation");
  }
  const claimPath = canonicalAbsolute(value.claimPath, "test-only builder mount claim");
  ownerDirectory(path.dirname(claimPath), "test-only builder mount claim parent");
  const claim = acquireClaim(claimPath, {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-operation-claim-test-only.v1",
    status: "TEST_ONLY_OPERATION_CLAIMED_NO_EVIDENCE",
    binding: value.binding,
    activationAuthority: "NONE",
  });
  await testOnlyOperation();
  releaseClaim(claim);
  return Object.freeze({
    status: "TEST_ONLY_OPERATION_COMPLETED_NO_EVIDENCE",
    activationAuthority: "NONE",
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    if (process.argv.length !== 3) {
      fail(
        "AEN_D1A_BUILDER_IMAGE_COMMAND_INVALID",
        "usage: run-builder-image-capsule-mount.mjs /canonical/absolute/path/to/command.json",
      );
    }
    const commandPath = canonicalAbsolute(process.argv[2], "builder capsule command file");
    if (path.extname(commandPath) !== ".json") {
      fail("AEN_D1A_BUILDER_IMAGE_COMMAND_INVALID", "builder capsule command must be JSON");
    }
    const command = parseJsonFile(commandPath, "AEN_D1A_BUILDER_IMAGE_COMMAND_INVALID").value;
    process.stdout.write(
      `${JSON.stringify(runBuilderImageCapsuleMountCommand(command), null, 2)}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
