#!/usr/bin/env node
import { createPublicKey, verify } from "node:crypto";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { chmod, chown, mkdir, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, publishNoClobber, sha256 } from "../src/canonical.mjs";
import { loadConfiguration } from "../src/config.mjs";
import { PACKAGE_ROOT, PROTOCOL_VERSION } from "../src/constants.mjs";
import { validateChecklist } from "../src/install.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson } from "../src/security.mjs";
import { validateRootStageReceipt } from "../src/bootstrap-probe.mjs";
import { assertRootOwnedRegular, assertRootOwnedTree, loadRootTrust } from "../src/trust.mjs";
import { verifyPackage } from "./package-lib.mjs";
import { validateEffectRegistry } from "../src/effect-registry.mjs";

process.umask(0o077);
if (process.platform !== "darwin" || process.geteuid?.() !== 0) fail("OWNER_ROOT_MACOS_REQUIRED");
const flags = parseFlags(process.argv.slice(2));
for (const name of ["checklist", "grant_evidence", "probe_evidence", "sshd_evidence", "expected_probe_nonce"]) if (!flags[name]) fail(`MISSING_${name.toUpperCase()}`);
const installRoot = "/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.0";
if (realpathSync(PACKAGE_ROOT) !== installRoot || process.execPath !== resolve(installRoot, "runtime/node")) fail("RUN_ONLY_FROM_ROOT_SEALED_INSTALL");
assertRootOwnedTree(installRoot);
const verification = await verifyPackage(installRoot, { allowedUnlisted: ["runtime/node"] });
const configuration = loadConfiguration();

const stagePath = "/var/db/agng-owner-mobile-bridge/root-stage-receipt.v2.json";
assertRootOwnedRegular(stagePath, "Root stage receipt", 0o022);
const stageBytes = await readFile(stagePath);
const stage = validateRootStageReceipt(parseStrictJson(stageBytes.toString("utf8"), "Root stage receipt"), configuration);
if (stage.packageManifestSha256 !== verification.manifestSha256) fail("ROOT_STAGE_PACKAGE_BINDING_MISMATCH");

const checklistBytes = await readFile(resolve(flags.checklist));
const checklist = parseStrictJson(checklistBytes.toString("utf8"), "Owner install checklist");
validateChecklist(checklist, configuration, verification.manifestSha256);
if (checklist.tailscaleIpv4 !== stage.tailscaleIpv4 || checklist.iphoneTailscaleIpv4 !== stage.iphoneTailscaleIpv4 || checklist.expectedTailnetName !== stage.expectedTailnetName || checklist.sshHostKeySha256 !== stage.sshHostKeySha256 || checklist.bridgePublicKeySha256 !== stage.bridgePublicKeySha256 || checklist.gatewayAccountName !== stage.gatewayAccountName) fail("OWNER_CHECKLIST_ROOT_STAGE_BINDING_MISMATCH");
if (checklist.effectRegistrySha256 !== stage.effectRegistrySha256 || checklist.aenSourceManifestSha256 !== stage.aenSourceManifestSha256 || checklist.aenExecutiveMigrationSha256 !== stage.aenExecutiveMigrationSha256 || checklist.requestScopedMobileExecutionAuthorized !== true || checklist.ownerUnderstandsPhoneApproveExecutes !== true || checklist.perEffectDesktopApprovalRequiredAfterRatification !== false || checklist.ambientExternalEffectsAuthorized !== false) fail("OWNER_CHECKLIST_EXECUTIVE_BINDING_MISMATCH");
if (Date.parse(checklist.signedAtUtc) < Date.parse(stage.stagedAtUtc) || Date.parse(checklist.signedAtUtc) > Date.now() + 300000) fail("OWNER_CHECKLIST_TIME_BINDING_INVALID");
const evidenceBytes = new Map();
for (const [flag, key] of [["grant_evidence", "tailnetTcp22GrantEvidenceSha256"], ["probe_evidence", "restrictedSshProbeEvidenceSha256"], ["sshd_evidence", "sshdEffectiveConfigEvidenceSha256"]]) {
  const bytes = await readFile(resolve(flags[flag]));
  evidenceBytes.set(flag, bytes);
  if (sha256(bytes) !== checklist[key]) fail(`${key.toUpperCase()}_MISMATCH`);
}

