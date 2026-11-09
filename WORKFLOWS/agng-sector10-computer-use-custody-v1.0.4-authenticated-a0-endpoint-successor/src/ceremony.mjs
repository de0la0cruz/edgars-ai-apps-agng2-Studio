import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { compileActiveConfiguration } from "./activation.mjs";
import { assertExactKeys, canonicalize, ensureDirectoryTreeNoSymlinks, isSha256, parseJsonStrict, readRegularFile, sha256Bytes, sha256Json } from "./canonical.mjs";
import { validateConfigObject } from "./config.mjs";
import { invariant } from "./errors.mjs";
import { computeActuatorSourceIdentity, validateActiveCutoverAdmission, validateActiveMaterializationReceipt, validateActiveStartAdmission, validateActuatorMaterializationAdmission, validateInstallAdmission } from "./install.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function within(path, root) { return path === root || path.startsWith(`${root}/`); }

async function readCanonicalJson(path, context) {
  const file = await readRegularFile(resolve(path), { context });
  const value = parseJsonStrict(file.bytes.toString("utf8"), context);
  invariant(file.bytes.equals(Buffer.from(`${canonicalize(value)}\n`, "utf8")), "CEREMONY_JSON_NOT_CANONICAL", `${context} must be canonical JSON followed by one newline.`);
  return { ...file, value };
}

async function writePrivateNew(path, bytes, { forbiddenRoots = [] } = {}) {
  const canonicalPath = resolve(path);
  const allForbidden = [PACKAGE_ROOT, ...forbiddenRoots.map((root) => resolve(root))];
  invariant(!allForbidden.some((root) => within(canonicalPath, root)), "CEREMONY_OUTPUT_FORBIDDEN", "Ceremony output cannot mutate the immutable package or a secret-forbidden worktree.", { path: canonicalPath });
  await ensureDirectoryTreeNoSymlinks(dirname(canonicalPath), 0o700);
  await writeFile(canonicalPath, bytes, { flag: "wx", mode: 0o600 });
  const metadata = await lstat(canonicalPath);
  invariant(metadata.isFile() && metadata.nlink === 1 && metadata.uid === process.getuid() && (metadata.mode & 0o077) === 0, "CEREMONY_OUTPUT_UNSAFE", "Ceremony output must be a one-link current-UID private regular file.", { path: canonicalPath });
  return canonicalPath;
}

export async function writeCeremonyOutput(path, bytes, options = {}) { return writePrivateNew(path, bytes, options); }

