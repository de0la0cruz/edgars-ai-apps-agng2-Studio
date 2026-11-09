import { createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, lstatSync, realpathSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { PACKAGE_ROOT, PROTOCOL_VERSION, SHA256_RE } from "./constants.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson } from "./security.mjs";
import { assertRootOwnedRegular, assertRootOwnedTree, verifyInstalledManifestSync } from "./trust.mjs";

const STAGE_RECEIPT = "/var/db/agng-owner-mobile-bridge/root-stage-receipt.v2.json";

export async function runBootstrapProbe(configuration, originalCommand, now = new Date()) {
  if (typeof originalCommand !== "string" || originalCommand.length > 160 || /[\r\n\0]/.test(originalCommand)) throw new Error("SSH_COMMAND_REJECTED");
  const match = /^probe ([0-9a-f]{64})$/.exec(originalCommand);
  if (!match) throw new Error("GATEWAY_NOT_FINAL_SEALED_PROBE_ONLY");
  if (!existsSync(STAGE_RECEIPT)) throw new Error("ROOT_STAGE_RECEIPT_UNAVAILABLE");
  assertRootOwnedRegular(STAGE_RECEIPT, "Root stage receipt", 0o022);
  const receiptBytes = await readFile(STAGE_RECEIPT);
  const receipt = parseStrictJson(receiptBytes.toString("utf8"), "Root stage receipt");
  validateRootStageReceipt(receipt, configuration);
  const uid = process.geteuid?.();
  if (uid !== receipt.gatewayUid || uid === receipt.c0Uid || uid === 0) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  if (realpathSync(PACKAGE_ROOT) !== receipt.installedSourceRoot || process.execPath !== receipt.nodeExecutablePath) throw new Error("GATEWAY_SOURCE_NOT_ROOT_SEALED");
  assertRootOwnedTree(receipt.installedSourceRoot);
  verifyInstalledManifestSync(receipt.installedSourceRoot, receipt.packageManifestSha256);
  if (sha256(readFileSync(receipt.nodeExecutablePath)) !== receipt.nodeExecutableSha256 || sha256(readFileSync(resolve(receipt.installedSourceRoot, "scripts/forced-command.sh"))) !== receipt.forcedCommandSha256) throw new Error("ROOT_STAGE_EXECUTABLE_DIGEST_MISMATCH");
  const keyStat = lstatSync(receipt.signingPrivateKeyPath);
  if (!keyStat.isFile() || keyStat.isSymbolicLink() || keyStat.uid !== receipt.gatewayUid || (keyStat.mode & 0o077) !== 0 || keyStat.nlink !== 1) throw new Error("ROOT_STAGE_SIGNING_KEY_INVALID");
  const privateKey = createPrivateKey(await readFile(receipt.signingPrivateKeyPath, "utf8"));
  const derivedPublic = createPublicKey(privateKey).export({ type: "spki", format: "pem" });
  if (sha256(Buffer.from(derivedPublic)) !== receipt.decisionPublicKeySha256) throw new Error("ROOT_STAGE_SIGNING_KEY_BINDING_MISMATCH");
  const payload = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_RESTRICTED_SSH_PROBE_PAYLOAD",
    protocol: PROTOCOL_VERSION,
    terminal: "RESTRICTED_SSH_GATEWAY_PROBE_GREEN_NOT_OPERATIONAL",
    probeNonce: match[1],
    probedAtUtc: now.toISOString(),
    stageReceiptSha256: sha256(receiptBytes),
    packageManifestSha256: receipt.packageManifestSha256,
    hostConfigSha256: receipt.hostConfigSha256,
    policySha256: receipt.policySha256,
    gatewayUid: receipt.gatewayUid,
    installedSourceRoot: receipt.installedSourceRoot,
    ambientExternalEffectsAuthorized: false,
    requestScopedExecutiveCapabilityEnabled: false,
    e4Established: false,
    custodyTransferred: false,
    operationalGatewayEnabled: false,
  };
  const signatureBase64url = sign(null, Buffer.from(canonicalJson(payload)), privateKey).toString("base64url");
  return {
    payload,
    signatureAlgorithm: "Ed25519",
    signerPublicKeySha256: receipt.decisionPublicKeySha256,
    signatureBase64url,
  };
}

