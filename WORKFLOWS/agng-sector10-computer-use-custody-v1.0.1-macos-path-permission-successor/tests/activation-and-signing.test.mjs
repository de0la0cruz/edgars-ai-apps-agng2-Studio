import test from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { chmod, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { compileActiveConfiguration } from "../src/activation.mjs";
import { canonicalize, ensurePrivateDirectoryRoot, sha256Bytes, sha256Json } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";
import { CustodyEngine } from "../src/engine.mjs";
import { makeCommandEnvelope } from "../src/signing.mjs";
import { CustodyBroker, verifyCommandEnvelope } from "../src/broker.mjs";
import { acquireActiveCutoverLock, computeActuatorSourceIdentity, executeIrreversibleActiveCutover, installSealedActuatorArtifact, loadActuatorBuildArtifact, loadMaterializedActiveCutoverInputs, makeEffectiveClock, materializeActuator, recordActiveCutoverRecovery, validateActiveCutoverAdmission, validateActiveCutoverPredecessor, validateActiveCutoverReceipt, validateActiveMaterializationReceipt, validateActiveStartAdmission, validateActuatorMaterializationAdmission, validateBrokerHealthStatus, validateInstallAdmission, verifyActiveRuntimeDerivation, verifyPackageBoundToManifest } from "../src/install.mjs";
import { buildManifest, verifyPackage } from "../scripts/package-lib.mjs";
import { activeConfig, canonicalScratch, claimFor, packageConfig } from "./helpers.mjs";

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicPem: publicKey.export({ type: "spki", format: "pem" }),
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" })
  };
}

test("private Sector 10 target roots require current UID and exact mode 0700", async () => {
  const scratch = await canonicalScratch("sector10-private-root-");
  const safeRoot = resolve(scratch, "safe");
  await ensurePrivateDirectoryRoot(safeRoot);

  const permissiveRoot = resolve(scratch, "existing-0755");
  await mkdir(permissiveRoot, { mode: 0o755 });
  await chmod(permissiveRoot, 0o755);
  await assert.rejects(
    () => ensurePrivateDirectoryRoot(permissiveRoot),
    (error) => error.code === "PRIVATE_DIRECTORY_ROOT_UNSAFE" && error.details?.mode === 0o755
  );
});

