#!/usr/bin/env node

import crypto from "node:crypto";
import path from "node:path";
import {
  REQUIRED_ROLES, V2_ARCHIVE_SHA256, V2_MANIFEST_SHA256, SHA256, challengeBytes,
  encodeAddress, exact, fail, isRegular, parseJsonFile, requireSha, requireUtc,
  scanNoSecrets, sha256, shaFile, validateAddress, verifySecp256k1Signature,
  writeCreateOnceJson
} from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const shaFields = (object, fields, label) => { for (const field of fields) requireSha(object?.[field], `${label}.${field}`); };

function validateContinuousPolicy(policy) {
  exact(policy, {
    schemaVersion: "3.0.0",
    documentClass: "FORK_A_CONTINUOUS_SOFTWARE_CUSTODY_ASSURANCE_POLICY",
    status: "CONTINUOUS_SOFTWARE_CUSTODY_ASSURANCE_ACTIVE",
    chainId: "agng-aen-value-1",
    programId: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_V3",
    hardwareDependencyCount: 0,
    secretExportCount: 0
  }, "continuousPolicy");
  const startup = new Set(policy.checks?.startup); const daily = new Set(policy.checks?.daily);
  for (const check of ["FIVE_ADDRESSES", "KEYRING_ENCRYPTION", "KEYRING_PERMISSIONS", "SERVICE_IDENTITY", "POLICY_DIGEST", "BINARY_DIGEST", "PUBLIC_SIGNER_SURFACE_CLOSED", "SINGLE_WRITER"]) if (!startup.has(check)) fail(`continuousPolicy startup check missing ${check}`);
  for (const check of ["PUBLIC_METADATA", "ACCOUNT_NUMBERS_AND_SEQUENCES", "KEYRING_PERMISSIONS", "POLICY_AND_BINARY_DIGESTS", "IDEMPOTENCY_JOURNAL", "PUBLIC_SIGNER_SURFACE_CLOSED", "UNRESOLVED_DRIFT_COUNT"]) if (!daily.has(check)) fail(`continuousPolicy daily check missing ${check}`);
  if (!Number.isInteger(policy.checks?.scheduledChallengeMaximumIntervalHours) || policy.checks.scheduledChallengeMaximumIntervalHours < 1 || policy.checks.scheduledChallengeMaximumIntervalHours > 168) fail("continuousPolicy challenge interval outside 1..168 hours");
  if (!Number.isInteger(policy.checks?.scheduledIsolatedRestoreMaximumIntervalDays) || policy.checks.scheduledIsolatedRestoreMaximumIntervalDays < 1 || policy.checks.scheduledIsolatedRestoreMaximumIntervalDays > 90) fail("continuousPolicy restore interval outside 1..90 days");
  exact(policy.checks, {
    preSign: "REQUIRE_CURRENT_LINEAGE_POLICY_SEQUENCE_APPROVALS_AND_ZERO_REQUIRED_DRIFT",
    postSign: "RECORD_EXACT_SIGNDOC_SIGNATURE_AND_NO_SECRET_MATERIAL",
    postBroadcast: "REQUIRE_AUTHORITATIVE_TX_SEQUENCE_BALANCE_AND_PROJECTION_READBACK"
  }, "continuousPolicy.checks");
  exact(policy.driftLaw, { requiredDriftFreezesNewSigning: true, unknownFreezesAffectedSigner: true, lastGreenReceiptImmutable: true, driftEventCreateOnce: true, recoveryRequiresIndependentAuditAndSuccessorReceipt: true, silentEditForbidden: true }, "continuousPolicy.driftLaw");
  exact(policy.retention, { hashChainedJournal: true, challengePrivateMaterialCount: 0, receiptRetentionMode: "IMMUTABLE_PUBLIC_ONLY_METADATA" }, "continuousPolicy.retention");
}

