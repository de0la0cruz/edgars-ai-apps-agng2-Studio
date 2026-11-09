import { execFile as execFileCallback } from "node:child_process";
import { randomBytes, verify as verifySignature } from "node:crypto";
import { promisify } from "node:util";
import { chmod, cp, link, lstat, mkdtemp, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

import { assertExactKeys, assertNoSymlinkComponents, canonicalize, ensureDirectoryTreeNoSymlinks, ensurePrivateDirectoryRoot, isSha256, parseJsonStrict, readRegularFile, sha256Bytes, sha256Json } from "./canonical.mjs";
import { compileActiveConfiguration } from "./activation.mjs";
import { brokerRequest, publicStatusRequest } from "./client.mjs";
import { invariant } from "./errors.mjs";
import { validateConfigObject } from "./config.mjs";
import { collectFiles, verifyPackage } from "../scripts/package-lib.mjs";

const execFile = promisify(execFileCallback);
const LABEL = "local.agng.sector10.custodyd";
const ACTUATOR_PRODUCT = "agng-sector10-actuator";
const ACTUATOR_CODESIGN_IDENTIFIER = "local.agng.sector10.actuator.v1";
const MATERIALIZATION_MAX_WINDOW_MS = 300_000;
const MATERIALIZATION_FUTURE_SKEW_MS = 30_000;
const MATERIALIZATION_MAX_SOURCE_FILES = 256;
const MATERIALIZATION_MAX_SOURCE_FILE_BYTES = 4 * 1024 * 1024;
const MATERIALIZATION_MAX_SOURCE_BYTES = 16 * 1024 * 1024;
const MATERIALIZATION_MAX_BINARY_BYTES = 128 * 1024 * 1024;

function pidAppearsLive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code !== "ESRCH"; }
}

export async function acquireActiveCutoverLock({ config, activeConfigSha256, admissionSha256, materializationReceiptSha256, clock = () => new Date() }) {
  invariant(isSha256(activeConfigSha256) && isSha256(admissionSha256) && isSha256(materializationReceiptSha256), "ACTIVE_CUTOVER_LOCK_BINDING_INVALID", "Cutover singleton requires exact configuration, admission, and materialization digests.");
  const lockPath = resolve(activeReceiptRoot(config), `active-cutover-lock.${activeConfigSha256}.json`);
  await assertNoSymlinkComponents(dirname(lockPath));
  const record = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_CUTOVER_LOCK", pid: process.pid,
    processStartApproxUtc: new Date(Date.now() - Math.floor(process.uptime() * 1_000)).toISOString(), acquiredAtUtc: clock().toISOString(),
    activeConfigSha256, admissionSha256, materializationReceiptSha256, nonce: randomBytes(16).toString("hex")
  };
  const bytes = Buffer.from(`${canonicalize(record)}\n`, "utf8");
  let handle;
  try {
    handle = await open(lockPath, "wx", 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    if (error.code !== "EEXIST") throw error;
    const existingFile = await readRegularFile(lockPath, { maxBytes: 16_384, context: "active cutover singleton" });
    const existing = parseJsonStrict(existingFile.bytes.toString("utf8"), "active cutover singleton");
    assertExactKeys(existing, ["schemaVersion", "documentClass", "pid", "processStartApproxUtc", "acquiredAtUtc", "activeConfigSha256", "admissionSha256", "materializationReceiptSha256", "nonce"], "active cutover singleton");
    invariant(existingFile.bytes.equals(Buffer.from(`${canonicalize(existing)}\n`, "utf8")) && existing.schemaVersion === "1.0" && existing.documentClass === "SECTOR10_ACTIVE_CUTOVER_LOCK", "ACTIVE_CUTOVER_LOCK_UNSAFE", "Existing cutover singleton is malformed or noncanonical.");
    invariant(!pidAppearsLive(existing.pid), "ACTIVE_CUTOVER_ALREADY_IN_PROGRESS", "Another live process already owns this exact ACTIVE cutover; the losing invocation must stop before predecessor readback.", { pid: existing.pid, activeConfigSha256: existing.activeConfigSha256 });
    invariant(false, "ACTIVE_CUTOVER_LOCK_STALE_RECONCILIATION_REQUIRED", "A prior cutover owner exited without clean release; preserve the singleton and reconcile the launchd/broker state before any retry.", { pid: existing.pid, activeConfigSha256: existing.activeConfigSha256 });
  }
  const metadata = await lstat(lockPath);
  invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, "ACTIVE_CUTOVER_LOCK_UNSAFE", "Created cutover singleton failed its private regular-file readback.");
  let released = false;
  return {
    lockPath, record,
    async release() {
      if (released) return;
      const current = await lstat(lockPath);
      invariant(current.isFile() && current.dev === metadata.dev && current.ino === metadata.ino && current.uid === process.getuid(), "ACTIVE_CUTOVER_LOCK_REPLACED", "Cutover singleton was replaced; refusing to remove it.");
      invariant((await readFile(lockPath, "utf8")) === bytes.toString("utf8"), "ACTIVE_CUTOVER_LOCK_REPLACED", "Cutover singleton bytes changed; refusing to remove it.");
      await rm(lockPath);
      released = true;
    }
  };
}

export function makeEffectiveClock(clock, monotonicClock, code, context) {
  const openedAt = clock();
  const openedMonotonicMs = monotonicClock();
  invariant(openedAt instanceof Date && Number.isFinite(openedAt.getTime()) && Number.isFinite(openedMonotonicMs), code, `${context} requires valid wall and monotonic clocks.`);
  return () => {
    const observed = clock();
    const monotonicNow = monotonicClock();
    invariant(observed instanceof Date && Number.isFinite(observed.getTime()) && Number.isFinite(monotonicNow) && monotonicNow >= openedMonotonicMs, code, `${context} clock became invalid or moved backward monotonically.`);
    return new Date(Math.max(observed.getTime(), openedAt.getTime() + (monotonicNow - openedMonotonicMs)));
  };
}

function xml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

export function validateInstallAdmission(admission, config, manifestSha256, now = new Date()) {
  assertExactKeys(admission, [
    "schemaVersion", "documentClass", "protocol", "status", "rootId", "endpointId", "taskId", "epochId", "aenFence",
    "packageManifestSha256", "aenStatusSha256", "acceptedCustodySha256", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized"
  ], "shadow install admission");
  invariant(admission?.schemaVersion === "1.0" && admission.documentClass === "SECTOR10_HOST_AGENT_INSTALL_ADMISSION", "INSTALL_ADMISSION_INVALID", "Install admission identity is invalid.");
  invariant(admission.protocol === config.protocol, "INSTALL_ADMISSION_PROTOCOL_MISMATCH", "Install admission protocol does not match the package configuration.");
  invariant(admission.status === "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED", "INSTALL_ADMISSION_NOT_ACTIVE", "Presented W1 context must claim an accepted and started AEN task; this unsigned validator does not independently establish that AEN fact.");
  invariant(admission.rootId === "G0" && admission.endpointId === config.roots.find(({ rootId }) => rootId === "G0").endpointId, "INSTALL_ROOT_INVALID", "Only current exact G0 install task may operate this host lane.");
  invariant(admission.taskId === "sector10-g0-shadow-install", "INSTALL_TASK_INVALID", "Install task ID is not the admitted W1 task.");
  invariant(admission.packageManifestSha256 === manifestSha256 && isSha256(admission.aenStatusSha256) && isSha256(admission.acceptedCustodySha256), "INSTALL_BINDING_INVALID", "Install admission does not bind package/AEN/custody evidence.");
  invariant(Number.isSafeInteger(admission.aenFence) && admission.aenFence > 0, "INSTALL_FENCE_INVALID", "Install admission lacks actual positive AEN fence.");
  invariant(admission.epochId === config.epochId, "INSTALL_EPOCH_INVALID", "Install admission must bind the exact configured current epoch.");
  const issuedAt = Date.parse(admission.issuedAtUtc);
  const expiresAt = Date.parse(admission.expiresAtUtc);
  invariant(Number.isFinite(issuedAt) && Number.isFinite(expiresAt) && expiresAt > issuedAt && issuedAt <= now.getTime() + 30_000 && expiresAt > now.getTime() && expiresAt - issuedAt <= 300_000, "INSTALL_ADMISSION_EXPIRED", "Install admission is stale, future-dated, inverted, or exceeds the five-minute bound.");
  const allowedOperations = new Set(["MATERIALIZE_SHADOW_RUNTIME", "START_SHADOW_RUNTIME"]);
  invariant(Array.isArray(admission.authorizedOperations) && admission.authorizedOperations.length > 0 && new Set(admission.authorizedOperations).size === admission.authorizedOperations.length && admission.authorizedOperations.every((operation) => allowedOperations.has(operation)) && admission.authorizedOperations.includes("MATERIALIZE_SHADOW_RUNTIME"), "INSTALL_OPERATION_NOT_AUTHORIZED", "Install admission operations must be the exact bounded W1 allowlist and include shadow materialization.");
  invariant(admission.externalEffectsAuthorized === false, "INSTALL_EXTERNAL_EFFECT_FAIL_OPEN", "Install admission must keep external effects false.");
  return admission;
}

export async function verifyPackageBoundToManifest(path, expectedManifestBytes) {
  invariant(Buffer.isBuffer(expectedManifestBytes) && expectedManifestBytes.length > 0 && expectedManifestBytes.length <= 2_000_000, "INSTALL_VERSION_MANIFEST_INVALID", "Expected package manifest bytes must be one bounded non-empty buffer.");
  const manifestPath = resolve(path, "MANIFEST.sha256");
  const before = (await readRegularFile(manifestPath, { maxBytes: 2_000_000, context: "materialized shadow manifest" })).bytes;
  invariant(before.equals(expectedManifestBytes), "INSTALL_VERSION_MANIFEST_MISMATCH", "Materialized runtime version does not carry the exact admitted source manifest bytes.", { path });
  const verified = await verifyPackage(path);
  const after = (await readRegularFile(manifestPath, { maxBytes: 2_000_000, context: "materialized shadow manifest readback" })).bytes;
  invariant(after.equals(expectedManifestBytes), "INSTALL_VERSION_MANIFEST_RACE", "Materialized runtime manifest changed during verification.", { path });
  return verified;
}

export async function computeActuatorSourceIdentity(packageRoot) {
  const actuatorRoot = resolve(packageRoot, "actuator");
  await assertNoSymlinkComponents(actuatorRoot);
  const files = await collectFiles(actuatorRoot);
  invariant(files.length > 0 && files.length <= MATERIALIZATION_MAX_SOURCE_FILES, "ACTUATOR_SOURCE_FILE_COUNT_INVALID", "Actuator source inventory is empty or exceeds its closed file-count bound.", { fileCount: files.length });
  const inventory = [];
  let totalBytes = 0;
  for (const path of files) {
    const absolute = resolve(actuatorRoot, path);
    const file = await readRegularFile(absolute, { maxBytes: MATERIALIZATION_MAX_SOURCE_FILE_BYTES, context: `actuator source ${path}` });
    totalBytes += file.metadata.size;
    invariant(totalBytes <= MATERIALIZATION_MAX_SOURCE_BYTES, "ACTUATOR_SOURCE_BYTES_EXCEEDED", "Actuator source inventory exceeds its closed aggregate byte bound.", { totalBytes });
    inventory.push({ path: `actuator/${path}`, sha256: sha256Bytes(file.bytes) });
  }
  inventory.sort((left, right) => Buffer.compare(Buffer.from(left.path, "utf8"), Buffer.from(right.path, "utf8")));
  return {
    actuatorRoot,
    inventory,
    actuatorSourceFileCount: inventory.length,
    actuatorSourceTotalBytes: totalBytes,
    actuatorSourceSha256: sha256Json(inventory)
  };
}