function spkiSha256(publicKeyPem) {
  return sha256Bytes(createPublicKey(publicKeyPem).export({ type: "spki", format: "der" }));
}

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("Owner and three root signatures compile an exact ACTIVE successor", async () => {
  const candidate = await packageConfig();
  const owner = keyPair();
  const roots = candidate.roots.map((root, index) => {
    const pair = keyPair();
    const entry = { rootId: root.rootId, endpointId: root.endpointId, keyId: `key_${root.rootId}`, publicKeyPem: pair.publicPem, attestationEvidenceSha256: String(index + 1).repeat(64) };
    const signed = { ...entry, epochId: candidate.epochId };
    return { ...entry, selfSignatureBase64Url: sign(null, Buffer.from(canonicalize(signed)), pair.privatePem).toString("base64url"), privatePem: pair.privatePem };
  });
  const filesetMetadata = {
    paths: ["apps/web/src"],
    renameBoundary: "apps/web",
    caseSensitive: true,
    worktreeRealpathSha256: sha256Bytes(Buffer.from(candidate.worktreeAbsPath.normalize("NFC"), "utf8"))
  };
  const filesetResourceId = `FILESET:${sha256Json(filesetMetadata)}`;
  const childFilesetMetadata = { ...filesetMetadata, paths: ["apps/web/src/components"] };
  const childFilesetResourceId = `FILESET:${sha256Json(childFilesetMetadata)}`;
  const disjointFilesetMetadata = { ...filesetMetadata, paths: ["packages/ledger"], renameBoundary: "packages" };
  const disjointFilesetResourceId = `FILESET:${sha256Json(disjointFilesetMetadata)}`;
  const unsigned = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION",
    protocol: candidate.protocol,
    ownerDecisionId: "owner_sector10_cutover_01",
    candidateConfigSha256: "a".repeat(64),
    packageManifestSha256: "b".repeat(64),
    aenApprovalReceiptSha256: "c".repeat(64),
    ownerKeyId: "owner_test_activation_key",
    ownerPublicKeySpkiSha256: spkiSha256(owner.publicPem),
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    authorizedResourceIds: ["GUI_SESSION:edgardelacruz", `TERMINAL:${candidate.roots.find(({ rootId }) => rootId === "C0").endpointId.split("/").at(-2)}`],
    authorizedDynamicResources: [{
      resourceId: filesetResourceId,
      templateId: "FILESET:*",
      capacity: 1,
      allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"],
      metadata: filesetMetadata,
      registrationEvidenceSha256: "9".repeat(64),
      registrationRootId: "C0",
      registrationEndpointId: candidate.roots.find(({ rootId }) => rootId === "C0").endpointId,
      workOrderId: "wo_sector10_fileset_activation",
      taskId: "task_sector10_fileset_activation",
      protocolEpoch: candidate.epochId,
      aenBindingSha256: "8".repeat(64)
    }, {
      resourceId: childFilesetResourceId, templateId: "FILESET:*", capacity: 1, allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"], metadata: childFilesetMetadata,
      registrationEvidenceSha256: "6".repeat(64), registrationRootId: "A0", registrationEndpointId: candidate.roots.find(({ rootId }) => rootId === "A0").endpointId,
      workOrderId: "wo_sector10_fileset_activation", taskId: "task_sector10_fileset_child", protocolEpoch: candidate.epochId, aenBindingSha256: "5".repeat(64)
    }, {
      resourceId: disjointFilesetResourceId, templateId: "FILESET:*", capacity: 1, allowedModes: ["SHARED_READ", "EXCLUSIVE_WRITE"], metadata: disjointFilesetMetadata,
      registrationEvidenceSha256: "4".repeat(64), registrationRootId: "G0", registrationEndpointId: candidate.roots.find(({ rootId }) => rootId === "G0").endpointId,
      workOrderId: "wo_sector10_fileset_activation", taskId: "task_sector10_fileset_disjoint", protocolEpoch: candidate.epochId, aenBindingSha256: "3".repeat(64)
    }],
    rootKeys: roots.map(({ privatePem, ...entry }) => entry),
    enforcementByResource: [
      { resourceId: "GUI_SESSION:edgardelacruz", level: "COOPERATIVE_FENCED", bypassCount: 3, evidenceSha256: "d".repeat(64) },
      { resourceId: `TERMINAL:${candidate.roots.find(({ rootId }) => rootId === "C0").endpointId.split("/").at(-2)}`, level: "MEDIATED", bypassCount: 0, evidenceSha256: "e".repeat(64) },
      { resourceId: filesetResourceId, level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "7".repeat(64) },
      { resourceId: childFilesetResourceId, level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "6".repeat(64) },
      { resourceId: disjointFilesetResourceId, level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "5".repeat(64) }
    ]
  };
  const authorizationRecord = { ...unsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(unsigned)), owner.privatePem).toString("base64url") };
  const duplicateKeyUnsigned = structuredClone(unsigned);
  duplicateKeyUnsigned.rootKeys[1].publicKeyPem = duplicateKeyUnsigned.rootKeys[0].publicKeyPem;
  const duplicateRootSigned = {
    rootId: duplicateKeyUnsigned.rootKeys[1].rootId,
    endpointId: duplicateKeyUnsigned.rootKeys[1].endpointId,
    keyId: duplicateKeyUnsigned.rootKeys[1].keyId,
    publicKeyPem: duplicateKeyUnsigned.rootKeys[1].publicKeyPem,
    attestationEvidenceSha256: duplicateKeyUnsigned.rootKeys[1].attestationEvidenceSha256,
    epochId: candidate.epochId
  };
  duplicateKeyUnsigned.rootKeys[1].selfSignatureBase64Url = sign(null, Buffer.from(canonicalize(duplicateRootSigned)), roots[0].privatePem).toString("base64url");
  const duplicateKeyRecord = { ...duplicateKeyUnsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(duplicateKeyUnsigned)), owner.privatePem).toString("base64url") };
  assert.throws(() => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord: duplicateKeyRecord }), /cryptographically distinct/u);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const rsaPublicPem = rsa.publicKey.export({ type: "spki", format: "pem" });
  assert.throws(
    () => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: rsaPublicPem, authorizationRecord }),
    (error) => error.code === "OWNER_PUBLIC_KEY_NOT_ED25519"
  );
  const p256 = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const p256Unsigned = structuredClone(unsigned);
  p256Unsigned.rootKeys[0].publicKeyPem = p256.publicKey.export({ type: "spki", format: "pem" });
  p256Unsigned.rootKeys[0].selfSignatureBase64Url = "a".repeat(86);
  const p256Record = { ...p256Unsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(p256Unsigned)), owner.privatePem).toString("base64url") };
  assert.throws(
    () => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord: p256Record }),
    (error) => error.code === "ROOT_PUBLIC_KEY_NOT_ED25519"
  );
  const aliasedOwnerUnsigned = { ...structuredClone(unsigned), ownerPublicKeySpkiSha256: spkiSha256(roots[0].publicKeyPem) };
  const aliasedOwnerRecord = { ...aliasedOwnerUnsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(aliasedOwnerUnsigned)), roots[0].privatePem).toString("base64url") };
  assert.throws(
    () => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: roots[0].publicKeyPem, authorizationRecord: aliasedOwnerRecord }),
    (error) => error.code === "OWNER_ROOT_KEY_ALIAS_FORBIDDEN"
  );
  const { activeConfiguration } = compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord });
  const reproduced = compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord, now: new Date(Date.now() + 1_000) });
  assert.equal(canonicalize(activeConfiguration), canonicalize(reproduced.activeConfiguration));
  assert.equal(validateConfigObject(activeConfiguration).runtimeMode, "ACTIVE");
  const rsaRootConfig = structuredClone(activeConfiguration);
  rsaRootConfig.roots[0].publicKeyPem = rsaPublicPem;
  assert.throws(() => validateConfigObject(rsaRootConfig), (error) => error.code === "INVALID_PUBLIC_KEY_TYPE");
  const rsaOwnerConfig = structuredClone(activeConfiguration);
  rsaOwnerConfig.ownerActivationPublicKeyPem = rsaPublicPem;
  assert.throws(() => validateConfigObject(rsaOwnerConfig), (error) => error.code === "INVALID_PUBLIC_KEY_TYPE");
  const derivationRoot = await canonicalScratch("sector10-active-derivation-");
  const runtimeWorktree = resolve(derivationRoot, "worktree");
  await mkdir(runtimeWorktree, { recursive: true, mode: 0o700 });
  const runtimePackageRoot = resolve(derivationRoot, "package");
  await cp(PACKAGE_ROOT, runtimePackageRoot, { recursive: true, dereference: false });
  await writeFile(resolve(runtimePackageRoot, "MANIFEST.sha256"), await buildManifest(runtimePackageRoot));
  const runtimeManifestSha256 = sha256Bytes(await readFile(resolve(runtimePackageRoot, "MANIFEST.sha256")));
  const runtimeCandidate = structuredClone(candidate);
  runtimeCandidate.worktreeAbsPath = runtimeWorktree;
  runtimeCandidate.socketPath = resolve(derivationRoot, "runtime.sock");
  runtimeCandidate.journalDirectory = resolve(derivationRoot, "candidate-journal");
  runtimeCandidate.resourceCatalog = runtimeCandidate.resourceCatalog.map((resource) => resource.kind === "WORKTREE"
    ? { ...resource, resourceId: `WORKTREE:${runtimeWorktree}` }
    : resource);
  const runtimeCandidateBytes = Buffer.from(`${canonicalize(runtimeCandidate)}\n`, "utf8");
  const runtimeCandidatePath = resolve(runtimeWorktree, ".agng/state/sector10/config", `shadow.${sha256Bytes(runtimeCandidateBytes)}.json`);
  await mkdir(dirname(runtimeCandidatePath), { recursive: true, mode: 0o700 });
  await writeFile(runtimeCandidatePath, runtimeCandidateBytes, { mode: 0o600 });
  const runtimeUnsigned = {
    ...structuredClone(unsigned),
    candidateConfigSha256: sha256Bytes(runtimeCandidateBytes),
    packageManifestSha256: runtimeManifestSha256,
    authorizedDynamicResources: [],
    enforcementByResource: unsigned.enforcementByResource.filter(({ resourceId }) => unsigned.authorizedResourceIds.includes(resourceId))
  };
  const runtimeAuthorization = { ...runtimeUnsigned, ownerSignatureBase64Url: sign(null, Buffer.from(canonicalize(runtimeUnsigned)), owner.privatePem).toString("base64url") };
  const runtimeCompiled = compileActiveConfiguration({
    candidate: runtimeCandidate,
    candidateConfigSha256: runtimeUnsigned.candidateConfigSha256,
    packageManifestSha256: runtimeManifestSha256,
    ownerPublicKeyPem: owner.publicPem,
    authorizationRecord: runtimeAuthorization
  }).activeConfiguration;
  const runtimeConfigPath = resolve(derivationRoot, "active.json");
  const runtimeAuthorizationPath = resolve(derivationRoot, "authorization.json");
  const runtimeOwnerKeyPath = resolve(derivationRoot, "owner.pub.pem");
  await writeFile(runtimeConfigPath, `${canonicalize(runtimeCompiled)}\n`, { mode: 0o600 });
  await writeFile(runtimeAuthorizationPath, `${canonicalize(runtimeAuthorization)}\n`, { mode: 0o600 });
  await writeFile(runtimeOwnerKeyPath, owner.publicPem, { mode: 0o600 });
  const runtimeActiveConfigSha256 = sha256Bytes(await readFile(runtimeConfigPath));
  const admissionIssuedAt = Date.now();
  const unsignedAdmission = {
    schemaVersion: "1.0", documentClass: "SECTOR10_HOST_AGENT_ACTIVE_CUTOVER_ADMISSION", status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: runtimeCompiled.roots.find(({ rootId }) => rootId === "G0").endpointId, taskId: "sector10-g0-active-cutover",
    packageManifestSha256: runtimeManifestSha256, activeConfigSha256: runtimeActiveConfigSha256, authorizationRecordSha256: sha256Json(runtimeAuthorization),
    aenApprovalReceiptSha256: runtimeCompiled.activation.aenApprovalReceiptSha256, aenStatusSha256: "1".repeat(64), acceptedCustodySha256: "2".repeat(64),
    aenFence: 7, epochId: runtimeCompiled.epochId, issuedAtUtc: new Date(admissionIssuedAt).toISOString(), expiresAtUtc: new Date(admissionIssuedAt + 60_000).toISOString(),
    authorizedOperations: ["MATERIALIZE_ACTIVE_RUNTIME"], externalEffectsAuthorized: false
  };
  const g0RuntimeKey = roots.find(({ rootId }) => rootId === "G0");
  const runtimeAdmission = { ...unsignedAdmission, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsignedAdmission)), g0RuntimeKey.privatePem).toString("base64url") };
  const inputRoot = resolve(runtimeWorktree, ".agng/state/sector10/config/active-inputs", runtimeActiveConfigSha256);
  const receiptsRoot = resolve(runtimeWorktree, ".agng/state/sector10/receipts");
  await mkdir(inputRoot, { recursive: true, mode: 0o700 });
  await mkdir(receiptsRoot, { recursive: true, mode: 0o700 });
  const materializedAuthorizationPath = resolve(inputRoot, `authorization.${sha256Json(runtimeAuthorization)}.json`);
  const materializedOwnerKeyPath = resolve(inputRoot, `owner-public-key.${sha256Bytes(Buffer.from(owner.publicPem))}.pem`);
  const materializedAdmissionPath = resolve(inputRoot, `cutover-admission.${sha256Json(runtimeAdmission)}.json`);
  await writeFile(materializedAuthorizationPath, `${canonicalize(runtimeAuthorization)}\n`, { mode: 0o600 });
  await writeFile(materializedOwnerKeyPath, owner.publicPem, { mode: 0o600 });
  await writeFile(materializedAdmissionPath, `${canonicalize(runtimeAdmission)}\n`, { mode: 0o600 });
  const materializationProofPath = resolve(receiptsRoot, `active-materialization-proof.${runtimeActiveConfigSha256}.json`);
  const startAdmissionProofPath = resolve(receiptsRoot, `active-start-admission-proof.${runtimeActiveConfigSha256}.json`);
  const startPermitPath = resolve(receiptsRoot, `active-start-permit.${runtimeActiveConfigSha256}.json`);
  const cutoverProofPath = resolve(receiptsRoot, `active-cutover-proof.${runtimeActiveConfigSha256}.json`);
  const materializationReceipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT", terminal: "SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED",
    packageManifestSha256: runtimeManifestSha256, packageVerificationSha256: "7".repeat(64), activeConfigPath: runtimeConfigPath, activeConfigSha256: runtimeActiveConfigSha256, activeConfigCanonicalSha256: sha256Json(runtimeCompiled), candidateConfigSha256: sha256Bytes(runtimeCandidateBytes), candidateConfigPath: runtimeCandidatePath,
    authorizationRecordSha256: sha256Json(runtimeAuthorization), authorizationPath: materializedAuthorizationPath,
    ownerPublicKeySha256: sha256Bytes(Buffer.from(owner.publicPem)), ownerPublicKeyPath: materializedOwnerKeyPath,
    admissionPath: materializedAdmissionPath, aenCutoverAdmissionSha256: sha256Json(runtimeAdmission), materializationProofPath, startAdmissionProofPath, startPermitPath, cutoverProofPath,
    launchAgentLabel: "local.agng.sector10.custodyd", launchAgentPlistPath: resolve(derivationRoot, "active.plist"), stagedLaunchAgentPlistPath: resolve(inputRoot, `active-launchagent.${"8".repeat(64)}.plist`), launchAgentPlistSha256: "8".repeat(64),
    runtimeVersionPath: runtimePackageRoot, nodePath: process.execPath, nodeVersion: process.version, executableLeasesIssued: false, externalEffectsAuthorized: false,
    materializedAtUtc: new Date(admissionIssuedAt + 1_000).toISOString()
  };
  const materializationReceiptPath = resolve(receiptsRoot, `active-materialization.${sha256Json(materializationReceipt)}.json`);
  assert.equal(validateActiveMaterializationReceipt(materializationReceipt), materializationReceipt);
  assert.throws(() => validateActiveMaterializationReceipt({ ...materializationReceipt, ignored: true }), (error) => error.code === "UNKNOWN_FIELD");
  assert.throws(() => validateActiveMaterializationReceipt({ ...materializationReceipt, externalEffectsAuthorized: true }), (error) => error.code === "ACTIVE_MATERIALIZATION_RECEIPT_EFFECT_FAIL_OPEN");
  await writeFile(materializationReceiptPath, `${canonicalize(materializationReceipt)}\n`, { mode: 0o600 });
  const materializationPointer = { schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER", activeConfigSha256: runtimeActiveConfigSha256, receiptPath: materializationReceiptPath, receiptSha256: sha256Json(materializationReceipt), externalEffectsAuthorized: false };
  await writeFile(materializationProofPath, `${canonicalize(materializationPointer)}\n`, { mode: 0o600 });
  const startAdmissionIssuedAt = admissionIssuedAt + 600_000;
  const unsignedStartAdmission = {
    schemaVersion: "1.0", documentClass: "SECTOR10_HOST_AGENT_ACTIVE_START_ADMISSION", status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0", endpointId: runtimeCompiled.roots.find(({ rootId }) => rootId === "G0").endpointId, taskId: "sector10-g0-active-start",
    packageManifestSha256: runtimeManifestSha256, activeConfigSha256: runtimeActiveConfigSha256, authorizationRecordSha256: sha256Json(runtimeAuthorization),
    aenApprovalReceiptSha256: runtimeCompiled.activation.aenApprovalReceiptSha256, materializationReceiptSha256: sha256Json(materializationReceipt), materializationProofSha256: sha256Json(materializationPointer),
    aenStatusSha256: "9".repeat(64), acceptedCustodySha256: "a".repeat(64), aenFence: 8, epochId: runtimeCompiled.epochId,
    issuedAtUtc: new Date(startAdmissionIssuedAt).toISOString(), expiresAtUtc: new Date(startAdmissionIssuedAt + 60_000).toISOString(), authorizedOperations: ["CUTOVER_ACTIVE_RUNTIME"], externalEffectsAuthorized: false
  };
  const startAdmission = { ...unsignedStartAdmission, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsignedStartAdmission)), g0RuntimeKey.privatePem).toString("base64url") };
  assert.equal(validateActiveStartAdmission(startAdmission, runtimeCompiled, { manifestSha256: runtimeManifestSha256, activeConfigSha256: runtimeActiveConfigSha256, authorizationRecordSha256: sha256Json(runtimeAuthorization), materializationReceiptSha256: sha256Json(materializationReceipt), materializationProofSha256: sha256Json(materializationPointer) }, new Date(startAdmissionIssuedAt + 1_000)), startAdmission);
  const materializedStartAdmissionPath = resolve(inputRoot, `start-admission.${sha256Json(startAdmission)}.json`);
  await writeFile(materializedStartAdmissionPath, `${canonicalize(startAdmission)}\n`, { mode: 0o600 });
  const startAdmissionPointer = { schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_START_ADMISSION_PROOF_POINTER", activeConfigSha256: runtimeActiveConfigSha256, admissionPath: materializedStartAdmissionPath, admissionSha256: sha256Json(startAdmission), materializationReceiptSha256: sha256Json(materializationReceipt), externalEffectsAuthorized: false };
  await writeFile(startAdmissionProofPath, `${canonicalize(startAdmissionPointer)}\n`, { mode: 0o600 });
  const startPermit = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_START_PERMIT", terminal: "ACTIVE_START_PERMITTED_AFTER_EXACT_SHADOW_DRAIN",
    activeConfigSha256: runtimeActiveConfigSha256, packageManifestSha256: runtimeManifestSha256, authorizationRecordSha256: sha256Json(runtimeAuthorization),
    aenCutoverAdmissionSha256: sha256Json(runtimeAdmission), aenStartAdmissionSha256: sha256Json(startAdmission), startAdmissionProofSha256: sha256Json(startAdmissionPointer), materializationReceiptSha256: sha256Json(materializationReceipt),
    predecessorBrokerStatusSha256: "3".repeat(64), predecessorServiceReadbackSha256: "4".repeat(64), bootoutReadbackSha256: "5".repeat(64), drainReadbackSha256: "6".repeat(64),
    canonicalPlistReplacementSha256: "7".repeat(64),
    externalEffectsAuthorized: false, issuedAtUtc: new Date(startAdmissionIssuedAt + 1_000).toISOString()
  };
  await writeFile(startPermitPath, `${canonicalize(startPermit)}\n`, { mode: 0o600 });
  const proofArgs = { packageRoot: runtimePackageRoot, config: runtimeCompiled, configPath: runtimeConfigPath, candidateConfigPath: runtimeCandidatePath, authorizationPath: materializedAuthorizationPath, ownerPublicKeyPath: materializedOwnerKeyPath, admissionPath: materializedAdmissionPath, materializationProofPath, startAdmissionProofPath, startPermitPath, cutoverProofPath };
  const cutoverInputs = await loadMaterializedActiveCutoverInputs({ packageRoot: runtimePackageRoot, config: runtimeCompiled, configPath: runtimeConfigPath, materializationReceiptPath, now: new Date(startAdmissionIssuedAt) });
  assert.equal(cutoverInputs.inputs.authorizationPath, materializedAuthorizationPath);
  assert.equal(cutoverInputs.inputs.ownerPublicKeyPath, materializedOwnerKeyPath);
  assert.equal(cutoverInputs.inputs.admissionPath, materializedAdmissionPath);
  const runtimeProof = await verifyActiveRuntimeDerivation({ ...proofArgs, now: new Date(startAdmissionIssuedAt + 2_000) });
  assert.equal(runtimeProof.terminal, "ACTIVE_RUNTIME_SIGNED_DERIVATION_REVERIFIED");
  assert.equal(runtimeProof.configCanonicalSha256, sha256Json(runtimeCompiled));
  assert.match(runtimeProof.activeRuntimeProvenanceSha256, /^[0-9a-f]{64}$/u);
  assert.equal(runtimeProof.startupBasis, "DURABLE_POST_DRAIN_ACTIVE_START_PERMIT");
  assert.equal(runtimeProof.currentStartAdmissionEstablished, true);
  const restartProof = await verifyActiveRuntimeDerivation({ ...proofArgs, now: new Date(startAdmissionIssuedAt + 120_000) });
  assert.equal(restartProof.startupBasis, "DURABLE_POST_DRAIN_ACTIVE_START_PERMIT");
  assert.equal(restartProof.currentStartAdmissionEstablished, false);
  assert.equal(activeConfiguration.activation.weakestEnforcementLevel, "COOPERATIVE_FENCED");
  assert.equal(activeConfiguration.activation.enforcementByResource.length, 5);
  assert.equal(activeConfiguration.resourceCatalog.some(({ kind }) => kind === "DYNAMIC_TEMPLATE"), false);
  assert.deepEqual(activeConfiguration.resourceCatalog.map(({ resourceId }) => resourceId).sort(), [...unsigned.authorizedResourceIds, filesetResourceId, childFilesetResourceId, disjointFilesetResourceId].sort());
  assert.deepEqual(activeConfiguration.resourceCatalog.find(({ resourceId }) => resourceId === filesetResourceId).metadata, filesetMetadata);
  const restoredFilesetEngine = new CustodyEngine(activeConfiguration, { bootId: "boot_compiled_fileset_source_01" });
  const filesetState = restoredFilesetEngine.exportState();
  const restoredFilesetSuccessor = new CustodyEngine(activeConfiguration, { bootId: "boot_compiled_fileset_restore_02" });
  restoredFilesetSuccessor.restoreState(filesetState);
  assert.equal(restoredFilesetSuccessor.claim(claimFor(activeConfiguration, 971, [{ resourceId: filesetResourceId, mode: "EXCLUSIVE_WRITE", units: 1 }])).state, "OFFERED");
  assert.equal(restoredFilesetSuccessor.claim(claimFor(activeConfiguration, 972, [{ resourceId: childFilesetResourceId, mode: "EXCLUSIVE_WRITE", units: 1 }])).terminal, "CUSTODY_QUEUED");
  assert.equal(restoredFilesetSuccessor.claim(claimFor(activeConfiguration, 973, [{ resourceId: disjointFilesetResourceId, mode: "EXCLUSIVE_WRITE", units: 1 }])).state, "OFFERED");
  assert.notEqual(activeConfiguration.journalDirectory, candidate.journalDirectory);
  assert.equal(activeConfiguration.journalDirectory, resolve(candidate.worktreeAbsPath, ".agng/state/sector10/journal-active", sha256Json(authorizationRecord)));
  assert.equal(activeConfiguration.roots.every(({ publicKeyPem }) => publicKeyPem.includes("BEGIN PUBLIC KEY")), true);
  const payload = { safe: true };
  const c0 = roots.find(({ rootId }) => rootId === "C0");
  const command = makeCommandEnvelope({ config: activeConfiguration, operation: "CLAIM", rootId: "C0", payload, privateKeyPem: c0.privatePem });
  assert.equal(verifyCommandEnvelope(activeConfiguration, command).rootId, "C0");
  assert.throws(() => verifyCommandEnvelope(activeConfiguration, { ...command, payload: { safe: false } }), /digest/u);

  const journal = {
    events: [],
    checkpoints: new Map(),
    head: { sequence: 0, eventHash: "0".repeat(64) },
    async initialize() {},
    async readAll() { return []; },
    prepareCheckpoint(engineState) {
      const stateSha256 = sha256Json(engineState);
      return {
        bytes: Buffer.from(`${canonicalize(engineState)}\n`, "utf8"),
        reference: { documentClass: "SECTOR10_ENGINE_STATE_CHECKPOINT_REF", stateSha256, fileName: `${stateSha256}.state.json`, byteLength: Buffer.byteLength(`${canonicalize(engineState)}\n`) }
      };
    },
    async writeCheckpoint({ bytes, reference }) { this.checkpoints.set(reference.fileName, Buffer.from(bytes)); return reference; },
    async loadCheckpoint(reference) { return JSON.parse(this.checkpoints.get(reference.fileName).toString("utf8")); },
    async pruneCheckpoints(references) {
      const retained = new Set(references.map(({ fileName }) => fileName));
      for (const name of this.checkpoints.keys()) if (!retained.has(name)) this.checkpoints.delete(name);
    },
    async append(eventClass, payload) {
      const sequence = this.head.sequence + 1;
      const eventHash = sha256Json({ sequence, eventClass, payload });
      const event = { sequence, eventClass, payload, eventHash };
      this.events.push(event);
      this.head = { sequence, eventHash };
      return event;
    }
  };
  const broker = new CustodyBroker(activeConfiguration, { journal, bootId: "boot_signed_handoff_01" });
  await broker.initialize();
  const dynamicRegistrationAttempt = await broker.dispatch(makeCommandEnvelope({
    config: activeConfiguration,
    operation: "REGISTER_RESOURCE_INSTANCE",
    rootId: "C0",
    privateKeyPem: c0.privatePem,
    payload: {
      resourceId: "PROCESS_GROUP:test",
      templateId: "PROCESS_GROUP:*",
      capacity: 1,
      allowedModes: ["SHARED_READ"],
      metadata: { pid: 1, processGroupId: 1, sessionId: 1, launchEvidenceSha256: "f".repeat(64) },
      registrationEvidenceSha256: "e".repeat(64)
    }
  }));
  assert.equal(dynamicRegistrationAttempt.ok, false);
  assert.equal(dynamicRegistrationAttempt.terminal, "RESOURCE_TEMPLATE_MISMATCH");
  const gui = [{ resourceId: "GUI_SESSION:edgardelacruz", mode: "EXCLUSIVE", units: 1 }];
  const a0 = roots.find(({ rootId }) => rootId === "A0");
  const g0 = roots.find(({ rootId }) => rootId === "G0");
  const predecessorClaim = claimFor(activeConfiguration, 901, gui, { rootId: "C0" });
  const claimResponse = await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "CLAIM", rootId: "C0", payload: predecessorClaim, privateKeyPem: c0.privatePem }));
  assert.equal(claimResponse.ok, true);
  const predecessor = claimResponse.result;
  const acceptPayload = { leaseId: predecessor.leaseId, rootId: "C0", endpointId: c0.endpointId, offerScopeDigestSha256: predecessor.scopeDigestSha256 };
  assert.equal((await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "ACCEPT", rootId: "C0", payload: acceptPayload, privateKeyPem: c0.privatePem }))).ok, true);
  const actionAuthorization = {
    authorizationId: `actauth_${"a".repeat(32)}`,
    leaseId: predecessor.leaseId,
    rootId: "C0",
    endpointId: c0.endpointId,
    protocolEpoch: activeConfiguration.epochId,
    resourceId: gui[0].resourceId,
    fence: predecessor.resources[0].fence,
    actionId: `act_${"b".repeat(32)}`,
    scopeDigestSha256: predecessor.scopeDigestSha256,
    operationIntentSha256: predecessor.operationIntentSha256,
    actionEnvelopeSha256: "6".repeat(64),
    actionPayloadDigestSha256: "7".repeat(64),
    expectedFocusDigestSha256: "8".repeat(64),
    actionType: "KEY_CHORD",
    requestedMode: "LIVE",
    batchCount: 1
  };
  const siblingAttempt = await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "AUTHORIZE_ACTUATION", rootId: "A0", payload: actionAuthorization, privateKeyPem: a0.privatePem }));
  assert.equal(siblingAttempt.ok, false);
  assert.equal(siblingAttempt.terminal, "COMMAND_ACTOR_MISMATCH");
  const holderAuthorizationEnvelope = makeCommandEnvelope({ config: activeConfiguration, operation: "AUTHORIZE_ACTUATION", rootId: "C0", payload: actionAuthorization, privateKeyPem: c0.privatePem });
  const holderAuthorization = await broker.dispatch(holderAuthorizationEnvelope);
  assert.equal(holderAuthorization.ok, true);
  assert.equal(holderAuthorization.result.authorizationEnvelopeSha256, sha256Json(holderAuthorizationEnvelope));
  const drainPayload = { leaseId: predecessor.leaseId, rootId: "C0", endpointId: c0.endpointId, checkpointSha256: "9".repeat(64) };
  assert.equal((await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "BEGIN_DRAIN", rootId: "C0", payload: drainPayload, privateKeyPem: c0.privatePem }))).ok, true);
  const successorClaim = claimFor(activeConfiguration, 902, gui, { rootId: "A0" });
  const preparePayload = { predecessorLeaseId: predecessor.leaseId, successorClaim };
  const prepareEnvelope = makeCommandEnvelope({ config: activeConfiguration, operation: "PREPARE_HANDOFF_SUCCESSOR", rootId: "A0", payload: preparePayload, privateKeyPem: a0.privatePem });
  const prepareResponse = await broker.dispatch(prepareEnvelope);
  assert.equal(prepareResponse.ok, true);
  assert.equal(prepareResponse.result.successorAuthorizationEnvelopeSha256, sha256Json(prepareEnvelope));
  const readbackPayload = {
    readbackId: `readback_${"4".repeat(32)}`,
    leaseId: predecessor.leaseId,
    verifierRootId: "G0",
    verifierEndpointId: g0.endpointId,
    protocolEpoch: activeConfiguration.epochId,
    outcome: "LOCAL_POSTSTATE_ESTABLISHED",
    operationIntentSha256: predecessor.operationIntentSha256,
    expectedPoststateSha256: predecessor.expectedPoststateSha256,
    resources: predecessor.resources.map(({ resourceId, fence }) => ({ resourceId, fence })),
    readbackSha256: "8".repeat(64),
    independenceEvidenceSha256: "7".repeat(64),
    aenBindingSha256: "6".repeat(64),
    observedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString()
  };
  const mismatchedVerifier = await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "SUBMIT_READBACK", rootId: "A0", payload: readbackPayload, privateKeyPem: a0.privatePem }));
  assert.equal(mismatchedVerifier.ok, false);
  assert.equal(mismatchedVerifier.terminal, "COMMAND_ACTOR_MISMATCH");
  const selfReadbackPayload = { ...readbackPayload, readbackId: `readback_${"5".repeat(32)}`, verifierRootId: "C0", verifierEndpointId: c0.endpointId };
  const selfVerifier = await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "SUBMIT_READBACK", rootId: "C0", payload: selfReadbackPayload, privateKeyPem: c0.privatePem }));
  assert.equal(selfVerifier.ok, false);
  assert.equal(selfVerifier.terminal, "READBACK_SELF_VERIFICATION_FORBIDDEN");
  const readbackResponse = await broker.dispatch(makeCommandEnvelope({ config: activeConfiguration, operation: "SUBMIT_READBACK", rootId: "G0", payload: readbackPayload, privateKeyPem: g0.privatePem }));
  assert.equal(readbackResponse.ok, true);
  const handoffPayload = {
    predecessorLeaseId: predecessor.leaseId,
    successorAcceptanceId: prepareResponse.result.acceptanceId,
    successorClaimSha256: prepareResponse.result.successorClaimSha256,
    successorAuthorizationEnvelopeSha256: prepareResponse.result.successorAuthorizationEnvelopeSha256,
    predecessorCheckpointSha256: "9".repeat(64),
    predecessorReadbackId: readbackResponse.result.readbackId,
    predecessorReadbackReceiptSha256: readbackResponse.result.readbackReceiptSha256
  };
  const handoffEnvelope = makeCommandEnvelope({ config: activeConfiguration, operation: "ATOMIC_HANDOFF", rootId: "C0", payload: handoffPayload, privateKeyPem: c0.privatePem });
  const handoff = await broker.dispatch(handoffEnvelope);
  assert.equal(handoff.ok, true);
  assert.equal(handoff.result.successor.rootId, "A0");
  assert.equal(handoff.result.successor.handoffDualConsent.predecessorAuthorizationEnvelopeSha256, sha256Json(handoffEnvelope));
});