function validate(manifestFile, evidenceFile, continuousPolicyFile) {
  for (const [file, label] of [[manifestFile, "manifest"], [evidenceFile, "evidence"], [continuousPolicyFile, "continuous policy"]]) isRegular(file, label);
  const manifest = parseJsonFile(manifestFile); const evidence = parseJsonFile(evidenceFile); const continuousPolicy = parseJsonFile(continuousPolicyFile);
  scanNoSecrets([manifestFile, evidenceFile, continuousPolicyFile]);

  exact(manifest, { schemaVersion: "3.0.0", documentClass: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_MANIFEST", status: "POST_DEPLOYMENT_SOFTWARE_CUSTODY_MANIFEST_SEALED", profile: "AGNG_AEN_VALUE_V1", chainId: "agng-aen-value-1", custodyMode: "ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM" }, "manifest");
  exact(manifest.predecessor, { v2ArchiveSha256: V2_ARCHIVE_SHA256, v2ManifestSha256: V2_MANIFEST_SHA256, focusedCustodyStatus: "OWNER_ACCEPTED_SOFTWARE_ONLY_PRODUCTION_CUSTODY_GREEN", publicDeploymentStatus: "FORK_A_PUBLIC_DEPLOYMENT_GREEN_SOFTWARE_ONLY_CUSTODY", actualPredecessorBytesVerified: true }, "manifest.predecessor");
  shaFields(manifest.predecessor, ["focusedCustodyReceiptSha256", "publicDeploymentResultSha256"], "manifest.predecessor");
  exact(manifest.liveChain, { chainIdMatches: true, heightContinuityVerified: true, publicRpcHealthVerified: true }, "manifest.liveChain");
  shaFields(manifest.liveChain, ["genesisSha256", "binarySha256", "networkReadbackSha256"], "manifest.liveChain");
  if (!/^[0-9a-fA-F]{64}$/.test(manifest.liveChain?.appHash || "") || !/^[0-9a-fA-F]{64}$/.test(manifest.liveChain?.latestBlockHash || "") || !/^[1-9][0-9]*$/.test(manifest.liveChain?.latestHeight || "")) fail("manifest.liveChain app hash, block hash, or height invalid");
  exact(manifest.lineage, { currentLineageVerified: true }, "manifest.lineage");
  shaFields(manifest.lineage, ["step1BindingSha256", "step3ExecutableFreezeSha256", "step4AcceptanceSha256"], "manifest.lineage");
  exact(manifest.backend, { implementation: "AGNG_CHAIN_NATIVE_COSMOS_SDK_COMPATIBLE_SOFTWARE_KEYRING", persistent: true, encryptedAtRest: true, headlessCompatible: true, testOrMemoryBackend: false, plaintextSecretStorage: false, publicInboundSignerApi: false, singleWriter: true, leastPrivilegeVerified: true, fiveIsolatedLogicalScopes: true }, "manifest.backend");
  if (!["file", "pass", "OTHER_VERIFIED_SOFTWARE_ONLY"].includes(manifest.backend?.backendName)) fail("manifest.backend.backendName not admitted");
  shaFields(manifest.backend, ["signerHomeSetSha256", "serviceIdentitySetSha256"], "manifest.backend");
  exact(manifest.policy, { onChainMultisig: false, chainSignatureThreshold: 1, policyQuorumMisrepresentedAsMultisig: false, defaultDeny: true, signDocFieldsBound: true, idempotencyAndReplayProtection: true, rateAndAmountLimits: true, unknownOutcomeQuarantine: true, zeroMutationOnRejectedIntent: true }, "manifest.policy");
  requireSha(manifest.policy?.policySha256, "manifest.policy.policySha256");
  if (!Number.isInteger(manifest.policy?.policyApprovalThreshold) || manifest.policy.policyApprovalThreshold < 2 || !Number.isInteger(manifest.policy?.policyApprovalPrincipalCount) || manifest.policy.policyApprovalPrincipalCount < manifest.policy.policyApprovalThreshold) fail("manifest policy approval quorum invalid");

  if (!Array.isArray(manifest.roles) || manifest.roles.length !== 5) fail("manifest.roles must contain exactly five rows");
  const actualRoles = manifest.roles.map((role) => role.allocationClass).sort();
  if (actualRoles.join("\n") !== [...REQUIRED_ROLES].sort().join("\n") || new Set(actualRoles).size !== 5) fail("manifest role set mismatch");
  const addresses = new Set(); const publicKeys = new Set(); const aliases = new Set(); const signerScopes = new Set(); const challengeRows = [];
  for (const role of manifest.roles) {
    const label = `manifest.roles.${role.allocationClass}`;
    validateAddress(role.accountAddress, `${label}.accountAddress`);
    if (addresses.has(role.accountAddress)) fail(`duplicate role address ${role.accountAddress}`); addresses.add(role.accountAddress);
    exact(role, { algorithm: "eth_secp256k1", addressMatchesStep1: true, addressMatchesGenesis: true, addressMatchesV2CustodyReceipt: true, addressMatchesV2DeploymentResult: true, addressMatchesLiveChain: true, addressMatchesKeyring: true, publicKeyAddressBindingVerifiedByAgngCodec: true, challengeSignatureVerified: true }, label);
    if (!/^(02|03)[0-9a-f]{64}$/.test(role.publicKeyHex || "")) fail(`${label}.publicKeyHex invalid`);
    if (publicKeys.has(role.publicKeyHex)) fail("role public keys must be unique"); publicKeys.add(role.publicKeyHex);
    if (!/^[0-9]+$/.test(role.accountNumber || "") || !/^[0-9]+$/.test(role.sequence || "")) fail(`${label} accountNumber/sequence invalid`);
    shaFields(role, ["keyAliasSha256", "signerScopeSha256", "agngCodecReceiptSha256", "challengeSha256", "signatureSha256"], label);
    if (aliases.has(role.keyAliasSha256) || signerScopes.has(role.signerScopeSha256)) fail("role aliases and signer scopes must be distinct"); aliases.add(role.keyAliasSha256); signerScopes.add(role.signerScopeSha256);
    exact(role.challenge, { domain: "AGNG_POST_DEPLOYMENT_SOFTWARE_CUSTODY_CHALLENGE_V3", allocationClass: role.allocationClass, accountAddress: role.accountAddress, publicKeySha256: sha256(Buffer.from(role.publicKeyHex, "hex")), chainId: "agng-aen-value-1", appHash: manifest.liveChain.appHash, height: manifest.liveChain.latestHeight, publicDeploymentResultSha256: manifest.predecessor.publicDeploymentResultSha256, step1BindingSha256: manifest.lineage.step1BindingSha256, policySha256: manifest.policy.policySha256 }, `${label}.challenge`);
    if (!/^[0-9a-f]{64}$/.test(role.challenge?.nonceHex || "")) fail(`${label}.challenge.nonceHex invalid`);
    requireUtc(role.challenge?.issuedAtUtc, `${label}.challenge.issuedAtUtc`); requireUtc(role.challenge?.expiresAtUtc, `${label}.challenge.expiresAtUtc`);
    if (Date.parse(role.challenge.expiresAtUtc) <= Date.parse(role.challenge.issuedAtUtc)) fail(`${label} challenge expiry is not after issue time`);
    const bytes = challengeBytes(role.challenge);
    if (role.challengeSha256 !== sha256(bytes)) fail(`${label}.challengeSha256 does not match canonical bytes`);
    if (role.signatureSha256 !== sha256(Buffer.from(role.signatureHex || "", "hex"))) fail(`${label}.signatureSha256 mismatch`);
    verifySecp256k1Signature(role.publicKeyHex, role.signatureEncoding, role.signatureHex, bytes, label);
    challengeRows.push(`${role.allocationClass}  ${role.accountAddress}  ${role.challengeSha256}  ${role.signatureSha256}\n`);
  }
  if (manifest.challengeSetSha256 !== sha256(Buffer.from(challengeRows.sort().join("")))) fail("manifest.challengeSetSha256 mismatch");

  exact(manifest.recovery, { unlockMaterialStoredSeparately: true, isolatedNetworkDisabledRestorePassed: true, fiveAddressReadbackPassed: true, fiveFreshRecoveryChallengesPassed: true, temporaryPrivateMaterialDestroyed: true, unattendedRestartPassed: true, corruptBundleDenied: true, failedUnlockDenied: true, stalePolicyDenied: true, wrongUidOrHomeDenied: true, twoWriterDenied: true }, "manifest.recovery");
  shaFields(manifest.recovery, ["encryptedBundleSetSha256", "freezeRevokeSuccessorProcedureSha256"], "manifest.recovery");
  exact(manifest.continuousAssurance, { startupChecksInstalled: true, dailyChecksInstalled: true, scheduledChallengeChecksInstalled: true, scheduledRestoreChecksInstalled: true, preSignCurrentnessInstalled: true, postBroadcastReadbackInstalled: true, requiredDriftFreezesNewSigning: true, immutableDriftEvents: true, successorReceiptRequired: true }, "manifest.continuousAssurance");
  requireSha(manifest.continuousAssurance?.policySha256, "manifest.continuousAssurance.policySha256");
  validateContinuousPolicy(continuousPolicy);
  if (shaFile(continuousPolicyFile) !== manifest.continuousAssurance.policySha256) fail("continuous policy file digest does not match manifest");
  exact(manifest.security, { softwareOnly: true, hardwareDependencyCount: 0, hardwareCeremonyRequired: false, secretExportCount: 0, repositorySecretCount: 0, logSecretCount: 0, evidenceSecretCount: 0, promptOrChatSecretCount: 0, modulePrivateKeyCount: 0, hardwareEquivalenceClaim: false, coldStorageClaim: false, sharedHostRiskAcknowledged: true }, "manifest.security");
  requireUtc(manifest.createdAtUtc, "manifest.createdAtUtc");

  exact(evidence, {
    schemaVersion: "3.0.0", documentClass: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_EVIDENCE", status: "POST_DEPLOYMENT_CUSTODY_INDEPENDENT_AUDIT_GREEN",
    manifestSha256: shaFile(manifestFile), custodyMode: manifest.custodyMode, onChainMultisig: false, chainSignatureThreshold: 1, policyApprovalThreshold: manifest.policy.policyApprovalThreshold,
    keyBackedRoleCount: 5, addressMatchCount: 5, validSoftwareChallengeSignatureCount: 5, keyringEncryptedAtRestCount: 5, recoveryAddressMatchCount: 5,
    softwareOnly: true, hardwareDependencyCount: 0, secretExportCount: 0, unresolvedDriftCount: 0, independentAuditMismatchCount: 0, continuousAssuranceActive: true
  }, "evidence");
  shaFields(evidence, ["implementationReceiptSha256", "independentAuditReceiptSha256"], "evidence");
  if (typeof evidence.implementationExecutionId !== "string" || evidence.implementationExecutionId.length < 8 || typeof evidence.auditExecutionId !== "string" || evidence.auditExecutionId.length < 8 || evidence.implementationExecutionId === evidence.auditExecutionId) fail("implementation and audit execution IDs must be nonempty and distinct");
  if (evidence.implementationReceiptSha256 === evidence.independentAuditReceiptSha256) fail("implementation and independent audit receipt digests must be distinct");
  requireUtc(evidence.createdAtUtc, "evidence.createdAtUtc");
  return { manifest, evidence, manifestSha256: shaFile(manifestFile), evidenceSha256: shaFile(evidenceFile), continuousPolicySha256: shaFile(continuousPolicyFile) };
}

if (process.argv.includes("--self-test")) {
  const address = encodeAddress(new Array(20).fill(7)); validateAddress(address, "self-test address");
  const pair = crypto.generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  const spki = pair.publicKey.export({ format: "der", type: "spki" });
  const compressed = crypto.ECDH.convertKey(spki.subarray(spki.length - 65), "secp256k1", undefined, undefined, "compressed");
  const challenge = { domain: "AGNG_POST_DEPLOYMENT_SOFTWARE_CUSTODY_CHALLENGE_V3", allocationClass: REQUIRED_ROLES[0], accountAddress: address, publicKeySha256: sha256(compressed), chainId: "agng-aen-value-1", appHash: "0".repeat(64), height: "1", publicDeploymentResultSha256: "1".repeat(64), step1BindingSha256: "2".repeat(64), policySha256: "3".repeat(64), nonceHex: "4".repeat(64), issuedAtUtc: "2026-08-11T00:00:00Z", expiresAtUtc: "2026-08-12T00:00:00Z" };
  const bytes = challengeBytes(challenge); const signature = crypto.sign("sha256", bytes, { key: pair.privateKey, dsaEncoding: "ieee-p1363" });
  verifySecp256k1Signature(compressed.toString("hex"), "IEEE_P1363_64", signature.toString("hex"), bytes, "self-test");
  process.stdout.write("POST_DEPLOYMENT_CUSTODY_FINALIZER_SELF_TEST_PASS\n"); process.exit(0);
}

const manifestFile = argument("--manifest"); const evidenceFile = argument("--evidence"); const continuousPolicyFile = argument("--continuous-policy"); const outputDirectory = argument("--output");
if (!manifestFile || !evidenceFile || !continuousPolicyFile || !outputDirectory) fail("usage: --manifest <json> --evidence <json> --continuous-policy <json> --output <new-directory>");
const result = validate(path.resolve(manifestFile), path.resolve(evidenceFile), path.resolve(continuousPolicyFile));
const receipt = {
  schemaVersion: "3.0.0",
  documentClass: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_GREEN_RECEIPT",
  status: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_GREEN_FAST_PATH",
  custodyMode: "ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM",
  manifestSha256: result.manifestSha256,
  evidenceSha256: result.evidenceSha256,
  continuousAssurancePolicySha256: result.continuousPolicySha256,
  chainId: "agng-aen-value-1",
  liveAppHash: result.manifest.liveChain.appHash,
  liveHeightAtFinalization: result.manifest.liveChain.latestHeight,
  addressMatchCount: 5,
  validSoftwareChallengeSignatureCount: 5,
  keyringEncryptedAtRestCount: 5,
  recoveryAddressMatchCount: 5,
  onChainMultisig: false,
  chainSignatureThreshold: 1,
  policyApprovalThreshold: result.manifest.policy.policyApprovalThreshold,
  implementationExecutionId: result.evidence.implementationExecutionId,
  independentAuditExecutionId: result.evidence.auditExecutionId,
  secretExportCount: 0,
  hardwareDependencyCount: 0,
  unresolvedDriftCount: 0,
  continuousAssuranceActive: true,
  optionalTrueMultisigSelected: false,
  effect: "PUBLIC_EVIDENCE_FINALIZATION_ONLY_NO_TRANSACTION_NO_BALANCE_CHANGE"
};
const written = writeCreateOnceJson(path.resolve(outputDirectory), "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_GREEN_RECEIPT.v3.json", receipt);
process.stdout.write(`${JSON.stringify({ status: receipt.status, ...written }, null, 2)}\n`);