const grantBytes = evidenceBytes.get("grant_evidence");
validateGrantEvidence(parseStrictJson(grantBytes.toString("utf8"), "Tailnet grant evidence"), checklist, stage);
const probeBytes = evidenceBytes.get("probe_evidence");
validateProbeEvidence(parseStrictJson(probeBytes.toString("utf8"), "Restricted SSH probe evidence"), stage, flags.expected_probe_nonce);

const authorizedKeysPath = "/etc/agng-owner-mobile-bridge/authorized_keys";
assertRootOwnedRegular(authorizedKeysPath, "Dedicated gateway authorized_keys", 0o077);
const authorizedKeysBytes = await readFile(authorizedKeysPath);
if (sha256(authorizedKeysBytes) !== checklist.authorizedKeysFileSha256) fail("AUTHORIZED_KEYS_FILE_DIGEST_MISMATCH");
const stagedLine = await readFile("/var/db/agng-owner-mobile-bridge/authorized-key.line");
if (!authorizedKeysBytes.equals(stagedLine)) fail("AUTHORIZED_KEYS_NOT_EXACT_STAGED_FORCED_KEY");

const sshdEvidenceBytes = evidenceBytes.get("sshd_evidence");
const liveSshd = run("/usr/sbin/sshd", ["-T", "-C", `user=${stage.gatewayAccountName},host=Edgars-Air,addr=${checklist.iphoneTailscaleIpv4}`]);
if (liveSshd.status !== 0 || Buffer.from(liveSshd.stdout, "utf8").compare(sshdEvidenceBytes) !== 0) fail("SSHD_EFFECTIVE_CONFIG_NOT_FRESH_EXACT");
validateEffectiveSshd(liveSshd.stdout, installRoot);

verifyLiveTailscale(stage);
const hostKey = run("/usr/bin/ssh-keygen", ["-lf", "/etc/ssh/ssh_host_ed25519_key.pub", "-E", "sha256"]);
const observedHostKey = /SHA256:[A-Za-z0-9+/=]+/.exec(hostKey.stdout)?.[0];
if (hostKey.status !== 0 || observedHostKey !== stage.sshHostKeySha256) fail("LIVE_SSH_HOST_KEY_MISMATCH");
if (numericId("-u", stage.gatewayAccountName) !== stage.gatewayUid || numericId("-g", stage.gatewayAccountName) !== stage.gatewayGid || numericId("-u", "edgardelacruz") !== stage.c0Uid) fail("LIVE_ACCOUNT_IDENTITY_DRIFT");

const groups = run("/usr/bin/id", ["-Gn", stage.gatewayAccountName]);
if (groups.status !== 0 || /(?:^|\s)(?:admin|wheel)(?:\s|$)/.test(groups.stdout)) fail("GATEWAY_ACCOUNT_PRIVILEGED");
const sudoProbe = run("/usr/bin/sudo", ["-n", "-u", stage.gatewayAccountName, "/usr/bin/sudo", "-n", "/usr/bin/true"]);
if (sudoProbe.status === 0) fail("PASSWORDLESS_SUDO_COLLAPSES_GATEWAY_BOUNDARY");

const stagedRegistryPath = "/var/db/agng-owner-mobile-bridge/bootstrap-inputs/effect-registry.v2.json";
assertRootOwnedRegular(stagedRegistryPath, "Staged effect registry", 0o077);
const registryBytes = await readFile(stagedRegistryPath);
if (sha256(registryBytes) !== stage.effectRegistrySha256) fail("STAGED_EFFECT_REGISTRY_DIGEST_MISMATCH");
validateEffectRegistry(parseStrictJson(registryBytes.toString("utf8"), "Staged effect registry"), configuration);