async function existingPrivateOutput(path, { forbiddenRoots = [], context }) {
  const canonicalPath = resolve(path);
  const allForbidden = [PACKAGE_ROOT, ...forbiddenRoots.map((root) => resolve(root))];
  invariant(!allForbidden.some((root) => within(canonicalPath, root)), "CEREMONY_OUTPUT_FORBIDDEN", "Ceremony output cannot mutate the immutable package or a secret-forbidden worktree.", { path: canonicalPath });
  try {
    const file = await readRegularFile(canonicalPath, { maxBytes: 1_000_000, context });
    invariant(file.metadata.uid === process.getuid() && file.metadata.nlink === 1 && (file.metadata.mode & 0o077) === 0, "CEREMONY_OUTPUT_UNSAFE", "Existing ceremony output must be a one-link current-UID private regular file.", { path: file.canonicalPath });
    return file;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function writeExactOrResumePrivate(path, bytes, options = {}) {
  const existing = await existingPrivateOutput(path, { ...options, context: options.context ?? "resumable ceremony output" });
  if (existing !== null) {
    invariant(existing.bytes.equals(Buffer.from(bytes)), "CEREMONY_EXISTING_OUTPUT_CONFLICT", "Existing ceremony output does not match the exact cryptographic bytes required for an idempotent resume.", { path: existing.canonicalPath });
    return existing.canonicalPath;
  }
  return writePrivateNew(path, bytes, options);
}

async function readCeremonyPrivateKey(path, { worktreeAbsPath, context }) {
  const canonicalPath = resolve(path);
  invariant(!within(canonicalPath, PACKAGE_ROOT) && !within(canonicalPath, resolve(worktreeAbsPath)), "CEREMONY_PRIVATE_KEY_PATH_FORBIDDEN", `${context} cannot be read from the immutable package or project worktree.`, { path: canonicalPath });
  const file = await readRegularFile(canonicalPath, { maxBytes: 16_384, context });
  invariant(file.metadata.uid === process.getuid() && (file.metadata.mode & 0o077) === 0, "CEREMONY_PRIVATE_KEY_UNSAFE", `${context} must be a current-UID mode-0600-equivalent private regular file.`, { path: file.canonicalPath, uid: file.metadata.uid, mode: file.metadata.mode & 0o777 });
  return file;
}

function spkiSha256(publicKeyPem) {
  const key = createPublicKey(publicKeyPem);
  invariant(key.asymmetricKeyType === "ed25519", "CEREMONY_KEY_TYPE_INVALID", "Ceremony public keys must be Ed25519.");
  return sha256Bytes(key.export({ type: "spki", format: "der" }));
}

export async function generateRootAttestation({ candidateConfigPath, rootId, keyId, attestationEvidenceSha256, privateKeyOutputPath, publicKeyOutputPath, attestationOutputPath }) {
  const candidateFile = await readCanonicalJson(candidateConfigPath, "root-key candidate configuration");
  const candidate = candidateFile.value;
  validateConfigObject(candidate);
  invariant(candidate.runtimeMode === "CANDIDATE" && candidate.allowActivation === false, "CEREMONY_CANDIDATE_REQUIRED", "Root-key ceremony requires the exact nonexecutable candidate.");
  const root = candidate.roots.find((entry) => entry.rootId === rootId);
  invariant(root, "CEREMONY_ROOT_INVALID", "Root-key ceremony root must be exactly A0, C0, or G0.", { rootId });
  invariant(typeof keyId === "string" && /^[A-Za-z0-9._:-]{3,128}$/u.test(keyId), "ROOT_KEY_ID_INVALID", "Root key ID is invalid.");
  invariant(isSha256(attestationEvidenceSha256), "ROOT_KEY_EVIDENCE_INVALID", "Root key ceremony requires an exact source/endpoint attestation evidence digest.");
  const generationIntent = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ROOT_KEY_GENERATION_INTENT", candidateConfigSha256: sha256Bytes(candidateFile.bytes),
    rootId, endpointId: root.endpointId, keyId, attestationEvidenceSha256, epochId: candidate.epochId,
    privateKeyOutputPath: resolve(privateKeyOutputPath), publicKeyOutputPath: resolve(publicKeyOutputPath), attestationOutputPath: resolve(attestationOutputPath)
  };
  const generationIntentPath = `${resolve(privateKeyOutputPath)}.ceremony-intent.v1.json`;
  const existingIntent = await existingPrivateOutput(generationIntentPath, { forbiddenRoots: [candidate.worktreeAbsPath], context: `${rootId} root key generation intent` });
  const existingPrivate = await existingPrivateOutput(privateKeyOutputPath, { forbiddenRoots: [candidate.worktreeAbsPath], context: `${rootId} root private key resume input` });
  invariant(existingPrivate === null || existingIntent !== null, "CEREMONY_ORPHAN_PRIVATE_KEY_CONFLICT", "A pre-existing root private key without its prior exact generation intent cannot be retroactively adopted as a resumable ceremony.", { path: resolve(privateKeyOutputPath) });
  if (existingIntent !== null) invariant(existingIntent.bytes.equals(Buffer.from(`${canonicalize(generationIntent)}\n`, "utf8")), "CEREMONY_EXISTING_OUTPUT_CONFLICT", "Existing root key generation intent does not match the exact requested ceremony.", { path: generationIntentPath });
  else await writePrivateNew(generationIntentPath, `${canonicalize(generationIntent)}\n`, { forbiddenRoots: [candidate.worktreeAbsPath] });
  if (existingPrivate === null) {
    invariant(await existingPrivateOutput(publicKeyOutputPath, { context: `${rootId} root public key preflight` }) === null && await existingPrivateOutput(attestationOutputPath, { context: `${rootId} root attestation preflight` }) === null, "CEREMONY_ORPHAN_OUTPUT_CONFLICT", "Root-key generation cannot create a new private key while a public key or attestation already occupies the fixed output set.");
  }
  const generated = existingPrivate === null ? generateKeyPairSync("ed25519") : null;
  const privateKey = existingPrivate === null ? generated.privateKey : createPrivateKey(existingPrivate.bytes);
  invariant(privateKey.asymmetricKeyType === "ed25519", "ROOT_PRIVATE_KEY_NOT_ED25519", "Root ceremony private key must be Ed25519.");
  const publicKey = existingPrivate === null ? generated.publicKey : createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
  const signed = { rootId, endpointId: root.endpointId, keyId, publicKeyPem, attestationEvidenceSha256, epochId: candidate.epochId };
  const attestation = { rootId, endpointId: root.endpointId, keyId, publicKeyPem, attestationEvidenceSha256, selfSignatureBase64Url: sign(null, Buffer.from(canonicalize(signed), "utf8"), privateKey).toString("base64url") };
  const privatePath = await writeExactOrResumePrivate(privateKeyOutputPath, privateKeyPem, { forbiddenRoots: [candidate.worktreeAbsPath], context: `${rootId} root private key` });
  const publicPath = await writeExactOrResumePrivate(publicKeyOutputPath, publicKeyPem, { context: `${rootId} root public key` });
  const attestationPath = await writeExactOrResumePrivate(attestationOutputPath, `${canonicalize(attestation)}\n`, { context: `${rootId} root attestation` });
  return {
    schemaVersion: "1.0", documentClass: "SECTOR10_ROOT_KEY_GENERATION_RECEIPT", terminal: "ROOT_KEY_AND_SELF_ATTESTATION_WRITTEN_PRIVATE_LOCAL_ONLY",
    rootId, endpointId: root.endpointId, keyId, epochId: candidate.epochId, candidateConfigSha256: sha256Bytes(candidateFile.bytes),
    publicKeySpkiSha256: spkiSha256(publicKeyPem), privateKeyFileSha256: sha256Bytes(Buffer.from(privateKeyPem)), attestationSha256: sha256Json(attestation),
    privateKeyPath: privatePath, publicKeyPath: publicPath, attestationPath, privateKeyValueDisclosed: false, externalEffectsAuthorized: false
  };
}

export async function generateOwnerActivationKey({ candidateConfigPath, keyId, privateKeyOutputPath, publicKeyOutputPath }) {
  const candidateFile = await readCanonicalJson(candidateConfigPath, "Owner-key candidate configuration");
  validateConfigObject(candidateFile.value);
  invariant(typeof keyId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:@+-]{2,127}$/u.test(keyId), "OWNER_KEY_ID_INVALID", "Owner procedural activation key ID is invalid.");
  const generationIntent = {
    schemaVersion: "1.0", documentClass: "SECTOR10_OWNER_ACTIVATION_KEY_GENERATION_INTENT", candidateConfigSha256: sha256Bytes(candidateFile.bytes),
    keyId, privateKeyOutputPath: resolve(privateKeyOutputPath), publicKeyOutputPath: resolve(publicKeyOutputPath)
  };
  const generationIntentPath = `${resolve(privateKeyOutputPath)}.ceremony-intent.v1.json`;
  const existingIntent = await existingPrivateOutput(generationIntentPath, { forbiddenRoots: [candidateFile.value.worktreeAbsPath], context: "Owner activation key generation intent" });
  const existingPrivate = await existingPrivateOutput(privateKeyOutputPath, { forbiddenRoots: [candidateFile.value.worktreeAbsPath], context: "Owner activation private key resume input" });
  invariant(existingPrivate === null || existingIntent !== null, "CEREMONY_ORPHAN_PRIVATE_KEY_CONFLICT", "A pre-existing Owner private key without its prior exact generation intent cannot be retroactively adopted as a resumable ceremony.", { path: resolve(privateKeyOutputPath) });
  if (existingIntent !== null) invariant(existingIntent.bytes.equals(Buffer.from(`${canonicalize(generationIntent)}\n`, "utf8")), "CEREMONY_EXISTING_OUTPUT_CONFLICT", "Existing Owner key generation intent does not match the exact requested ceremony.", { path: generationIntentPath });
  else await writePrivateNew(generationIntentPath, `${canonicalize(generationIntent)}\n`, { forbiddenRoots: [candidateFile.value.worktreeAbsPath] });
  if (existingPrivate === null) invariant(await existingPrivateOutput(publicKeyOutputPath, { context: "Owner activation public key preflight" }) === null, "CEREMONY_ORPHAN_OUTPUT_CONFLICT", "Owner-key generation cannot create a new private key while a public key already occupies the fixed output set.");
  const generated = existingPrivate === null ? generateKeyPairSync("ed25519") : null;
  const privateKey = existingPrivate === null ? generated.privateKey : createPrivateKey(existingPrivate.bytes);
  invariant(privateKey.asymmetricKeyType === "ed25519", "OWNER_PRIVATE_KEY_NOT_ED25519", "Owner activation private key must be Ed25519.");
  const publicKey = existingPrivate === null ? generated.publicKey : createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" });
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" });
  const privatePath = await writeExactOrResumePrivate(privateKeyOutputPath, privateKeyPem, { forbiddenRoots: [candidateFile.value.worktreeAbsPath], context: "Owner activation private key" });
  const publicPath = await writeExactOrResumePrivate(publicKeyOutputPath, publicKeyPem, { context: "Owner activation public key" });
  return {
    schemaVersion: "1.0", documentClass: "SECTOR10_OWNER_ACTIVATION_KEY_GENERATION_RECEIPT", terminal: "PROCEDURAL_OWNER_ACTIVATION_KEY_WRITTEN_PRIVATE_LOCAL_ONLY",
    keyId, candidateConfigSha256: sha256Bytes(candidateFile.bytes), publicKeySpkiSha256: spkiSha256(publicKeyPem), privateKeyFileSha256: sha256Bytes(Buffer.from(privateKeyPem)), privateKeyPath: privatePath, publicKeyPath: publicPath,
    canonicalAenOwnerKeyEstablished: false, privateKeyValueDisclosed: false, externalEffectsAuthorized: false
  };
}