test("MEDIATED activation is impossible while bypass count is nonzero", async () => {
  const candidate = await packageConfig();
  const owner = keyPair();
  const record = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION", protocol: candidate.protocol,
    ownerDecisionId: "owner_sector10_cutover_02", candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), aenApprovalReceiptSha256: "c".repeat(64),
    ownerKeyId: "owner_test_activation_key", ownerPublicKeySpkiSha256: spkiSha256(owner.publicPem),
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(), expiresAtUtc: new Date(Date.now() + 60_000).toISOString(), authorizedResourceIds: ["GUI_SESSION:edgardelacruz"], authorizedDynamicResources: [],
    rootKeys: [], enforcementByResource: [{ resourceId: "GUI_SESSION:edgardelacruz", level: "MEDIATED", bypassCount: 1, evidenceSha256: "d".repeat(64) }], ownerSignatureBase64Url: "x"
  };
  assert.throws(() => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord: record }), /bypassCount=0/u);
});

test("activation enforcement matrix must exactly match authorized resources", async () => {
  const candidate = await packageConfig();
  const owner = keyPair();
  const record = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION", protocol: candidate.protocol,
    ownerDecisionId: "owner_sector10_cutover_matrix_mismatch", candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), aenApprovalReceiptSha256: "c".repeat(64),
    ownerKeyId: "owner_test_activation_key", ownerPublicKeySpkiSha256: spkiSha256(owner.publicPem),
    issuedAtUtc: new Date(Date.now() - 1000).toISOString(), expiresAtUtc: new Date(Date.now() + 60_000).toISOString(), authorizedResourceIds: ["GUI_SESSION:edgardelacruz"], authorizedDynamicResources: [],
    rootKeys: [], enforcementByResource: [{ resourceId: "GENERAL_PASTEBOARD:edgardelacruz", level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "d".repeat(64) }], ownerSignatureBase64Url: "x"
  };
  assert.throws(() => compileActiveConfiguration({ candidate, candidateConfigSha256: "a".repeat(64), packageManifestSha256: "b".repeat(64), ownerPublicKeyPem: owner.publicPem, authorizationRecord: record }), /match the authorized resource set exactly/u);
});