export function validateActuatorMaterializationAdmission(admission, config, { manifestSha256, actuatorSourceSha256 }, now = new Date()) {
  assertExactKeys(admission, [
    "schemaVersion", "documentClass", "protocol", "status", "rootId", "endpointId", "taskId", "epochId", "aenFence",
    "packageManifestSha256", "actuatorSourceSha256", "aenStatusSha256", "acceptedCustodySha256", "issuedAtUtc", "expiresAtUtc",
    "authorizedOperations", "externalEffectsAuthorized"
  ], "actuator materialization admission");
  invariant(admission?.schemaVersion === "1.0" && admission.documentClass === "SECTOR10_ACTUATOR_MATERIALIZATION_ADMISSION", "ACTUATOR_ADMISSION_IDENTITY_INVALID", "Actuator materialization admission identity is invalid.");
  invariant(admission.protocol === config.protocol, "ACTUATOR_ADMISSION_PROTOCOL_MISMATCH", "Actuator materialization admission protocol does not match the loaded configuration.");
  invariant(admission.status === "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED", "ACTUATOR_ADMISSION_NOT_STARTED", "Presented W3 context must claim a currently started AEN task; this unsigned validator does not independently establish that AEN fact.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  invariant(admission.rootId === "G0" && admission.endpointId === g0?.endpointId, "ACTUATOR_ADMISSION_ROOT_INVALID", "Only the exact current G0 operations endpoint may materialize the actuator.");
  invariant(admission.taskId === "sector10-g0-actuator-materialize", "ACTUATOR_ADMISSION_TASK_INVALID", "Actuator materialization admission does not bind the declared W3 task.");
  invariant(admission.epochId === config.epochId, "ACTUATOR_ADMISSION_EPOCH_MISMATCH", "Actuator materialization admission must bind the exact configured epoch.");
  invariant(Number.isSafeInteger(admission.aenFence) && admission.aenFence > 0, "ACTUATOR_ADMISSION_FENCE_INVALID", "Actuator materialization admission requires an actual positive AEN fence.");
  invariant(admission.packageManifestSha256 === manifestSha256 && admission.actuatorSourceSha256 === actuatorSourceSha256, "ACTUATOR_ADMISSION_SOURCE_MISMATCH", "Actuator materialization admission does not bind the exact package manifest and recomputed actuator source inventory.");
  invariant(isSha256(admission.aenStatusSha256) && isSha256(admission.acceptedCustodySha256), "ACTUATOR_ADMISSION_EVIDENCE_INVALID", "Actuator materialization admission lacks exact AEN status and accepted-custody digests.");
  const issuedAt = Date.parse(admission.issuedAtUtc);
  const expiresAt = Date.parse(admission.expiresAtUtc);
  invariant(
    Number.isFinite(issuedAt) && Number.isFinite(expiresAt) && issuedAt <= now.getTime() + MATERIALIZATION_FUTURE_SKEW_MS && expiresAt > now.getTime() && expiresAt > issuedAt && expiresAt - issuedAt <= MATERIALIZATION_MAX_WINDOW_MS,
    "ACTUATOR_ADMISSION_EXPIRED",
    "Actuator materialization admission is stale, future-dated, inverted, or exceeds the five-minute bound."
  );
  invariant(Array.isArray(admission.authorizedOperations) && admission.authorizedOperations.length === 1 && admission.authorizedOperations[0] === "MATERIALIZE_ACTUATOR", "ACTUATOR_OPERATION_NOT_AUTHORIZED", "Actuator materialization admission must authorize exactly MATERIALIZE_ACTUATOR.");
  invariant(admission.externalEffectsAuthorized === false, "ACTUATOR_ADMISSION_EXTERNAL_EFFECT_FAIL_OPEN", "Actuator materialization admission must keep all external effects false.");
  return admission;
}

export function validateActiveCutoverAdmission(admission, config, { manifestSha256, activeConfigSha256, authorizationRecordSha256 }, now = new Date()) {
  const exactKeys = ["schemaVersion", "documentClass", "status", "rootId", "endpointId", "taskId", "packageManifestSha256", "activeConfigSha256", "authorizationRecordSha256", "aenApprovalReceiptSha256", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "epochId", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized", "signatureBase64Url"];
  invariant(admission && typeof admission === "object" && !Array.isArray(admission) && Object.keys(admission).length === exactKeys.length && exactKeys.every((key) => key in admission), "ACTIVE_ADMISSION_FIELDS_INVALID", "Active cutover admission must use the exact closed signed record.");
  invariant(admission?.schemaVersion === "1.0" && admission.documentClass === "SECTOR10_HOST_AGENT_ACTIVE_CUTOVER_ADMISSION", "ACTIVE_ADMISSION_INVALID", "Active cutover admission identity is invalid.");
  invariant(admission.status === "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED", "ACTIVE_ADMISSION_NOT_STARTED", "Active cutover requires a started AEN task.");
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "Cutover requires an Owner-signed ACTIVE successor configuration.");
  invariant(admission.rootId === "G0" && admission.endpointId === config.roots.find(({ rootId }) => rootId === "G0")?.endpointId, "ACTIVE_ADMISSION_ROOT_INVALID", "Only the exact current G0 cutover task may operate the launchd lane.");
  invariant(admission.taskId === "sector10-g0-active-cutover", "ACTIVE_ADMISSION_TASK_INVALID", "Active cutover task ID is not the declared W7 task.");
  invariant(admission.packageManifestSha256 === manifestSha256 && admission.activeConfigSha256 === activeConfigSha256 && admission.authorizationRecordSha256 === authorizationRecordSha256, "ACTIVE_ADMISSION_BINDING_MISMATCH", "Active cutover admission does not bind the exact package, configuration, and Owner authorization.");
  invariant(config.activation?.recordSha256 === authorizationRecordSha256, "ACTIVE_CONFIG_AUTHORIZATION_MISMATCH", "Active configuration does not embed the admitted Owner authorization digest.");
  invariant(admission.aenApprovalReceiptSha256 === config.activation?.aenApprovalReceiptSha256, "ACTIVE_ADMISSION_AEN_APPROVAL_MISMATCH", "Cutover admission does not bind the same AEN approval receipt as the Owner-signed active configuration.");
  invariant(isSha256(admission.aenStatusSha256) && isSha256(admission.acceptedCustodySha256), "ACTIVE_ADMISSION_EVIDENCE_INVALID", "Active cutover admission lacks AEN status/custody evidence digests.");
  invariant(Number.isSafeInteger(admission.aenFence) && admission.aenFence > 0, "ACTIVE_ADMISSION_FENCE_INVALID", "Active cutover admission lacks the actual positive AEN fence.");
  invariant(admission.epochId === config.epochId, "ACTIVE_ADMISSION_EPOCH_MISMATCH", "Active configuration and fresh cutover admission must bind the same current epoch.");
  const issuedAt = Date.parse(admission.issuedAtUtc);
  const expiresAt = Date.parse(admission.expiresAtUtc);
  invariant(Number.isFinite(issuedAt) && Number.isFinite(expiresAt) && expiresAt > issuedAt && issuedAt <= now.getTime() + 30_000 && expiresAt > now.getTime() && expiresAt - issuedAt <= 300_000, "ACTIVE_ADMISSION_EXPIRED", "Active cutover admission is stale, future-dated, inverted, or exceeds the five-minute bound.");
  const allowedOperations = new Set(["MATERIALIZE_ACTIVE_RUNTIME", "CUTOVER_ACTIVE_RUNTIME"]);
  invariant(Array.isArray(admission.authorizedOperations) && admission.authorizedOperations.length > 0 && new Set(admission.authorizedOperations).size === admission.authorizedOperations.length && admission.authorizedOperations.every((operation) => allowedOperations.has(operation)) && admission.authorizedOperations.includes("MATERIALIZE_ACTIVE_RUNTIME"), "ACTIVE_MATERIALIZE_NOT_AUTHORIZED", "Active cutover operations must be the unique closed allowlist and include materialization.");
  invariant(admission.externalEffectsAuthorized === false, "ACTIVE_ADMISSION_EXTERNAL_EFFECT_FAIL_OPEN", "Sector 10 cutover admission must keep product/provider/chain effects false.");
  invariant(typeof admission.signatureBase64Url === "string" && /^[A-Za-z0-9_-]{86}$/u.test(admission.signatureBase64Url), "ACTIVE_ADMISSION_SIGNATURE_INVALID", "Active cutover admission requires one canonical Ed25519 signature.");
  const signature = Buffer.from(admission.signatureBase64Url, "base64url");
  invariant(signature.length === 64 && signature.toString("base64url") === admission.signatureBase64Url, "ACTIVE_ADMISSION_SIGNATURE_INVALID", "Active cutover admission signature encoding is invalid.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  invariant(g0?.publicKeyPem, "ACTIVE_ADMISSION_G0_KEY_UNAVAILABLE", "Compiled ACTIVE configuration must contain the Owner-ratified G0 public key.");
  const unsignedAdmission = { ...admission };
  delete unsignedAdmission.signatureBase64Url;
  invariant(verifySignature(null, Buffer.from(canonicalize(unsignedAdmission), "utf8"), g0.publicKeyPem, signature), "ACTIVE_ADMISSION_SIGNATURE_INVALID", "Fresh W7 G0 admission signature did not verify against the compiled root registry.");
  return admission;
}

export function validateActiveStartAdmission(admission, config, { manifestSha256, activeConfigSha256, authorizationRecordSha256, materializationReceiptSha256, materializationProofSha256 }, now = new Date()) {
  const exactKeys = ["schemaVersion", "documentClass", "status", "rootId", "endpointId", "taskId", "packageManifestSha256", "activeConfigSha256", "authorizationRecordSha256", "aenApprovalReceiptSha256", "materializationReceiptSha256", "materializationProofSha256", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "epochId", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized", "signatureBase64Url"];
  invariant(admission && typeof admission === "object" && !Array.isArray(admission) && Object.keys(admission).length === exactKeys.length && exactKeys.every((key) => key in admission), "ACTIVE_START_ADMISSION_FIELDS_INVALID", "Active start admission must use the exact closed signed record.");
  invariant(admission.schemaVersion === "1.0" && admission.documentClass === "SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION" && admission.status === "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED", "ACTIVE_START_ADMISSION_INVALID", "Active start admission identity or AEN task status is invalid.");
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "Active start requires an Owner-signed ACTIVE successor configuration.");
  invariant(admission.rootId === "G0" && admission.endpointId === config.roots.find(({ rootId }) => rootId === "G0")?.endpointId && admission.taskId === "sector10-g0-active-start", "ACTIVE_START_ADMISSION_ROOT_INVALID", "Only the exact current G0 active-start task may authorize post-verification cutover.");
  invariant(admission.packageManifestSha256 === manifestSha256 && admission.activeConfigSha256 === activeConfigSha256 && admission.authorizationRecordSha256 === authorizationRecordSha256 && admission.materializationReceiptSha256 === materializationReceiptSha256 && admission.materializationProofSha256 === materializationProofSha256, "ACTIVE_START_ADMISSION_BINDING_MISMATCH", "Active start admission does not bind the exact materialized and independently reviewed successor.");
  invariant(config.activation?.recordSha256 === authorizationRecordSha256 && admission.aenApprovalReceiptSha256 === config.activation?.aenApprovalReceiptSha256, "ACTIVE_START_ADMISSION_OWNER_BINDING_MISMATCH", "Active start admission does not bind the Owner-ratified active configuration and AEN approval receipt.");
  invariant(isSha256(admission.aenStatusSha256) && isSha256(admission.acceptedCustodySha256) && Number.isSafeInteger(admission.aenFence) && admission.aenFence > 0 && admission.epochId === config.epochId, "ACTIVE_START_ADMISSION_AEN_BINDING_INVALID", "Active start admission lacks exact current AEN status, custody, fence, or epoch evidence.");
  const issuedAt = Date.parse(admission.issuedAtUtc);
  const expiresAt = Date.parse(admission.expiresAtUtc);
  invariant(Number.isFinite(issuedAt) && Number.isFinite(expiresAt) && expiresAt > issuedAt && issuedAt <= now.getTime() + 30_000 && expiresAt > now.getTime() && expiresAt - issuedAt <= 300_000, "ACTIVE_START_ADMISSION_EXPIRED", "Active start admission is stale, future-dated, inverted, or exceeds the five-minute bound.");
  invariant(Array.isArray(admission.authorizedOperations) && admission.authorizedOperations.length === 1 && admission.authorizedOperations[0] === "CUTOVER_ACTIVE_RUNTIME", "ACTIVE_START_OPERATION_NOT_AUTHORIZED", "Active start admission must authorize exactly CUTOVER_ACTIVE_RUNTIME.");
  invariant(admission.externalEffectsAuthorized === false, "ACTIVE_START_ADMISSION_EXTERNAL_EFFECT_FAIL_OPEN", "Active start admission must keep product/provider/chain effects false.");
  invariant(typeof admission.signatureBase64Url === "string" && /^[A-Za-z0-9_-]{86}$/u.test(admission.signatureBase64Url), "ACTIVE_START_ADMISSION_SIGNATURE_INVALID", "Active start admission requires one canonical Ed25519 signature.");
  const signature = Buffer.from(admission.signatureBase64Url, "base64url");
  invariant(signature.length === 64 && signature.toString("base64url") === admission.signatureBase64Url, "ACTIVE_START_ADMISSION_SIGNATURE_INVALID", "Active start signature encoding is invalid.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  const unsignedAdmission = { ...admission };
  delete unsignedAdmission.signatureBase64Url;
  invariant(g0?.publicKeyPem && verifySignature(null, Buffer.from(canonicalize(unsignedAdmission), "utf8"), g0.publicKeyPem, signature), "ACTIVE_START_ADMISSION_SIGNATURE_INVALID", "Fresh G0 active-start signature did not verify against the Owner-ratified root registry.");
  return admission;
}

export async function verifyActiveRuntimeDerivation({
  packageRoot,
  config,
  configPath,
  candidateConfigPath,
  ownerPublicKeyPath,
  authorizationPath,
  admissionPath,
  materializationProofPath,
  startAdmissionProofPath,
  startPermitPath,
  cutoverProofPath,
  now = new Date()
}) {
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "Runtime derivation proof applies only to ACTIVE configuration.");
  const packageVerification = await verifyPackage(packageRoot);
  const manifestFile = await readRegularFile(resolve(packageRoot, "MANIFEST.sha256"), { maxBytes: 2_000_000, context: "active runtime package manifest" });
  const manifestSha256 = sha256Bytes(manifestFile.bytes);
  const configFile = await readRegularFile(configPath, { context: "active runtime configuration" });
  invariant(configFile.bytes.equals(Buffer.from(`${canonicalize(config)}\n`, "utf8")), "ACTIVE_CONFIG_NONCANONICAL", "ACTIVE runtime configuration must be exact canonical JSON with one trailing newline.");
  const activeConfigSha256 = sha256Bytes(configFile.bytes);
  const candidateFile = await readRegularFile(candidateConfigPath, { context: "active runtime shadow candidate" });
  const candidate = parseJsonStrict(candidateFile.bytes.toString("utf8"), "active runtime shadow candidate");
  invariant(candidateFile.bytes.equals(Buffer.from(`${canonicalize(candidate)}\n`, "utf8")), "ACTIVE_CANDIDATE_NONCANONICAL", "Shadow candidate must be exact canonical JSON with one trailing newline.");
  validateConfigObject(candidate);
  invariant(candidate.runtimeMode === "CANDIDATE" && candidate.allowActivation === false, "ACTIVE_CANDIDATE_SOURCE_INVALID", "ACTIVE runtime must derive from a nonexecutable shadow candidate.");
  const candidateConfigSha256 = sha256Bytes(candidateFile.bytes);
  const authorizationFile = await readRegularFile(authorizationPath, { context: "active runtime Owner authorization" });
  const authorization = parseJsonStrict(authorizationFile.bytes.toString("utf8"), "active runtime Owner authorization");
  invariant(authorizationFile.bytes.equals(Buffer.from(`${canonicalize(authorization)}\n`, "utf8")), "ACTIVE_AUTHORIZATION_NONCANONICAL", "Owner authorization file must be exact canonical JSON with one trailing newline.");
  const authorizationRecordSha256 = sha256Json(authorization);
  const ownerKeyFile = await readRegularFile(ownerPublicKeyPath, { maxBytes: 16_384, context: "active runtime Owner public key" });
  const ownerPublicKeyPem = ownerKeyFile.bytes.toString("utf8");
  const historicalVerificationTime = new Date(authorization.issuedAtUtc);
  invariant(Number.isFinite(historicalVerificationTime.getTime()), "ACTIVE_AUTHORIZATION_TIME_INVALID", "Owner authorization lacks a valid issuance time for deterministic restart verification.");
  const reproduced = compileActiveConfiguration({ candidate, candidateConfigSha256, packageManifestSha256: manifestSha256, ownerPublicKeyPem, authorizationRecord: authorization, now: historicalVerificationTime });
  invariant(configFile.bytes.equals(Buffer.from(`${canonicalize(reproduced.activeConfiguration)}\n`, "utf8")), "ACTIVE_CONFIG_DERIVATION_MISMATCH", "ACTIVE configuration is not the deterministic result of the exact package, shadow candidate, signed Owner authorization, and Owner key.");
  const admissionFile = await readRegularFile(admissionPath, { context: "active runtime cutover admission" });
  const admission = parseJsonStrict(admissionFile.bytes.toString("utf8"), "active runtime cutover admission");
  invariant(admissionFile.bytes.equals(Buffer.from(`${canonicalize(admission)}\n`, "utf8")), "ACTIVE_ADMISSION_NONCANONICAL", "Cutover admission file must be exact canonical JSON with one trailing newline.");
  const admissionBindings = { manifestSha256, activeConfigSha256, authorizationRecordSha256 };
  const historicalAdmissionTime = new Date(admission.issuedAtUtc);
  invariant(Number.isFinite(historicalAdmissionTime.getTime()), "ACTIVE_ADMISSION_TIME_INVALID", "Cutover admission lacks a valid issuance time.");
  validateActiveCutoverAdmission(admission, config, admissionBindings, historicalAdmissionTime);
  invariant(admission.authorizedOperations.includes("MATERIALIZE_ACTIVE_RUNTIME"), "ACTIVE_MATERIALIZE_NOT_AUTHORIZED", "Runtime derivation requires the historical materialization admission to authorize materialization; cutover authority is proved separately by the fresh start admission.");

  const receiptsRoot = activeReceiptRoot(config);
  const expectedMaterializationProofPath = resolve(receiptsRoot, `active-materialization-proof.${activeConfigSha256}.json`);
  const expectedStartAdmissionProofPath = resolve(receiptsRoot, `active-start-admission-proof.${activeConfigSha256}.json`);
  const expectedStartPermitPath = resolve(receiptsRoot, `active-start-permit.${activeConfigSha256}.json`);
  const expectedCutoverProofPath = resolve(receiptsRoot, `active-cutover-proof.${activeConfigSha256}.json`);
  invariant(resolve(materializationProofPath) === expectedMaterializationProofPath && resolve(startAdmissionProofPath) === expectedStartAdmissionProofPath && resolve(startPermitPath) === expectedStartPermitPath && resolve(cutoverProofPath) === expectedCutoverProofPath, "ACTIVE_RUNTIME_PROOF_PATH_MISMATCH", "Runtime proof paths must be the deterministic per-configuration materialization, fresh start admission, post-drain start-permit, and cutover pointers.");
  const materializationPointerFile = await readRegularFile(materializationProofPath, { context: "active materialization proof pointer" });
  const materializationPointer = parseJsonStrict(materializationPointerFile.bytes.toString("utf8"), "active materialization proof pointer");
  invariant(materializationPointerFile.bytes.equals(Buffer.from(`${canonicalize(materializationPointer)}\n`, "utf8")), "ACTIVE_MATERIALIZATION_PROOF_INVALID", "Active materialization proof pointer must be exact canonical JSON with one trailing newline.");
  validateActiveProofPointer(materializationPointer, "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER", activeConfigSha256, "active materialization proof pointer");
  invariant(materializationPointer.receiptPath === resolve(receiptsRoot, `active-materialization.${materializationPointer.receiptSha256}.json`), "ACTIVE_MATERIALIZATION_PROOF_INVALID", "Materialization proof pointer must resolve to the deterministic content-addressed receipt path.");
  const materializationFile = await readRegularFile(materializationPointer.receiptPath, { context: "active materialization receipt" });
  const materialization = parseJsonStrict(materializationFile.bytes.toString("utf8"), "active materialization receipt");
  validateActiveMaterializationReceipt(materialization);
  invariant(materializationFile.bytes.equals(Buffer.from(`${canonicalize(materialization)}\n`, "utf8")) && materializationFile.canonicalPath === materializationPointer.receiptPath && sha256Json(materialization) === materializationPointer.receiptSha256, "ACTIVE_MATERIALIZATION_PROOF_INVALID", "Materialization pointer does not resolve to its exact canonical content-addressed receipt.");
  invariant(materialization.documentClass === "SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT" && materialization.terminal === "SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED" && materialization.packageManifestSha256 === manifestSha256 && materialization.activeConfigSha256 === activeConfigSha256 && materialization.candidateConfigSha256 === candidateConfigSha256 && materialization.candidateConfigPath === candidateFile.canonicalPath && materialization.authorizationRecordSha256 === authorizationRecordSha256 && materialization.authorizationPath === authorizationFile.canonicalPath && materialization.ownerPublicKeySha256 === sha256Bytes(ownerKeyFile.bytes) && materialization.ownerPublicKeyPath === ownerKeyFile.canonicalPath && materialization.admissionPath === admissionFile.canonicalPath && materialization.aenCutoverAdmissionSha256 === sha256Json(admission) && materialization.materializationProofPath === expectedMaterializationProofPath && materialization.startAdmissionProofPath === expectedStartAdmissionProofPath && materialization.startPermitPath === expectedStartPermitPath && materialization.cutoverProofPath === expectedCutoverProofPath, "ACTIVE_MATERIALIZATION_BINDING_MISMATCH", "Materialization receipt does not bind the exact materialized runtime derivation inputs and proof paths.");

  const startAdmissionPointerFile = await readRegularFile(startAdmissionProofPath, { context: "active start admission proof pointer" });
  const startAdmissionPointer = parseJsonStrict(startAdmissionPointerFile.bytes.toString("utf8"), "active start admission proof pointer");
  assertExactKeys(startAdmissionPointer, ["schemaVersion", "documentClass", "activeConfigSha256", "admissionPath", "admissionSha256", "materializationReceiptSha256", "externalEffectsAuthorized"], "active start admission proof pointer");
  invariant(startAdmissionPointerFile.bytes.equals(Buffer.from(`${canonicalize(startAdmissionPointer)}\n`, "utf8")) && startAdmissionPointerFile.canonicalPath === expectedStartAdmissionProofPath && startAdmissionPointer.schemaVersion === "1.0" && startAdmissionPointer.documentClass === "SECTOR10_ACTIVE_START_ADMISSION_PROOF_POINTER" && startAdmissionPointer.activeConfigSha256 === activeConfigSha256 && startAdmissionPointer.materializationReceiptSha256 === sha256Json(materialization) && isSha256(startAdmissionPointer.admissionSha256) && startAdmissionPointer.externalEffectsAuthorized === false, "ACTIVE_START_ADMISSION_PROOF_INVALID", "Active start admission proof pointer is invalid or does not bind materialization.");
  const startAdmissionFile = await readRegularFile(startAdmissionPointer.admissionPath, { context: "materialized active start admission" });
  const startAdmission = parseJsonStrict(startAdmissionFile.bytes.toString("utf8"), "materialized active start admission");
  invariant(startAdmissionFile.bytes.equals(Buffer.from(`${canonicalize(startAdmission)}\n`, "utf8")) && startAdmissionPointer.admissionSha256 === sha256Json(startAdmission) && startAdmissionFile.canonicalPath === resolve(dirname(admissionFile.canonicalPath), `start-admission.${startAdmissionPointer.admissionSha256}.json`), "ACTIVE_START_ADMISSION_PROOF_INVALID", "Active start admission pointer does not resolve to its exact deterministic canonical admission.");
  const startAdmissionBindings = { manifestSha256, activeConfigSha256, authorizationRecordSha256, materializationReceiptSha256: sha256Json(materialization), materializationProofSha256: sha256Json(materializationPointer) };
  const historicalStartAdmissionTime = new Date(startAdmission.issuedAtUtc);
  invariant(Number.isFinite(historicalStartAdmissionTime.getTime()), "ACTIVE_START_ADMISSION_TIME_INVALID", "Active start admission lacks a valid issuance time.");
  validateActiveStartAdmission(startAdmission, config, startAdmissionBindings, historicalStartAdmissionTime);

  const startPermitFile = await readRegularFile(startPermitPath, { context: "active post-drain start permit" });
  const startPermit = parseJsonStrict(startPermitFile.bytes.toString("utf8"), "active post-drain start permit");
  assertExactKeys(startPermit, ["schemaVersion", "documentClass", "terminal", "activeConfigSha256", "packageManifestSha256", "authorizationRecordSha256", "aenCutoverAdmissionSha256", "aenStartAdmissionSha256", "startAdmissionProofSha256", "materializationReceiptSha256", "predecessorBrokerStatusSha256", "predecessorServiceReadbackSha256", "bootoutReadbackSha256", "drainReadbackSha256", "canonicalPlistReplacementSha256", "externalEffectsAuthorized", "issuedAtUtc"], "active post-drain start permit");
  invariant(startPermitFile.bytes.equals(Buffer.from(`${canonicalize(startPermit)}\n`, "utf8")) && startPermitFile.canonicalPath === expectedStartPermitPath, "ACTIVE_START_PERMIT_INVALID", "Active start permit must occupy the deterministic private runtime path with exact canonical bytes.");
  invariant(startPermit.schemaVersion === "1.0" && startPermit.documentClass === "SECTOR10_ACTIVE_START_PERMIT" && startPermit.terminal === "ACTIVE_START_PERMITTED_AFTER_EXACT_SHADOW_DRAIN" && startPermit.activeConfigSha256 === activeConfigSha256 && startPermit.packageManifestSha256 === manifestSha256 && startPermit.authorizationRecordSha256 === authorizationRecordSha256 && startPermit.aenCutoverAdmissionSha256 === sha256Json(admission) && startPermit.aenStartAdmissionSha256 === sha256Json(startAdmission) && startPermit.startAdmissionProofSha256 === sha256Json(startAdmissionPointer) && startPermit.materializationReceiptSha256 === sha256Json(materialization) && [startPermit.predecessorBrokerStatusSha256, startPermit.predecessorServiceReadbackSha256, startPermit.bootoutReadbackSha256, startPermit.drainReadbackSha256, startPermit.canonicalPlistReplacementSha256].every(isSha256) && startPermit.externalEffectsAuthorized === false && Number.isFinite(Date.parse(startPermit.issuedAtUtc)), "ACTIVE_START_PERMIT_INVALID", "Post-drain start permit does not bind the exact fresh signed start admission, runtime lineage, canonical LaunchAgent replacement, and proven predecessor drain.");
  const permitIssuedAt = Date.parse(startPermit.issuedAtUtc);
  invariant(permitIssuedAt >= Date.parse(startAdmission.issuedAtUtc) && permitIssuedAt < Date.parse(startAdmission.expiresAtUtc) && permitIssuedAt >= Date.parse(materialization.materializedAtUtc), "ACTIVE_START_PERMIT_TIME_INVALID", "Post-drain start permit must have been sealed inside the fresh signed start-admission window and after materialization.");

  let startupBasis = "DURABLE_POST_DRAIN_ACTIVE_START_PERMIT";
  let cutoverReceiptSha256 = null;
  let currentStartAdmissionEstablished = true;
  try { validateActiveStartAdmission(startAdmission, config, startAdmissionBindings, now); }
  catch (error) {
    if (error.code !== "ACTIVE_START_ADMISSION_EXPIRED") throw error;
    currentStartAdmissionEstablished = false;
    try {
      const cutoverPointerFile = await readRegularFile(cutoverProofPath, { context: "active cutover proof pointer" });
      const cutoverPointer = parseJsonStrict(cutoverPointerFile.bytes.toString("utf8"), "active cutover proof pointer");
      invariant(cutoverPointerFile.bytes.equals(Buffer.from(`${canonicalize(cutoverPointer)}\n`, "utf8")), "ACTIVE_CUTOVER_PROOF_INVALID", "Active cutover proof pointer must be exact canonical JSON with one trailing newline.");
      validateActiveProofPointer(cutoverPointer, "SECTOR10_ACTIVE_CUTOVER_PROOF_POINTER", activeConfigSha256, "active cutover proof pointer");
      invariant(cutoverPointer.receiptPath === resolve(receiptsRoot, `active-cutover.${cutoverPointer.receiptSha256}.json`), "ACTIVE_CUTOVER_PROOF_INVALID", "Cutover proof pointer must resolve to the deterministic content-addressed receipt path.");
      const cutoverFile = await readRegularFile(cutoverPointer.receiptPath, { context: "active cutover receipt" });
      const cutover = parseJsonStrict(cutoverFile.bytes.toString("utf8"), "active cutover receipt");
      validateActiveCutoverReceipt(cutover);
      invariant(cutoverFile.bytes.equals(Buffer.from(`${canonicalize(cutover)}\n`, "utf8")) && cutoverFile.canonicalPath === cutoverPointer.receiptPath && sha256Json(cutover) === cutoverPointer.receiptSha256, "ACTIVE_CUTOVER_PROOF_INVALID", "Cutover pointer does not resolve to its exact canonical content-addressed receipt.");
      invariant(cutover.documentClass === "SECTOR10_ACTIVE_CUTOVER_RECEIPT" && cutover.terminal === "SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY" && cutover.packageManifestSha256 === manifestSha256 && cutover.activeConfigSha256 === activeConfigSha256 && cutover.authorizationRecordSha256 === authorizationRecordSha256 && cutover.materializationReceiptSha256 === sha256Json(materialization) && cutover.aenCutoverAdmissionSha256 === sha256Json(admission) && cutover.aenStartAdmissionSha256 === sha256Json(startAdmission) && cutover.runtimeMode === "ACTIVE" && cutover.allowActivation === true && cutover.externalEffectsAuthorized === false, "ACTIVE_CUTOVER_PROOF_INVALID", "Prior cutover receipt does not establish the exact active runtime lineage.");
      startupBasis = "PRIOR_SUCCESSFUL_CUTOVER_RECEIPT";
      cutoverReceiptSha256 = cutoverPointer.receiptSha256;
    } catch (proofError) {
      if (proofError.code !== "ENOENT") throw proofError;
      // The post-drain permit is itself the durable recovery authority if the
      // first ACTIVE start crossed bootstrap but success-receipt publication
      // failed. It never exists before the exact predecessor was stopped.
    }
  }
  const core = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_RUNTIME_DERIVATION_PROOF",
    terminal: "ACTIVE_RUNTIME_SIGNED_DERIVATION_REVERIFIED",
    configCanonicalSha256: sha256Json(config),
    activeConfigSha256,
    candidateConfigSha256,
    packageManifestSha256: manifestSha256,
    authorizationRecordSha256,
    ownerPublicKeySha256: sha256Bytes(ownerKeyFile.bytes),
    packageVerificationSha256: sha256Json(packageVerification),
    candidateConfigPath: candidateFile.canonicalPath,
    authorizationPath: authorizationFile.canonicalPath,
    ownerPublicKeyPath: ownerKeyFile.canonicalPath,
    admissionSha256: sha256Json(admission),
    startAdmissionSha256: sha256Json(startAdmission),
    materializationReceiptSha256: materializationPointer.receiptSha256,
    startPermitSha256: sha256Json(startPermit),
    cutoverReceiptSha256,
    materializationProofPath: materializationPointerFile.canonicalPath,
    startAdmissionProofPath: startAdmissionPointerFile.canonicalPath,
    startPermitPath: startPermitFile.canonicalPath,
    cutoverProofPath: expectedCutoverProofPath,
    historicalAuthorizationWindowReverified: true,
    startupBasis,
    currentStartAdmissionEstablished,
    externalEffectsAuthorized: false
  };
  return { ...core, activeRuntimeProvenanceSha256: sha256Json(core) };
}

async function writeExactOrVerify(path, bytes, mode) {
  const expected = Buffer.from(bytes);
  const directory = dirname(path);
  const temporary = resolve(directory, `.install.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  const handle = await open(temporary, "wx", mode);
  try { await handle.writeFile(expected); await handle.sync(); }
  finally { await handle.close(); }
  let created = true;
  try { await link(temporary, path); }
  catch (error) { if (error.code === "EEXIST") created = false; else throw error; }
  finally { await rm(temporary, { force: true }); }
  const directoryHandle = await open(directory, "r");
  try { await directoryHandle.sync(); } finally { await directoryHandle.close(); }
  const metadata = await lstat(path);
  invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, "INSTALL_PATH_NOT_REGULAR", "Install target must be a one-link current-UID private regular file, never a symlink or special file.", { path, uid: metadata.uid, mode: metadata.mode & 0o777 });
  invariant(Buffer.compare(await readFile(path), expected) === 0, "INSTALL_PATH_CONFLICT", "Existing install path contains different bytes.", { path });
  return created ? "CREATED" : "ALREADY_IDENTICAL";
}

async function replaceCanonicalLaunchAgent({ canonicalPath, stagedPath, expectedShadowBytes, backupPath }) {
  await assertNoSymlinkComponents(dirname(canonicalPath));
  const current = await readRegularFile(canonicalPath, { maxBytes: 1_048_576, context: "canonical shadow LaunchAgent before active replacement" });
  invariant(current.bytes.equals(Buffer.from(expectedShadowBytes)), "ACTIVE_CANONICAL_SHADOW_PLIST_MISMATCH", "Canonical LaunchAgent no longer contains the exact verified shadow definition; do not replace an unknown login-startup authority.");
  const staged = await readRegularFile(stagedPath, { maxBytes: 1_048_576, context: "staged active LaunchAgent" });
  await writeExactOrVerify(backupPath, current.bytes, 0o600);
  const temporaryPath = `${canonicalPath}.sector10-active-${sha256Bytes(staged.bytes).slice(0, 16)}.tmp`;
  let handle;
  try {
    handle = await open(temporaryPath, "wx", 0o600);
    await handle.writeFile(staged.bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporaryPath, canonicalPath);
    const directory = await open(dirname(canonicalPath), "r");
    try { await directory.sync(); } finally { await directory.close(); }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    throw error;
  }
  const readback = await readRegularFile(canonicalPath, { maxBytes: 1_048_576, context: "canonical active LaunchAgent readback" });
  invariant(readback.bytes.equals(staged.bytes), "ACTIVE_CANONICAL_PLIST_REPLACEMENT_UNKNOWN", "Canonical LaunchAgent replacement readback does not match the exact staged active bytes.");
  return {
    canonicalPath: readback.canonicalPath,
    canonicalActivePlistSha256: sha256Bytes(readback.bytes),
    shadowBackupPath: backupPath,
    shadowBackupSha256: sha256Bytes(current.bytes),
    replacementReceiptSha256: sha256Json({ canonicalPath: readback.canonicalPath, canonicalActivePlistSha256: sha256Bytes(readback.bytes), shadowBackupPath: backupPath, shadowBackupSha256: sha256Bytes(current.bytes) })
  };
}

function commandSha256(executable, args) {
  return sha256Json({ executable, arguments: args });
}

async function runMaterializerCommand(executable, args, { timeoutMs = 600_000, temporaryDirectory } = {}) {
  const identity = commandSha256(executable, args);
  try {
    const result = await execFile(executable, args, {
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      encoding: null,
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        LANG: "C",
        LC_ALL: "C",
        ...(temporaryDirectory ? { TMPDIR: temporaryDirectory } : {})
      }
    });
    const stdout = Buffer.from(result.stdout ?? "");
    const stderr = Buffer.from(result.stderr ?? "");
    return {
      stdout,
      stderr,
      receipt: {
        commandSha256: identity,
        exitCode: 0,
        stdoutSha256: sha256Bytes(stdout),
        stderrSha256: sha256Bytes(stderr)
      }
    };
  }
  catch (error) {
    const stdout = Buffer.from(error.stdout ?? "");
    const stderr = Buffer.from(error.stderr ?? "");
    invariant(false, "ACTUATOR_MATERIALIZATION_COMMAND_FAILED", "A fixed actuator materialization command failed; no executable was installed.", {
      commandSha256: identity,
      exitCode: Number.isSafeInteger(error.code) ? error.code : null,
      signal: typeof error.signal === "string" ? error.signal : null,
      stdoutSha256: sha256Bytes(stdout),
      stderrSha256: sha256Bytes(stderr)
    });
  }
}

function boundedLine(bytes, context, maximum = 4096) {
  const value = bytes.toString("utf8").trim();
  invariant(value.length > 0 && value.length <= maximum && !/[\u0000-\u001f\u007f]/u.test(value), "ACTUATOR_TOOLCHAIN_READBACK_INVALID", `${context} did not return one bounded path/value.`);
  return value;
}

async function assertExecutableIdentity(path, expectedBytes) {
  await assertNoSymlinkComponents(path);
  const metadata = await lstat(path);
  invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid(), "ACTUATOR_EXECUTABLE_IDENTITY_INVALID", "Materialized actuator must be an Owner-user one-link regular file.", { path });
  invariant((metadata.mode & 0o777) === 0o500, "ACTUATOR_EXECUTABLE_MODE_INVALID", "Materialized actuator mode must be exactly 0500.", { path, mode: (metadata.mode & 0o777).toString(8) });
  const canonicalPath = await realpath(path);
  invariant(canonicalPath === path, "ACTUATOR_EXECUTABLE_PATH_ALIAS", "Materialized actuator path must be its own canonical non-symlink path.", { path, canonicalPath });
  const bytes = await readFile(canonicalPath);
  invariant(bytes.length <= MATERIALIZATION_MAX_BINARY_BYTES && Buffer.compare(bytes, expectedBytes) === 0, "ACTUATOR_EXECUTABLE_BYTES_MISMATCH", "Materialized actuator bytes do not match the verified signed build output.", { path });
  return { path, realPath: canonicalPath, sha256: sha256Bytes(bytes), mode: "0500", uid: metadata.uid, size: metadata.size };
}

async function writeExecutableExactOrVerify(path, bytes) {
  await assertNoSymlinkComponents(dirname(path));
  let disposition;
  try {
    await writeFile(path, bytes, { flag: "wx", mode: 0o500 });
    await chmod(path, 0o500);
    disposition = "CREATED";
  }
  catch (error) {
    if (error.code !== "EEXIST") throw error;
    disposition = "ALREADY_IDENTICAL";
  }
  const identity = await assertExecutableIdentity(path, bytes);
  return { disposition, ...identity };
}

async function materializeActuatorSourceSnapshot(sourceIdentity, sourcePackageRoot) {
  const snapshotActuatorRoot = resolve(sourcePackageRoot, "actuator");
  await ensureDirectoryTreeNoSymlinks(sourcePackageRoot, 0o700);
  try {
    const metadata = await lstat(snapshotActuatorRoot);
    invariant(metadata.isDirectory() && !metadata.isSymbolicLink(), "ACTUATOR_SOURCE_SNAPSHOT_INVALID", "Existing actuator source snapshot is not a real directory.");
  }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    await cp(sourceIdentity.actuatorRoot, snapshotActuatorRoot, { recursive: true, errorOnExist: true, force: false, dereference: false });
  }
  const readback = await computeActuatorSourceIdentity(sourcePackageRoot);
  invariant(readback.actuatorSourceSha256 === sourceIdentity.actuatorSourceSha256 && readback.actuatorSourceFileCount === sourceIdentity.actuatorSourceFileCount && readback.actuatorSourceTotalBytes === sourceIdentity.actuatorSourceTotalBytes, "ACTUATOR_SOURCE_SNAPSHOT_MISMATCH", "Content-addressed actuator source snapshot does not match the admitted inventory.");
  return { ...readback, actuatorRoot: snapshotActuatorRoot };
}

function validateMaterializerCommandReceipt(receipt, context) {
  assertExactKeys(receipt, ["commandSha256", "exitCode", "stdoutSha256", "stderrSha256"], context);
  invariant(isSha256(receipt.commandSha256) && receipt.exitCode === 0 && isSha256(receipt.stdoutSha256) && isSha256(receipt.stderrSha256), "ACTUATOR_BUILD_ARTIFACT_INVALID", `${context} must prove one successful fixed command.`);
}

export async function loadActuatorBuildArtifact(recordPath, { buildInputSha256, actuatorSourceSha256, expectedArchitecture }) {
  let file;
  try { file = await readRegularFile(recordPath, { maxBytes: 1_000_000, context: "sealed actuator build artifact record" }); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const record = parseJsonStrict(file.bytes.toString("utf8"), "sealed actuator build artifact record");
  const exactKeys = ["schemaVersion", "documentClass", "terminal", "buildInputSha256", "actuatorSourceSha256", "artifactPath", "executableSha256", "executableSize", "executableArchitectures", "swiftBuild", "swiftShowBinPath", "codesign", "codesignVerify", "codesignDisplaySha256", "lipo", "sealedAtUtc", "externalEffectsAuthorized"];
  assertExactKeys(record, exactKeys, "sealed actuator build artifact record");
  invariant(typeof expectedArchitecture === "string" && /^[A-Za-z0-9_.-]{1,64}$/u.test(expectedArchitecture), "ACTUATOR_ARCHITECTURE_INVALID", "Sealed actuator retry requires the exact current host architecture.");
  invariant(Object.keys(record).length === exactKeys.length && record.schemaVersion === "1.0" && record.documentClass === "SECTOR10_ACTUATOR_BUILD_ARTIFACT" && record.terminal === "ACTUATOR_BUILD_ARTIFACT_SEALED_BEFORE_INSTALL" && record.buildInputSha256 === buildInputSha256 && record.actuatorSourceSha256 === actuatorSourceSha256 && typeof record.artifactPath === "string" && resolve(record.artifactPath) === record.artifactPath && isSha256(record.executableSha256) && Number.isSafeInteger(record.executableSize) && record.executableSize > 0 && record.executableSize <= MATERIALIZATION_MAX_BINARY_BYTES && Array.isArray(record.executableArchitectures) && record.executableArchitectures.length > 0 && new Set(record.executableArchitectures).size === record.executableArchitectures.length && record.executableArchitectures.every((value) => /^[A-Za-z0-9_.-]{1,64}$/u.test(value)) && record.executableArchitectures.includes(expectedArchitecture) && isSha256(record.codesignDisplaySha256) && Number.isFinite(Date.parse(record.sealedAtUtc)) && record.externalEffectsAuthorized === false, "ACTUATOR_BUILD_ARTIFACT_INVALID", "Sealed actuator build artifact record identity, host architecture, or bindings are invalid.");
  for (const key of ["swiftBuild", "swiftShowBinPath", "codesign", "codesignVerify", "lipo"]) validateMaterializerCommandReceipt(record[key], `sealed actuator build artifact ${key}`);
  const artifactFile = await readRegularFile(record.artifactPath, { maxBytes: MATERIALIZATION_MAX_BINARY_BYTES, context: "sealed actuator build artifact" });
  const artifact = await assertExecutableIdentity(record.artifactPath, artifactFile.bytes);
  invariant(artifact.sha256 === record.executableSha256 && artifact.size === record.executableSize && record.artifactPath === resolve(dirname(recordPath), "artifacts", record.executableSha256, ACTUATOR_PRODUCT), "ACTUATOR_BUILD_ARTIFACT_INVALID", "Sealed actuator artifact bytes/path do not match the durable record.");
  return { record, bytes: artifactFile.bytes, canonicalPath: artifact.realPath, recordSha256: sha256Json(record) };
}

export async function installSealedActuatorArtifact({
  sealedBuild,
  versionedExecutablePath,
  stableExecutablePath,
  revalidateAdmission,
  afterCheckpoint = async () => {}
}) {
  invariant(sealedBuild && Buffer.isBuffer(sealedBuild.bytes) && sealedBuild.record && isSha256(sealedBuild.record.executableSha256) && sha256Bytes(sealedBuild.bytes) === sealedBuild.record.executableSha256, "ACTUATOR_BUILD_ARTIFACT_INVALID", "Only exact bytes from a validated sealed build artifact may enter fixed install paths.");
  invariant(typeof versionedExecutablePath === "string" && resolve(versionedExecutablePath) === versionedExecutablePath && typeof stableExecutablePath === "string" && resolve(stableExecutablePath) === stableExecutablePath && versionedExecutablePath !== stableExecutablePath, "ACTUATOR_INSTALL_PATH_INVALID", "Actuator fixed install paths must be distinct absolute normalized paths.");
  invariant(typeof revalidateAdmission === "function" && typeof afterCheckpoint === "function", "ACTUATOR_INSTALL_CALLBACK_INVALID", "Actuator install requires fresh-admission and bounded checkpoint callbacks.");
  await ensureDirectoryTreeNoSymlinks(dirname(versionedExecutablePath), 0o700);
  await ensureDirectoryTreeNoSymlinks(dirname(stableExecutablePath), 0o700);
  revalidateAdmission();
  const versionedExecutable = await writeExecutableExactOrVerify(versionedExecutablePath, sealedBuild.bytes);
  await afterCheckpoint("AFTER_VERSIONED_EXECUTABLE", { versionedExecutable });
  revalidateAdmission();
  const stableExecutable = await writeExecutableExactOrVerify(stableExecutablePath, sealedBuild.bytes);
  await afterCheckpoint("AFTER_STABLE_EXECUTABLE", { versionedExecutable, stableExecutable });
  invariant(versionedExecutable.sha256 === sealedBuild.record.executableSha256 && stableExecutable.sha256 === sealedBuild.record.executableSha256, "ACTUATOR_INSTALL_READBACK_MISMATCH", "Installed actuator paths do not match the sealed signed build digest.");
  return { versionedExecutable, stableExecutable };
}

export async function materializeActuator({
  packageRoot,
  config,
  admissionPath,
  clock = () => new Date(),
  monotonicClock = () => Number(process.hrtime.bigint() / 1_000_000n)
}) {
  invariant(process.platform === "darwin", "MACOS_REQUIRED", "Native actuator materialization requires macOS and the installed Apple developer toolchain.");
  const openedAt = clock();
  const openedMonotonicMs = monotonicClock();
  invariant(openedAt instanceof Date && Number.isFinite(openedAt.getTime()) && Number.isFinite(openedMonotonicMs), "ACTUATOR_CLOCK_INVALID", "Actuator materialization requires valid wall and monotonic clocks.");
  const effectiveNow = () => {
    const observed = clock();
    const monotonicNow = monotonicClock();
    invariant(observed instanceof Date && Number.isFinite(observed.getTime()) && Number.isFinite(monotonicNow) && monotonicNow >= openedMonotonicMs, "ACTUATOR_CLOCK_INVALID", "Actuator materialization clock became invalid or moved backward monotonically.");
    return new Date(Math.max(observed.getTime(), openedAt.getTime() + (monotonicNow - openedMonotonicMs)));
  };
  validateConfigObject(config);
  const verification = await verifyPackage(packageRoot);
  const manifestBytes = await readFile(resolve(packageRoot, "MANIFEST.sha256"));
  const manifestSha256 = sha256Bytes(manifestBytes);
  const sourceIdentity = await computeActuatorSourceIdentity(packageRoot);
  invariant(typeof admissionPath === "string" && resolve(admissionPath) === admissionPath, "ACTUATOR_ADMISSION_PATH_INVALID", "Actuator materialization admission path must be absolute and normalized.");
  const admissionFile = await readRegularFile(admissionPath, { context: "actuator materialization admission" });
  invariant(admissionFile.metadata.uid === process.getuid() && (admissionFile.metadata.mode & 0o022) === 0, "ACTUATOR_ADMISSION_FILE_UNSAFE", "Actuator materialization admission must be owned by the current host user and not group/world writable.", { uid: admissionFile.metadata.uid, mode: admissionFile.metadata.mode & 0o777 });
  const admission = parseJsonStrict(admissionFile.bytes.toString("utf8"), "actuator materialization admission");
  const admissionBindings = { manifestSha256, actuatorSourceSha256: sourceIdentity.actuatorSourceSha256 };
  const revalidateActuatorAdmission = () => {
    const current = effectiveNow();
    validateActuatorMaterializationAdmission(admission, config, admissionBindings, current);
    return current;
  };
  const admittedTimeout = (maximumMs) => {
    const current = revalidateActuatorAdmission();
    const remainingMs = Date.parse(admission.expiresAtUtc) - current.getTime();
    invariant(remainingMs > 0, "ACTUATOR_ADMISSION_EXPIRED", "Actuator materialization admission expired before a bounded command could start.");
    return Math.max(1, Math.min(maximumMs, remainingMs));
  };
  revalidateActuatorAdmission();

  const actuatorStateRoot = resolve(config.worktreeAbsPath, ".agng/state/sector10/actuator");
  const receiptsRoot = resolve(config.worktreeAbsPath, ".agng/state/sector10/receipts");
  const temporaryDirectory = resolve(actuatorStateRoot, "tmp");
  for (const directory of [actuatorStateRoot, resolve(actuatorStateRoot, "builds"), resolve(actuatorStateRoot, "versions"), resolve(actuatorStateRoot, "bin"), temporaryDirectory, receiptsRoot]) {
    await ensureDirectoryTreeNoSymlinks(directory, 0o700);
  }

  const xcrunVersion = await runMaterializerCommand("/usr/bin/xcrun", ["--version"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const swiftLocation = await runMaterializerCommand("/usr/bin/xcrun", ["--find", "swift"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const swiftReportedPath = boundedLine(swiftLocation.stdout, "xcrun swift path");
  invariant(resolve(swiftReportedPath) === swiftReportedPath, "ACTUATOR_SWIFT_PATH_INVALID", "xcrun returned a non-absolute or non-normalized Swift compiler path.");
  const swiftCompilerPath = await realpath(swiftReportedPath);
  const swiftMetadata = await lstat(swiftCompilerPath);
  invariant(swiftMetadata.isFile() && !swiftMetadata.isSymbolicLink(), "ACTUATOR_SWIFT_PATH_INVALID", "Selected Swift compiler must resolve to one regular file.");
  const swiftVersion = await runMaterializerCommand("/usr/bin/xcrun", ["swift", "--version"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const xcodeVersion = await runMaterializerCommand("/usr/bin/xcrun", ["xcodebuild", "-version"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const sdkVersion = await runMaterializerCommand("/usr/bin/xcrun", ["--sdk", "macosx", "--show-sdk-version"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const architectureResult = await runMaterializerCommand("/usr/bin/uname", ["-m"], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const architecture = boundedLine(architectureResult.stdout, "host architecture", 64);
  invariant(/^[A-Za-z0-9_.-]{1,64}$/u.test(architecture), "ACTUATOR_ARCHITECTURE_INVALID", "Host architecture readback has an unsafe form.");

  const buildInput = {
    protocol: config.protocol,
    packageManifestSha256: manifestSha256,
    actuatorSourceSha256: sourceIdentity.actuatorSourceSha256,
    architecture,
    nodeArchitecture: process.arch,
    xcrunPath: "/usr/bin/xcrun",
    xcrunVersionSha256: sha256Bytes(xcrunVersion.stdout),
    swiftCompilerPath,
    swiftVersionSha256: sha256Bytes(swiftVersion.stdout),
    xcodeVersionSha256: sha256Bytes(xcodeVersion.stdout),
    macosSdkVersionSha256: sha256Bytes(sdkVersion.stdout),
    configuration: "release",
    product: ACTUATOR_PRODUCT,
    codesignPath: "/usr/bin/codesign",
    lipoPath: "/usr/bin/lipo",
    codeSignatureIdentifier: ACTUATOR_CODESIGN_IDENTIFIER
  };
  const buildInputSha256 = sha256Json(buildInput);
  const buildRoot = resolve(actuatorStateRoot, "builds", buildInputSha256);
  await ensureDirectoryTreeNoSymlinks(buildRoot, 0o700);
  const buildArtifactRecordPath = resolve(buildRoot, "sealed-build-artifact.v1.json");
  let sealedBuild = await loadActuatorBuildArtifact(buildArtifactRecordPath, {
    buildInputSha256,
    actuatorSourceSha256: sourceIdentity.actuatorSourceSha256,
    expectedArchitecture: architecture
  });
  if (!sealedBuild) {
    /*
     * The compiler may embed its absolute source/scratch path, so an attempt is
     * not itself treated as reproducible.  Instead, the exact signed bytes and
     * their command evidence are sealed durably before either fixed install
     * path is touched.  A crash after that seal resumes from those bytes and
     * never rebuilds a possibly different Mach-O.
     */
    revalidateActuatorAdmission();
    const attemptRoot = await mkdtemp(resolve(buildRoot, "attempt-"));
    await chmod(attemptRoot, 0o700);
    await assertNoSymlinkComponents(attemptRoot);
    const sourcePackageRoot = resolve(attemptRoot, "source-package");
    const scratchPath = resolve(attemptRoot, "swift-scratch");
    const sourceSnapshot = await materializeActuatorSourceSnapshot(sourceIdentity, sourcePackageRoot);
    await ensureDirectoryTreeNoSymlinks(scratchPath, 0o700);

    const buildArgs = ["swift", "build", "--package-path", sourceSnapshot.actuatorRoot, "--configuration", "release", "--scratch-path", scratchPath];
    const build = await runMaterializerCommand("/usr/bin/xcrun", buildArgs, { timeoutMs: admittedTimeout(600_000), temporaryDirectory });
    const showBinPathArgs = ["swift", "build", "--package-path", sourceSnapshot.actuatorRoot, "--configuration", "release", "--scratch-path", scratchPath, "--show-bin-path"];
    const showBinPath = await runMaterializerCommand("/usr/bin/xcrun", showBinPathArgs, { timeoutMs: admittedTimeout(60_000), temporaryDirectory });
    const binPath = boundedLine(showBinPath.stdout, "Swift release binary directory");
    invariant(resolve(binPath) === binPath && (binPath === scratchPath || binPath.startsWith(`${scratchPath}/`)), "ACTUATOR_BUILD_OUTPUT_PATH_INVALID", "Swift reported a build output outside the bounded attempt scratch root.", { binPath });
    const builtExecutablePath = resolve(binPath, ACTUATOR_PRODUCT);
    const builtBeforeSigning = await readRegularFile(builtExecutablePath, { maxBytes: MATERIALIZATION_MAX_BINARY_BYTES, context: "built actuator executable" });
    invariant(builtBeforeSigning.metadata.uid === process.getuid(), "ACTUATOR_BUILD_OWNER_INVALID", "Built actuator executable is not owned by the current console tool user.");

    revalidateActuatorAdmission();
    const codesignArgs = ["--force", "--sign", "-", "--identifier", ACTUATOR_CODESIGN_IDENTIFIER, "--timestamp=none", builtBeforeSigning.canonicalPath];
    const codesign = await runMaterializerCommand("/usr/bin/codesign", codesignArgs, { timeoutMs: admittedTimeout(60_000), temporaryDirectory });
    const codesignVerifyArgs = ["--verify", "--strict", "--verbose=2", builtBeforeSigning.canonicalPath];
    const codesignVerify = await runMaterializerCommand("/usr/bin/codesign", codesignVerifyArgs, { timeoutMs: admittedTimeout(60_000), temporaryDirectory });
    const codesignDisplayArgs = ["--display", "--verbose=4", builtBeforeSigning.canonicalPath];
    const codesignDisplay = await runMaterializerCommand("/usr/bin/codesign", codesignDisplayArgs, { timeoutMs: admittedTimeout(60_000), temporaryDirectory });
    const displayText = Buffer.concat([codesignDisplay.stdout, codesignDisplay.stderr]).toString("utf8");
    invariant(displayText.includes(`Identifier=${ACTUATOR_CODESIGN_IDENTIFIER}`) && /Signature=adhoc/iu.test(displayText), "ACTUATOR_CODESIGN_IDENTITY_MISMATCH", "codesign readback did not establish the exact local ad-hoc identifier.");
    const signedBuild = await readRegularFile(builtBeforeSigning.canonicalPath, { maxBytes: MATERIALIZATION_MAX_BINARY_BYTES, context: "signed actuator executable" });
    const executableSha256 = sha256Bytes(signedBuild.bytes);
    const lipoArgs = ["-archs", signedBuild.canonicalPath];
    const lipo = await runMaterializerCommand("/usr/bin/lipo", lipoArgs, { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
    const executableArchitectures = boundedLine(lipo.stdout, "actuator executable architectures", 256).split(/\s+/u);
    invariant(executableArchitectures.length > 0 && new Set(executableArchitectures).size === executableArchitectures.length && executableArchitectures.every((value) => /^[A-Za-z0-9_.-]{1,64}$/u.test(value)) && executableArchitectures.includes(architecture), "ACTUATOR_BINARY_ARCHITECTURE_MISMATCH", "Built actuator architecture readback does not include the current host architecture.", { architecture, executableArchitectures });

    const artifactPath = resolve(buildRoot, "artifacts", executableSha256, ACTUATOR_PRODUCT);
    await ensureDirectoryTreeNoSymlinks(dirname(artifactPath), 0o700);
    revalidateActuatorAdmission();
    const artifact = await writeExecutableExactOrVerify(artifactPath, signedBuild.bytes);
    invariant(artifact.sha256 === executableSha256, "ACTUATOR_BUILD_ARTIFACT_DIGEST_MISMATCH", "Durable actuator artifact does not match the signed build digest.");
    const sealedAt = revalidateActuatorAdmission();
    const buildArtifactRecord = {
      schemaVersion: "1.0",
      documentClass: "SECTOR10_ACTUATOR_BUILD_ARTIFACT",
      terminal: "ACTUATOR_BUILD_ARTIFACT_SEALED_BEFORE_INSTALL",
      buildInputSha256,
      actuatorSourceSha256: sourceIdentity.actuatorSourceSha256,
      artifactPath,
      executableSha256,
      executableSize: artifact.size,
      executableArchitectures,
      swiftBuild: build.receipt,
      swiftShowBinPath: showBinPath.receipt,
      codesign: codesign.receipt,
      codesignVerify: codesignVerify.receipt,
      codesignDisplaySha256: sha256Bytes(Buffer.concat([codesignDisplay.stdout, codesignDisplay.stderr])),
      lipo: lipo.receipt,
      sealedAtUtc: sealedAt.toISOString(),
      externalEffectsAuthorized: false
    };
    /* This durable seal is the crash boundary: fixed install paths follow it. */
    revalidateActuatorAdmission();
    await writeExactOrVerify(buildArtifactRecordPath, `${canonicalize(buildArtifactRecord)}\n`, 0o600);
    sealedBuild = await loadActuatorBuildArtifact(buildArtifactRecordPath, {
      buildInputSha256,
      actuatorSourceSha256: sourceIdentity.actuatorSourceSha256,
      expectedArchitecture: architecture
    });
  }
  invariant(sealedBuild !== null, "ACTUATOR_BUILD_ARTIFACT_MISSING", "A sealed build artifact is required before any fixed actuator install path is written.");
  const sealedArtifactLipo = await runMaterializerCommand("/usr/bin/lipo", ["-archs", sealedBuild.canonicalPath], { timeoutMs: admittedTimeout(30_000), temporaryDirectory });
  const sealedArtifactArchitectures = boundedLine(sealedArtifactLipo.stdout, "sealed actuator artifact architectures", 256).split(/\s+/u);
  invariant(canonicalize(sealedArtifactArchitectures) === canonicalize(sealedBuild.record.executableArchitectures) && sealedArtifactArchitectures.includes(architecture), "ACTUATOR_BINARY_ARCHITECTURE_MISMATCH", "Fresh lipo readback of the sealed artifact does not match its record and current host architecture.");
  const executableSha256 = sealedBuild.record.executableSha256;
  const executableArchitectures = sealedBuild.record.executableArchitectures;

  const versionedExecutablePath = resolve(actuatorStateRoot, "versions", buildInputSha256, ACTUATOR_PRODUCT);
  const stableExecutablePath = resolve(actuatorStateRoot, "bin", ACTUATOR_PRODUCT);
  const { versionedExecutable, stableExecutable } = await installSealedActuatorArtifact({ sealedBuild, versionedExecutablePath, stableExecutablePath, revalidateAdmission: revalidateActuatorAdmission });
  const installedVersionVerify = await runMaterializerCommand("/usr/bin/codesign", ["--verify", "--strict", "--verbose=2", versionedExecutablePath], { timeoutMs: admittedTimeout(60_000), temporaryDirectory });
  const installedStableVerify = await runMaterializerCommand("/usr/bin/codesign", ["--verify", "--strict", "--verbose=2", stableExecutablePath], { timeoutMs: admittedTimeout(60_000), temporaryDirectory });

  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTUATOR_MATERIALIZATION_RECEIPT",
    terminal: "SECTOR10_ACTUATOR_MATERIALIZED_NOT_ACTIVATED",
    protocol: config.protocol,
    packageManifestSha256: manifestSha256,
    packageVerificationSha256: sha256Json(verification),
    configCanonicalSha256: sha256Json(config),
    actuatorSourceSha256: sourceIdentity.actuatorSourceSha256,
    actuatorSourceFileCount: sourceIdentity.actuatorSourceFileCount,
    actuatorSourceTotalBytes: sourceIdentity.actuatorSourceTotalBytes,
    buildInputSha256,
    architecture,
    nodeArchitecture: process.arch,
    xcrunPath: "/usr/bin/xcrun",
    xcrunVersionSha256: sha256Bytes(xcrunVersion.stdout),
    swiftCompilerPath,
    swiftVersionSha256: sha256Bytes(swiftVersion.stdout),
    xcodeVersionSha256: sha256Bytes(xcodeVersion.stdout),
    macosSdkVersionSha256: sha256Bytes(sdkVersion.stdout),
    buildArtifactRecordPath,
    buildArtifactRecordSha256: sealedBuild.recordSha256,
    buildArtifactPath: sealedBuild.canonicalPath,
    swiftBuildCommandSha256: sealedBuild.record.swiftBuild.commandSha256,
    swiftBuildExitCode: sealedBuild.record.swiftBuild.exitCode,
    swiftBuildStdoutSha256: sealedBuild.record.swiftBuild.stdoutSha256,
    swiftBuildStderrSha256: sealedBuild.record.swiftBuild.stderrSha256,
    swiftShowBinPathCommandSha256: sealedBuild.record.swiftShowBinPath.commandSha256,
    swiftShowBinPathStdoutSha256: sealedBuild.record.swiftShowBinPath.stdoutSha256,
    swiftShowBinPathStderrSha256: sealedBuild.record.swiftShowBinPath.stderrSha256,
    codesignPath: "/usr/bin/codesign",
    lipoPath: "/usr/bin/lipo",
    codeSignatureIdentifier: ACTUATOR_CODESIGN_IDENTIFIER,
    codeSignatureClass: "AD_HOC_LOCAL",
    codesignCommandSha256: sealedBuild.record.codesign.commandSha256,
    codesignStdoutSha256: sealedBuild.record.codesign.stdoutSha256,
    codesignStderrSha256: sealedBuild.record.codesign.stderrSha256,
    codesignVerifyCommandSha256: sealedBuild.record.codesignVerify.commandSha256,
    codesignVerifyStdoutSha256: sealedBuild.record.codesignVerify.stdoutSha256,
    codesignVerifyStderrSha256: sealedBuild.record.codesignVerify.stderrSha256,
    codesignDisplaySha256: sealedBuild.record.codesignDisplaySha256,
    lipoCommandSha256: sealedBuild.record.lipo.commandSha256,
    lipoStdoutSha256: sealedBuild.record.lipo.stdoutSha256,
    lipoStderrSha256: sealedBuild.record.lipo.stderrSha256,
    executableArchitectures,
    installedCodesignVerificationSha256: sha256Json([installedVersionVerify.receipt, installedStableVerify.receipt]),
    versionedExecutablePath,
    versionedExecutableRealPath: versionedExecutable.realPath,
    versionedExecutableDisposition: versionedExecutable.disposition,
    stableExecutablePath,
    stableExecutableRealPath: stableExecutable.realPath,
    stableExecutableDisposition: stableExecutable.disposition,
    executableSha256,
    executableMode: stableExecutable.mode,
    executableUid: stableExecutable.uid,
    executableSize: stableExecutable.size,
    aenMaterializationAdmissionSha256: sha256Json(admission),
    aenAdmissionAssurance: "CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED",
    aenAdmissionCryptographicallyVerifiedByThisPackage: false,
    actuatorExecutionAuthorized: false,
    tccAuthorizationEstablished: false,
    liveEventsExecuted: false,
    externalEffectsAuthorized: false,
    materializedAtUtc: null
  };
  const materializedAt = revalidateActuatorAdmission();
  receipt.materializedAtUtc = materializedAt.toISOString();
  const receiptPath = resolve(receiptsRoot, `actuator-materialization.${sha256Json(receipt)}.json`);
  await writeExactOrVerify(receiptPath, `${canonicalize(receipt)}\n`, 0o600);
  return { ...receipt, receiptPath };
}

function launchAgentPlist({ nodePath, cliPath, configPath, stdoutPath, stderrPath, activeDerivationPaths = null }) {
  const values = [nodePath, cliPath, "serve", "--config", configPath];
  if (activeDerivationPaths) values.push(
    "--candidate-config", activeDerivationPaths.candidateConfigPath,
    "--authorization", activeDerivationPaths.authorizationPath,
    "--owner-public-key", activeDerivationPaths.ownerPublicKeyPath,
    "--admission", activeDerivationPaths.admissionPath,
    "--materialization-proof", activeDerivationPaths.materializationProofPath,
    "--start-admission-proof", activeDerivationPaths.startAdmissionProofPath,
    "--start-permit", activeDerivationPaths.startPermitPath,
    "--cutover-proof", activeDerivationPaths.cutoverProofPath
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n<key>Label</key><string>${LABEL}</string>\n<key>ProgramArguments</key><array>${values.map((value) => `<string>${xml(value)}</string>`).join("")}</array>\n<key>RunAtLoad</key><false/>\n<key>KeepAlive</key><true/>\n<key>ProcessType</key><string>Background</string>\n<key>ThrottleInterval</key><integer>5</integer>\n<key>StandardOutPath</key><string>${xml(stdoutPath)}</string>\n<key>StandardErrorPath</key><string>${xml(stderrPath)}</string>\n</dict></plist>\n`;
}

export async function materializeShadow({
  packageRoot,
  config,
  admissionPath,
  nodePath = process.execPath,
  clock = () => new Date(),
  monotonicClock = () => Number(process.hrtime.bigint() / 1_000_000n)
}) {
  const effectiveNow = makeEffectiveClock(clock, monotonicClock, "INSTALL_CLOCK_INVALID", "Shadow runtime materialization");
  invariant(config.runtimeMode === "CANDIDATE" && config.allowActivation === false, "INSTALL_SOURCE_NOT_CANDIDATE", "Shadow install source must be sealed candidate config.");
  const sourceManifestPath = resolve(packageRoot, "MANIFEST.sha256");
  const manifestBytes = (await readRegularFile(sourceManifestPath, { maxBytes: 2_000_000, context: "shadow source manifest" })).bytes;
  await verifyPackage(packageRoot);
  const sourceManifestReadback = (await readRegularFile(sourceManifestPath, { maxBytes: 2_000_000, context: "shadow source manifest readback" })).bytes;
  invariant(sourceManifestReadback.equals(manifestBytes), "INSTALL_SOURCE_MANIFEST_RACE", "Source MANIFEST.sha256 changed while package verification was in progress; no runtime bytes were materialized.");
  const manifestSha256 = sha256Bytes(manifestBytes);
  const admission = parseJsonStrict(await readFile(admissionPath, "utf8"), "install admission");
  const revalidateAdmission = () => {
    const current = effectiveNow();
    validateInstallAdmission(admission, config, manifestSha256, current);
    return current;
  };
  revalidateAdmission();
  const runtimeRoot = resolve(config.worktreeAbsPath, ".agng/state/sector10");
  const versionRoot = resolve(runtimeRoot, "versions", manifestSha256);
  const configRoot = resolve(runtimeRoot, "config");
  const receiptsRoot = resolve(runtimeRoot, "receipts");
  const logsRoot = resolve(runtimeRoot, "logs");
  for (const directory of [runtimeRoot, resolve(runtimeRoot, "versions"), configRoot, receiptsRoot, logsRoot, config.journalDirectory, dirname(config.socketPath)]) {
    revalidateAdmission();
    await ensurePrivateDirectoryRoot(directory);
  }
  let verification;
  try {
    const versionMetadata = await lstat(versionRoot);
    invariant(versionMetadata.isDirectory() && !versionMetadata.isSymbolicLink(), "INSTALL_VERSION_PATH_INVALID", "Existing version target must be one real directory.", { versionRoot });
    await assertNoSymlinkComponents(versionRoot);
    verification = await verifyPackageBoundToManifest(versionRoot, manifestBytes);
  }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    const staging = `${versionRoot}.staging.${process.pid}`;
    revalidateAdmission();
    await cp(packageRoot, staging, { recursive: true, errorOnExist: true, force: false, dereference: false });
    await verifyPackageBoundToManifest(staging, manifestBytes);
    revalidateAdmission();
    await import("node:fs/promises").then(({ rename }) => rename(staging, versionRoot));
    verification = await verifyPackageBoundToManifest(versionRoot, manifestBytes);
  }
  const runtimeConfig = { ...config, epochId: admission.epochId };
  validateConfigObject(runtimeConfig);
  const configBytes = Buffer.from(`${canonicalize(runtimeConfig)}\n`, "utf8");
  const configSha256 = sha256Bytes(configBytes);
  const shadowConfigPath = resolve(configRoot, `shadow.${configSha256}.json`);
  revalidateAdmission();
  await writeExactOrVerify(shadowConfigPath, configBytes, 0o600);
  const plistPath = "/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist";
  revalidateAdmission();
  await ensureDirectoryTreeNoSymlinks(dirname(plistPath), 0o700);
  const plist = launchAgentPlist({
    nodePath,
    cliPath: resolve(versionRoot, "src/cli.mjs"),
    configPath: shadowConfigPath,
    stdoutPath: resolve(logsRoot, "custodyd.stdout.log"),
    stderrPath: resolve(logsRoot, "custodyd.stderr.log")
  });
  revalidateAdmission();
  await writeExactOrVerify(plistPath, plist, 0o600);
  const installedAt = revalidateAdmission();
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_SHADOW_INSTALL_RECEIPT",
    terminal: "SECTOR10_SHADOW_MATERIALIZED_NOT_STARTED",
    packageManifestSha256: manifestSha256,
    packageVerificationSha256: sha256Json(verification),
    runtimeVersionPath: versionRoot,
    runtimeConfigPath: shadowConfigPath,
    runtimeConfigSha256: configSha256,
    socketPath: config.socketPath,
    journalDirectory: config.journalDirectory,
    launchAgentLabel: LABEL,
    launchAgentPlistPath: plistPath,
    launchAgentPlistSha256: sha256Bytes(Buffer.from(plist)),
    nodePath,
    nodeVersion: process.version,
    aenAdmissionSha256: sha256Json(admission),
    aenAdmissionAssurance: "CLAIMED_AEN_CONTEXT_OWNER_PROMPT_BOUND_NOT_CRYPTOGRAPHICALLY_VERIFIED",
    aenAdmissionCryptographicallyVerifiedByThisPackage: false,
    executableLeasesIssued: false,
    externalEffectsAuthorized: false,
    installedAtUtc: installedAt.toISOString()
  };
  const receiptPath = resolve(receiptsRoot, `shadow-install.${sha256Json(receipt)}.json`);
  // No await or external work occurs between the effective-clock admission
  // check used for installedAtUtc and this first receipt write.
  await writeExactOrVerify(receiptPath, `${canonicalize(receipt)}\n`, 0o600);
  return { ...receipt, receiptPath };
}