export async function assembleRootAttestations({ candidateConfigPath, a0AttestationPath, c0AttestationPath, g0AttestationPath, outputPath }) {
  const candidateFile = await readCanonicalJson(candidateConfigPath, "root-attestation candidate configuration");
  const candidate = candidateFile.value;
  validateConfigObject(candidate);
  const sources = { A0: a0AttestationPath, C0: c0AttestationPath, G0: g0AttestationPath };
  const attestations = [];
  for (const rootId of ["A0", "C0", "G0"]) {
    const { value } = await readCanonicalJson(sources[rootId], `${rootId} root-key attestation`);
    assertExactKeys(value, ["rootId", "endpointId", "keyId", "publicKeyPem", "attestationEvidenceSha256", "selfSignatureBase64Url"], `${rootId} root-key attestation`);
    invariant(value.rootId === rootId && value.endpointId === candidate.roots.find((root) => root.rootId === rootId)?.endpointId, "ROOT_KEY_ENDPOINT_MISMATCH", "Root attestation does not bind the candidate endpoint.", { rootId });
    attestations.push(value);
  }
  invariant(new Set(attestations.map(({ keyId }) => keyId)).size === 3 && new Set(attestations.map(({ publicKeyPem }) => spkiSha256(publicKeyPem))).size === 3, "ROOT_KEY_SEPARATION_INVALID", "Root attestation set requires three distinct key IDs and Ed25519 SPKIs.");
  const set = { schemaVersion: "1.0", documentClass: "SECTOR10_ROOT_KEY_ATTESTATION_SET", protocol: candidate.protocol, epochId: candidate.epochId, candidateConfigSha256: sha256Bytes(candidateFile.bytes), attestations };
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(set)}\n`);
  return { terminal: "ROOT_KEY_ATTESTATION_SET_ASSEMBLED_NOT_OWNER_AUTHORIZED", outputPath: canonicalPath, attestationSetSha256: sha256Json(set), externalEffectsAuthorized: false };
}

export async function prepareActiveAuthorization({ candidateConfigPath, manifestPath, ownerPublicKeyPath, rootAttestationSetPath, intentPath, outputPath }) {
  const candidateFile = await readCanonicalJson(candidateConfigPath, "authorization candidate configuration");
  const candidate = candidateFile.value;
  validateConfigObject(candidate);
  invariant(candidate.runtimeMode === "CANDIDATE" && candidate.allowActivation === false, "CEREMONY_CANDIDATE_REQUIRED", "Authorization preparation requires the nonexecutable candidate.");
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "authorization package manifest" });
  const ownerKeyFile = await readRegularFile(resolve(ownerPublicKeyPath), { maxBytes: 16_384, context: "Owner procedural activation public key" });
  const ownerPublicKeyPem = ownerKeyFile.bytes.toString("utf8");
  const rootSet = (await readCanonicalJson(rootAttestationSetPath, "root-key attestation set")).value;
  assertExactKeys(rootSet, ["schemaVersion", "documentClass", "protocol", "epochId", "candidateConfigSha256", "attestations"], "root-key attestation set");
  invariant(rootSet.schemaVersion === "1.0" && rootSet.documentClass === "SECTOR10_ROOT_KEY_ATTESTATION_SET" && rootSet.protocol === candidate.protocol && rootSet.epochId === candidate.epochId && rootSet.candidateConfigSha256 === sha256Bytes(candidateFile.bytes) && Array.isArray(rootSet.attestations) && rootSet.attestations.length === 3, "ROOT_KEY_ATTESTATION_SET_INVALID", "Root-key attestation set does not bind the exact candidate and triad.");
  const intent = (await readCanonicalJson(intentPath, "Owner ACTIVE authorization intent")).value;
  assertExactKeys(intent, ["schemaVersion", "documentClass", "ownerDecisionId", "aenApprovalReceiptSha256", "ownerKeyId", "issuedAtUtc", "expiresAtUtc", "authorizedResourceIds", "authorizedDynamicResources", "enforcementByResource"], "Owner ACTIVE authorization intent");
  invariant(intent.schemaVersion === "1.0" && intent.documentClass === "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION_INTENT", "ACTIVATION_INTENT_INVALID", "Owner authorization intent identity is invalid.");
  const unsigned = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION", protocol: candidate.protocol,
    ownerDecisionId: intent.ownerDecisionId, candidateConfigSha256: sha256Bytes(candidateFile.bytes), packageManifestSha256: sha256Bytes(manifestFile.bytes),
    aenApprovalReceiptSha256: intent.aenApprovalReceiptSha256, ownerKeyId: intent.ownerKeyId, ownerPublicKeySpkiSha256: spkiSha256(ownerPublicKeyPem),
    issuedAtUtc: intent.issuedAtUtc, expiresAtUtc: intent.expiresAtUtc, authorizedResourceIds: intent.authorizedResourceIds,
    authorizedDynamicResources: intent.authorizedDynamicResources, rootKeys: rootSet.attestations, enforcementByResource: intent.enforcementByResource
  };
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(unsigned)}\n`);
  return { terminal: "ACTIVE_AUTHORIZATION_CANONICAL_UNSIGNED_READY_FOR_OWNER", outputPath: canonicalPath, unsignedAuthorizationSha256: sha256Json(unsigned), candidateConfigSha256: unsigned.candidateConfigSha256, packageManifestSha256: unsigned.packageManifestSha256, ownerPublicKeySpkiSha256: unsigned.ownerPublicKeySpkiSha256, externalEffectsAuthorized: false };
}