test("W7 active cutover admission binds exact G0 task, epoch, config, authorization and package", async () => {
  const candidate = await packageConfig();
  const config = activeConfig(candidate);
  const g0Key = keyPair();
  config.roots = config.roots.map((root) => root.rootId === "G0" ? { ...root, publicKeyPem: g0Key.publicPem } : root);
  config.activation.aenApprovalReceiptSha256 = "f".repeat(64);
  const unsignedAdmission = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_HOST_AGENT_ACTIVE_CUTOVER_ADMISSION",
    status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0",
    endpointId: config.roots.find(({ rootId }) => rootId === "G0").endpointId,
    taskId: "sector10-g0-active-cutover",
    packageManifestSha256: "b".repeat(64),
    activeConfigSha256: "c".repeat(64),
    authorizationRecordSha256: config.activation.recordSha256,
    aenApprovalReceiptSha256: config.activation.aenApprovalReceiptSha256,
    aenStatusSha256: "d".repeat(64),
    acceptedCustodySha256: "e".repeat(64),
    aenFence: 17,
    epochId: config.epochId,
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    authorizedOperations: ["MATERIALIZE_ACTIVE_RUNTIME", "CUTOVER_ACTIVE_RUNTIME"],
    externalEffectsAuthorized: false
  };
  const admission = { ...unsignedAdmission, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsignedAdmission)), g0Key.privatePem).toString("base64url") };
  assert.equal(validateActiveCutoverAdmission(admission, config, {
    manifestSha256: "b".repeat(64),
    activeConfigSha256: "c".repeat(64),
    authorizationRecordSha256: config.activation.recordSha256
  }).taskId, "sector10-g0-active-cutover");
  assert.throws(() => validateActiveCutoverAdmission({ ...admission, epochId: "epoch_stale_00000000" }, config, {
    manifestSha256: "b".repeat(64),
    activeConfigSha256: "c".repeat(64),
    authorizationRecordSha256: config.activation.recordSha256
  }), /same current epoch/u);
  assert.throws(() => validateActiveCutoverAdmission({ ...admission, aenStatusSha256: "0".repeat(64) }, config, {
    manifestSha256: "b".repeat(64),
    activeConfigSha256: "c".repeat(64),
    authorizationRecordSha256: config.activation.recordSha256
  }), /signature/u);
  assert.throws(() => validateActiveCutoverAdmission({ ...admission, authorizedOperations: ["MATERIALIZE_ACTIVE_RUNTIME", "MATERIALIZE_ACTIVE_RUNTIME"] }, config, {
    manifestSha256: "b".repeat(64), activeConfigSha256: "c".repeat(64), authorizationRecordSha256: config.activation.recordSha256
  }), /unique closed allowlist/u);
  const invertedUnsigned = { ...unsignedAdmission, issuedAtUtc: new Date(Date.now() + 10_000).toISOString(), expiresAtUtc: new Date(Date.now() + 5_000).toISOString() };
  const inverted = { ...invertedUnsigned, signatureBase64Url: sign(null, Buffer.from(canonicalize(invertedUnsigned)), g0Key.privatePem).toString("base64url") };
  assert.throws(() => validateActiveCutoverAdmission(inverted, config, { manifestSha256: "b".repeat(64), activeConfigSha256: "c".repeat(64), authorizationRecordSha256: config.activation.recordSha256 }), /inverted/u);
});

