import { createPublicKey } from "node:crypto";
import { isAbsolute, resolve } from "node:path";

import { assertExactKeys, parseJsonStrict, readRegularFile, sha256Bytes, sha256Json } from "./canonical.mjs";
import { invariant } from "./errors.mjs";

export const PACKAGE_PROTOCOL = "AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0";
export const BROKER_PROTOCOL = "AGNG-SECTOR10-CUSTODY/1";
export const ROOT_IDS = Object.freeze(["A0", "C0", "G0"]);
export const MODES = Object.freeze(["SNAPSHOT_READ", "SHARED_READ", "EXCLUSIVE_WRITE", "EXCLUSIVE", "COUNTED"]);
export const PRIORITIES = Object.freeze(["OWNER_EMERGENCY", "RECOVERY", "CRITICAL_PATH", "NORMAL", "BACKGROUND"]);

const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9:._/@+-]{0,255}$/u;
const TEMPLATE_IDS = new Set(["FILESET:*", "PROCESS_GROUP:*", "EXTERNAL_EFFECT:*"]);

const DEFAULT_POLICY = Object.freeze({
  defaultLeaseTtlMs: 30_000,
  maxLeaseTtlMs: 120_000,
  maxHardTtlMs: 21_600_000,
  heartbeatGraceMs: 2_000,
  queueAgingMs: 60_000,
  maxResourcesPerClaim: 32,
  maxQueuedRequests: 1_000,
  requireSignedCommands: true
});

function nonEmptyString(value, context, maximum = 4096) {
  invariant(typeof value === "string" && value.length > 0 && value.length <= maximum, "INVALID_CONFIG", `${context} must be a non-empty bounded string.`);
  invariant(!/[\u0000-\u001f\u007f]/u.test(value), "INVALID_CONFIG", `${context} contains control characters.`);
  return value;
}

function positiveInteger(value, context, maximum = Number.MAX_SAFE_INTEGER) {
  invariant(Number.isSafeInteger(value) && value > 0 && value <= maximum, "INVALID_CONFIG", `${context} must be a positive safe integer.`);
  return value;
}

function publicKeyPem(value, context) {
  invariant(typeof value === "string" && value.length > 0 && value.length <= 16_384, "INVALID_PUBLIC_KEY", `${context} must be bounded PEM text.`);
  invariant(!/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(value) && !value.includes("\r"), "INVALID_PUBLIC_KEY", `${context} contains forbidden control characters.`);
  invariant(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PUBLIC KEY-----\n?$/u.test(value), "INVALID_PUBLIC_KEY", `${context} must be one canonical public key PEM block.`);
  let key;
  try { key = createPublicKey(value); }
  catch (error) { invariant(false, "INVALID_PUBLIC_KEY", `${context} could not be decoded as SPKI.`, { cause: error.message }); }
  invariant(key.asymmetricKeyType === "ed25519", "INVALID_PUBLIC_KEY_TYPE", `${context} must be an Ed25519 public key.`, { asymmetricKeyType: key.asymmetricKeyType });
  return value;
}

function validateRoot(root, index) {
  assertExactKeys(root, ["rootId", "endpointId", "roles", "publicKeyPem"], `roots[${index}]`);
  invariant(ROOT_IDS.includes(root.rootId), "INVALID_ROOT", "Only the accountable A0/C0/G0 roots are admitted.", { rootId: root.rootId });
  nonEmptyString(root.endpointId, `roots[${index}].endpointId`, 1024);
  invariant(Array.isArray(root.roles) && root.roles.length > 0, "INVALID_CONFIG", `roots[${index}].roles must be a non-empty array.`);
  for (const role of root.roles) nonEmptyString(role, `roots[${index}].roles[]`, 128);
  if (root.publicKeyPem !== undefined) {
    publicKeyPem(root.publicKeyPem, `roots[${index}].publicKeyPem`);
  }
}