export async function signActiveAuthorization({ candidateConfigPath, manifestPath, ownerPublicKeyPath, ownerPrivateKeyPath, unsignedAuthorizationPath, outputPath, now = new Date() }) {
  const candidateFile = await readCanonicalJson(candidateConfigPath, "signed authorization candidate configuration");
  const candidate = candidateFile.value;
  validateConfigObject(candidate);
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "signed authorization package manifest" });
  const ownerPublic = await readRegularFile(resolve(ownerPublicKeyPath), { maxBytes: 16_384, context: "Owner procedural activation public key" });
  const ownerPrivate = await readCeremonyPrivateKey(ownerPrivateKeyPath, { worktreeAbsPath: candidate.worktreeAbsPath, context: "Owner procedural activation private key" });
  const privateKey = createPrivateKey(ownerPrivate.bytes);
  invariant(privateKey.asymmetricKeyType === "ed25519", "OWNER_PRIVATE_KEY_NOT_ED25519", "Owner activation private key must be Ed25519.");
  invariant(spkiSha256(createPublicKey(privateKey).export({ type: "spki", format: "pem" })) === spkiSha256(ownerPublic.bytes.toString("utf8")), "OWNER_PRIVATE_PUBLIC_KEY_MISMATCH", "Owner private and public activation keys do not match.");
  const unsigned = (await readCanonicalJson(unsignedAuthorizationPath, "unsigned ACTIVE authorization")).value;
  assertExactKeys(unsigned, ["schemaVersion", "documentClass", "protocol", "ownerDecisionId", "candidateConfigSha256", "packageManifestSha256", "aenApprovalReceiptSha256", "ownerKeyId", "ownerPublicKeySpkiSha256", "issuedAtUtc", "expiresAtUtc", "authorizedResourceIds", "authorizedDynamicResources", "rootKeys", "enforcementByResource"], "unsigned ACTIVE authorization");
  const authorization = { ...unsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(unsigned), "utf8"), privateKey).toString("base64url") };
  const compiled = compileActiveConfiguration({ candidate, candidateConfigSha256: sha256Bytes(candidateFile.bytes), packageManifestSha256: sha256Bytes(manifestFile.bytes), ownerPublicKeyPem: ownerPublic.bytes.toString("utf8"), authorizationRecord: authorization, now });
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(authorization)}\n`);
  return {
    terminal: "OWNER_SIGNED_ACTIVE_AUTHORIZATION_VERIFIED_NOT_COMPILED_OR_STARTED", outputPath: canonicalPath, authorizationRecordSha256: sha256Json(authorization),
    activeConfigPreviewSha256: sha256Json(compiled.activeConfiguration), ownerSignatureValueDisclosed: false, externalEffectsAuthorized: false
  };
}

export async function prepareActiveCutoverAdmission({ activeConfigPath, manifestPath, authorizationPath, intentPath, outputPath }) {
  const configFile = await readCanonicalJson(activeConfigPath, "ACTIVE cutover configuration");
  const config = configFile.value;
  validateConfigObject(config);
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "G0 cutover admission preparation requires the exact compiled ACTIVE configuration.");
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "ACTIVE cutover package manifest" });
  const authorizationFile = await readCanonicalJson(authorizationPath, "Owner-signed ACTIVE authorization");
  invariant(config.activation.recordSha256 === sha256Json(authorizationFile.value), "ACTIVE_AUTHORIZATION_RECORD_MISMATCH", "ACTIVE configuration does not bind the supplied Owner authorization record.");
  const intent = (await readCanonicalJson(intentPath, "G0 ACTIVE cutover admission intent")).value;
  assertExactKeys(intent, ["schemaVersion", "documentClass", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized"], "G0 ACTIVE cutover admission intent");
  invariant(intent.schemaVersion === "1.0" && intent.documentClass === "SECTOR10_ACTIVE_CUTOVER_ADMISSION_INTENT", "ACTIVE_ADMISSION_INTENT_INVALID", "G0 cutover admission intent identity is invalid.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  const unsigned = {
    schemaVersion: "1.0", documentClass: "SECTOR10_HOST_AGENT_ACTIVE_CUTOVER_ADMISSION", status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: g0.endpointId, taskId: "sector10-g0-active-cutover", packageManifestSha256: sha256Bytes(manifestFile.bytes),
    activeConfigSha256: sha256Bytes(configFile.bytes), authorizationRecordSha256: sha256Json(authorizationFile.value), aenApprovalReceiptSha256: config.activation.aenApprovalReceiptSha256,
    aenStatusSha256: intent.aenStatusSha256, acceptedCustodySha256: intent.acceptedCustodySha256, aenFence: intent.aenFence, epochId: config.epochId,
    issuedAtUtc: intent.issuedAtUtc, expiresAtUtc: intent.expiresAtUtc, authorizedOperations: intent.authorizedOperations, externalEffectsAuthorized: intent.externalEffectsAuthorized
  };
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(unsigned)}\n`);
  return { terminal: "ACTIVE_CUTOVER_ADMISSION_CANONICAL_UNSIGNED_READY_FOR_G0", outputPath: canonicalPath, unsignedAdmissionSha256: sha256Json(unsigned), externalEffectsAuthorized: false };
}

