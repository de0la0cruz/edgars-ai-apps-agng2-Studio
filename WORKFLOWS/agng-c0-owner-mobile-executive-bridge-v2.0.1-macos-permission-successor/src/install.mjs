import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, publishNoClobber, sha256, sha256Json } from "./canonical.mjs";
import { PACKAGE_ROOT, SHA256_RE } from "./constants.mjs";
import { parseStrictJson, assertExactKeys, isIsoUtc, parseTailscaleIpv4 } from "./security.mjs";
import { createRuntimeTree } from "./state.mjs";
import { doctor } from "./doctor.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";
import { assertRootOwnedTree, verifyInstalledManifestSync } from "./trust.mjs";

export async function installLocal(configuration, checklistPath) {
  if (!configuration.trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  const { realpathSync } = await import("node:fs");
  if (realpathSync(PACKAGE_ROOT) !== configuration.trust.installedSourceRoot) throw new Error("LOCAL_INSTALL_MUST_USE_ROOT_SEALED_SOURCE");
  assertRootOwnedTree(configuration.trust.installedSourceRoot);
  verifyInstalledManifestSync(configuration.trust.installedSourceRoot, configuration.trust.packageManifestSha256);
  const verification = await verifyPackage(PACKAGE_ROOT, { allowedUnlisted: ["runtime/node"] });
  const manifestPath = resolve(PACKAGE_ROOT, "MANIFEST.sha256");
  if (!existsSync(manifestPath)) throw new Error("PACKAGE_MANIFEST_UNAVAILABLE");
  const manifestBytes = await readFile(manifestPath);
  const manifestSha256 = sha256(manifestBytes);
  const checklistBytes = await readFile(checklistPath);
  const checklist = parseStrictJson(checklistBytes.toString("utf8"), "Owner install checklist");
  validateChecklist(checklist, configuration, manifestSha256);
  if (configuration.trust.packageManifestSha256 !== manifestSha256 ||
      configuration.trust.ownerChecklistSha256 !== sha256(checklistBytes) || configuration.trust.policySha256 !== configuration.digests.policy ||
      configuration.trust.effectRegistrySha256 !== checklist.effectRegistrySha256 || configuration.trust.aenSourceManifestSha256 !== checklist.aenSourceManifestSha256 ||
      configuration.trust.aenExecutiveMigrationSha256 !== checklist.aenExecutiveMigrationSha256 ||
      sha256(await readFile(resolve(PACKAGE_ROOT, configuration.host.aen.executiveMigration))) !== checklist.aenExecutiveMigrationSha256) {
    throw new Error("ROOT_TRUST_INSTALL_BINDING_MISMATCH");
  }
  const preflight = await doctor(configuration);
  const allowedPreinstallFailures = new Set(["RUNTIME_ROOT_MODE", "FRESH_C0_OPERATION_CONTEXT"]);
  const blocking = preflight.checks.filter((check) => check.required && !check.pass && !allowedPreinstallFailures.has(check.id));
  if (blocking.length) throw new Error(`HOST_PREFLIGHT_BLOCKED:${blocking.map((check) => check.id).join(",")}`);
  const paths = await createRuntimeTree(configuration);
  const receipt = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_LOCAL_INSTALL_RECEIPT",
    protocol: configuration.host.protocol,
    state: "LOCAL_EXECUTIVE_HELPER_STAGED",
    installedAtUtc: new Date().toISOString(),
    packageManifestSha256: manifestSha256,
    packageVerificationState: verification.state,
    ownerChecklistSha256: sha256(checklistBytes),
    hostConfigSha256: configuration.digests.host,
    policyConfigSha256: configuration.digests.policy,
    bridgeRoot: paths.root,
    rootTrustSha256: configuration.trust.sha256,
    transport: "OPENSSH_OVER_TAILSCALE",
    shortcutInstalledByThisCommand: false,
    authorizedKeyInstalledByThisCommand: false,
    rootTrustPresent: true,
    liveSmokeGreen: false,
    ambientExternalEffectsAuthorized: false,
    requestScopedExecutionCapabilityStaged: true,
    mobileDelegationActive: false,
    perEffectDesktopApprovalRequiredAfterRatification: false,
    surfacesUnparked: false,
  };
  const path = resolve(paths.root, "install-receipt.v2.json");
  if (existsSync(path)) {
    const existing = parseStrictJson(await readFile(path, "utf8"), "Existing install receipt");
    if (existing.packageManifestSha256 === manifestSha256 && existing.ownerChecklistSha256 === receipt.ownerChecklistSha256) return { ...existing, idempotentReplay: true };
    throw new Error("INSTALL_RECEIPT_CONFLICT");
  }
  await publishNoClobber(path, canonicalJson(receipt));
  return receipt;
}

