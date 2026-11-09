import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assembleRootAttestations, generateOwnerActivationKey, generateRootAttestation, prepareActiveAuthorization, prepareActiveCutoverAdmission, prepareActiveStartAdmission, prepareActuatorMaterializationAdmission, prepareShadowInstallAdmission, signActiveAuthorization, signActiveCutoverAdmission, signActiveStartAdmission } from "../src/ceremony.mjs";
import { canonicalize, parseJsonStrict, sha256Bytes, sha256Json } from "../src/canonical.mjs";
import { buildManifest } from "../scripts/package-lib.mjs";
import { packageConfig } from "./helpers.mjs";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("closed W2/W7 ceremony generates three root proofs and one Owner-signed authorization without printing secrets", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "sector10-ceremony-"));
  const candidate = await packageConfig();
  const candidatePath = resolve(root, "shadow.candidate.json");
  await writeFile(candidatePath, `${canonicalize(candidate)}\n`, { mode: 0o600 });
  const rootReceipts = {};
  for (const [index, rootId] of ["A0", "C0", "G0"].entries()) {
    rootReceipts[rootId] = await generateRootAttestation({
      candidateConfigPath: candidatePath, rootId, keyId: `sector10_${rootId.toLowerCase()}_test`, attestationEvidenceSha256: String(index + 1).repeat(64),
      privateKeyOutputPath: resolve(root, `${rootId}.private.pem`), publicKeyOutputPath: resolve(root, `${rootId}.public.pem`), attestationOutputPath: resolve(root, `${rootId}.attestation.json`)
    });
    assert.equal(rootReceipts[rootId].privateKeyValueDisclosed, false);
    assert.equal(JSON.stringify(rootReceipts[rootId]).includes("BEGIN PRIVATE KEY"), false);
  }
  const setPath = resolve(root, "root-attestations.json");
  const setReceipt = await assembleRootAttestations({ candidateConfigPath: candidatePath, a0AttestationPath: rootReceipts.A0.attestationPath, c0AttestationPath: rootReceipts.C0.attestationPath, g0AttestationPath: rootReceipts.G0.attestationPath, outputPath: setPath });
  assert.equal(setReceipt.terminal, "ROOT_KEY_ATTESTATION_SET_ASSEMBLED_NOT_OWNER_AUTHORIZED");
  const owner = await generateOwnerActivationKey({ candidateConfigPath: candidatePath, keyId: "owner_sector10_test", privateKeyOutputPath: resolve(root, "owner.private.pem"), publicKeyOutputPath: resolve(root, "owner.public.pem") });
  assert.equal(owner.canonicalAenOwnerKeyEstablished, false);
  assert.equal(JSON.stringify(owner).includes("BEGIN PRIVATE KEY"), false);
  const now = Date.now();
  const manifestPath = resolve(root, "MANIFEST.sha256");
  await writeFile(manifestPath, await buildManifest(PACKAGE_ROOT), { mode: 0o600 });
  const contextBase = { aenStatusSha256: "e".repeat(64), acceptedCustodySha256: "f".repeat(64), aenFence: 11, issuedAtUtc: new Date(now - 1_000).toISOString(), expiresAtUtc: new Date(now + 60_000).toISOString(), externalEffectsAuthorized: false };
  const shadowIntentPath = resolve(root, "shadow-admission.intent.json");
  await writeFile(shadowIntentPath, `${canonicalize({ schemaVersion: "1.0", documentClass: "SECTOR10_SHADOW_INSTALL_ADMISSION_INTENT", ...contextBase, authorizedOperations: ["MATERIALIZE_SHADOW_RUNTIME", "START_SHADOW_RUNTIME"] })}\n`, { mode: 0o600 });
  const shadowAdmission = await prepareShadowInstallAdmission({ candidateConfigPath: candidatePath, manifestPath, intentPath: shadowIntentPath, outputPath: resolve(root, "shadow-admission.json"), now: new Date(now) });
  assert.equal(shadowAdmission.aenAdmissionCryptographicallyVerifiedByThisPackage, false);
  const verifiedPackageRoot = resolve(root, "verified-package");
  await cp(PACKAGE_ROOT, verifiedPackageRoot, { recursive: true, dereference: false });
  await writeFile(resolve(verifiedPackageRoot, "MANIFEST.sha256"), await buildManifest(verifiedPackageRoot));
  const actuatorIntentPath = resolve(root, "actuator-admission.intent.json");
  await writeFile(actuatorIntentPath, `${canonicalize({ schemaVersion: "1.0", documentClass: "SECTOR10_ACTUATOR_MATERIALIZATION_ADMISSION_INTENT", ...contextBase })}\n`, { mode: 0o600 });
  const actuatorAdmission = await prepareActuatorMaterializationAdmission({ packageRoot: verifiedPackageRoot, candidateConfigPath: candidatePath, intentPath: actuatorIntentPath, outputPath: resolve(root, "actuator-admission.json"), now: new Date(now) });
  assert.equal(actuatorAdmission.aenAdmissionCryptographicallyVerifiedByThisPackage, false);
  const guiResourceId = candidate.resourceCatalog.find(({ kind }) => kind === "GUI_SESSION").resourceId;
  const intent = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_RUNTIME_AUTHORIZATION_INTENT", ownerDecisionId: "owner_sector10_test_decision",
    aenApprovalReceiptSha256: "a".repeat(64), ownerKeyId: "owner_sector10_test", issuedAtUtc: new Date(now - 1_000).toISOString(), expiresAtUtc: new Date(now + 60_000).toISOString(),
    authorizedResourceIds: [guiResourceId], authorizedDynamicResources: [],
    enforcementByResource: [{ resourceId: guiResourceId, level: "COOPERATIVE_FENCED", bypassCount: 1, evidenceSha256: "b".repeat(64) }]
  };
  const intentPath = resolve(root, "intent.json");
  await writeFile(intentPath, `${canonicalize(intent)}\n`, { mode: 0o600 });
  const unsignedPath = resolve(root, "authorization.unsigned.json");
  const prepared = await prepareActiveAuthorization({ candidateConfigPath: candidatePath, manifestPath, ownerPublicKeyPath: owner.publicKeyPath, rootAttestationSetPath: setPath, intentPath, outputPath: unsignedPath });
  assert.equal(prepared.terminal, "ACTIVE_AUTHORIZATION_CANONICAL_UNSIGNED_READY_FOR_OWNER");
  const authorizationPath = resolve(root, "authorization.signed.json");
  const signed = await signActiveAuthorization({ candidateConfigPath: candidatePath, manifestPath, ownerPublicKeyPath: owner.publicKeyPath, ownerPrivateKeyPath: owner.privateKeyPath, unsignedAuthorizationPath: unsignedPath, outputPath: authorizationPath, now: new Date(now) });
  assert.equal(signed.terminal, "OWNER_SIGNED_ACTIVE_AUTHORIZATION_VERIFIED_NOT_COMPILED_OR_STARTED");
  assert.equal(signed.ownerSignatureValueDisclosed, false);
  assert.equal(JSON.stringify(signed).includes("BEGIN PRIVATE KEY"), false);
  await assert.rejects(() => signActiveAuthorization({ candidateConfigPath: candidatePath, manifestPath, ownerPublicKeyPath: owner.publicKeyPath, ownerPrivateKeyPath: resolve(PACKAGE_ROOT, "README.md"), unsignedAuthorizationPath: unsignedPath, outputPath: resolve(root, "unsafe-key-auth.json"), now: new Date(now) }), (error) => error.code === "CEREMONY_PRIVATE_KEY_PATH_FORBIDDEN");
  const authorization = parseJsonStrict(await readFile(authorizationPath, "utf8"), "signed authorization readback");
  assert.match(authorization.ownerSignatureBase64Url, /^[A-Za-z0-9_-]{86}$/u);
  const cliPath = resolve(PACKAGE_ROOT, "src/cli.mjs");
  const activeConfigPath = resolve(root, "active.config.json");
  const compiled = spawnSync(process.execPath, [cliPath, "compile-active", "--candidate-config", candidatePath, "--manifest", manifestPath, "--authorization", authorizationPath, "--owner-public-key", owner.publicKeyPath, "--output", activeConfigPath], { encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stdout + compiled.stderr);
  const cutoverIntent = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_CUTOVER_ADMISSION_INTENT", aenStatusSha256: "c".repeat(64), acceptedCustodySha256: "d".repeat(64),
    aenFence: 19, issuedAtUtc: new Date(now - 500).toISOString(), expiresAtUtc: new Date(now + 60_000).toISOString(), authorizedOperations: ["MATERIALIZE_ACTIVE_RUNTIME", "CUTOVER_ACTIVE_RUNTIME"], externalEffectsAuthorized: false
  };
  const cutoverIntentPath = resolve(root, "cutover.intent.json");
  await writeFile(cutoverIntentPath, `${canonicalize(cutoverIntent)}\n`, { mode: 0o600 });
  const unsignedAdmissionPath = resolve(root, "cutover.unsigned.json");
  const preparedAdmission = await prepareActiveCutoverAdmission({ activeConfigPath, manifestPath, authorizationPath, intentPath: cutoverIntentPath, outputPath: unsignedAdmissionPath });
  assert.equal(preparedAdmission.terminal, "ACTIVE_CUTOVER_ADMISSION_CANONICAL_UNSIGNED_READY_FOR_G0");
  const admissionPath = resolve(root, "cutover.signed.json");
  const signedAdmission = await signActiveCutoverAdmission({ activeConfigPath, manifestPath, authorizationPath, g0PrivateKeyPath: rootReceipts.G0.privateKeyPath, unsignedAdmissionPath, outputPath: admissionPath, now: new Date(now) });
  assert.equal(signedAdmission.terminal, "G0_SIGNED_ACTIVE_CUTOVER_ADMISSION_VERIFIED_NOT_EXECUTED");
  assert.equal(signedAdmission.signatureValueDisclosed, false);
  const activeConfigBytes = await readFile(activeConfigPath);
  const activeConfig = parseJsonStrict(activeConfigBytes.toString("utf8"), "compiled ACTIVE fixture");
  const authorizationRecord = parseJsonStrict(await readFile(authorizationPath, "utf8"), "Owner authorization fixture");
  const materializationReceiptPath = resolve(root, "active-materialization.fixture.json");
  const materializationProofPath = resolve(root, "active-materialization-proof.fixture.json");
  const materializationReceipt = {
    schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_RECEIPT", terminal: "SECTOR10_ACTIVE_RUNTIME_MATERIALIZED_NOT_STARTED",
    packageManifestSha256: sha256Bytes(await readFile(manifestPath)), packageVerificationSha256: "1".repeat(64), activeConfigPath, activeConfigSha256: sha256Bytes(activeConfigBytes), activeConfigCanonicalSha256: sha256Json(activeConfig),
    candidateConfigSha256: authorizationRecord.candidateConfigSha256, candidateConfigPath: candidatePath, ownerPublicKeySha256: sha256Bytes(await readFile(owner.publicKeyPath)), ownerPublicKeyPath: owner.publicKeyPath,
    authorizationRecordSha256: sha256Json(authorizationRecord), authorizationPath, admissionPath, materializationProofPath, startAdmissionProofPath: resolve(root, "active-start-admission-proof.fixture.json"),
    startPermitPath: resolve(root, "active-start-permit.fixture.json"), cutoverProofPath: resolve(root, "active-cutover-proof.fixture.json"), launchAgentLabel: "local.agng.sector10.custodyd",
    launchAgentPlistPath: resolve(root, "canonical-launchagent.fixture.plist"), stagedLaunchAgentPlistPath: resolve(root, "staged-launchagent.fixture.plist"), launchAgentPlistSha256: "2".repeat(64),
    runtimeVersionPath: resolve(root, "runtime-version"), nodePath: process.execPath, nodeVersion: process.version, aenCutoverAdmissionSha256: sha256Json(parseJsonStrict(await readFile(admissionPath, "utf8"), "cutover admission fixture")),
    executableLeasesIssued: false, externalEffectsAuthorized: false, materializedAtUtc: new Date(now).toISOString()
  };
  await writeFile(materializationReceiptPath, `${canonicalize(materializationReceipt)}\n`, { mode: 0o600 });
  const materializationProof = { schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_MATERIALIZATION_PROOF_POINTER", activeConfigSha256: materializationReceipt.activeConfigSha256, receiptPath: materializationReceiptPath, receiptSha256: sha256Json(materializationReceipt), externalEffectsAuthorized: false };
  await writeFile(materializationProofPath, `${canonicalize(materializationProof)}\n`, { mode: 0o600 });
  const startIntentPath = resolve(root, "active-start.intent.json");
  await writeFile(startIntentPath, `${canonicalize({ schemaVersion: "1.0", documentClass: "SECTOR10_ACTIVE_START_ADMISSION_INTENT", aenStatusSha256: "3".repeat(64), acceptedCustodySha256: "4".repeat(64), aenFence: 20, issuedAtUtc: new Date(now - 250).toISOString(), expiresAtUtc: new Date(now + 90_000).toISOString(), authorizedOperations: ["CUTOVER_ACTIVE_RUNTIME"], externalEffectsAuthorized: false })}\n`, { mode: 0o600 });
  const unsignedStartPath = resolve(root, "active-start.unsigned.json");
  const preparedStart = await prepareActiveStartAdmission({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath, intentPath: startIntentPath, outputPath: unsignedStartPath });
  assert.equal(preparedStart.terminal, "ACTIVE_START_ADMISSION_CANONICAL_UNSIGNED_READY_FOR_G0");
  const signedStartPath = resolve(root, "active-start.signed.json");
  const signedStart = await signActiveStartAdmission({ activeConfigPath, manifestPath, authorizationPath, materializationReceiptPath, materializationProofPath, g0PrivateKeyPath: rootReceipts.G0.privateKeyPath, unsignedAdmissionPath: unsignedStartPath, outputPath: signedStartPath, now: new Date(now) });
  assert.equal(signedStart.terminal, "G0_SIGNED_ACTIVE_START_ADMISSION_VERIFIED_NOT_EXECUTED");
  assert.equal(signedStart.signatureValueDisclosed, false);
  const ignoredOutput = resolve(root, "must-not-exist.pem");
  const unknown = spawnSync(process.execPath, [cliPath, "generate-owner-key", "--candidate-config", candidatePath, "--key-id", "owner_unknown_flag", "--private-key-output", ignoredOutput, "--public-key-output", resolve(root, "must-not-exist.pub"), "--ignored-authority", "yes"], { encoding: "utf8" });
  assert.notEqual(unknown.status, 0);
  assert.equal(JSON.parse(unknown.stdout).terminal, "CLI_FLAG_UNKNOWN");
  const extra = spawnSync(process.execPath, [cliPath, "verify-config", "ignored-positional", "--config", candidatePath], { encoding: "utf8" });
  assert.notEqual(extra.status, 0);
  assert.equal(JSON.parse(extra.stdout).terminal, "CLI_POSITIONAL_ARGUMENT_INVALID");
  const doctor = spawnSync(process.execPath, [cliPath, "doctor", "--config", candidatePath], { encoding: "utf8" });
  assert.equal(doctor.status, 0, doctor.stdout + doctor.stderr);
  const doctorResult = JSON.parse(doctor.stdout);
  assert.equal(doctorResult.terminal, "SECTOR10_DOCTOR_STATIC_CHECKS_ONLY_HOST_READBACK_REQUIRED");
  assert.equal(doctorResult.terminal.includes("GREEN"), false);
  assert.equal(doctorResult.hostInstallCapabilityEstablished, false);
  const forbiddenCompiledPath = resolve(PACKAGE_ROOT, "forbidden-active-config.json");
  const forbiddenCompile = spawnSync(process.execPath, [cliPath, "compile-active", "--candidate-config", candidatePath, "--manifest", manifestPath, "--authorization", authorizationPath, "--owner-public-key", owner.publicKeyPath, "--output", forbiddenCompiledPath], { encoding: "utf8" });
  assert.notEqual(forbiddenCompile.status, 0);
  assert.equal(JSON.parse(forbiddenCompile.stdout).terminal, "CEREMONY_OUTPUT_FORBIDDEN");
  const resumedOwner = await generateOwnerActivationKey({ candidateConfigPath: candidatePath, keyId: "owner_sector10_test", privateKeyOutputPath: owner.privateKeyPath, publicKeyOutputPath: owner.publicKeyPath });
  assert.equal(resumedOwner.privateKeyFileSha256, owner.privateKeyFileSha256);
  assert.equal(resumedOwner.publicKeySpkiSha256, owner.publicKeySpkiSha256);
  await assert.rejects(() => generateOwnerActivationKey({ candidateConfigPath: candidatePath, keyId: "owner_sector10_retry", privateKeyOutputPath: owner.privateKeyPath, publicKeyOutputPath: resolve(root, "owner.retry.public.pem") }), (error) => error.code === "CEREMONY_EXISTING_OUTPUT_CONFLICT");
  await unlink(rootReceipts.A0.publicKeyPath);
  await unlink(rootReceipts.A0.attestationPath);
  const resumedRoot = await generateRootAttestation({
    candidateConfigPath: candidatePath, rootId: "A0", keyId: "sector10_a0_test", attestationEvidenceSha256: "1".repeat(64),
    privateKeyOutputPath: rootReceipts.A0.privateKeyPath, publicKeyOutputPath: rootReceipts.A0.publicKeyPath, attestationOutputPath: rootReceipts.A0.attestationPath
  });
  assert.equal(resumedRoot.privateKeyFileSha256, rootReceipts.A0.privateKeyFileSha256);
  assert.equal(resumedRoot.attestationSha256, rootReceipts.A0.attestationSha256);
  const orphanRootPrivate = resolve(root, "orphan-root.private.pem");
  await writeFile(orphanRootPrivate, await readFile(rootReceipts.A0.privateKeyPath), { mode: 0o600 });
  await assert.rejects(() => generateRootAttestation({ candidateConfigPath: candidatePath, rootId: "A0", keyId: "sector10_a0_orphan", attestationEvidenceSha256: "1".repeat(64), privateKeyOutputPath: orphanRootPrivate, publicKeyOutputPath: resolve(root, "orphan-root.public.pem"), attestationOutputPath: resolve(root, "orphan-root.attestation.json") }), (error) => error.code === "CEREMONY_ORPHAN_PRIVATE_KEY_CONFLICT");
  const orphanOwnerPrivate = resolve(root, "orphan-owner.private.pem");
  await writeFile(orphanOwnerPrivate, await readFile(owner.privateKeyPath), { mode: 0o600 });
  await assert.rejects(() => generateOwnerActivationKey({ candidateConfigPath: candidatePath, keyId: "owner_sector10_orphan", privateKeyOutputPath: orphanOwnerPrivate, publicKeyOutputPath: resolve(root, "orphan-owner.public.pem") }), (error) => error.code === "CEREMONY_ORPHAN_PRIVATE_KEY_CONFLICT");
  await assert.rejects(() => generateOwnerActivationKey({ candidateConfigPath: candidatePath, keyId: "owner_sector10_forbidden", privateKeyOutputPath: resolve(PACKAGE_ROOT, "forbidden-owner-private.pem"), publicKeyOutputPath: resolve(root, "owner.forbidden.public.pem") }), (error) => error.code === "CEREMONY_OUTPUT_FORBIDDEN");
  await assert.rejects(() => assembleRootAttestations({ candidateConfigPath: candidatePath, a0AttestationPath: rootReceipts.A0.attestationPath, c0AttestationPath: rootReceipts.C0.attestationPath, g0AttestationPath: rootReceipts.G0.attestationPath, outputPath: resolve(PACKAGE_ROOT, "forbidden-root-set.json") }), (error) => error.code === "CEREMONY_OUTPUT_FORBIDDEN");
});