async function launchctl(args) {
  const result = await execFile("/bin/launchctl", args, { timeout: 15_000, maxBuffer: 1_048_576, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
  return { stdout: result.stdout, stderr: result.stderr, stdoutSha256: sha256Bytes(Buffer.from(result.stdout)), stderrSha256: sha256Bytes(Buffer.from(result.stderr)) };
}

async function launchctlCapture(args) {
  try { return { exitCode: 0, ...(await launchctl(args)) }; }
  catch (error) {
    const stdout = String(error.stdout ?? "");
    const stderr = String(error.stderr ?? "");
    return {
      exitCode: Number.isSafeInteger(error.code) ? error.code : 1,
      stdout,
      stderr,
      stdoutSha256: sha256Bytes(Buffer.from(stdout)),
      stderrSha256: sha256Bytes(Buffer.from(stderr))
    };
  }
}

function redactLaunchctl(result) {
  return { exitCode: result.exitCode ?? 0, stdoutSha256: result.stdoutSha256, stderrSha256: result.stderrSha256 };
}

export async function startShadow({
  config,
  configPath,
  admissionPath,
  clock = () => new Date(),
  monotonicClock = () => Number(process.hrtime.bigint() / 1_000_000n)
}) {
  const effectiveNow = makeEffectiveClock(clock, monotonicClock, "INSTALL_CLOCK_INVALID", "Shadow runtime start");
  const manifestSha256 = sha256Bytes(await readFile(resolve(dirname(dirname(fileURLToPath(import.meta.url))), "MANIFEST.sha256")));
  const admission = parseJsonStrict(await readFile(admissionPath, "utf8"), "install admission");
  const revalidateAdmission = () => {
    const current = effectiveNow();
    validateInstallAdmission(admission, config, manifestSha256, current);
    return current;
  };
  revalidateAdmission();
  invariant(admission.authorizedOperations.includes("START_SHADOW_RUNTIME"), "START_OPERATION_NOT_AUTHORIZED", "Admission does not authorize starting shadow service.");
  invariant(process.platform === "darwin", "MACOS_REQUIRED", "launchd activation requires macOS.");
  const domain = `gui/${process.getuid()}`;
  const plist = "/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist";
  // A nonzero bootstrap is acceptable only if the exact loaded-service
  // readback below succeeds. Persist bounded diagnostics, never raw output.
  revalidateAdmission();
  const bootstrap = await launchctlCapture(["bootstrap", domain, plist]);
  const readback = await launchctl(["print", `${domain}/${LABEL}`]);
  invariant(readback.stdout.includes(resolve(configPath)), "SHADOW_LAUNCHD_CONFIG_MISMATCH", "Loaded launchd service does not point at the exact admitted shadow configuration.");
  let brokerStatus;
  try { brokerStatus = await waitForBroker(config, "CANDIDATE", false); }
  catch (error) { invariant(false, "SHADOW_BROKER_HEALTH_READBACK_FAILED", "launchd loaded the shadow job but the exact candidate broker health/configuration readback did not close; preserve state and inspect before retry.", { cause: error.message }); }
  const startedAt = revalidateAdmission();
  return {
    terminal: "SECTOR10_SHADOW_LAUNCHD_AND_BROKER_HEALTH_READBACK",
    label: LABEL,
    domain,
    bootstrap: redactLaunchctl(bootstrap),
    readback: redactLaunchctl(readback),
    brokerStatusSha256: sha256Json(brokerStatus),
    executableLeasesIssued: false,
    externalEffectsAuthorized: false,
    startedAtUtc: startedAt.toISOString()
  };
}

function activeReceiptRoot(config) { return resolve(config.worktreeAbsPath, ".agng/state/sector10/receipts"); }

export function validateActiveMaterializationReceipt(receipt) {
  const exactKeys = [
    "schemaVersion", "documentClass", "terminal", "packageManifestSha256", "packageVerificationSha256", "activeConfigPath", "activeConfigSha256", "activeConfigCanonicalSha256",
    "candidateConfigSha256", "candidateConfigPath", "ownerPublicKeySha256", "ownerPublicKeyPath", "authorizationRecordSha256", "authorizationPath", "admissionPath",
    "materializationProofPath", "startAdmissionProofPath", "startPermitPath", "cutoverProofPath", "launchAgentLabel", "launchAgentPlistPath", "stagedLaunchAgentPlistPath", "launchAgentPlistSha256", "runtimeVersionPath",
    "nodePath", "nodeVersion", "aenCutoverAdmissionSha256", "executableLeasesIssued", "externalEffectsAuthorized", "materializedAtUtc"
  ];
  assertExactKeys(receipt, exactKeys, "active materialization receipt");
  invariant(Object.keys(receipt).length === exactKeys.length, "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt is missing required closed fields.");
  invariant(receipt.schemaVersion === "1.0" && receipt.documentClass === "SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT" && receipt.terminal === "SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED", "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt identity is invalid.");
  for (const key of ["packageManifestSha256", "packageVerificationSha256", "activeConfigSha256", "activeConfigCanonicalSha256", "candidateConfigSha256", "ownerPublicKeySha256", "authorizationRecordSha256", "launchAgentPlistSha256", "aenCutoverAdmissionSha256"]) invariant(isSha256(receipt[key]), "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt contains an invalid digest.", { key });
  for (const key of ["activeConfigPath", "candidateConfigPath", "ownerPublicKeyPath", "authorizationPath", "admissionPath", "materializationProofPath", "startAdmissionProofPath", "startPermitPath", "cutoverProofPath", "launchAgentPlistPath", "stagedLaunchAgentPlistPath", "runtimeVersionPath", "nodePath"]) invariant(typeof receipt[key] === "string" && resolve(receipt[key]) === receipt[key], "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt contains a noncanonical path.", { key });
  invariant(receipt.launchAgentLabel === LABEL && typeof receipt.nodeVersion === "string" && receipt.nodeVersion.length > 0 && Number.isFinite(Date.parse(receipt.materializedAtUtc)), "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt runtime identity or time is invalid.");
  invariant(receipt.executableLeasesIssued === false && receipt.externalEffectsAuthorized === false, "ACTIVE_MATERIALIZATION_RECEIPT_EFFECT_FAIL_OPEN", "Materialization receipt cannot assert leases or external effects.");
  return receipt;
}

function validateRedactedLaunchctl(value, context) {
  assertExactKeys(value, ["exitCode", "stdoutSha256", "stderrSha256"], context);
  invariant(Object.keys(value).length === 3 && Number.isSafeInteger(value.exitCode) && isSha256(value.stdoutSha256) && isSha256(value.stderrSha256), "ACTIVE_CUTOVER_RECEIPT_INVALID", `${context} is not one exact redacted launchctl readback.`);
}

export function validateActiveCutoverReceipt(receipt) {
  const exactKeys = [
    "schemaVersion", "documentClass", "terminal", "packageManifestSha256", "activeConfigSha256", "authorizationRecordSha256", "materializationReceiptSha256", "aenCutoverAdmissionSha256", "aenStartAdmissionSha256",
    "launchAgentLabel", "launchAgentPlistPath", "predecessorBrokerStatusSha256", "predecessorServiceReadback", "bootout", "canonicalPlistReplacementSha256", "bootstrap", "kickstart", "serviceReadback",
    "brokerStatusSha256", "runtimeMode", "allowActivation", "externalEffectsAuthorized", "startedAtUtc"
  ];
  assertExactKeys(receipt, exactKeys, "active cutover receipt");
  invariant(Object.keys(receipt).length === exactKeys.length && receipt.schemaVersion === "1.0" && receipt.documentClass === "SECTOR10_ACTIVE_CUTOVER_RECEIPT" && receipt.terminal === "SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY", "ACTIVE_CUTOVER_RECEIPT_INVALID", "Active cutover receipt identity or closed shape is invalid.");
  for (const key of ["packageManifestSha256", "activeConfigSha256", "authorizationRecordSha256", "materializationReceiptSha256", "aenCutoverAdmissionSha256", "aenStartAdmissionSha256", "predecessorBrokerStatusSha256", "canonicalPlistReplacementSha256", "brokerStatusSha256"]) invariant(isSha256(receipt[key]), "ACTIVE_CUTOVER_RECEIPT_INVALID", "Active cutover receipt contains an invalid digest.", { key });
  for (const key of ["predecessorServiceReadback", "bootout", "bootstrap", "kickstart", "serviceReadback"]) validateRedactedLaunchctl(receipt[key], `active cutover receipt ${key}`);
  invariant(receipt.launchAgentLabel === LABEL && typeof receipt.launchAgentPlistPath === "string" && resolve(receipt.launchAgentPlistPath) === receipt.launchAgentPlistPath && receipt.runtimeMode === "ACTIVE" && receipt.allowActivation === true && receipt.externalEffectsAuthorized === false && Number.isFinite(Date.parse(receipt.startedAtUtc)), "ACTIVE_CUTOVER_RECEIPT_INVALID", "Active cutover receipt runtime identity, path, posture, or timestamp is invalid.");
  return receipt;
}

function validateActiveProofPointer(pointer, documentClass, activeConfigSha256, context) {
  assertExactKeys(pointer, ["schemaVersion", "documentClass", "activeConfigSha256", "receiptPath", "receiptSha256", "externalEffectsAuthorized"], context);
  invariant(Object.keys(pointer).length === 6 && pointer.schemaVersion === "1.0" && pointer.documentClass === documentClass && pointer.activeConfigSha256 === activeConfigSha256 && typeof pointer.receiptPath === "string" && resolve(pointer.receiptPath) === pointer.receiptPath && isSha256(pointer.receiptSha256) && pointer.externalEffectsAuthorized === false, "ACTIVE_RUNTIME_PROOF_POINTER_INVALID", `${context} identity or bindings are invalid.`);
  return pointer;
}

async function loadActiveInputs({ packageRoot, config, configPath, candidateConfigPath, ownerPublicKeyPath, authorizationPath, admissionPath, now = new Date(), requireCurrentMaterializationAdmission = true }) {
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "Expected an Owner-signed ACTIVE successor.");
  const verification = await verifyPackage(packageRoot);
  const manifestBytes = await readFile(resolve(packageRoot, "MANIFEST.sha256"));
  const manifestSha256 = sha256Bytes(manifestBytes);
  const configBytes = await readFile(configPath);
  invariant(configBytes.equals(Buffer.from(`${canonicalize(config)}\n`, "utf8")), "ACTIVE_CONFIG_NONCANONICAL", "Active configuration bytes must be canonical JSON with one trailing newline.");
  const activeConfigSha256 = sha256Bytes(configBytes);
  const candidateFile = await readRegularFile(candidateConfigPath, { context: "verified runtime shadow configuration" });
  const candidateBytes = candidateFile.bytes;
  const candidate = parseJsonStrict(candidateBytes.toString("utf8"), "verified runtime shadow configuration");
  validateConfigObject(candidate);
  invariant(candidate.runtimeMode === "CANDIDATE" && candidate.allowActivation === false, "ACTIVE_CANDIDATE_SOURCE_INVALID", "ACTIVE configuration must be reproduced from the exact nonexecutable runtime shadow configuration.");
  const candidateConfigSha256 = sha256Bytes(candidateBytes);
  const expectedCandidatePath = resolve(config.worktreeAbsPath, ".agng/state/sector10/config", `shadow.${candidateConfigSha256}.json`);
  invariant(candidateFile.canonicalPath === expectedCandidatePath, "ACTIVE_CANDIDATE_PATH_MISMATCH", "Cutover candidate must be the exact content-addressed W1/W6 runtime shadow configuration.", { expectedCandidatePath, actual: candidateFile.canonicalPath });
  const authorizationFile = await readRegularFile(authorizationPath, { context: "active Owner authorization" });
  const authorization = parseJsonStrict(authorizationFile.bytes.toString("utf8"), "active Owner authorization");
  const authorizationRecordSha256 = sha256Json(authorization);
  const ownerKeyFile = await readRegularFile(ownerPublicKeyPath, { maxBytes: 16_384, context: "Owner activation public key" });
  const ownerPublicKeyPem = ownerKeyFile.bytes.toString("utf8");
  const compilationTime = requireCurrentMaterializationAdmission ? now : new Date(authorization.issuedAtUtc);
  invariant(Number.isFinite(compilationTime.getTime()), "ACTIVE_AUTHORIZATION_TIME_INVALID", "Owner authorization lacks a valid issuance time for deterministic lineage verification.");
  const reproduced = compileActiveConfiguration({ candidate, candidateConfigSha256, packageManifestSha256: manifestSha256, ownerPublicKeyPem, authorizationRecord: authorization, now: compilationTime });
  const reproducedBytes = Buffer.from(`${canonicalize(reproduced.activeConfiguration)}\n`, "utf8");
  invariant(configBytes.equals(reproducedBytes), "ACTIVE_CONFIG_DERIVATION_MISMATCH", "Supplied ACTIVE configuration is not the deterministic result of the sealed compiler, exact shadow candidate, package manifest, Owner key, and signed authorization.");
  invariant(config.activation?.recordSha256 === authorizationRecordSha256, "ACTIVE_AUTHORIZATION_RECORD_MISMATCH", "Active configuration does not bind the supplied Owner authorization record.");
  const admissionFile = await readRegularFile(admissionPath, { context: "active cutover admission" });
  const admission = parseJsonStrict(admissionFile.bytes.toString("utf8"), "active cutover admission");
  const materializationAdmissionValidationTime = requireCurrentMaterializationAdmission ? now : new Date(admission.issuedAtUtc);
  invariant(Number.isFinite(materializationAdmissionValidationTime.getTime()), "ACTIVE_ADMISSION_TIME_INVALID", "Materialization admission lacks a valid issuance time.");
  validateActiveCutoverAdmission(admission, config, { manifestSha256, activeConfigSha256, authorizationRecordSha256 }, materializationAdmissionValidationTime);
  return {
    verification, manifestSha256, configBytes, activeConfigSha256, candidate, candidateConfigPath: candidateFile.canonicalPath, candidateConfigSha256,
    authorization, authorizationBytes: authorizationFile.bytes, authorizationPath: authorizationFile.canonicalPath, authorizationRecordSha256,
    ownerPublicKeyBytes: ownerKeyFile.bytes, ownerPublicKeyPath: ownerKeyFile.canonicalPath, ownerPublicKeySha256: sha256Bytes(ownerKeyFile.bytes),
    admission, admissionBytes: admissionFile.bytes, admissionPath: admissionFile.canonicalPath
  };
}

export async function materializeActive({ packageRoot, config, configPath, candidateConfigPath, ownerPublicKeyPath, authorizationPath, admissionPath, nodePath = process.execPath, clock = () => new Date(), monotonicClock = () => Number(process.hrtime.bigint() / 1_000_000n) }) {
  const effectiveNow = makeEffectiveClock(clock, monotonicClock, "ACTIVE_CUTOVER_CLOCK_INVALID", "Active runtime materialization");
  const inputs = await loadActiveInputs({ packageRoot, config, configPath, candidateConfigPath, ownerPublicKeyPath, authorizationPath, admissionPath, now: effectiveNow() });
  const admissionBindings = { manifestSha256: inputs.manifestSha256, activeConfigSha256: inputs.activeConfigSha256, authorizationRecordSha256: inputs.authorizationRecordSha256 };
  const revalidateAdmission = () => {
    const current = effectiveNow();
    validateActiveCutoverAdmission(inputs.admission, config, admissionBindings, current);
    return current;
  };
  const runtimeRoot = resolve(config.worktreeAbsPath, ".agng/state/sector10");
  const versionRoot = resolve(runtimeRoot, "versions", inputs.manifestSha256);
  await assertNoSymlinkComponents(versionRoot);
  await verifyPackage(versionRoot);
  const configRoot = resolve(runtimeRoot, "config");
  const receiptsRoot = activeReceiptRoot(config);
  const logsRoot = resolve(runtimeRoot, "logs");
  const inputRoot = resolve(configRoot, "active-inputs", inputs.activeConfigSha256);
  for (const directory of [configRoot, inputRoot, receiptsRoot, logsRoot, config.journalDirectory, dirname(config.socketPath)]) {
    revalidateAdmission();
    await ensureDirectoryTreeNoSymlinks(directory, 0o700);
  }
  const activeConfigPath = resolve(configRoot, `active.${inputs.activeConfigSha256}.json`);
  revalidateAdmission();
  await writeExactOrVerify(activeConfigPath, inputs.configBytes, 0o600);
  const materializedAuthorizationPath = resolve(inputRoot, `authorization.${inputs.authorizationRecordSha256}.json`);
  const materializedOwnerPublicKeyPath = resolve(inputRoot, `owner-public-key.${inputs.ownerPublicKeySha256}.pem`);
  const admissionSha256 = sha256Json(inputs.admission);
  const materializedAdmissionPath = resolve(inputRoot, `cutover-admission.${admissionSha256}.json`);
  revalidateAdmission();
  await writeExactOrVerify(materializedAuthorizationPath, inputs.authorizationBytes, 0o600);
  revalidateAdmission();
  await writeExactOrVerify(materializedOwnerPublicKeyPath, inputs.ownerPublicKeyBytes, 0o600);
  revalidateAdmission();
  await writeExactOrVerify(materializedAdmissionPath, inputs.admissionBytes, 0o600);
  const materializationProofPath = resolve(receiptsRoot, `active-materialization-proof.${inputs.activeConfigSha256}.json`);
  const startAdmissionProofPath = resolve(receiptsRoot, `active-start-admission-proof.${inputs.activeConfigSha256}.json`);
  const startPermitPath = resolve(receiptsRoot, `active-start-permit.${inputs.activeConfigSha256}.json`);
  const cutoverProofPath = resolve(receiptsRoot, `active-cutover-proof.${inputs.activeConfigSha256}.json`);
  const canonicalPlistPath = "/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist";
  const plist = launchAgentPlist({
    nodePath,
    cliPath: resolve(versionRoot, "src/cli.mjs"),
    configPath: activeConfigPath,
    stdoutPath: resolve(logsRoot, "custodyd.active.stdout.log"),
    stderrPath: resolve(logsRoot, "custodyd.active.stderr.log"),
    activeDerivationPaths: {
      candidateConfigPath: inputs.candidateConfigPath,
      authorizationPath: materializedAuthorizationPath,
      ownerPublicKeyPath: materializedOwnerPublicKeyPath,
      admissionPath: materializedAdmissionPath,
      materializationProofPath,
      startAdmissionProofPath,
      startPermitPath,
      cutoverProofPath
    }
  });
  const stagedPlistPath = resolve(inputRoot, `active-launchagent.${sha256Bytes(Buffer.from(plist))}.plist`);
  revalidateAdmission();
  await assertNoSymlinkComponents(dirname(canonicalPlistPath));
  const launchAgentsDirectory = await lstat(dirname(canonicalPlistPath));
  invariant(launchAgentsDirectory.isDirectory() && launchAgentsDirectory.uid === process.getuid(), "ACTIVE_LAUNCHAGENT_PARENT_UNSAFE", "Active LaunchAgent parent must be a real current-UID directory; W7 never follows a symlink or rewrites ancestor permissions.", { path: dirname(canonicalPlistPath), uid: launchAgentsDirectory.uid });
  revalidateAdmission();
  await writeExactOrVerify(stagedPlistPath, plist, 0o600);
  const materializedAt = revalidateAdmission();
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT",
    terminal: "SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED",
    packageManifestSha256: inputs.manifestSha256,
    packageVerificationSha256: sha256Json(inputs.verification),
    activeConfigPath,
    activeConfigSha256: inputs.activeConfigSha256,
    activeConfigCanonicalSha256: sha256Json(config),
    candidateConfigSha256: inputs.candidateConfigSha256,
    candidateConfigPath: inputs.candidateConfigPath,
    ownerPublicKeySha256: inputs.ownerPublicKeySha256,
    ownerPublicKeyPath: materializedOwnerPublicKeyPath,
    authorizationRecordSha256: inputs.authorizationRecordSha256,
    authorizationPath: materializedAuthorizationPath,
    admissionPath: materializedAdmissionPath,
    materializationProofPath,
    startAdmissionProofPath,
    startPermitPath,
    cutoverProofPath,
    launchAgentLabel: LABEL,
    launchAgentPlistPath: canonicalPlistPath,
    stagedLaunchAgentPlistPath: stagedPlistPath,
    launchAgentPlistSha256: sha256Bytes(Buffer.from(plist)),
    runtimeVersionPath: versionRoot,
    nodePath,
    nodeVersion: process.version,
    aenCutoverAdmissionSha256: sha256Json(inputs.admission),
    executableLeasesIssued: false,
    externalEffectsAuthorized: false,
    materializedAtUtc: materializedAt.toISOString()
  };
  const receiptPath = resolve(receiptsRoot, `active-materialization.${sha256Json(receipt)}.json`);
  // No await or external work occurs between the effective-clock admission
  // check used for materializedAtUtc and this first receipt write.
  await writeExactOrVerify(receiptPath, `${canonicalize(receipt)}\n`, 0o600);
  const materializationPointer = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER",
    activeConfigSha256: inputs.activeConfigSha256,
    receiptPath,
    receiptSha256: sha256Json(receipt),
    externalEffectsAuthorized: false
  };
  revalidateAdmission();
  await writeExactOrVerify(materializationProofPath, `${canonicalize(materializationPointer)}\n`, 0o600);
  return { ...receipt, receiptPath };
}