export async function signActiveCutoverAdmission({ activeConfigPath, manifestPath, authorizationPath, g0PrivateKeyPath, unsignedAdmissionPath, outputPath, now = new Date() }) {
  const configFile = await readCanonicalJson(activeConfigPath, "signed cutover ACTIVE configuration");
  const config = configFile.value;
  validateConfigObject(config);
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "signed cutover package manifest" });
  const authorization = (await readCanonicalJson(authorizationPath, "signed cutover Owner authorization")).value;
  const unsigned = (await readCanonicalJson(unsignedAdmissionPath, "unsigned G0 ACTIVE cutover admission")).value;
  const privateFile = await readCeremonyPrivateKey(g0PrivateKeyPath, { worktreeAbsPath: config.worktreeAbsPath, context: "G0 cutover private key" });
  const privateKey = createPrivateKey(privateFile.bytes);
  invariant(privateKey.asymmetricKeyType === "ed25519", "G0_PRIVATE_KEY_NOT_ED25519", "G0 cutover private key must be Ed25519.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  invariant(spkiSha256(createPublicKey(privateKey).export({ type: "spki", format: "pem" })) === spkiSha256(g0.publicKeyPem), "G0_PRIVATE_PUBLIC_KEY_MISMATCH", "G0 cutover private key does not match the Owner-ratified G0 public key.");
  const admission = { ...unsigned, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsigned), "utf8"), privateKey).toString("base64url") };
  validateActiveCutoverAdmission(admission, config, { manifestSha256: sha256Bytes(manifestFile.bytes), activeConfigSha256: sha256Bytes(configFile.bytes), authorizationRecordSha256: sha256Json(authorization) }, now);
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(admission)}\n`);
  return { terminal: "G0_SIGNED_ACTIVE_CUTOVER_ADMISSION_VERIFIED_NOT_EXECUTED", outputPath: canonicalPath, admissionSha256: sha256Json(admission), signatureValueDisclosed: false, externalEffectsAuthorized: false };
}

async function loadActiveStartLineage({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath }) {
  const configFile = await readCanonicalJson(activeConfigPath, "active-start ACTIVE configuration");
  const config = configFile.value;
  validateConfigObject(config);
  invariant(config.runtimeMode === "ACTIVE" && config.allowActivation === true, "ACTIVE_CONFIG_REQUIRED", "Active-start admission requires the exact compiled ACTIVE configuration.");
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "active-start package manifest" });
  const authorizationFile = await readCanonicalJson(authorizationPath, "active-start Owner authorization");
  invariant(config.activation.recordSha256 === sha256Json(authorizationFile.value), "ACTIVE_AUTHORIZATION_RECORD_MISMATCH", "ACTIVE configuration does not bind the supplied Owner authorization record.");
  const materializationFile = await readCanonicalJson(materializationReceiptPath, "active materialization receipt for start admission");
  validateActiveMaterializationReceipt(materializationFile.value);
  const materialization = materializationFile.value;
  invariant(materialization.packageManifestSha256 === sha256Bytes(manifestFile.bytes) && materialization.activeConfigSha256 === sha256Bytes(configFile.bytes) && materialization.authorizationRecordSha256 === sha256Json(authorizationFile.value), "ACTIVE_START_MATERIALIZATION_BINDING_MISMATCH", "Active-start ceremony materialization receipt does not bind the exact package, configuration, and Owner authorization.");
  const proofFile = await readCanonicalJson(materializationProofPath, "active materialization proof for start admission");
  const proof = proofFile.value;
  assertExactKeys(proof, ["schemaVersion", "documentClass", "activeConfigSha256", "receiptPath", "receiptSha256", "externalEffectsAuthorized"], "active materialization proof for start admission");
  invariant(proof.schemaVersion === "1.0" && proof.documentClass === "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER" && proof.activeConfigSha256 === materialization.activeConfigSha256 && proof.receiptPath === materializationFile.canonicalPath && proof.receiptSha256 === sha256Json(materialization) && proof.externalEffectsAuthorized === false, "ACTIVE_START_MATERIALIZATION_PROOF_INVALID", "Active-start ceremony proof does not resolve to the exact materialization receipt.");
  return { configFile, config, manifestFile, authorizationFile, materializationFile, materialization, proofFile, proof };
}

export async function prepareActiveStartAdmission({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath, intentPath, outputPath }) {
  const lineage = await loadActiveStartLineage({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath });
  const intent = (await readCanonicalJson(intentPath, "G0 ACTIVE start admission intent")).value;
  assertExactKeys(intent, ["schemaVersion", "documentClass", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized"], "G0 ACTIVE start admission intent");
  invariant(intent.schemaVersion === "1.0" && intent.documentClass === "SECTOR10_ACTIVE_START_ADMISSION_INTENT" && Array.isArray(intent.authorizedOperations) && intent.authorizedOperations.length === 1 && intent.authorizedOperations[0] === "CUTOVER_ACTIVE_RUNTIME", "ACTIVE_START_ADMISSION_INTENT_INVALID", "G0 active-start intent must authorize exactly CUTOVER_ACTIVE_RUNTIME.");
  const g0 = lineage.config.roots.find(({ rootId }) => rootId === "G0");
  const unsigned = {
    schemaVersion: "1.0", documentClass: "SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION", status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: g0.endpointId, taskId: "sector10-g0-active-start", packageManifestSha256: sha256Bytes(lineage.manifestFile.bytes),
    activeConfigSha256: sha256Bytes(lineage.configFile.bytes), authorizationRecordSha256: sha256Json(lineage.authorizationFile.value), aenApprovalReceiptSha256: lineage.config.activation.aenApprovalReceiptSha256,
    materializationReceiptSha256: sha256Json(lineage.materialization), materializationProofSha256: sha256Json(lineage.proof),
    aenStatusSha256: intent.aenStatusSha256, acceptedCustodySha256: intent.acceptedCustodySha256, aenFence: intent.aenFence, epochId: lineage.config.epochId,
    issuedAtUtc: intent.issuedAtUtc, expiresAtUtc: intent.expiresAtUtc, authorizedOperations: intent.authorizedOperations, externalEffectsAuthorized: intent.externalEffectsAuthorized
  };
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(unsigned)}\n`);
  return { terminal: "ACTIVE_START_ADMISSION_CANONICAL_UNSIGNED_READY_FOR_G0", outputPath: canonicalPath, unsignedAdmissionSha256: sha256Json(unsigned), materializationReceiptSha256: unsigned.materializationReceiptSha256, externalEffectsAuthorized: false };
}