const trust = {
  schemaVersion: "2.0",
  documentClass: "C0_OWNER_MOBILE_ROOT_TRUST",
  protocol: PROTOCOL_VERSION,
  packageManifestSha256: stage.packageManifestSha256,
  hostConfigSha256: stage.hostConfigSha256,
  policySha256: stage.policySha256,
  ownerChecklistSha256: sha256(checklistBytes),
  rootStageReceiptSha256: sha256(stageBytes),
  worktreeAbsPath: stage.worktreeAbsPath,
  installedSourceRoot: stage.installedSourceRoot,
  nodeExecutablePath: stage.nodeExecutablePath,
  nodeExecutableSha256: stage.nodeExecutableSha256,
  forcedCommandSha256: stage.forcedCommandSha256,
  gatewayAccountName: stage.gatewayAccountName,
  gatewayUid: stage.gatewayUid,
  gatewayGid: stage.gatewayGid,
  c0Uid: stage.c0Uid,
  requestSpool: stage.requestSpool,
  decisionSpool: stage.decisionSpool,
  signingPrivateKeyPath: stage.signingPrivateKeyPath,
  decisionPublicKeyPem: stage.decisionPublicKeyPem,
  decisionPublicKeySha256: stage.decisionPublicKeySha256,
  tailscaleIpv4: stage.tailscaleIpv4,
  iphoneTailscaleIpv4: stage.iphoneTailscaleIpv4,
  expectedTailnetName: stage.expectedTailnetName,
  sshHostKeySha256: stage.sshHostKeySha256,
  bridgePublicKeySha256: stage.bridgePublicKeySha256,
  tailnetTcp22GrantEvidenceSha256: checklist.tailnetTcp22GrantEvidenceSha256,
  restrictedSshProbeEvidenceSha256: checklist.restrictedSshProbeEvidenceSha256,
  sshdEffectiveConfigEvidenceSha256: checklist.sshdEffectiveConfigEvidenceSha256,
  authorizedKeysFileSha256: checklist.authorizedKeysFileSha256,
  passwordlessSudoAvailable: false,
  ambientExternalEffectsAuthorized: false,
  mobileDelegationId: stage.mobileDelegationId,
  mobileDelegationPolicySha256: stage.mobileDelegationPolicySha256,
  effectRegistryPath: configuration.host.trustedExecutor.effectRegistryPath,
  effectRegistrySha256: stage.effectRegistrySha256,
  executionSpool: stage.executionSpool,
  aenSourceRoot: stage.aenSourceRoot,
  aenSourceManifestSha256: stage.aenSourceManifestSha256,
  aenDatabasePath: stage.aenDatabasePath,
  aenOwnerKeyDir: stage.aenOwnerKeyDir,
  aenExecutiveMigrationSha256: stage.aenExecutiveMigrationSha256,
  sealedAtUtc: new Date().toISOString(),
};
const trustDirectory = "/etc/agng-owner-mobile-bridge";
assertRootDirectory("/etc");
if (existsSync(trustDirectory)) assertRootDirectory(trustDirectory);
else {
  await mkdir(trustDirectory, { mode: 0o755 });
  await chown(trustDirectory, 0, 0); await chmod(trustDirectory, 0o755);
  const acl = run("/bin/chmod", ["-N", trustDirectory]);
  if (acl.status !== 0 && !/No ACL present/i.test(acl.stderr || "")) fail("TRUST_DIRECTORY_ACL_CLEAR_FAILED");
}
const trustPath = resolve(trustDirectory, "host-trust.v2.json");
if (existsSync(trustPath)) fail("ROOT_TRUST_ALREADY_EXISTS_NO_OVERWRITE");
const registryPath = configuration.host.trustedExecutor.effectRegistryPath;
if (existsSync(registryPath)) fail("EFFECT_REGISTRY_ALREADY_EXISTS_NO_OVERWRITE");
await publishNoClobber(registryPath, registryBytes, 0o444);
await chown(registryPath, 0, 0); await chmod(registryPath, 0o444);
await publishNoClobber(trustPath, canonicalJson(trust), 0o644);
await chown(trustPath, 0, 0); await chmod(trustPath, 0o644);
configuration.trust = loadRootTrust(configuration, { allowUninstalledSource: false });
process.stdout.write(`${JSON.stringify({ terminal: "ROOT_GATEWAY_TRUST_SEALED_EXECUTIVE_CAPABILITY_NOT_DELEGATED", rootTrustSha256: configuration.trust.sha256, ambientExternalEffectsAuthorized: false, requestScopedMobileExecutionAuthorized: true, ownerUnderstandsPhoneApproveExecutes: true, next: "RUN_ROOT_SEALED_LOCAL_INSTALL_THEN_RATIFY_STANDING_MOBILE_DELEGATION" }, null, 2)}\n`);