test("W7 cutover only drains the exact quiescent shadow and never restarts an already-current ACTIVE broker", async () => {
  const candidate = await packageConfig();
  const successor = activeConfig(candidate);
  const shadowStatus = {
    ok: true,
    runtimeMode: "CANDIDATE",
    allowActivation: false,
    configCanonicalSha256: sha256Json(candidate),
    executableLeaseCapabilityEnabled: false,
    executableLeasesIssued: false,
    executableLeaseCount: 0,
    resources: candidate.resourceCatalog.filter(({ kind }) => kind !== "DYNAMIC_TEMPLATE").map(({ resourceId }) => ({ resourceId, quarantine: null })),
    leases: [],
    queue: []
  };
  assert.equal(validateActiveCutoverPredecessor(shadowStatus, candidate, successor).terminal, "SECTOR10_EXACT_SHADOW_PREDECESSOR_QUIESCENT");
  assert.throws(() => validateActiveCutoverPredecessor({ ...shadowStatus, runtimeMode: "ACTIVE", allowActivation: true, configCanonicalSha256: sha256Json(successor), executableLeaseCapabilityEnabled: true }, candidate, successor), (error) => error.code === "ACTIVE_RUNTIME_ALREADY_CURRENT");
  assert.throws(() => validateActiveCutoverPredecessor({ ...shadowStatus, leases: [{ leaseId: "unexpected" }] }, candidate, successor), (error) => error.code === "ACTIVE_CUTOVER_PREDECESSOR_NOT_QUIESCENT");
});