export async function signActiveStartAdmission({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath, g0PrivateKeyPath, unsignedAdmissionPath, outputPath, now = new Date() }) {
  const lineage = await loadActiveStartLineage({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath });
  const unsigned = (await readCanonicalJson(unsignedAdmissionPath, "unsigned G0 ACTIVE start admission")).value;
  const privateFile = await readCeremonyPrivateKey(g0PrivateKeyPath, { worktreeAbsPath: lineage.config.worktreeAbsPath, context: "G0 active-start private key" });
  const privateKey = createPrivateKey(privateFile.bytes);
  invariant(privateKey.asymmetricKeyType === "ed25519", "G0_PRIVATE_KEY_NOT_ED25519", "G0 active-start private key must be Ed25519.");
  const g0 = lineage.config.roots.find(({ rootId }) => rootId === "G0");
  invariant(spkiSha256(createPublicKey(privateKey).export({ type: "spki", format: "pem" })) === spkiSha256(g0.publicKeyPem), "G0_PRIVATE_PUBLIC_KEY_MISMATCH", "G0 active-start private key does not match the Owner-ratified G0 public key.");
  const admission = { ...unsigned, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsigned), "utf8"), privateKey).toString("base64url") };
  validateActiveStartAdmission(admission, lineage.config, {
    manifestSha256: sha256Bytes(lineage.manifestFile.bytes), activeConfigSha256: sha256Bytes(lineage.configFile.bytes), authorizationRecordSha256: sha256Json(lineage.authorizationFile.value),
    materializationReceiptSha256: sha256Json(lineage.materialization), materializationProofSha256: sha256Json(lineage.proof)
  }, now);
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(admission)}\n`);
  return { terminal: "G0_SIGNED_ACTIVE_START_ADMISSION_VERIFIED_NOT_EXECUTED", outputPath: canonicalPath, admissionSha256: sha256Json(admission), signatureValueDisclosed: false, externalEffectsAuthorized: false };
}

export async function prepareShadowInstallAdmission({ candidateConfigPath, manifestPath, intentPath, outputPath, now = new Date() }) {
  const configFile = await readCanonicalJson(candidateConfigPath, "shadow-install candidate configuration");
  const config = configFile.value;
  validateConfigObject(config);
  invariant(config.runtimeMode === "CANDIDATE" && config.allowActivation === false, "CEREMONY_CANDIDATE_REQUIRED", "Shadow admission preparation requires the nonexecutable candidate.");
  const manifestFile = await readRegularFile(resolve(manifestPath), { maxBytes: 2_000_000, context: "shadow-install package manifest" });
  const intent = (await readCanonicalJson(intentPath, "shadow-install AEN context intent")).value;
  assertExactKeys(intent, ["schemaVersion", "documentClass", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "issuedAtUtc", "expiresAtUtc", "authorizedOperations", "externalEffectsAuthorized"], "shadow-install AEN context intent");
  invariant(intent.schemaVersion === "1.0" && intent.documentClass === "SECTOR10_SHADOW_INSTALL_ADMISSION_INTENT", "INSTALL_ADMISSION_INTENT_INVALID", "Shadow-install context intent identity is invalid.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  const admission = {
    schemaVersion: "1.0", documentClass: "SECTOR10_HOST_AGENT_INSTALL_ADMISSION", protocol: config.protocol, status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: g0.endpointId, taskId: "sector10-g0-shadow-install", epochId: config.epochId, aenFence: intent.aenFence,
    packageManifestSha256: sha256Bytes(manifestFile.bytes), aenStatusSha256: intent.aenStatusSha256, acceptedCustodySha256: intent.acceptedCustodySha256,
    issuedAtUtc: intent.issuedAtUtc, expiresAtUtc: intent.expiresAtUtc, authorizedOperations: intent.authorizedOperations, externalEffectsAuthorized: intent.externalEffectsAuthorized
  };
  validateInstallAdmission(admission, config, admission.packageManifestSha256, now);
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(admission)}\n`);
  return { terminal: "SHADOW_INSTALL_ADMISSION_PREPARED_FROM_CLAIMED_AEN_CONTEXT", outputPath: canonicalPath, admissionSha256: sha256Json(admission), aenAdmissionCryptographicallyVerifiedByThisPackage: false, externalEffectsAuthorized: false };
}