function validateProbeEvidence(evidence, stageReceipt, expectedNonce) {
  assertExactKeys(evidence, ["payload", "signatureAlgorithm", "signerPublicKeySha256", "signatureBase64url"], [], "Restricted SSH probe evidence");
  const p = evidence.payload;
  assertExactKeys(p, ["schemaVersion", "documentClass", "protocol", "terminal", "probeNonce", "probedAtUtc", "stageReceiptSha256", "packageManifestSha256", "hostConfigSha256", "policySha256", "gatewayUid", "installedSourceRoot", "ambientExternalEffectsAuthorized", "requestScopedExecutiveCapabilityEnabled", "e4Established", "custodyTransferred", "operationalGatewayEnabled"], [], "Restricted SSH probe payload");
  if (p.schemaVersion !== "2.0" || p.documentClass !== "C0_OWNER_MOBILE_RESTRICTED_SSH_PROBE_PAYLOAD" || p.protocol !== PROTOCOL_VERSION || p.terminal !== "RESTRICTED_SSH_GATEWAY_PROBE_GREEN_NOT_OPERATIONAL" || p.probeNonce !== expectedNonce || !/^[0-9a-f]{64}$/.test(expectedNonce) || !isIsoUtc(p.probedAtUtc) || Date.now() - Date.parse(p.probedAtUtc) > 3600000 || Date.parse(p.probedAtUtc) < Date.parse(stageReceipt.stagedAtUtc) || p.stageReceiptSha256 !== sha256(Buffer.from(canonicalJson(stageReceipt))) || p.packageManifestSha256 !== stageReceipt.packageManifestSha256 || p.hostConfigSha256 !== stageReceipt.hostConfigSha256 || p.policySha256 !== stageReceipt.policySha256 || p.gatewayUid !== stageReceipt.gatewayUid || p.installedSourceRoot !== stageReceipt.installedSourceRoot || p.ambientExternalEffectsAuthorized !== false || p.requestScopedExecutiveCapabilityEnabled !== false || p.e4Established !== false || p.custodyTransferred !== false || p.operationalGatewayEnabled !== false) fail("RESTRICTED_SSH_PROBE_PAYLOAD_INVALID");
  const signature = Buffer.from(evidence.signatureBase64url || "", "base64url");
  if (evidence.signatureAlgorithm !== "Ed25519" || evidence.signerPublicKeySha256 !== stageReceipt.decisionPublicKeySha256 || signature.length !== 64 || signature.toString("base64url") !== evidence.signatureBase64url || !verify(null, Buffer.from(canonicalJson(p)), createPublicKey(stageReceipt.decisionPublicKeyPem), signature)) fail("RESTRICTED_SSH_PROBE_SIGNATURE_INVALID");
}

function validateGrantEvidence(evidence, checklist, stageReceipt) {
  assertExactKeys(evidence, ["schemaVersion", "documentClass", "sourceDevice", "sourceTailscaleIpv4", "destinationDevice", "destinationTailscaleIpv4", "protocol", "port", "denyByDefault", "reviewedAtUtc", "containsSecrets"], [], "Tailnet grant evidence");
  if (evidence.schemaVersion !== "2.0" || evidence.documentClass !== "C0_OWNER_MOBILE_TAILNET_GRANT_EVIDENCE" || evidence.sourceDevice !== "OWNER_IPHONE" || evidence.sourceTailscaleIpv4 !== checklist.iphoneTailscaleIpv4 || evidence.destinationDevice !== "Edgars-Air" || evidence.destinationTailscaleIpv4 !== checklist.tailscaleIpv4 || evidence.protocol !== "tcp" || evidence.port !== 22 || evidence.denyByDefault !== true || evidence.containsSecrets !== false || !isIsoUtc(evidence.reviewedAtUtc) || Date.parse(evidence.reviewedAtUtc) < Date.parse(stageReceipt.stagedAtUtc) || Date.parse(evidence.reviewedAtUtc) > Date.now() + 300000 || Date.now() - Date.parse(evidence.reviewedAtUtc) > 3600000) fail("TAILNET_GRANT_EVIDENCE_INVALID");
}