export function validateRootStageReceipt(receipt, configuration) {
  assertExactKeys(receipt, [
    "schemaVersion", "documentClass", "state", "packageManifestSha256", "hostConfigSha256", "policySha256", "rootStagePlanSha256",
    "worktreeAbsPath", "installedSourceRoot", "nodeExecutablePath", "nodeExecutableSha256", "forcedCommandSha256",
    "gatewayAccountName", "gatewayUid", "gatewayGid", "c0Uid", "requestSpool", "decisionSpool", "signingPrivateKeyPath",
    "decisionPublicKeyPem", "decisionPublicKeySha256", "tailscaleIpv4", "iphoneTailscaleIpv4", "expectedTailnetName",
    "sshHostKeySha256", "bridgePublicKeySha256", "ambientExternalEffectsAuthorized", "requestScopedMobileExecutionAuthorized", "ownerUnderstandsPhoneApproveExecutes", "perEffectDesktopApprovalRequiredAfterRatification", "mobileDelegationId", "mobileDelegationPolicySha256", "effectRegistrySha256", "executionSpool", "aenSourceRoot", "aenSourceManifestSha256", "aenDatabasePath", "aenOwnerKeyDir", "aenExecutiveMigrationSha256", "stagedAtUtc",
  ], [], "Root stage receipt");
  if (receipt.schemaVersion !== "2.0" || receipt.documentClass !== "C0_OWNER_MOBILE_ROOT_STAGE_RECEIPT" || receipt.state !== "ROOT_GATEWAY_STAGED_NOT_TRUSTED" || receipt.gatewayAccountName !== "_agngmobile" || receipt.ambientExternalEffectsAuthorized !== false || receipt.requestScopedMobileExecutionAuthorized !== true || receipt.ownerUnderstandsPhoneApproveExecutes !== true || receipt.perEffectDesktopApprovalRequiredAfterRatification !== false || !/^omd_[0-9a-f]{32}$/.test(receipt.mobileDelegationId) || !isIsoUtc(receipt.stagedAtUtc)) throw new Error("ROOT_STAGE_RECEIPT_IDENTITY_MISMATCH");
  for (const digest of [receipt.packageManifestSha256, receipt.hostConfigSha256, receipt.policySha256, receipt.rootStagePlanSha256, receipt.nodeExecutableSha256, receipt.forcedCommandSha256, receipt.decisionPublicKeySha256, receipt.bridgePublicKeySha256, receipt.mobileDelegationPolicySha256, receipt.effectRegistrySha256, receipt.aenSourceManifestSha256, receipt.aenExecutiveMigrationSha256]) if (!SHA256_RE.test(digest)) throw new Error("ROOT_STAGE_RECEIPT_DIGEST_MALFORMED");
  if (receipt.hostConfigSha256 !== configuration.digests.host || receipt.policySha256 !== configuration.digests.policy || receipt.mobileDelegationPolicySha256 !== receipt.policySha256 || receipt.worktreeAbsPath !== configuration.host.worktreeAbsPath || receipt.installedSourceRoot !== configuration.host.trustedGateway.installedSourceRoot || receipt.nodeExecutablePath !== resolve(receipt.installedSourceRoot, "runtime/node") || receipt.executionSpool !== configuration.host.trustedExecutor.executionSpool || receipt.aenDatabasePath !== configuration.host.aen.databaseAbsPath || receipt.aenOwnerKeyDir !== "/Users/edgardelacruz/.aen-mesh/owner") throw new Error("ROOT_STAGE_RECEIPT_CONFIGURATION_MISMATCH");
  return receipt;
}