async function serviceAbsent(domain, socketPath) {
  const readback = await launchctlCapture(["print", `${domain}/${LABEL}`]);
  let socketAbsent = false;
  try { await lstat(socketPath); }
  catch (error) { if (error.code === "ENOENT") socketAbsent = true; else throw error; }
  return { absent: readback.exitCode !== 0 && socketAbsent, readback: redactLaunchctl(readback), socketAbsent };
}

async function waitForServiceAbsent(domain, socketPath) {
  let result;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    result = await serviceAbsent(domain, socketPath);
    if (result.absent) return result;
    await delay(100);
  }
  return result;
}

async function waitForBroker(config, expectedRuntimeMode, expectedAllowActivation) {
  let lastError = null;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const status = await brokerRequest(config.socketPath, publicStatusRequest(), { timeoutMs: 1_000 });
      validateBrokerHealthStatus(status, config, expectedRuntimeMode, expectedAllowActivation);
      return status;
    } catch (error) { lastError = error; }
    await delay(100);
  }
  throw lastError ?? new Error("Active broker readback unavailable.");
}

export function validateBrokerHealthStatus(status, config, expectedRuntimeMode, expectedAllowActivation) {
  const expectedTerminal = expectedRuntimeMode === "ACTIVE" ? "SECTOR10_RUNTIME_ACTIVE" : "SECTOR10_SHADOW_CANDIDATE";
  invariant(status && typeof status === "object" && status.ok === true && status.terminal === expectedTerminal, "BROKER_HEALTH_NOT_GREEN", "Broker status is absent, poisoned, or does not carry the exact healthy runtime terminal.", { expectedTerminal, actualTerminal: status?.terminal, ok: status?.ok });
  invariant(status.runtimeMode === expectedRuntimeMode && status.allowActivation === expectedAllowActivation && status.configCanonicalSha256 === sha256Json(config), "BROKER_HEALTH_CONFIG_MISMATCH", "Broker health readback does not bind the expected mode, activation posture, and exact configuration digest.");
  invariant(status.journalHead && Number.isSafeInteger(status.journalHead.sequence) && status.journalHead.sequence > 0 && /^[0-9a-f]{64}$/u.test(status.journalHead.eventHash), "BROKER_HEALTH_JOURNAL_INVALID", "Broker health readback lacks a positive structurally valid durable journal head.");
  return status;
}

