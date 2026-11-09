#!/usr/bin/env node
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { chmod, chown, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson, parseTailscaleIpv4 } from "../src/security.mjs";
import { verifyPackage } from "./package-lib.mjs";
import { loadConfiguration } from "../src/config.mjs";
import { validateEffectRegistry } from "../src/effect-registry.mjs";

process.umask(0o077);
if (process.platform !== "darwin" || process.geteuid?.() !== 0) fail("OWNER_ROOT_MACOS_REQUIRED");
const flags = parseFlags(process.argv.slice(2));
if (!flags.plan || !flags.public_key || !flags.effect_registry) fail("Usage: root-stage-gateway.mjs --plan <root-stage-plan.json> --public-key <bridge-key.pub> --effect-registry <effect-registry.v2.json>");
const packageRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const installRoot = "/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.0";
if (realpathSync(packageRoot) !== installRoot || process.execPath !== resolve(installRoot, "runtime/node")) fail("RUN_ONLY_FROM_ROOT_SEALED_INSTALL");
const planBytes = await readFile(resolve(flags.plan));
const plan = parseStrictJson(planBytes.toString("utf8"), "Root stage plan");
validatePlan(plan);
const verification = await verifyPackage(packageRoot, { allowedUnlisted: ["runtime/node"] });
if (verification.manifestSha256 !== plan.expectedManifestSha256) fail("OWNER_EXPECTED_MANIFEST_MISMATCH");
if (sha256(await readFile(process.execPath)) !== plan.expectedNodeSha256 || process.version !== plan.expectedNodeVersion || process.arch !== plan.expectedArchitecture) fail("ROOT_SEALED_NODE_BINDING_MISMATCH");
const publicKeyBytes = await readFile(resolve(flags.public_key));
if (sha256(publicKeyBytes) !== plan.bridgePublicKeySha256 || !/^ssh-ed25519 [A-Za-z0-9+/=]+(?: [^\r\n]{1,100})?\n?$/.test(publicKeyBytes.toString("utf8"))) fail("BRIDGE_PUBLIC_KEY_BINDING_MISMATCH");
const configuration = loadConfiguration();
const registryBytes = await readFile(resolve(flags.effect_registry));
if (sha256(registryBytes) !== plan.effectRegistrySha256) fail("EFFECT_REGISTRY_DIGEST_MISMATCH");
validateEffectRegistry(parseStrictJson(registryBytes.toString("utf8"), "Effect registry"), configuration);
const aenManifestPath = resolve(plan.aenSourceRoot, "MANIFEST.sha256");
if (sha256(await readFile(aenManifestPath)) !== plan.aenSourceManifestSha256) fail("AEN_SOURCE_MANIFEST_DIGEST_MISMATCH");
const migrationSha256 = sha256(await readFile(resolve(installRoot, "migration/003_owner_mobile_execution.sql")));
if (migrationSha256 !== plan.aenExecutiveMigrationSha256) fail("AEN_EXECUTIVE_MIGRATION_DIGEST_MISMATCH");