export async function prepareActuatorMaterializationAdmission({ packageRoot, candidateConfigPath, intentPath, outputPath, now = new Date() }) {
  const configFile = await readCanonicalJson(candidateConfigPath, "actuator candidate configuration");
  const config = configFile.value;
  validateConfigObject(config);
  invariant(config.runtimeMode === "CANDIDATE" && config.allowActivation === false, "CEREMONY_CANDIDATE_REQUIRED", "Actuator admission preparation requires the nonexecutable candidate.");
  await verifyPackage(packageRoot);
  const manifestFile = await readRegularFile(resolve(packageRoot, "MANIFEST.sha256"), { maxBytes: 2_000_000, context: "actuator package manifest" });
  const source = await computeActuatorSourceIdentity(packageRoot);
  const intent = (await readCanonicalJson(intentPath, "actuator AEN context intent")).value;
  assertExactKeys(intent, ["schemaVersion", "documentClass", "aenStatusSha256", "acceptedCustodySha256", "aenFence", "issuedAtUtc", "expiresAtUtc", "externalEffectsAuthorized"], "actuator AEN context intent");
  invariant(intent.schemaVersion === "1.0" && intent.documentClass === "SECTOR10_ACTUATOR_MATERIALIZATION_ADMISSION_INTENT", "ACTUATOR_ADMISSION_INTENT_INVALID", "Actuator context intent identity is invalid.");
  const g0 = config.roots.find(({ rootId }) => rootId === "G0");
  const admission = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTUATOR_MATERIALIZATION_ADMISSION", protocol: config.protocol, status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: g0.endpointId, taskId: "sector10-g0-actuator-materialize", epochId: config.epochId, aenFence: intent.aenFence,
    packageManifestSha256: sha256Bytes(manifestFile.bytes), actuatorSourceSha256: source.actuatorSourceSha256,
    aenStatusSha256: intent.aenStatusSha256, acceptedCustodySha256: intent.acceptedCustodySha256, issuedAtUtc: intent.issuedAtUtc, expiresAtUtc: intent.expiresAtUtc,
    authorizedOperations: ["MATERIALIZE_ACTUATOR"], externalEffectsAuthorized: intent.externalEffectsAuthorized
  };
  validateActuatorMaterializationAdmission(admission, config, { manifestSha256: admission.packageManifestSha256, actuatorSourceSha256: source.actuatorSourceSha256 }, now);
  const canonicalPath = await writePrivateNew(outputPath, `${canonicalize(admission)}\n`);
  return { terminal: "ACTUATOR_MATERIALIZATION_ADMISSION_PREPARED_FROM_CLAIMED_AEN_CONTEXT", outputPath: canonicalPath, admissionSha256: sha256Json(admission), actuatorSourceSha256: source.actuatorSourceSha256, aenAdmissionCryptographicallyVerifiedByThisPackage: false, externalEffectsAuthorized: false };
}