export async function executeIrreversibleActiveCutover({
  config,
  domain,
  activePlistPath,
  activeConfigPath,
  revalidateAdmission,
  replaceCanonicalPlist,
  commitStartPermit,
  launchctlCaptureFn = launchctlCapture,
  waitForServiceAbsentFn = waitForServiceAbsent,
  waitForBrokerFn = waitForBroker
}) {
  const phase = {
    bootoutAttempted: false,
    bootstrapAttempted: false,
    kickstartAttempted: false,
    bootout: null,
    drained: null,
    canonicalPlistReplacementSha256: null,
    startPermitSha256: null,
    bootstrap: null,
    kickstart: null,
    serviceReadback: null,
    brokerStatusSha256: null
  };
  try {
    revalidateAdmission();
    phase.bootoutAttempted = true;
    phase.bootout = redactLaunchctl(await launchctlCaptureFn(["bootout", `${domain}/${LABEL}`]));
    phase.drained = await waitForServiceAbsentFn(domain, config.socketPath);
    invariant(phase.drained?.absent === true, "ACTIVE_CUTOVER_SHADOW_DRAIN_UNKNOWN", "Shadow service/socket did not reach a proven stopped state; active successor was not started.", { bootout: phase.bootout, drained: phase.drained });
    revalidateAdmission();
    invariant(typeof replaceCanonicalPlist === "function", "ACTIVE_CANONICAL_PLIST_REPLACEMENT_REQUIRED", "Cutover must replace the one canonical login-discovered LaunchAgent only after proven shadow drain.");
    const replacement = await replaceCanonicalPlist(phase);
    invariant(replacement && isSha256(replacement.replacementReceiptSha256), "ACTIVE_CANONICAL_PLIST_REPLACEMENT_UNKNOWN", "Canonical LaunchAgent replacement was not independently read back and sealed.");
    phase.canonicalPlistReplacementSha256 = replacement.replacementReceiptSha256;
    revalidateAdmission();
    invariant(typeof commitStartPermit === "function", "ACTIVE_START_PERMIT_CALLBACK_REQUIRED", "Cutover must durably bind its post-drain start permit before bootstrap.");
    const committedPermit = await commitStartPermit(phase);
    invariant(committedPermit && isSha256(committedPermit.startPermitSha256), "ACTIVE_START_PERMIT_COMMIT_FAILED", "Post-drain start permit was not durably established.");
    phase.startPermitSha256 = committedPermit.startPermitSha256;
    revalidateAdmission();
    phase.bootstrapAttempted = true;
    phase.bootstrap = redactLaunchctl(await launchctlCaptureFn(["bootstrap", domain, activePlistPath]));
    revalidateAdmission();
    phase.kickstartAttempted = true;
    phase.kickstart = redactLaunchctl(await launchctlCaptureFn(["kickstart", "-k", `${domain}/${LABEL}`]));
    const serviceReadback = await launchctlCaptureFn(["print", `${domain}/${LABEL}`]);
    phase.serviceReadback = redactLaunchctl(serviceReadback);
    invariant(serviceReadback.exitCode === 0 && String(serviceReadback.stdout ?? "").includes(activeConfigPath), "ACTIVE_CUTOVER_LAUNCHD_READBACK_FAILED", "launchd did not prove the exact active configuration is loaded.", { serviceReadback: phase.serviceReadback });
    const brokerStatus = await waitForBrokerFn(config, "ACTIVE", true);
    phase.brokerStatusSha256 = sha256Json(brokerStatus);
    const startedAt = revalidateAdmission();
    return { phase, brokerStatus, startedAt };
  } catch (error) {
    error.cutoverPhaseState = phase;
    throw error;
  }
}