test("ACTIVE cutover success receipt is one closed non-effectful restart proof", () => {
  const launchctl = { exitCode: 0, stdoutSha256: "1".repeat(64), stderrSha256: "2".repeat(64) };
  const receipt = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_CUTOVER_RECEIPT", terminal: "SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY",
    packageManifestSha256: "3".repeat(64), activeConfigSha256: "4".repeat(64), authorizationRecordSha256: "5".repeat(64), materializationReceiptSha256: "6".repeat(64), aenCutoverAdmissionSha256: "7".repeat(64), aenStartAdmissionSha256: "a".repeat(64),
    launchAgentLabel: "local.agng.sector10.custodyd", launchAgentPlistPath: "/tmp/sector10.active.plist", predecessorBrokerStatusSha256: "8".repeat(64),
    predecessorServiceReadback: launchctl, bootout: launchctl, canonicalPlistReplacementSha256: "b".repeat(64), bootstrap: launchctl, kickstart: launchctl, serviceReadback: launchctl,
    brokerStatusSha256: "9".repeat(64), runtimeMode: "ACTIVE", allowActivation: true, externalEffectsAuthorized: false, startedAtUtc: "2026-08-15T12:00:00.000Z"
  };
  assert.equal(validateActiveCutoverReceipt(receipt), receipt);
  assert.throws(() => validateActiveCutoverReceipt({ ...receipt, ignored: true }), (error) => error.code === "UNKNOWN_FIELD");
  assert.throws(() => validateActiveCutoverReceipt({ ...receipt, externalEffectsAuthorized: true }), (error) => error.code === "ACTIVE_CUTOVER_RECEIPT_INVALID");
});

test("broker health readback rejects poisoned, wrong-terminal, and malformed journal status", async () => {
  const candidate = await packageConfig();
  const status = {
    ok: true,
    terminal: "SECTOR10_SHADOW_CANDIDATE",
    runtimeMode: "CANDIDATE",
    allowActivation: false,
    configCanonicalSha256: sha256Json(candidate),
    journalHead: { sequence: 1, eventHash: "a".repeat(64) }
  };
  assert.equal(validateBrokerHealthStatus(status, candidate, "CANDIDATE", false), status);
  assert.throws(() => validateBrokerHealthStatus({ ...status, ok: false, terminal: "BROKER_DURABILITY_POISONED" }, candidate, "CANDIDATE", false), (error) => error.code === "BROKER_HEALTH_NOT_GREEN");
  assert.throws(() => validateBrokerHealthStatus({ ...status, terminal: "SECTOR10_RUNTIME_ACTIVE" }, candidate, "CANDIDATE", false), (error) => error.code === "BROKER_HEALTH_NOT_GREEN");
  assert.throws(() => validateBrokerHealthStatus({ ...status, journalHead: { sequence: 0, eventHash: "a".repeat(64) } }, candidate, "CANDIDATE", false), (error) => error.code === "BROKER_HEALTH_JOURNAL_INVALID");
});

test("post-bootout and post-bootstrap failures carry bounded unknown-cutover recovery state", async () => {
  const config = activeConfig(await packageConfig());
  const domain = "gui/501";
  const activeConfigPath = "/tmp/sector10-active-config.json";
  const launchResult = (args) => ({ exitCode: 0, stdout: args[0] === "print" ? `service ${activeConfigPath}` : "", stderr: "", stdoutSha256: "a".repeat(64), stderrSha256: "b".repeat(64) });
  const runWithExpiryAt = async (expirationCheck) => {
    let checks = 0;
    try {
      await executeIrreversibleActiveCutover({
        config,
        domain,
        activePlistPath: "/tmp/sector10-active.plist",
        activeConfigPath,
        revalidateAdmission: () => {
          checks += 1;
          if (checks === expirationCheck) throw Object.assign(new Error("admission expired"), { code: "ACTIVE_ADMISSION_EXPIRED" });
          return new Date("2026-08-15T12:00:00.000Z");
        },
        replaceCanonicalPlist: async () => ({ replacementReceiptSha256: "0".repeat(64) }),
        commitStartPermit: async () => ({ startPermitSha256: "f".repeat(64) }),
        launchctlCaptureFn: async (args) => launchResult(args),
        waitForServiceAbsentFn: async () => ({ absent: true, socketAbsent: true, readback: { exitCode: 1, stdoutSha256: "c".repeat(64), stderrSha256: "d".repeat(64) } }),
        waitForBrokerFn: async () => ({ ok: true, terminal: "SECTOR10_RUNTIME_ACTIVE", runtimeMode: "ACTIVE", allowActivation: true, configCanonicalSha256: sha256Json(config), journalHead: { sequence: 2, eventHash: "e".repeat(64) } })
      });
      assert.fail("expected cutover expiry");
    } catch (error) { return error; }
  };
  const afterBootout = await runWithExpiryAt(2);
  assert.equal(afterBootout.cutoverPhaseState.bootoutAttempted, true);
  assert.equal(afterBootout.cutoverPhaseState.bootstrapAttempted, false);
  const afterBootstrap = await runWithExpiryAt(5);
  assert.equal(afterBootstrap.cutoverPhaseState.bootoutAttempted, true);
  assert.equal(afterBootstrap.cutoverPhaseState.bootstrapAttempted, true);
  assert.equal(afterBootstrap.cutoverPhaseState.kickstartAttempted, false);

  const receiptWorktree = await canonicalScratch("sector10-cutover-recovery-");
  config.worktreeAbsPath = receiptWorktree;
  await mkdir(resolve(receiptWorktree, ".agng/state/sector10/receipts"), { recursive: true, mode: 0o700 });
  const inputs = {
    manifestSha256: "1".repeat(64),
    activeConfigSha256: "2".repeat(64),
    authorizationRecordSha256: "3".repeat(64),
    admission: { exact: "admission" }
  };
  const materialization = { exact: "materialization" };
  const recovery = await recordActiveCutoverRecovery({ config, inputs, materialization, phase: afterBootstrap.cutoverPhaseState, error: afterBootstrap, clock: () => new Date("2026-08-15T12:00:05.000Z") });
  assert.equal(recovery.terminal, "ACTIVE_CUTOVER_OUTCOME_UNKNOWN_RECONCILIATION_REQUIRED");
  assert.equal(recovery.activeProcessMayHaveStarted, true);
  assert.equal(recovery.blindRetryAuthorized, false);
  assert.equal(recovery.outcomeEstablished, false);
  assert.match(recovery.receiptSha256, /^[0-9a-f]{64}$/u);
  assert.equal(JSON.parse(await readFile(recovery.receiptPath, "utf8")).terminal, recovery.terminal);
  const replay = await recordActiveCutoverRecovery({ config, inputs, materialization, phase: afterBootstrap.cutoverPhaseState, error: afterBootstrap, clock: () => new Date("2026-08-15T12:00:05.000Z") });
  assert.equal(replay.receiptPath, recovery.receiptPath);
});

test("ACTIVE cutover drains shadow, replaces the one canonical login plist, seals permit, then bootstraps it", async () => {
  const config = activeConfig(await packageConfig());
  const order = [];
  const canonicalPlistPath = "/Users/edgardelacruz/Library/LaunchAgents/local.agng.sector10.custodyd.plist";
  const activeConfigPath = "/tmp/sector10-active-config.json";
  const cutover = await executeIrreversibleActiveCutover({
    config,
    domain: "gui/501",
    activePlistPath: canonicalPlistPath,
    activeConfigPath,
    revalidateAdmission: () => new Date("2026-08-15T12:00:00.000Z"),
    replaceCanonicalPlist: async () => { order.push("replace-canonical-plist"); return { replacementReceiptSha256: "1".repeat(64) }; },
    commitStartPermit: async (phase) => { assert.equal(phase.canonicalPlistReplacementSha256, "1".repeat(64)); order.push("seal-start-permit"); return { startPermitSha256: "2".repeat(64) }; },
    launchctlCaptureFn: async (args) => {
      order.push(args[0] === "bootstrap" ? `bootstrap:${args[2]}` : args[0]);
      return { exitCode: 0, stdout: args[0] === "print" ? `service ${activeConfigPath}` : "", stderr: "", stdoutSha256: "3".repeat(64), stderrSha256: "4".repeat(64) };
    },
    waitForServiceAbsentFn: async () => { order.push("drain-proven"); return { absent: true, socketAbsent: true, readback: { exitCode: 1, stdoutSha256: "5".repeat(64), stderrSha256: "6".repeat(64) } }; },
    waitForBrokerFn: async () => { order.push("active-broker-readback"); return { ok: true, terminal: "SECTOR10_RUNTIME_ACTIVE", runtimeMode: "ACTIVE", allowActivation: true, configCanonicalSha256: sha256Json(config), journalHead: { sequence: 1, eventHash: "7".repeat(64) } }; }
  });
  assert.deepEqual(order, ["bootout", "drain-proven", "replace-canonical-plist", "seal-start-permit", `bootstrap:${canonicalPlistPath}`, "kickstart", "print", "active-broker-readback"]);
  assert.equal(cutover.phase.canonicalPlistReplacementSha256, "1".repeat(64));
  assert.equal(cutover.phase.startPermitSha256, "2".repeat(64));
});