export async function assertOperationalInstall(configuration) {
  if (!configuration.trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  const { realpathSync } = await import("node:fs");
  if (realpathSync(PACKAGE_ROOT) !== configuration.trust.installedSourceRoot) throw new Error("OPERATIONAL_CLI_MUST_USE_ROOT_SEALED_SOURCE");
  assertRootOwnedTree(configuration.trust.installedSourceRoot);
  verifyInstalledManifestSync(configuration.trust.installedSourceRoot, configuration.trust.packageManifestSha256);
  const receiptPath = resolve(configuration.paths.runtimeRoot, "install-receipt.v2.json");
  if (!existsSync(receiptPath)) throw new Error("LOCAL_INSTALL_RECEIPT_UNAVAILABLE");
  const receipt = parseStrictJson(await readFile(receiptPath, "utf8"), "Local install receipt");
  const manifestSha256 = sha256(await readFile(resolve(PACKAGE_ROOT, "MANIFEST.sha256")));
  if (receipt.documentClass !== "C0_OWNER_MOBILE_LOCAL_INSTALL_RECEIPT" || receipt.state !== "LOCAL_EXECUTIVE_HELPER_STAGED" ||
      receipt.packageManifestSha256 !== manifestSha256 || receipt.rootTrustSha256 !== configuration.trust.sha256 ||
      receipt.ambientExternalEffectsAuthorized !== false || receipt.requestScopedExecutionCapabilityStaged !== true ||
      receipt.mobileDelegationActive !== false || receipt.perEffectDesktopApprovalRequiredAfterRatification !== false || receipt.surfacesUnparked !== false) {
    throw new Error("LOCAL_INSTALL_RECEIPT_BINDING_MISMATCH");
  }
  return receipt;
}

export function validateChecklist(checklist, configuration, manifestSha256) {
  assertExactKeys(checklist, [
    "schemaVersion", "documentClass", "decision", "authorizationScope", "worktreeAbsPath", "packageManifestSha256",
    "transport", "tailscaleIpv4", "iphoneTailscaleIpv4", "expectedTailnetName", "tailscaleSshInterceptionDisabled", "sshHostKeySha256",
    "tailnetTcp22GrantEvidenceSha256", "restrictedSshProbeEvidenceSha256", "sshdEffectiveConfigEvidenceSha256", "authorizedKeysFileSha256", "bridgePublicKeySha256", "gatewayAccountName", "passwordlessSudoAvailable", "remoteLoginOnlyUser", "remoteLoginFullDiskAccess",
    "pushoverCredentialsPresent", "shortcutName", "shortcutBuildStatus", "ambientExternalEffectsAuthorized",
    "requestScopedMobileExecutionAuthorized", "ownerUnderstandsPhoneApproveExecutes", "perEffectDesktopApprovalRequiredAfterRatification",
    "effectRegistrySha256", "aenSourceManifestSha256", "aenExecutiveMigrationSha256", "signedAtUtc",
  ], ["aenOwnerReceiptReference", "notes"], "Owner install checklist");
  if (checklist.schemaVersion !== "2.0" || checklist.documentClass !== "C0_OWNER_MOBILE_INSTALL_CHECKLIST") throw new Error("Owner checklist identity mismatch.");
  if (checklist.decision !== "YES" || checklist.authorizationScope !== "WAVES_1_9_EXECUTIVE_BRIDGE_ONLY") throw new Error("OWNER_EXECUTIVE_INSTALL_SIGNOFF_REQUIRED");
  if (checklist.worktreeAbsPath !== configuration.host.worktreeAbsPath || checklist.packageManifestSha256 !== manifestSha256) throw new Error("OWNER_CHECKLIST_PACKAGE_BINDING_MISMATCH");
  if (checklist.transport !== "OPENSSH_OVER_TAILSCALE" || checklist.shortcutName !== configuration.host.shortcutName) throw new Error("OWNER_CHECKLIST_TRANSPORT_BINDING_MISMATCH");
  if (configuration.trust && (checklist.tailscaleIpv4 !== configuration.trust.tailscaleIpv4 ||
      checklist.iphoneTailscaleIpv4 !== configuration.trust.iphoneTailscaleIpv4 ||
      checklist.sshHostKeySha256 !== configuration.trust.sshHostKeySha256 ||
      checklist.expectedTailnetName !== configuration.trust.expectedTailnetName)) {
    throw new Error("OWNER_CHECKLIST_LIVE_NETWORK_BINDING_MISMATCH");
  }
  if (checklist.tailscaleSshInterceptionDisabled !== true || checklist.remoteLoginOnlyUser !== configuration.host.trustedGateway.accountName ||
      checklist.remoteLoginFullDiskAccess !== false || checklist.pushoverCredentialsPresent !== true ||
      checklist.shortcutBuildStatus !== "BUILD_REQUIRED" || checklist.gatewayAccountName !== configuration.host.trustedGateway.accountName ||
      checklist.passwordlessSudoAvailable !== false) throw new Error("OWNER_CHECKLIST_HOST_CONTROL_MISMATCH");
  if (checklist.ambientExternalEffectsAuthorized !== false || checklist.requestScopedMobileExecutionAuthorized !== true ||
      checklist.ownerUnderstandsPhoneApproveExecutes !== true || checklist.perEffectDesktopApprovalRequiredAfterRatification !== false) {
    throw new Error("OWNER_EXECUTIVE_DELEGATION_SEMANTICS_NOT_ACCEPTED");
  }
  parseTailscaleIpv4(checklist.tailscaleIpv4, "Owner checklist Mac Tailscale IPv4");
  parseTailscaleIpv4(checklist.iphoneTailscaleIpv4, "Owner checklist iPhone Tailscale IPv4");
  if (!/^SHA256:[A-Za-z0-9+/=]+$/.test(checklist.sshHostKeySha256) || !SHA256_RE.test(checklist.tailnetTcp22GrantEvidenceSha256) ||
      !SHA256_RE.test(checklist.restrictedSshProbeEvidenceSha256) || !SHA256_RE.test(checklist.sshdEffectiveConfigEvidenceSha256) || !SHA256_RE.test(checklist.authorizedKeysFileSha256) || !SHA256_RE.test(checklist.bridgePublicKeySha256) ||
      !SHA256_RE.test(checklist.effectRegistrySha256) || !SHA256_RE.test(checklist.aenSourceManifestSha256) || !SHA256_RE.test(checklist.aenExecutiveMigrationSha256) ||
      !/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(checklist.expectedTailnetName) || !isIsoUtc(checklist.signedAtUtc)) throw new Error("Owner checklist live transport values are malformed.");
}

export async function authorizedKeyLine(configuration, publicKeyPath) {
  if (!configuration.trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  const publicKeyBytes = await readFile(publicKeyPath);
  if (sha256(publicKeyBytes) !== configuration.trust.bridgePublicKeySha256) throw new Error("BRIDGE_PUBLIC_KEY_DIGEST_MISMATCH");
  const line = publicKeyBytes.toString("utf8").trim();
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]{1,100})?$/.test(line)) throw new Error("A bridge-only Ed25519 public key is required.");
  const sourceIp = parseTailscaleIpv4(configuration.trust.iphoneTailscaleIpv4, "Trusted iPhone Tailscale IPv4");
  const wrapper = resolve(configuration.trust.installedSourceRoot, "scripts/forced-command.sh");
  if (/[^A-Za-z0-9_./-]/.test(wrapper)) throw new Error("Forced-command executable path is unsafe.");
  const options = `restrict,from=\"${sourceIp}\",command=\"${wrapper}\"`;
  return `${options} ${line}`;
}