export async function recordActiveCutoverRecovery({ config, inputs, materialization, startAdmissionSha256 = null, phase, error, clock = () => new Date() }) {
  const observed = clock();
  invariant(observed instanceof Date && Number.isFinite(observed.getTime()), "ACTIVE_CUTOVER_RECOVERY_CLOCK_INVALID", "Cutover recovery receipt requires a valid observed wall clock.");
  const receiptsRoot = activeReceiptRoot(config);
  await assertNoSymlinkComponents(receiptsRoot);
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_CUTOVER_RECOVERY_RECEIPT",
    terminal: "ACTIVE_CUTOVER_OUTCOME_UNKNOWN_RECONCILIATION_REQUIRED",
    packageManifestSha256: inputs.manifestSha256,
    activeConfigSha256: inputs.activeConfigSha256,
    authorizationRecordSha256: inputs.authorizationRecordSha256,
    materializationReceiptSha256: sha256Json(materialization),
    aenCutoverAdmissionSha256: sha256Json(inputs.admission),
    aenStartAdmissionSha256: isSha256(startAdmissionSha256) ? startAdmissionSha256 : null,
    failureCode: typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,127}$/u.test(error.code) ? error.code : "INTERNAL_CUTOVER_FAILURE",
    failureMessageSha256: sha256Bytes(Buffer.from(String(error?.message ?? "unknown cutover failure"), "utf8")),
    bootoutAttempted: phase.bootoutAttempted === true,
    bootstrapAttempted: phase.bootstrapAttempted === true,
    kickstartAttempted: phase.kickstartAttempted === true,
    bootout: phase.bootout ?? null,
    drained: phase.drained ?? null,
    canonicalPlistReplacementSha256: phase.canonicalPlistReplacementSha256 ?? null,
    startPermitSha256: phase.startPermitSha256 ?? null,
    bootstrap: phase.bootstrap ?? null,
    kickstart: phase.kickstart ?? null,
    serviceReadback: phase.serviceReadback ?? null,
    brokerStatusSha256: phase.brokerStatusSha256 ?? null,
    activeProcessMayHaveStarted: phase.bootstrapAttempted === true,
    outcomeEstablished: false,
    blindRetryAuthorized: false,
    ownerAenReconciliationRequired: true,
    externalEffectsAuthorized: false,
    recordedAtUtc: observed.toISOString()
  };
  const receiptSha256 = sha256Json(receipt);
  const receiptPath = resolve(receiptsRoot, `active-cutover-recovery.${receiptSha256}.json`);
  await writeExactOrVerify(receiptPath, `${canonicalize(receipt)}\n`, 0o600);
  return { ...receipt, receiptSha256, receiptPath };
}