test("ACTIVE cutover singleton admits one invocation before predecessor readback", async () => {
  const config = activeConfig(await packageConfig());
  config.worktreeAbsPath = await canonicalScratch("sector10-cutover-singleton-");
  await mkdir(resolve(config.worktreeAbsPath, ".agng/state/sector10/receipts"), { recursive: true, mode: 0o700 });
  const bindings = { config, activeConfigSha256: "1".repeat(64), admissionSha256: "2".repeat(64), materializationReceiptSha256: "3".repeat(64), clock: () => new Date("2026-08-15T12:00:00.000Z") };
  const first = await acquireActiveCutoverLock(bindings);
  await assert.rejects(() => acquireActiveCutoverLock(bindings), (error) => error.code === "ACTIVE_CUTOVER_ALREADY_IN_PROGRESS");
  await first.release();
  const successor = await acquireActiveCutoverLock(bindings);
  await successor.release();
});

test("W1 install admission is a closed fresh five-minute capability", async () => {
  const config = await packageConfig();
  const now = new Date("2026-08-15T12:00:00.000Z");
  const admission = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_HOST_AGENT_INSTALL_ADMISSION",
    protocol: config.protocol,
    status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0",
    endpointId: config.roots.find(({ rootId }) => rootId === "G0").endpointId,
    taskId: "sector10-g0-shadow-install",
    epochId: config.epochId,
    aenFence: 19,
    packageManifestSha256: "a".repeat(64),
    aenStatusSha256: "b".repeat(64),
    acceptedCustodySha256: "c".repeat(64),
    issuedAtUtc: "2026-08-15T11:59:00.000Z",
    expiresAtUtc: "2026-08-15T12:04:00.000Z",
    authorizedOperations: ["MATERIALIZE_SHADOW_RUNTIME", "START_SHADOW_RUNTIME"],
    externalEffectsAuthorized: false
  };
  assert.equal(validateInstallAdmission(admission, config, "a".repeat(64), now).aenFence, 19);
  assert.throws(() => validateInstallAdmission({ ...admission, ambient: true }, config, "a".repeat(64), now), /unknown fields/u);
  assert.throws(() => validateInstallAdmission({ ...admission, issuedAtUtc: "2026-08-15T12:03:00.000Z", expiresAtUtc: "2026-08-15T12:02:00.000Z" }, config, "a".repeat(64), now), /inverted/u);
  assert.throws(() => validateInstallAdmission({ ...admission, expiresAtUtc: "2026-08-15T12:10:00.000Z" }, config, "a".repeat(64), now), /five-minute bound/u);
  assert.throws(() => validateInstallAdmission({ ...admission, issuedAtUtc: "2026-08-15T12:01:00.000Z", expiresAtUtc: "2026-08-15T12:02:00.000Z" }, config, "a".repeat(64), now), /future-dated/u);
  assert.throws(() => validateInstallAdmission({ ...admission, authorizedOperations: ["MATERIALIZE_SHADOW_RUNTIME", "ARBITRARY_HOST_WRITE"] }, config, "a".repeat(64), now), /bounded W1 allowlist/u);
});

test("W1/W7 effective admission clock cannot be extended by wall-clock rollback during an install", async () => {
  const config = await packageConfig();
  const wallTimes = [
    new Date("2026-08-15T12:00:00.000Z"),
    new Date("2026-08-15T11:59:00.000Z"),
    new Date("2026-08-15T11:58:00.000Z")
  ];
  const monotonicTimes = [10_000, 11_000, 15_001];
  const effectiveNow = makeEffectiveClock(
    () => wallTimes.shift(),
    () => monotonicTimes.shift(),
    "TEST_CLOCK_INVALID",
    "deterministic install"
  );
  const admission = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_HOST_AGENT_INSTALL_ADMISSION",
    protocol: config.protocol,
    status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0",
    endpointId: config.roots.find(({ rootId }) => rootId === "G0").endpointId,
    taskId: "sector10-g0-shadow-install",
    epochId: config.epochId,
    aenFence: 19,
    packageManifestSha256: "a".repeat(64),
    aenStatusSha256: "b".repeat(64),
    acceptedCustodySha256: "c".repeat(64),
    issuedAtUtc: "2026-08-15T11:59:00.000Z",
    expiresAtUtc: "2026-08-15T12:00:05.000Z",
    authorizedOperations: ["MATERIALIZE_SHADOW_RUNTIME", "START_SHADOW_RUNTIME"],
    externalEffectsAuthorized: false
  };
  assert.equal(effectiveNow().toISOString(), "2026-08-15T12:00:01.000Z");
  assert.equal(validateInstallAdmission(admission, config, "a".repeat(64), new Date("2026-08-15T12:00:04.999Z")).aenFence, 19);
  assert.throws(() => validateInstallAdmission(admission, config, "a".repeat(64), effectiveNow()), /stale/u);
});

test("W1 materialized version rejects a different self-consistent package manifest", async () => {
  const root = await canonicalScratch("sector10-manifest-binding-");
  const admitted = resolve(root, "admitted");
  const substituted = resolve(root, "substituted");
  await cp(PACKAGE_ROOT, admitted, { recursive: true, dereference: false });
  await writeFile(resolve(admitted, "MANIFEST.sha256"), await buildManifest(admitted));
  const admittedManifest = await readFile(resolve(admitted, "MANIFEST.sha256"));
  await verifyPackageBoundToManifest(admitted, admittedManifest);

  await cp(admitted, substituted, { recursive: true, dereference: false });
  await writeFile(resolve(substituted, "README.md"), `${await readFile(resolve(substituted, "README.md"), "utf8")}\nsubstitution fixture\n`);
  await writeFile(resolve(substituted, "MANIFEST.sha256"), await buildManifest(substituted));
  const packageVerification = await verifyPackage(substituted);
  assert.equal(packageVerification.installationCodePresent, true);
  assert.equal(packageVerification.hostInstallCapabilityEstablished, false);
  assert.equal(packageVerification.macOSPrerequisitesEstablished, false);
  assert.equal(packageVerification.aenAdmissionEstablished, false);
  assert.equal("installCapableAfterAenAdmission" in packageVerification, false);
  await assert.rejects(
    () => verifyPackageBoundToManifest(substituted, admittedManifest),
    (error) => error.code === "INSTALL_VERSION_MANIFEST_MISMATCH"
  );
});