function validateResource(resource, index, config) {
  const exactAuthorizedFileset = resource.kind === "FILESET";
  assertExactKeys(resource, exactAuthorizedFileset
    ? ["resourceId", "kind", "capacity", "allowedModes", "templateId", "metadata", "registrationDigest", "registrationAuthority"]
    : ["resourceId", "kind", "capacity", "allowedModes"], `resourceCatalog[${index}]`);
  nonEmptyString(resource.resourceId, `resourceCatalog[${index}].resourceId`, 256);
  invariant(RESOURCE_ID.test(resource.resourceId) || TEMPLATE_IDS.has(resource.resourceId), "INVALID_RESOURCE_ID", "Resource identifier has an unsafe form.", { resourceId: resource.resourceId });
  nonEmptyString(resource.kind, `resourceCatalog[${index}].kind`, 64);
  positiveInteger(resource.capacity, `resourceCatalog[${index}].capacity`, 10_000);
  invariant(Array.isArray(resource.allowedModes) && resource.allowedModes.length > 0, "INVALID_CONFIG", "Resource allowedModes must be non-empty.");
  invariant(new Set(resource.allowedModes).size === resource.allowedModes.length, "INVALID_CONFIG", "Resource allowedModes must be unique.");
  for (const mode of resource.allowedModes) invariant(MODES.includes(mode), "INVALID_MODE", "Resource contains an unknown custody mode.", { mode });
  if (resource.kind === "DYNAMIC_TEMPLATE") {
    invariant(TEMPLATE_IDS.has(resource.resourceId), "INVALID_RESOURCE_TEMPLATE", "Dynamic templates are restricted to the built-in typed prefixes.");
  } else if (exactAuthorizedFileset) {
    invariant(resource.templateId === "FILESET:*" && /^FILESET:[0-9a-f]{64}$/u.test(resource.resourceId), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET must bind the built-in template and canonical digest identity.");
    invariant(/^[0-9a-f]{64}$/u.test(resource.registrationDigest), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET requires a registration evidence digest.");
    assertExactKeys(resource.metadata, ["paths", "renameBoundary", "caseSensitive", "worktreeRealpathSha256"], "authorized FILESET metadata");
    invariant(Array.isArray(resource.metadata.paths) && resource.metadata.paths.length > 0 && resource.metadata.paths.every((path) => typeof path === "string" && path === path.normalize("NFC") && path.length > 0 && !path.startsWith("/") && !path.endsWith("/") && !path.includes("\\") && !path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET paths must be canonical, safe, and relative.");
    invariant(typeof resource.metadata.caseSensitive === "boolean" && /^[0-9a-f]{64}$/u.test(resource.metadata.worktreeRealpathSha256), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET must bind case and worktree evidence.");
    invariant(resource.metadata.worktreeRealpathSha256 === sha256Bytes(Buffer.from(config.worktreeAbsPath.normalize("NFC"), "utf8")), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET metadata does not bind the configured worktree.");
    invariant(resource.metadata.caseSensitive || resource.metadata.paths.every((path) => /^[\x20-\x7e]+$/u.test(path)), "INVALID_AUTHORIZED_FILESET", "Case-insensitive exact FILESET paths are restricted to the conservative ASCII proof domain.");
    invariant(new Set(resource.metadata.paths).size === resource.metadata.paths.length && JSON.stringify(resource.metadata.paths) === JSON.stringify([...resource.metadata.paths].sort()), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET paths must be unique and sorted.");
    invariant(resource.metadata.renameBoundary === null || typeof resource.metadata.renameBoundary === "string", "INVALID_AUTHORIZED_FILESET", "Exact active FILESET renameBoundary is invalid.");
    if (resource.metadata.renameBoundary !== null) invariant(resource.metadata.paths.every((path) => path === resource.metadata.renameBoundary || path.startsWith(`${resource.metadata.renameBoundary}/`)), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET paths escape their rename boundary.");
    invariant(resource.resourceId === `FILESET:${sha256Json(resource.metadata)}`, "INVALID_AUTHORIZED_FILESET", "Exact active FILESET identifier does not bind its canonical metadata.");
    assertExactKeys(resource.registrationAuthority, ["rootId", "endpointId", "workOrderId", "taskId", "protocolEpoch", "aenBindingSha256"], "authorized FILESET authority");
    const authorityRoot = config.roots.find(({ rootId }) => rootId === resource.registrationAuthority.rootId);
    invariant(authorityRoot?.endpointId === resource.registrationAuthority.endpointId && resource.registrationAuthority.protocolEpoch === config.epochId, "INVALID_AUTHORIZED_FILESET", "Exact active FILESET authority root, endpoint, or epoch does not match configuration.");
    for (const key of ["workOrderId", "taskId"]) nonEmptyString(resource.registrationAuthority[key], `authorized FILESET ${key}`, 192);
    invariant(/^[0-9a-f]{64}$/u.test(resource.registrationAuthority.aenBindingSha256), "INVALID_AUTHORIZED_FILESET", "Exact active FILESET requires AEN binding evidence.");
  } else {
    invariant(!resource.resourceId.endsWith(":*"), "INVALID_RESOURCE_TEMPLATE", "Only DYNAMIC_TEMPLATE resources may end with :*.");
  }
}

function validatePolicy(policy) {
  assertExactKeys(policy, Object.keys(DEFAULT_POLICY), "policy");
  for (const key of ["defaultLeaseTtlMs", "maxLeaseTtlMs", "maxHardTtlMs", "heartbeatGraceMs", "queueAgingMs", "maxResourcesPerClaim", "maxQueuedRequests"]) {
    positiveInteger(policy[key], `policy.${key}`);
  }
  invariant(typeof policy.requireSignedCommands === "boolean", "INVALID_CONFIG", "policy.requireSignedCommands must be Boolean.");
  invariant(policy.defaultLeaseTtlMs <= policy.maxLeaseTtlMs, "INVALID_CONFIG", "Default lease TTL exceeds its maximum.");
  invariant(policy.maxLeaseTtlMs < policy.maxHardTtlMs, "INVALID_CONFIG", "Lease TTL must remain below the hard custody deadline.");
}

function validateActivation(activation) {
  assertExactKeys(activation, ["recordSha256", "verificationReceiptSha256", "activatedAtUtc", "authorizationStrength", "ownerKeyId", "ownerPublicKeySpkiSha256", "enforcementByResource", "weakestEnforcementLevel", "aenApprovalReceiptSha256"], "activation");
  for (const key of ["recordSha256", "verificationReceiptSha256", "aenApprovalReceiptSha256", "ownerPublicKeySpkiSha256"]) {
    invariant(/^[0-9a-f]{64}$/u.test(activation[key]), "INVALID_CONFIG", `activation.${key} must be SHA-256.`);
  }
  invariant(typeof activation.ownerKeyId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@+-]{2,127}$/u.test(activation.ownerKeyId), "INVALID_CONFIG", "activation.ownerKeyId is invalid.");
  invariant(!Number.isNaN(Date.parse(activation.activatedAtUtc)), "INVALID_CONFIG", "activation.activatedAtUtc must be an ISO timestamp.");
  invariant(activation.authorizationStrength === "PROCEDURAL_OWNER_KEY_SIGNATURE_OPAQUE_AEN_RECEIPT_DIGEST", "INVALID_CONFIG", "ACTIVE configuration requires the source-verified procedural Owner signature strength; unverified synthetic authority is never loadable.");
  invariant(Array.isArray(activation.enforcementByResource) && activation.enforcementByResource.length > 0, "INVALID_CONFIG", "activation.enforcementByResource must be a non-empty closed matrix.");
  const ids = new Set();
  for (const entry of activation.enforcementByResource) {
    assertExactKeys(entry, ["resourceId", "level", "bypassCount", "evidenceSha256"], "activation.enforcementByResource[]");
    invariant(RESOURCE_ID.test(entry.resourceId) && !entry.resourceId.endsWith(":*") && !ids.has(entry.resourceId), "INVALID_CONFIG", "Activation enforcement resource IDs must be exact and unique.");
    ids.add(entry.resourceId);
    invariant(["COOPERATIVE_FENCED", "MEDIATED"].includes(entry.level), "INVALID_CONFIG", "Unknown per-resource activation enforcement level.");
    invariant(Number.isSafeInteger(entry.bypassCount) && entry.bypassCount >= 0, "INVALID_CONFIG", "Activation bypass count must be a non-negative safe integer.");
    invariant(/^[0-9a-f]{64}$/u.test(entry.evidenceSha256), "INVALID_CONFIG", "Activation enforcement evidence must be SHA-256.");
    if (entry.level === "MEDIATED") invariant(entry.bypassCount === 0, "INVALID_CONFIG", "MEDIATED activation requires per-resource bypassCount=0.");
  }
  const derivedWeakest = activation.enforcementByResource.some(({ level }) => level === "COOPERATIVE_FENCED") ? "COOPERATIVE_FENCED" : "MEDIATED";
  invariant(activation.weakestEnforcementLevel === derivedWeakest, "INVALID_CONFIG", "Activation weakest enforcement level does not match its per-resource matrix.");
}

export function validateConfigObject(config) {
  assertExactKeys(config, [
    "protocol", "packageStatus", "runtimeMode", "allowActivation", "epochId", "worktreeAbsPath", "socketPath", "journalDirectory",
    "roots", "resourceCatalog", "policy", "ownerActivationPublicKeyPem", "activation"
  ], "configuration");
  invariant(config.protocol === PACKAGE_PROTOCOL, "PROTOCOL_MISMATCH", "Configuration protocol does not match this package.");
  invariant(config.packageStatus === "CANDIDATE_NOT_ACTIVE", "PACKAGE_STATUS_INVALID", "Sealed package configuration must remain CANDIDATE_NOT_ACTIVE.");
  invariant(["CANDIDATE", "ACTIVE"].includes(config.runtimeMode), "INVALID_RUNTIME_MODE", "runtimeMode must be CANDIDATE or ACTIVE.");
  invariant(typeof config.allowActivation === "boolean", "INVALID_CONFIG", "allowActivation must be Boolean.");
  if (config.runtimeMode === "CANDIDATE") {
    invariant(config.allowActivation === false && config.activation === undefined, "CANDIDATE_FAIL_OPEN", "Candidate configuration cannot contain live activation authority.");
  } else {
    invariant(config.allowActivation === true && config.activation !== undefined, "ACTIVE_WITHOUT_AUTHORIZATION", "Active runtime configuration requires an external activation receipt.");
    validateActivation(config.activation);
  }
  nonEmptyString(config.epochId, "epochId", 256);
  for (const key of ["worktreeAbsPath", "socketPath", "journalDirectory"]) {
    nonEmptyString(config[key], key, 4096);
    invariant(isAbsolute(config[key]), "PATH_NOT_ABSOLUTE", `${key} must be absolute.`);
    invariant(resolve(config[key]) === config[key], "PATH_NOT_NORMALIZED", `${key} must be lexically normalized.`);
  }
  invariant(Buffer.byteLength(config.socketPath, "utf8") + 1 <= 104, "SOCKET_PATH_TOO_LONG_FOR_DARWIN", "Unix socket path exceeds Darwin sockaddr_un.sun_path including its NUL terminator.");
  invariant(Array.isArray(config.roots) && config.roots.length === 3, "INVALID_ROOT_SET", "Configuration must bind exactly A0, C0, and G0.");
  config.roots.forEach(validateRoot);
  invariant(JSON.stringify([...config.roots.map(({ rootId }) => rootId)].sort()) === JSON.stringify(ROOT_IDS), "INVALID_ROOT_SET", "Configuration root set must be exactly A0/C0/G0.");
  invariant(new Set(config.roots.map(({ endpointId }) => endpointId)).size === 3, "ENDPOINT_ALIAS", "Every accountable root requires a distinct endpoint.");
  invariant(Array.isArray(config.resourceCatalog) && config.resourceCatalog.length > 0, "INVALID_CONFIG", "resourceCatalog must be non-empty.");
  config.resourceCatalog.forEach((resource, index) => validateResource(resource, index, config));
  invariant(new Set(config.resourceCatalog.map(({ resourceId }) => resourceId)).size === config.resourceCatalog.length, "DUPLICATE_RESOURCE", "resourceCatalog identifiers must be unique.");
  if (config.runtimeMode === "ACTIVE") {
    const activeExactResources = config.resourceCatalog.filter(({ kind }) => kind !== "DYNAMIC_TEMPLATE").map(({ resourceId }) => resourceId).sort();
    const matrixResources = config.activation.enforcementByResource.map(({ resourceId }) => resourceId).sort();
    invariant(JSON.stringify(activeExactResources) === JSON.stringify(matrixResources), "ACTIVATION_ENFORCEMENT_MATRIX_MISMATCH", "Activation enforcement matrix must match the exact active static resource set.");
  }
  validatePolicy(config.policy);
  if (config.ownerActivationPublicKeyPem !== undefined) {
    publicKeyPem(config.ownerActivationPublicKeyPem, "ownerActivationPublicKeyPem");
  }
  if (config.runtimeMode === "ACTIVE" && config.policy.requireSignedCommands) {
    invariant(config.roots.every(({ publicKeyPem }) => publicKeyPem !== undefined), "ROOT_KEYS_UNAVAILABLE", "Signed command policy requires a public key for every root.");
  }
  if (config.runtimeMode === "ACTIVE") {
    invariant(config.ownerActivationPublicKeyPem !== undefined && config.roots.every(({ publicKeyPem }) => publicKeyPem !== undefined), "ACTIVE_KEYS_UNAVAILABLE", "ACTIVE configuration requires one Ed25519 Owner key and one Ed25519 key for every root.");
    const rootFingerprints = config.roots.map(({ publicKeyPem: pem }) => sha256Bytes(createPublicKey(pem).export({ type: "spki", format: "der" })));
    invariant(new Set(rootFingerprints).size === 3, "ROOT_KEY_SEPARATION_INVALID", "ACTIVE A0/C0/G0 keys must be cryptographically distinct Ed25519 SPKIs.");
    const ownerFingerprint = sha256Bytes(createPublicKey(config.ownerActivationPublicKeyPem).export({ type: "spki", format: "der" }));
    invariant(ownerFingerprint === config.activation.ownerPublicKeySpkiSha256, "OWNER_KEY_BINDING_MISMATCH", "ACTIVE configuration Owner key does not match the activation fingerprint.");
    invariant(!rootFingerprints.includes(ownerFingerprint), "OWNER_ROOT_KEY_ALIAS_FORBIDDEN", "ACTIVE Owner and accountable roots must use four distinct Ed25519 SPKIs.");
  }
  return config;
}

export async function loadConfig(path) {
  const { bytes, canonicalPath } = await readRegularFile(path, { context: "Sector 10 configuration" });
  const config = parseJsonStrict(bytes.toString("utf8"), "Sector 10 configuration");
  validateConfigObject(config);
  return { config, canonicalPath, sha256: sha256Bytes(bytes) };
}

export function policyWithDefaults(policy = {}) {
  return { ...DEFAULT_POLICY, ...policy };
}