export async function recordActiveCutoverLockCleanup({ config, inputs, receipt, receiptPath, lockPath, error, clock = () => new Date() }) {
  const observed = clock();
  invariant(observed instanceof Date && Number.isFinite(observed.getTime()), "ACTIVE_CUTOVER_LOCK_CLEANUP_CLOCK_INVALID", "Lock-cleanup receipt requires a valid wall clock.");
  const cleanup = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_CUTOVER_LOCK_CLEANUP_RECEIPT",
    terminal: "ACTIVE_RUNTIME_ESTABLISHED_LOCK_CLEANUP_RECONCILIATION_REQUIRED",
    activeConfigSha256: inputs.activeConfigSha256, authorizationRecordSha256: inputs.authorizationRecordSha256,
    successfulCutoverReceiptPath: receiptPath, successfulCutoverReceiptSha256: sha256Json(receipt), lockPath,
    failureCode: typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{1,127}$/u.test(error.code) ? error.code : "ACTIVE_CUTOVER_LOCK_RELEASE_FAILED",
    failureMessageSha256: sha256Bytes(Buffer.from(String(error?.message ?? "unknown lock cleanup failure"), "utf8")),
    activeOutcomeEstablished: true, lockCleanupEstablished: false, ownerAenReconciliationRequired: true, externalEffectsAuthorized: false,
    recordedAtUtc: observed.toISOString()
  };
  const cleanupSha256 = sha256Json(cleanup);
  const cleanupPath = resolve(activeReceiptRoot(config), `active-cutover-lock-cleanup.${cleanupSha256}.json`);
  await writeExactOrVerify(cleanupPath, `${canonicalize(cleanup)}\n`, 0o600);
  return { ...cleanup, cleanupSha256, cleanupPath };
}

export function validateActiveCutoverPredecessor(status, candidate, activeConfig) {
  invariant(status && typeof status === "object" && status.ok === true, "ACTIVE_CUTOVER_PREDECESSOR_STATUS_INVALID", "Cutover requires an exact healthy predecessor broker status.");
  const activeDigest = sha256Json(activeConfig);
  if (status.runtimeMode === "ACTIVE") {
    invariant(status.configCanonicalSha256 !== activeDigest, "ACTIVE_RUNTIME_ALREADY_CURRENT", "The exact active successor is already running; idempotent retry must not boot it out or advance fences. Use the current broker readback as the terminal fact.", { brokerStatusSha256: sha256Json(status) });
    invariant(false, "ACTIVE_CUTOVER_PREDECESSOR_ACTIVE", "A different ACTIVE predecessor cannot be replaced by this shadow-to-active cutover; drain and reconcile it under a fresh successor work order.", { brokerStatusSha256: sha256Json(status) });
  }
  invariant(status.runtimeMode === "CANDIDATE" && status.allowActivation === false && status.configCanonicalSha256 === sha256Json(candidate), "ACTIVE_CUTOVER_PREDECESSOR_MISMATCH", "Cutover predecessor must be the exact verified runtime shadow configuration.");
  invariant(status.executableLeaseCapabilityEnabled === false && status.executableLeasesIssued === false && status.executableLeaseCount === 0, "ACTIVE_CUTOVER_PREDECESSOR_EXECUTABLE", "Shadow predecessor status unexpectedly reports executable lease capability or issuance.");
  invariant(Array.isArray(status.leases) && status.leases.length === 0 && Array.isArray(status.queue) && status.queue.length === 0, "ACTIVE_CUTOVER_PREDECESSOR_NOT_QUIESCENT", "Shadow predecessor must have no lease or queue state before cutover.");
  invariant(Array.isArray(status.resources) && status.resources.every(({ quarantine }) => quarantine === null), "ACTIVE_CUTOVER_PREDECESSOR_QUARANTINED", "Shadow predecessor has an unresolved quarantine and cannot be cut over.");
  return { terminal: "SECTOR10_EXACT_SHADOW_PREDECESSOR_QUIESCENT", brokerStatusSha256: sha256Json(status) };
}

export async function loadMaterializedActiveCutoverInputs({ packageRoot, config, configPath, materializationReceiptPath, now = new Date() }) {
  const materializationFile = await readRegularFile(materializationReceiptPath, { context: "active materialization receipt" });
  const materialization = parseJsonStrict(materializationFile.bytes.toString("utf8"), "active materialization receipt");
  invariant(materializationFile.bytes.equals(Buffer.from(`${canonicalize(materialization)}\n`, "utf8")), "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Active materialization receipt must be exact canonical JSON with one trailing newline.");
  validateActiveMaterializationReceipt(materialization);
  const expectedMaterializationReceiptPath = resolve(activeReceiptRoot(config), `active-materialization.${sha256Json(materialization)}.json`);
  invariant(materializationFile.canonicalPath === expectedMaterializationReceiptPath, "ACTIVE_MATERIALIZATION_RECEIPT_PATH_MISMATCH", "Cutover receipt must be the content-addressed private runtime receipt, not an external equivalent.");
  for (const key of ["candidateConfigPath", "ownerPublicKeyPath", "authorizationPath", "admissionPath"]) invariant(typeof materialization[key] === "string" && resolve(materialization[key]) === materialization[key], "ACTIVE_MATERIALIZATION_RECEIPT_INVALID", "Materialization receipt lacks a canonical state-owned runtime input path.", { key });
  const inputs = await loadActiveInputs({ packageRoot, config, configPath, candidateConfigPath: materialization.candidateConfigPath, ownerPublicKeyPath: materialization.ownerPublicKeyPath, authorizationPath: materialization.authorizationPath, admissionPath: materialization.admissionPath, now, requireCurrentMaterializationAdmission: false });
  return { inputs, materialization, materializationReceiptPath: materializationFile.canonicalPath };
}