test("W3 actuator source identity and materialization admission are exact, fresh, and non-effectful", async () => {
  const config = await packageConfig();
  const source = await computeActuatorSourceIdentity(PACKAGE_ROOT);
  const readback = await computeActuatorSourceIdentity(PACKAGE_ROOT);
  assert.match(source.actuatorSourceSha256, /^[0-9a-f]{64}$/u);
  assert.equal(source.actuatorSourceSha256, readback.actuatorSourceSha256);
  assert.equal(source.actuatorSourceFileCount, source.inventory.length);
  assert.equal(source.inventory.every(({ path, sha256 }) => path.startsWith("actuator/") && /^[0-9a-f]{64}$/u.test(sha256)), true);
  const now = new Date("2026-08-15T12:00:00.000Z");
  const admission = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTUATOR_MATERIALIZATION_ADMISSION",
    protocol: config.protocol,
    status: "AEN_TASK_CUSTODY_ACCEPTED_AND_STARTED",
    rootId: "G0",
    endpointId: config.roots.find(({ rootId }) => rootId === "G0").endpointId,
    taskId: "sector10-g0-actuator-materialize",
    epochId: config.epochId,
    aenFence: 23,
    packageManifestSha256: "a".repeat(64),
    actuatorSourceSha256: source.actuatorSourceSha256,
    aenStatusSha256: "b".repeat(64),
    acceptedCustodySha256: "c".repeat(64),
    issuedAtUtc: "2026-08-15T11:59:00.000Z",
    expiresAtUtc: "2026-08-15T12:04:00.000Z",
    authorizedOperations: ["MATERIALIZE_ACTUATOR"],
    externalEffectsAuthorized: false
  };
  assert.equal(validateActuatorMaterializationAdmission(admission, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, now).aenFence, 23);
  assert.throws(() => validateActuatorMaterializationAdmission({ ...admission, ambient: true }, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, now), /unknown fields/u);
  assert.throws(() => validateActuatorMaterializationAdmission({ ...admission, actuatorSourceSha256: "d".repeat(64) }, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, now), /source inventory/u);
  assert.throws(() => validateActuatorMaterializationAdmission({ ...admission, expiresAtUtc: "2026-08-15T12:10:00.000Z" }, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, now), /five-minute bound/u);
  assert.throws(() => validateActuatorMaterializationAdmission(admission, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, new Date("2026-08-15T12:04:00.001Z")), /stale/u);
  assert.throws(() => validateActuatorMaterializationAdmission({ ...admission, authorizedOperations: ["MATERIALIZE_ACTUATOR", "RUN_ACTUATOR"] }, config, { manifestSha256: "a".repeat(64), actuatorSourceSha256: source.actuatorSourceSha256 }, now), /exactly MATERIALIZE_ACTUATOR/u);
  if (process.platform !== "darwin") {
    await assert.rejects(() => materializeActuator({ packageRoot: PACKAGE_ROOT, config, admissionPath: "/not/read/on/non-macos.json", now }), /requires macOS/u);
  }
});

test("W3 seals and reuses one exact signed build artifact before fixed install paths", async () => {
  const temporary = await canonicalScratch("sector10-actuator-seal-");
  const buildRoot = resolve(temporary, "builds", "a".repeat(64));
  const artifactBytes = Buffer.from("bounded signed Mach-O fixture bytes", "utf8");
  const executableSha256 = sha256Bytes(artifactBytes);
  const artifactPath = resolve(buildRoot, "artifacts", executableSha256, "agng-sector10-actuator");
  const recordPath = resolve(buildRoot, "sealed-build-artifact.v1.json");
  await mkdir(dirname(artifactPath), { recursive: true, mode: 0o700 });
  await writeFile(artifactPath, artifactBytes, { flag: "wx", mode: 0o500 });
  await chmod(artifactPath, 0o500);
  const commandReceipt = { commandSha256: "b".repeat(64), exitCode: 0, stdoutSha256: "c".repeat(64), stderrSha256: "d".repeat(64) };
  const record = {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_ACTUATOR_BUILD_ARTIFACT",
    terminal: "ACTUATOR_BUILD_ARTIFACT_SEALED_BEFORE_INSTALL",
    buildInputSha256: "a".repeat(64),
    actuatorSourceSha256: "e".repeat(64),
    artifactPath,
    executableSha256,
    executableSize: artifactBytes.length,
    executableArchitectures: ["arm64"],
    swiftBuild: commandReceipt,
    swiftShowBinPath: commandReceipt,
    codesign: commandReceipt,
    codesignVerify: commandReceipt,
    codesignDisplaySha256: "f".repeat(64),
    lipo: commandReceipt,
    sealedAtUtc: "2026-08-15T12:00:00.000Z",
    externalEffectsAuthorized: false
  };
  await writeFile(recordPath, `${canonicalize(record)}\n`, { flag: "wx", mode: 0o600 });
  const first = await loadActuatorBuildArtifact(recordPath, { buildInputSha256: "a".repeat(64), actuatorSourceSha256: "e".repeat(64), expectedArchitecture: "arm64" });
  const retry = await loadActuatorBuildArtifact(recordPath, { buildInputSha256: "a".repeat(64), actuatorSourceSha256: "e".repeat(64), expectedArchitecture: "arm64" });
  assert.equal(first.recordSha256, sha256Json(record));
  assert.equal(retry.recordSha256, first.recordSha256);
  assert.deepEqual(retry.bytes, artifactBytes);
  await assert.rejects(() => loadActuatorBuildArtifact(recordPath, { buildInputSha256: "a".repeat(64), actuatorSourceSha256: "e".repeat(64), expectedArchitecture: "x86_64" }), (error) => error.code === "ACTUATOR_BUILD_ARTIFACT_INVALID");
  const nonzeroRecordPath = resolve(buildRoot, "nonzero-build-artifact.v1.json");
  const nonzeroRecord = structuredClone(record);
  nonzeroRecord.swiftBuild.exitCode = 1;
  await writeFile(nonzeroRecordPath, `${canonicalize(nonzeroRecord)}\n`, { flag: "wx", mode: 0o600 });
  await assert.rejects(() => loadActuatorBuildArtifact(nonzeroRecordPath, { buildInputSha256: "a".repeat(64), actuatorSourceSha256: "e".repeat(64), expectedArchitecture: "arm64" }), (error) => error.code === "ACTUATOR_BUILD_ARTIFACT_INVALID");

  const fixedPaths = (name) => ({
    versionedExecutablePath: resolve(temporary, name, "versions", "a".repeat(64), "agng-sector10-actuator"),
    stableExecutablePath: resolve(temporary, name, "bin", "agng-sector10-actuator")
  });
  const currentAdmission = () => new Date("2026-08-15T12:00:00.000Z");
  const afterVersion = fixedPaths("crash-after-version");
  await assert.rejects(
    () => installSealedActuatorArtifact({ sealedBuild: retry, ...afterVersion, revalidateAdmission: currentAdmission, afterCheckpoint: async (phase) => { if (phase === "AFTER_VERSIONED_EXECUTABLE") throw Object.assign(new Error("injected crash"), { code: "INJECTED_CRASH" }); } }),
    (error) => error.code === "INJECTED_CRASH"
  );
  const resumedAfterVersion = await installSealedActuatorArtifact({ sealedBuild: retry, ...afterVersion, revalidateAdmission: currentAdmission });
  assert.equal(resumedAfterVersion.versionedExecutable.disposition, "ALREADY_IDENTICAL");
  assert.equal(resumedAfterVersion.stableExecutable.disposition, "CREATED");

  const afterStable = fixedPaths("crash-after-stable");
  await assert.rejects(
    () => installSealedActuatorArtifact({ sealedBuild: retry, ...afterStable, revalidateAdmission: currentAdmission, afterCheckpoint: async (phase) => { if (phase === "AFTER_STABLE_EXECUTABLE") throw Object.assign(new Error("injected crash"), { code: "INJECTED_CRASH" }); } }),
    (error) => error.code === "INJECTED_CRASH"
  );
  const resumedAfterStable = await installSealedActuatorArtifact({ sealedBuild: retry, ...afterStable, revalidateAdmission: currentAdmission });
  assert.equal(resumedAfterStable.versionedExecutable.disposition, "ALREADY_IDENTICAL");
  assert.equal(resumedAfterStable.stableExecutable.disposition, "ALREADY_IDENTICAL");

  const conflict = fixedPaths("conflicting-fixed-output");
  await mkdir(dirname(conflict.stableExecutablePath), { recursive: true, mode: 0o700 });
  await writeFile(conflict.stableExecutablePath, Buffer.from("conflicting fixed executable", "utf8"), { flag: "wx", mode: 0o500 });
  await chmod(conflict.stableExecutablePath, 0o500);
  await assert.rejects(
    () => installSealedActuatorArtifact({ sealedBuild: retry, ...conflict, revalidateAdmission: currentAdmission }),
    (error) => error.code === "ACTUATOR_EXECUTABLE_BYTES_MISMATCH"
  );

  await chmod(artifactPath, 0o700);
  await writeFile(artifactPath, Buffer.from("conflicting rebuilt bytes", "utf8"));
  await chmod(artifactPath, 0o500);
  await assert.rejects(
    () => loadActuatorBuildArtifact(recordPath, { buildInputSha256: "a".repeat(64), actuatorSourceSha256: "e".repeat(64), expectedArchitecture: "arm64" }),
    (error) => ["ACTUATOR_EXECUTABLE_BYTES_MISMATCH", "ACTUATOR_BUILD_ARTIFACT_INVALID"].includes(error.code)
  );

  const source = await readFile(resolve(PACKAGE_ROOT, "src/install.mjs"), "utf8");
  const sealWrite = source.indexOf("await writeExactOrVerify(buildArtifactRecordPath");
  const fixedInstall = source.indexOf("await installSealedActuatorArtifact({ sealedBuild, versionedExecutablePath");
  assert.ok(sealWrite > 0 && fixedInstall > sealWrite, "durable build artifact seal must precede the fixed install helper");
});