function validateEffectiveSshd(text, root) {
  const values = new Map(text.trim().split("\n").map((line) => { const at = line.indexOf(" "); return at < 0 ? [line, ""] : [line.slice(0, at), line.slice(at + 1)]; }));
  const expectedForce = `${root}/scripts/forced-command.sh`;
  const authorized = "/etc/agng-owner-mobile-bridge/authorized_keys";
  const allowedUsers = (values.get("allowusers") || "").split(/\s+/).filter(Boolean);
  const forwardingClosed = values.get("disableforwarding") === "yes" || (values.get("allowagentforwarding") === "no" && ["no", "none"].includes(values.get("allowtcpforwarding")) && values.get("allowstreamlocalforwarding") === "no");
  if (values.get("forcecommand") !== expectedForce || values.get("authorizedkeysfile") !== authorized || values.get("pubkeyauthentication") !== "yes" || values.get("authenticationmethods") !== "publickey" || values.get("passwordauthentication") !== "no" || values.get("kbdinteractiveauthentication") !== "no" || values.get("permitemptypasswords") !== "no" || values.get("hostbasedauthentication") !== "no" || values.get("gssapiauthentication") !== "no" || values.get("kerberosauthentication") !== "no" || values.get("permittty") !== "no" || values.get("permituserrc") !== "no" || values.get("permituserenvironment") !== "no" || values.get("permittunnel") !== "no" || values.get("permitopen") !== "none" || values.get("permitlisten") !== "none" || values.get("maxsessions") !== "1" || values.get("x11forwarding") !== "no" || !forwardingClosed || allowedUsers.length !== 1 || allowedUsers[0] !== "_agngmobile" || !["none", ""].includes(values.get("trustedusercakeys") || "none") || !["none", ""].includes(values.get("authorizedprincipalsfile") || "none") || !["none", ""].includes(values.get("authorizedkeyscommand") || "none") || !["none", ""].includes(values.get("authorizedkeyscommanduser") || "none")) fail("SSHD_MATCH_USER_POLICY_INCOMPLETE");
}

function verifyLiveTailscale(stageReceipt) {
  const binary = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"].find((path) => existsSync(path));
  if (!binary) fail("TAILSCALE_CLI_UNAVAILABLE_AT_FINAL_SEAL");
  const ips = run(binary, ["ip", "-4"]);
  if (ips.status !== 0 || !ips.stdout.trim().split(/\s+/).includes(stageReceipt.tailscaleIpv4)) fail("LIVE_TAILSCALE_IP_MISMATCH");
  const status = run(binary, ["status", "--json"]);
  let parsed;
  try { parsed = JSON.parse(status.stdout); } catch { fail("LIVE_TAILSCALE_STATUS_INVALID"); }
  const self = parsed.Self || parsed.self || {};
  const host = self.HostName || self.Hostname || self.DNSName?.split(".")[0];
  const selfIps = self.TailscaleIPs || [];
  const tailnet = parsed.CurrentTailnet?.Name || parsed.currentTailnet?.name;
  if (status.status !== 0 || host !== "Edgars-Air" || !selfIps.includes(stageReceipt.tailscaleIpv4) || self.Online === false || (parsed.BackendState || parsed.backendState) !== "Running" || tailnet !== stageReceipt.expectedTailnetName) fail("LIVE_TAILSCALE_NODE_IDENTITY_MISMATCH");
  const prefs = run(binary, ["debug", "prefs"]);
  let pref;
  try { pref = JSON.parse(prefs.stdout); } catch { fail("TAILSCALE_SSH_INTERCEPTION_STATE_UNAVAILABLE"); }
  if ((pref.RunSSH ?? pref.runSSH ?? pref.SSH ?? pref.ssh) !== false) fail("TAILSCALE_SSH_INTERCEPTION_NOT_DISABLED");
}

function numericId(flag, account) { const result = run("/usr/bin/id", [flag, account]); if (result.status !== 0 || !/^\d+\s*$/.test(result.stdout)) fail(`ACCOUNT_UNAVAILABLE:${account}`); return Number(result.stdout.trim()); }

function run(command, args) { return spawnSync(command, args, { encoding: "utf8", timeout: 15000, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: "/var/empty", LANG: "C" } }); }
function assertRootDirectory(path) { const canonical = realpathSync(path); const stat = lstatSync(canonical); if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) fail(`ROOT_DIRECTORY_INVARIANT_FAILED:${path}`); const acl = run("/bin/ls", ["-lde", canonical]); if (acl.status !== 0 || /^\s*\d+:/m.test(acl.stdout)) fail(`ROOT_DIRECTORY_ACL_PRESENT:${path}`); }
function parseFlags(args) { const out = {}; for (let i = 0; i < args.length; i += 2) out[args[i].replace(/^--/, "").replaceAll("-", "_")] = args[i + 1]; return out; }
function fail(message) { throw new Error(message); }