export async function startActive({ packageRoot, config, configPath, materializationReceiptPath, startAdmissionPath, clock = () => new Date(), monotonicClock = () => Number(process.hrtime.bigint() / 1_000_000n) }) {
  invariant(process.platform === "darwin", "MACOS_REQUIRED", "launchd cutover requires macOS.");
  const effectiveNow = makeEffectiveClock(clock, monotonicClock, "ACTIVE_CUTOVER_CLOCK_INVALID", "Active runtime cutover");
  const loaded = await loadMaterializedActiveCutoverInputs({ packageRoot, config, configPath, materializationReceiptPath, now: effectiveNow() });
  const { inputs, materialization } = loaded;
  const expectedMaterializationProofPath = resolve(activeReceiptRoot(config), `active-materialization-proof.${inputs.activeConfigSha256}.json`);
  const expectedStartAdmissionProofPath = resolve(activeReceiptRoot(config), `active-start-admission-proof.${inputs.activeConfigSha256}.json`);
  const expectedStartPermitPath = resolve(activeReceiptRoot(config), `active-start-permit.${inputs.activeConfigSha256}.json`);
  const expectedCutoverProofPath = resolve(activeReceiptRoot(config), `active-cutover-proof.${inputs.activeConfigSha256}.json`);
  invariant(materialization.packageManifestSha256 === inputs.manifestSha256 && materialization.activeConfigSha256 === inputs.activeConfigSha256 && materialization.candidateConfigSha256 === inputs.candidateConfigSha256 && materialization.candidateConfigPath === inputs.candidateConfigPath && materialization.ownerPublicKeySha256 === inputs.ownerPublicKeySha256 && materialization.ownerPublicKeyPath === inputs.ownerPublicKeyPath && materialization.authorizationRecordSha256 === inputs.authorizationRecordSha256 && materialization.authorizationPath === inputs.authorizationPath && materialization.admissionPath === inputs.admissionPath && materialization.materializationProofPath === expectedMaterializationProofPath && materialization.startAdmissionProofPath === expectedStartAdmissionProofPath && materialization.startPermitPath === expectedStartPermitPath && materialization.cutoverProofPath === expectedCutoverProofPath, "ACTIVE_MATERIALIZATION_BINDING_MISMATCH", "Materialization receipt does not bind the admitted active successor, materialized inputs, admission, and deterministic runtime-proof paths.");
  const materializationPointerFile = await readRegularFile(expectedMaterializationProofPath, { context: "active materialization proof pointer" });
  const materializationPointer = parseJsonStrict(materializationPointerFile.bytes.toString("utf8"), "active materialization proof pointer");
  invariant(materializationPointerFile.bytes.equals(Buffer.from(`${canonicalize(materializationPointer)}\n`, "utf8")), "ACTIVE_MATERIALIZATION_PROOF_INVALID", "Materialization proof pointer must be canonical JSON with one trailing newline.");
  validateActiveProofPointer(materializationPointer, "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER", inputs.activeConfigSha256, "active materialization proof pointer");
  invariant(materializationPointer.receiptPath === materializationReceiptPath && materializationPointer.receiptPath === resolve(activeReceiptRoot(config), `active-materialization.${materializationPointer.receiptSha256}.json`) && materializationPointer.receiptSha256 === sha256Json(materialization), "ACTIVE_MATERIALIZATION_PROOF_INVALID", "Materialization proof pointer does not bind the exact deterministic supplied receipt.");
  invariant(typeof startAdmissionPath === "string" && resolve(startAdmissionPath) === startAdmissionPath, "ACTIVE_START_ADMISSION_PATH_INVALID", "Fresh post-verification active-start admission path must be absolute and normalized.");
  const startAdmissionSourceFile = await readRegularFile(startAdmissionPath, { context: "fresh post-verification active start admission" });
  const startAdmission = parseJsonStrict(startAdmissionSourceFile.bytes.toString("utf8"), "fresh post-verification active start admission");
  invariant(startAdmissionSourceFile.bytes.equals(Buffer.from(`${canonicalize(startAdmission)}\n`, "utf8")), "ACTIVE_START_ADMISSION_NONCANONICAL", "Fresh active-start admission must be canonical JSON with one trailing newline.");
  const startAdmissionBindings = {
    manifestSha256: inputs.manifestSha256,
    activeConfigSha256: inputs.activeConfigSha256,
    authorizationRecordSha256: inputs.authorizationRecordSha256,
    materializationReceiptSha256: sha256Json(materialization),
    materializationProofSha256: sha256Json(materializationPointer)
  };
  const revalidateAdmission = () => {
    const current = effectiveNow();
    validateActiveStartAdmission(startAdmission, config, startAdmissionBindings, current);
    return current;
  };
  revalidateAdmission();
  const startAdmissionSha256 = sha256Json(startAdmission);
  const materializedStartAdmissionPath = resolve(dirname(inputs.admissionPath), `start-admission.${startAdmissionSha256}.json`);
  const expectedVersionRoot = resolve(config.worktreeAbsPath, ".agng/state/sector10/versions", inputs.manifestSha256);
  const expectedActiveConfigPath = resolve(config.worktreeAbsPath, ".agng/state/sector10/config", `active.${inputs.activeConfigSha256}.json`);
  const expectedPlistPath = "/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist";
  const expectedStagedPlistPath = resolve(dirname(inputs.admissionPath), `active-launchagent.${materialization.launchAgentPlistSha256}.plist`);
  invariant(materialization.runtimeVersionPath === expectedVersionRoot && materialization.activeConfigPath === expectedActiveConfigPath && materialization.launchAgentPlistPath === expectedPlistPath && materialization.stagedLaunchAgentPlistPath === expectedStagedPlistPath && materialization.nodePath === process.execPath, "ACTIVE_MATERIALIZATION_PATH_MISMATCH", "Materialization receipt contains a path or interpreter outside the deterministic cutover plan.");
  await verifyPackage(expectedVersionRoot);
  invariant((await readFile(materialization.activeConfigPath)).equals(inputs.configBytes), "ACTIVE_MATERIALIZED_CONFIG_MISMATCH", "Materialized active configuration bytes changed.");
  const expectedPlist = launchAgentPlist({
    nodePath: process.execPath,
    cliPath: resolve(expectedVersionRoot, "src/cli.mjs"),
    configPath: expectedActiveConfigPath,
    stdoutPath: resolve(config.worktreeAbsPath, ".agng/state/sector10/logs/custodyd.active.stdout.log"),
    stderrPath: resolve(config.worktreeAbsPath, ".agng/state/sector10/logs/custodyd.active.stderr.log"),
    activeDerivationPaths: {
      candidateConfigPath: inputs.candidateConfigPath,
      authorizationPath: inputs.authorizationPath,
      ownerPublicKeyPath: inputs.ownerPublicKeyPath,
      admissionPath: inputs.admissionPath,
      materializationProofPath: expectedMaterializationProofPath,
      startAdmissionProofPath: expectedStartAdmissionProofPath,
      startPermitPath: expectedStartPermitPath,
      cutoverProofPath: expectedCutoverProofPath
    }
  });
  invariant(sha256Bytes(Buffer.from(expectedPlist)) === materialization.launchAgentPlistSha256 && (await readFile(materialization.stagedLaunchAgentPlistPath)).equals(Buffer.from(expectedPlist)), "ACTIVE_PLIST_DIGEST_MISMATCH", "Staged active LaunchAgent bytes are not the deterministic package/config successor.");
  const expectedShadowPlist = launchAgentPlist({
    nodePath: process.execPath,
    cliPath: resolve(expectedVersionRoot, "src/cli.mjs"),
    configPath: inputs.candidateConfigPath,
    stdoutPath: resolve(config.worktreeAbsPath, ".agng/state/sector10/logs/custodyd.stdout.log"),
    stderrPath: resolve(config.worktreeAbsPath, ".agng/state/sector10/logs/custodyd.stderr.log")
  });
  const shadowPlistBackupPath = resolve(activeReceiptRoot(config), `shadow-launchagent-backup.${sha256Bytes(Buffer.from(expectedShadowPlist))}.plist`);
  const domain = `gui/${process.getuid()}`;
  const cutoverLock = await acquireActiveCutoverLock({ config, activeConfigSha256: inputs.activeConfigSha256, admissionSha256: startAdmissionSha256, materializationReceiptSha256: sha256Json(materialization), clock: effectiveNow });
  let predecessorStatus;
  let predecessor;
  let predecessorServiceReadback;
  try {
    try { predecessorStatus = await brokerRequest(config.socketPath, publicStatusRequest(), { timeoutMs: 1_000 }); }
    catch (error) { invariant(false, "ACTIVE_CUTOVER_PREDECESSOR_READBACK_UNAVAILABLE", "The exact shadow predecessor broker is not readable; do not boot out an unknown or absent process.", { cause: error.message }); }
    predecessor = validateActiveCutoverPredecessor(predecessorStatus, inputs.candidate, config);
    predecessorServiceReadback = await launchctlCapture(["print", `${domain}/${LABEL}`]);
    invariant(predecessorServiceReadback.exitCode === 0 && predecessorServiceReadback.stdout.includes(inputs.candidateConfigPath), "ACTIVE_CUTOVER_PREDECESSOR_LAUNCHD_MISMATCH", "launchd does not prove that the exact verified shadow predecessor is loaded; no bootout occurred.", { predecessorServiceReadback: redactLaunchctl(predecessorServiceReadback) });
  } catch (error) {
    await cutoverLock.release();
    throw error;
  }
  let cutover;
  try {
    cutover = await executeIrreversibleActiveCutover({
      config,
      domain,
      activePlistPath: materialization.launchAgentPlistPath,
      activeConfigPath: materialization.activeConfigPath,
      revalidateAdmission,
      replaceCanonicalPlist: async () => replaceCanonicalLaunchAgent({ canonicalPath: materialization.launchAgentPlistPath, stagedPath: materialization.stagedLaunchAgentPlistPath, expectedShadowBytes: expectedShadowPlist, backupPath: shadowPlistBackupPath }),
      commitStartPermit: async (phase) => {
        const issuedAt = revalidateAdmission();
        await writeExactOrVerify(materializedStartAdmissionPath, startAdmissionSourceFile.bytes, 0o600);
        const startAdmissionPointer = {
          schemaVersion: "1.0",
          documentClass: "SECTOR10_ACTIVE_START_ADMISSION_PROOF_POINTER",
          activeConfigSha256: inputs.activeConfigSha256,
          admissionPath: materializedStartAdmissionPath,
          admissionSha256: startAdmissionSha256,
          materializationReceiptSha256: sha256Json(materialization),
          externalEffectsAuthorized: false
        };
        revalidateAdmission();
        await writeExactOrVerify(expectedStartAdmissionProofPath, `${canonicalize(startAdmissionPointer)}\n`, 0o600);
        const startPermit = {
          schemaVersion: "1.0",
          documentClass: "SECTOR10_ACTIVE_START_PERMIT",
          terminal: "ACTIVE_START_PERMITTED_AFTER_EXACT_SHADOW_DRAIN",
          activeConfigSha256: inputs.activeConfigSha256,
          packageManifestSha256: inputs.manifestSha256,
          authorizationRecordSha256: inputs.authorizationRecordSha256,
          aenCutoverAdmissionSha256: sha256Json(inputs.admission),
          aenStartAdmissionSha256: startAdmissionSha256,
          startAdmissionProofSha256: sha256Json(startAdmissionPointer),
          materializationReceiptSha256: sha256Json(materialization),
          predecessorBrokerStatusSha256: predecessor.brokerStatusSha256,
          predecessorServiceReadbackSha256: sha256Json(redactLaunchctl(predecessorServiceReadback)),
          bootoutReadbackSha256: sha256Json(phase.bootout),
          drainReadbackSha256: sha256Json(phase.drained),
          canonicalPlistReplacementSha256: phase.canonicalPlistReplacementSha256,
          externalEffectsAuthorized: false,
          issuedAtUtc: issuedAt.toISOString()
        };
        // The caller revalidated immediately before entering this no-clobber
        // write; no await or unrelated operation intervenes before mutation.
        await writeExactOrVerify(expectedStartPermitPath, `${canonicalize(startPermit)}\n`, 0o600);
        return { startPermitSha256: sha256Json(startPermit), startPermitPath: expectedStartPermitPath };
      },
      waitForBrokerFn: async (...args) => {
        try { return await waitForBroker(...args); }
        catch (error) { invariant(false, "ACTIVE_CUTOVER_BROKER_READBACK_UNKNOWN", "Active process may have started but exact broker readback is unavailable; preserve state and reconcile without retry.", { cause: error.message }); }
      }
    });
  } catch (error) {
    const phase = error.cutoverPhaseState;
    if (phase?.bootoutAttempted) {
      let recovery;
      try { recovery = await recordActiveCutoverRecovery({ config, inputs, materialization, startAdmissionSha256, phase, error, clock }); }
      catch (publicationError) {
        invariant(false, "ACTIVE_CUTOVER_RECOVERY_PUBLICATION_FAILED_STATE_RETAINED", "Cutover crossed the irreversible boundary and durable recovery-receipt publication also failed; retain the cutover lock, stop retries, and perform fresh Owner/AEN storage and process-state reconciliation.", { recoveryPublicationEstablished: false, cutoverLockRetained: true, cutoverFailureCode: error.code ?? "INTERNAL_CUTOVER_FAILURE", publicationFailureSha256: sha256Bytes(Buffer.from(String(publicationError?.message ?? "recovery publication failed"), "utf8")) });
      }
      invariant(false, "ACTIVE_CUTOVER_RECONCILIATION_REQUIRED", "Cutover crossed the bootout boundary but did not establish the exact active terminal; preserve the recovery receipt and do not retry without fresh Owner/AEN reconciliation.", { recoveryReceiptPath: recovery.receiptPath, recoveryReceiptSha256: recovery.receiptSha256, failureCode: recovery.failureCode });
    }
    await cutoverLock.release();
    throw error;
  }
  const { phase, brokerStatus, startedAt } = cutover;
  const bootout = phase.bootout;
  const bootstrap = phase.bootstrap;
  const kickstart = phase.kickstart;
  const serviceReadback = phase.serviceReadback;
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_CUTOVER_RECEIPT",
    terminal: "SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY",
    packageManifestSha256: inputs.manifestSha256,
    activeConfigSha256: inputs.activeConfigSha256,
    authorizationRecordSha256: inputs.authorizationRecordSha256,
    materializationReceiptSha256: sha256Json(materialization),
    aenCutoverAdmissionSha256: sha256Json(inputs.admission),
    aenStartAdmissionSha256: startAdmissionSha256,
    launchAgentLabel: LABEL,
    launchAgentPlistPath: materialization.launchAgentPlistPath,
    predecessorBrokerStatusSha256: predecessor.brokerStatusSha256,
    predecessorServiceReadback: redactLaunchctl(predecessorServiceReadback),
    bootout,
    canonicalPlistReplacementSha256: phase.canonicalPlistReplacementSha256,
    bootstrap,
    kickstart,
    serviceReadback,
    brokerStatusSha256: sha256Json(brokerStatus),
    runtimeMode: brokerStatus.runtimeMode,
    allowActivation: brokerStatus.allowActivation,
    externalEffectsAuthorized: false,
    startedAtUtc: startedAt.toISOString()
  };
  const receiptPath = resolve(activeReceiptRoot(config), `active-cutover.${sha256Json(receipt)}.json`);
  // No await or external work occurs between the effective-clock admission
  // check used for startedAtUtc and this first receipt write.
  try {
    await writeExactOrVerify(receiptPath, `${canonicalize(receipt)}\n`, 0o600);
    const cutoverPointer = {
      schemaVersion: "1.0",
      documentClass: "SECTOR10_ACTIVE_CUTOVER_PROOF_POINTER",
      activeConfigSha256: inputs.activeConfigSha256,
      receiptPath,
      receiptSha256: sha256Json(receipt),
      externalEffectsAuthorized: false
    };
    revalidateAdmission();
    await writeExactOrVerify(expectedCutoverProofPath, `${canonicalize(cutoverPointer)}\n`, 0o600);
  }
  catch (error) {
    let recovery;
    try { recovery = await recordActiveCutoverRecovery({ config, inputs, materialization, startAdmissionSha256, phase, error, clock }); }
    catch (publicationError) {
      invariant(false, "ACTIVE_CUTOVER_RECOVERY_PUBLICATION_FAILED_STATE_RETAINED", "ACTIVE process readback succeeded but both success-proof and recovery-receipt publication failed; retain the cutover lock and reconcile current process/storage state without retry.", { recoveryPublicationEstablished: false, cutoverLockRetained: true, cutoverFailureCode: error.code ?? "ACTIVE_SUCCESS_PROOF_PUBLICATION_FAILED", publicationFailureSha256: sha256Bytes(Buffer.from(String(publicationError?.message ?? "recovery publication failed"), "utf8")) });
    }
    invariant(false, "ACTIVE_CUTOVER_RECONCILIATION_REQUIRED", "Active launchd and broker readback completed, but the success receipt could not be durably published; preserve the recovery receipt and do not retry cutover.", { recoveryReceiptPath: recovery.receiptPath, recoveryReceiptSha256: recovery.receiptSha256, failureCode: recovery.failureCode });
  }
  try { await cutoverLock.release(); }
  catch (error) {
    let cleanup;
    try { cleanup = await recordActiveCutoverLockCleanup({ config, inputs, receipt, receiptPath, lockPath: cutoverLock.lockPath, error, clock }); }
    catch (publicationError) {
      invariant(false, "ACTIVE_CUTOVER_LOCK_CLEANUP_PUBLICATION_FAILED", "ACTIVE runtime success is durably established, but both singleton cleanup and cleanup-receipt publication failed; retain the lock, do not repeat cutover, and reconcile only lock/storage state.", { activeOutcomeEstablished: true, cleanupPublicationEstablished: false, cutoverLockRetained: true, cutoverReceiptPath: receiptPath, cutoverReceiptSha256: sha256Json(receipt), cleanupFailureSha256: sha256Bytes(Buffer.from(String(error?.message ?? "lock cleanup failed"), "utf8")), publicationFailureSha256: sha256Bytes(Buffer.from(String(publicationError?.message ?? "cleanup publication failed"), "utf8")) });
    }
    invariant(false, "ACTIVE_CUTOVER_LOCK_CLEANUP_RECONCILIATION_REQUIRED", "ACTIVE runtime success is durably established, but cutover singleton cleanup failed; do not repeat cutover and reconcile only the retained/replaced lock.", { cutoverReceiptPath: receiptPath, cutoverReceiptSha256: sha256Json(receipt), cleanupReceiptPath: cleanup.cleanupPath, cleanupReceiptSha256: cleanup.cleanupSha256 });
  }
  return { ...receipt, receiptPath };
}

export const SECTOR10_LAUNCH_AGENT_LABEL = LABEL;