const gatewayUid = numericId("-u", plan.gatewayAccountName);
const gatewayGid = numericId("-g", plan.gatewayAccountName);
const c0Uid = numericId("-u", plan.c0AccountName);
if (gatewayUid === c0Uid || gatewayUid === 0) fail("DEDICATED_GATEWAY_PRINCIPAL_REQUIRED");
const c0Groups = spawnSync("/usr/bin/id", ["-G", plan.c0AccountName], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
if (c0Groups.status !== 0 || !c0Groups.stdout.trim().split(/\s+/).map(Number).includes(gatewayGid)) fail("C0_MUST_BE_READ_ONLY_MEMBER_OF_GATEWAY_GROUP");

const base = "/var/db/agng-owner-mobile-bridge";
const requestSpool = resolve(base, "requests");
const decisionSpool = resolve(base, "decisions");
const executionSpool = resolve(base, "executions");
const secrets = resolve(base, "secrets");
const home = resolve(base, "home");
await mkdir(base, { recursive: true, mode: 0o750 });
await chown(base, 0, gatewayGid); await chmod(base, 0o750);
for (const path of [secrets, home]) await mkdir(path, { recursive: true, mode: 0o700 });
await mkdir(requestSpool, { mode: 0o750 });
await chown(requestSpool, c0Uid, gatewayGid); await chmod(requestSpool, 0o2750);
await mkdir(decisionSpool, { mode: 0o750 });
await chown(decisionSpool, gatewayUid, gatewayGid); await chmod(decisionSpool, 0o750);
await mkdir(executionSpool, { mode: 0o700 });
await chown(executionSpool, c0Uid, gatewayGid); await chmod(executionSpool, 0o700);
for (const path of [secrets, home]) { await chown(path, gatewayUid, gatewayGid); await chmod(path, 0o700); }
for (const path of [base, requestSpool, decisionSpool, executionSpool, secrets, home, installRoot]) clearAcl(path);
await verifySpoolIsolation({ requestSpool, decisionSpool, c0Account: plan.c0AccountName, gatewayAccount: plan.gatewayAccountName, worktree: plan.worktreeAbsPath });

const keys = generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const privateKeyPath = resolve(secrets, "decision-signing-private.pem");
await writeFile(privateKeyPath, keys.privateKey, { mode: 0o600, flag: "wx" });
await chown(privateKeyPath, gatewayUid, gatewayGid); await chmod(privateKeyPath, 0o600);
const wrapper = resolve(installRoot, "scripts/forced-command.sh");
const authorizedKeyLine = `restrict,from="${plan.iphoneTailscaleIpv4}",command="${wrapper}" ${publicKeyBytes.toString("utf8").trim()}\n`;
await writeFile(resolve(base, "authorized-key.line"), authorizedKeyLine, { mode: 0o600, flag: "wx" });

const receipt = {
  schemaVersion: "2.0", documentClass: "C0_OWNER_MOBILE_ROOT_STAGE_RECEIPT", state: "ROOT_GATEWAY_STAGED_NOT_TRUSTED",
  packageManifestSha256: verification.manifestSha256,
  hostConfigSha256: sha256(canonicalJson(parseStrictJson(await readFile(resolve(installRoot, "config/host-bound.v2.0.json"), "utf8"), "Installed host config"))),
  policySha256: sha256(canonicalJson(parseStrictJson(await readFile(resolve(installRoot, "config/policy.v2.0.json"), "utf8"), "Installed policy"))),
  rootStagePlanSha256: sha256(planBytes), worktreeAbsPath: plan.worktreeAbsPath, installedSourceRoot: installRoot,
  nodeExecutablePath: resolve(installRoot, "runtime/node"), nodeExecutableSha256: sha256(await readFile(resolve(installRoot, "runtime/node"))),
  forcedCommandSha256: sha256(await readFile(wrapper)), gatewayAccountName: plan.gatewayAccountName, gatewayUid, gatewayGid, c0Uid,
  requestSpool, decisionSpool, signingPrivateKeyPath: privateKeyPath, decisionPublicKeyPem: keys.publicKey,
  decisionPublicKeySha256: sha256(Buffer.from(keys.publicKey)), tailscaleIpv4: plan.tailscaleIpv4,
  iphoneTailscaleIpv4: plan.iphoneTailscaleIpv4, expectedTailnetName: plan.expectedTailnetName,
  sshHostKeySha256: plan.sshHostKeySha256, bridgePublicKeySha256: plan.bridgePublicKeySha256,
  ambientExternalEffectsAuthorized: false,
  requestScopedMobileExecutionAuthorized: true,
  ownerUnderstandsPhoneApproveExecutes: true,
  perEffectDesktopApprovalRequiredAfterRatification: false,
  mobileDelegationId: `omd_${randomBytes(16).toString("hex")}`,
  mobileDelegationPolicySha256: configuration.digests.policy,
  effectRegistrySha256: plan.effectRegistrySha256,
  executionSpool,
  aenSourceRoot: plan.aenSourceRoot,
  aenSourceManifestSha256: plan.aenSourceManifestSha256,
  aenDatabasePath: plan.aenDatabasePath,
  aenOwnerKeyDir: plan.aenOwnerKeyDir,
  aenExecutiveMigrationSha256: plan.aenExecutiveMigrationSha256,
  stagedAtUtc: new Date().toISOString(),
};
const receiptPath = resolve(base, "root-stage-receipt.v2.json");
await writeFile(receiptPath, canonicalJson(receipt), { mode: 0o640, flag: "wx" });
await chown(receiptPath, 0, gatewayGid); await chmod(receiptPath, 0o640);
process.stdout.write(`${JSON.stringify({ terminal: "ROOT_GATEWAY_STAGED_NOT_TRUSTED", next: "OWNER_INSTALLS_AUTHORIZED_KEY_AND_RUNS_RESTRICTED_SSH_PROBE", receiptSha256: sha256(canonicalJson(receipt)) }, null, 2)}\n`);

function validatePlan(plan) {
  assertExactKeys(plan, ["schemaVersion", "documentClass", "decision", "authorizationScope", "expectedManifestSha256", "worktreeAbsPath", "gatewayAccountName", "c0AccountName", "expectedNodeSha256", "expectedNodeVersion", "expectedArchitecture", "tailscaleIpv4", "iphoneTailscaleIpv4", "expectedTailnetName", "tailscaleSshInterceptionDisabled", "sshHostKeySha256", "bridgePublicKeySha256", "ambientExternalEffectsAuthorized", "requestScopedMobileExecutionAuthorized", "ownerUnderstandsPhoneApproveExecutes", "perEffectDesktopApprovalRequiredAfterRatification", "effectRegistrySha256", "aenSourceRoot", "aenSourceManifestSha256", "aenDatabasePath", "aenOwnerKeyDir", "aenExecutiveMigrationSha256", "authorizedAtUtc"], [], "Root stage plan");
  if (plan.schemaVersion !== "2.0" || plan.documentClass !== "C0_OWNER_MOBILE_ROOT_STAGE_PLAN" || plan.decision !== "YES" || plan.authorizationScope !== "WAVES_1_9_EXECUTIVE_BRIDGE_ONLY" || plan.gatewayAccountName !== "_agngmobile" || plan.c0AccountName !== "edgardelacruz" || plan.worktreeAbsPath !== "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2" || plan.tailscaleSshInterceptionDisabled !== true || plan.ambientExternalEffectsAuthorized !== false || plan.requestScopedMobileExecutionAuthorized !== true || plan.ownerUnderstandsPhoneApproveExecutes !== true || plan.perEffectDesktopApprovalRequiredAfterRatification !== false || !/^[0-9a-f]{64}$/.test(plan.expectedManifestSha256) || !/^[0-9a-f]{64}$/.test(plan.expectedNodeSha256) || !/^v\d+\.\d+\.\d+$/.test(plan.expectedNodeVersion) || !nodeVersionAtLeast(plan.expectedNodeVersion, [22, 13, 0]) || !["arm64", "x64"].includes(plan.expectedArchitecture) || !/^[0-9a-f]{64}$/.test(plan.bridgePublicKeySha256) || !/^[0-9a-f]{64}$/.test(plan.effectRegistrySha256) || !/^[0-9a-f]{64}$/.test(plan.aenSourceManifestSha256) || !/^[0-9a-f]{64}$/.test(plan.aenExecutiveMigrationSha256) || !isIsoUtc(plan.authorizedAtUtc) || Date.parse(plan.authorizedAtUtc) > Date.now() + 300000 || Date.now() - Date.parse(plan.authorizedAtUtc) > 3600000) fail("ROOT_STAGE_PLAN_INVALID");
  if (!plan.aenSourceRoot.startsWith(`${plan.worktreeAbsPath}/`) || plan.aenDatabasePath !== "/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3" || plan.aenOwnerKeyDir !== "/Users/edgardelacruz/.aen-mesh/owner") fail("ROOT_STAGE_AEN_BINDING_INVALID");
  parseTailscaleIpv4(plan.tailscaleIpv4); parseTailscaleIpv4(plan.iphoneTailscaleIpv4);
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(plan.expectedTailnetName) || !/^SHA256:[A-Za-z0-9+/=]+$/.test(plan.sshHostKeySha256)) fail("ROOT_STAGE_NETWORK_BINDING_INVALID");
}
function nodeVersionAtLeast(version, minimum) { const actual = version.slice(1).split(".").map(Number); for (let index = 0; index < minimum.length; index += 1) { if (actual[index] > minimum[index]) return true; if (actual[index] < minimum[index]) return false; } return true; }
function numericId(flag, account) { const result = spawnSync("/usr/bin/id", [flag, account], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } }); if (result.status !== 0 || !/^\d+\s*$/.test(result.stdout)) fail(`ACCOUNT_UNAVAILABLE:${account}`); return Number(result.stdout.trim()); }
async function verifySpoolIsolation({ requestSpool, decisionSpool, c0Account, gatewayAccount, worktree }) {
  const c0Probe = resolve(requestSpool, `.c0-write-${process.pid}`);
  const gatewayProbe = resolve(decisionSpool, `.gateway-write-${process.pid}`);
  runAs(c0Account, ["/usr/bin/touch", c0Probe], true);
  await chmod(c0Probe, 0o640);
  runAs(gatewayAccount, ["/bin/cat", c0Probe], true);
  runAs(gatewayAccount, ["/usr/bin/touch", resolve(requestSpool, `.forbidden-${process.pid}`)], false);
  runAs(gatewayAccount, ["/usr/bin/touch", gatewayProbe], true);
  await chmod(gatewayProbe, 0o640);
  runAs(c0Account, ["/bin/cat", gatewayProbe], true);
  runAs(c0Account, ["/usr/bin/touch", resolve(decisionSpool, `.forbidden-${process.pid}`)], false);
  runAs("nobody", ["/usr/bin/touch", resolve(requestSpool, `.third-party-forbidden-${process.pid}`)], false);
  runAs("nobody", ["/usr/bin/touch", resolve(decisionSpool, `.third-party-forbidden-${process.pid}`)], false);
  runAs(gatewayAccount, ["/usr/bin/touch", resolve(worktree, `.gateway-worktree-forbidden-${process.pid}`)], false);
  await rm(c0Probe, { force: true }); await rm(gatewayProbe, { force: true });
}
function clearAcl(path) { const result = spawnSync("/bin/chmod", ["-RN", path], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } }); if (result.status !== 0 && !/No ACL present/i.test(result.stderr || "")) fail(`ACL_CLEAR_FAILED:${path}`); }
function runAs(account, command, expectSuccess) { const result = spawnSync("/usr/bin/sudo", ["-n", "-u", account, ...command], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } }); if ((result.status === 0) !== expectSuccess) fail(`SPOOL_ISOLATION_PROBE_FAILED:${account}:${command.at(-1)}`); }
function parseFlags(args) { const out = {}; for (let i = 0; i < args.length; i += 2) out[args[i].replace(/^--/, "").replaceAll("-", "_")] = args[i + 1]; return out; }
function fail(message) { throw new Error(message); }
