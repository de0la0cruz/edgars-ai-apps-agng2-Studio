import { createPublicKey, verify as verifySignature } from "node:crypto";
import { existsSync, lstatSync, realpathSync, readFileSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { PACKAGE_ROOT, PROTOCOL_VERSION, SHA256_RE, TERMINALS, RESPONSE_STATUSES, EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson, parseTailscaleIpv4, validateResponseEnvelope } from "./security.mjs";
import { validateSubmittedDecision } from "./policy.mjs";
import { validateCommittedRequest } from "./policy.mjs";
import { readCommittedRequest } from "./state.mjs";

export function loadRootTrust(configuration, options = {}) {
  const path = configuration.host.trustedGateway.hostTrustPath;
  if (!existsSync(path)) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  assertRootOwnedAncestors(dirname(path), "/etc");
  assertRootOwnedRegular(path, "Root trust record", 0o022);
  const trust = parseStrictJson(readFileSync(path, "utf8"), "Root trust record");
  validateRootTrust(trust, configuration);
  if (!options.allowUninstalledSource && realpathSync(PACKAGE_ROOT) !== trust.installedSourceRoot) {
    throw new Error("ROOT_TRUST_MUST_BE_CONSUMED_FROM_SEALED_SOURCE");
  }
  return { ...trust, path, sha256: sha256(canonicalJson(trust)) };
}

export function validateRootTrust(trust, configuration) {
  assertExactKeys(trust, [
    "schemaVersion", "documentClass", "protocol", "packageManifestSha256", "hostConfigSha256", "policySha256", "ownerChecklistSha256", "rootStageReceiptSha256",
    "worktreeAbsPath", "installedSourceRoot", "nodeExecutablePath", "nodeExecutableSha256", "forcedCommandSha256", "gatewayAccountName", "gatewayUid", "gatewayGid", "c0Uid",
    "requestSpool", "decisionSpool", "signingPrivateKeyPath", "decisionPublicKeyPem", "decisionPublicKeySha256",
    "tailscaleIpv4", "iphoneTailscaleIpv4", "expectedTailnetName", "sshHostKeySha256", "bridgePublicKeySha256",
    "tailnetTcp22GrantEvidenceSha256", "restrictedSshProbeEvidenceSha256", "sshdEffectiveConfigEvidenceSha256", "authorizedKeysFileSha256", "passwordlessSudoAvailable",
    "ambientExternalEffectsAuthorized", "mobileDelegationId", "mobileDelegationPolicySha256", "effectRegistryPath", "effectRegistrySha256", "executionSpool", "aenSourceRoot", "aenSourceManifestSha256", "aenDatabasePath", "aenOwnerKeyDir", "aenExecutiveMigrationSha256", "sealedAtUtc",
  ], [], "Root trust record");
  if (trust.schemaVersion !== "2.0" || trust.documentClass !== "C0_OWNER_MOBILE_ROOT_TRUST" || trust.protocol !== PROTOCOL_VERSION) throw new Error("ROOT_TRUST_IDENTITY_MISMATCH");
  if (trust.policySha256 !== configuration.digests.policy) throw new Error("ROOT_TRUST_POLICY_DIGEST_MISMATCH");
  if (trust.hostConfigSha256 !== configuration.digests.host) throw new Error("ROOT_TRUST_HOST_CONFIG_DIGEST_MISMATCH");
  if (trust.worktreeAbsPath !== configuration.host.worktreeAbsPath || trust.installedSourceRoot !== configuration.host.trustedGateway.installedSourceRoot) throw new Error("ROOT_TRUST_PATH_BINDING_MISMATCH");
  if (trust.nodeExecutablePath !== resolve(trust.installedSourceRoot, "runtime/node") || !SHA256_RE.test(trust.nodeExecutableSha256) || !SHA256_RE.test(trust.forcedCommandSha256)) throw new Error("ROOT_TRUST_EXECUTABLE_BINDING_MISMATCH");
  if (trust.gatewayAccountName !== configuration.host.trustedGateway.accountName || !Number.isInteger(trust.gatewayUid) || trust.gatewayUid <= 0 || !Number.isInteger(trust.gatewayGid) || trust.gatewayGid <= 0 || !Number.isInteger(trust.c0Uid) || trust.c0Uid <= 0 || trust.gatewayUid === trust.c0Uid) throw new Error("ROOT_TRUST_PRINCIPAL_BINDING_MISMATCH");
  for (const digest of [trust.packageManifestSha256, trust.hostConfigSha256, trust.policySha256, trust.ownerChecklistSha256, trust.rootStageReceiptSha256, trust.decisionPublicKeySha256, trust.bridgePublicKeySha256, trust.tailnetTcp22GrantEvidenceSha256, trust.restrictedSshProbeEvidenceSha256, trust.sshdEffectiveConfigEvidenceSha256, trust.authorizedKeysFileSha256]) if (!SHA256_RE.test(digest)) throw new Error("ROOT_TRUST_DIGEST_MALFORMED");
  parseTailscaleIpv4(trust.tailscaleIpv4, "Mac Tailscale IPv4");
  parseTailscaleIpv4(trust.iphoneTailscaleIpv4, "iPhone Tailscale IPv4");
  if (typeof trust.expectedTailnetName !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/.test(trust.expectedTailnetName)) throw new Error("ROOT_TRUST_TAILNET_BINDING_MALFORMED");
  if (!/^SHA256:[A-Za-z0-9+/=]+$/.test(trust.sshHostKeySha256) || trust.passwordlessSudoAvailable !== false || trust.ambientExternalEffectsAuthorized !== false || !/^omd_[0-9a-f]{32}$/.test(trust.mobileDelegationId) || !SHA256_RE.test(trust.mobileDelegationPolicySha256) || trust.mobileDelegationPolicySha256 !== trust.policySha256 || !SHA256_RE.test(trust.effectRegistrySha256) || !SHA256_RE.test(trust.aenSourceManifestSha256) || !SHA256_RE.test(trust.aenExecutiveMigrationSha256)) throw new Error("ROOT_TRUST_SECURITY_INVARIANT_FAILED");
  if (sha256(Buffer.from(trust.decisionPublicKeyPem, "utf8")) !== trust.decisionPublicKeySha256) throw new Error("ROOT_TRUST_DECISION_KEY_DIGEST_MISMATCH");
  createPublicKey(trust.decisionPublicKeyPem);
  for (const [label, path, prefix] of [
    ["request spool", trust.requestSpool, "/var/db/agng-owner-mobile-bridge/"],
    ["decision spool", trust.decisionSpool, "/var/db/agng-owner-mobile-bridge/"],
    ["signing key", trust.signingPrivateKeyPath, "/var/db/agng-owner-mobile-bridge/"],
    ["execution spool", trust.executionSpool, "/var/db/agng-owner-mobile-bridge/"],
  ]) if (typeof path !== "string" || !path.startsWith(prefix) || path.includes("..")) throw new Error(`Root trust ${label} path is invalid.`);
  if (trust.effectRegistryPath !== configuration.host.trustedExecutor.effectRegistryPath || trust.executionSpool !== configuration.host.trustedExecutor.executionSpool || trust.aenDatabasePath !== configuration.host.aen.databaseAbsPath || typeof trust.aenSourceRoot !== "string" || !trust.aenSourceRoot.startsWith(configuration.host.worktreeAbsPath) || trust.aenOwnerKeyDir !== "/Users/edgardelacruz/.aen-mesh/owner") throw new Error("ROOT_TRUST_EXECUTIVE_PATH_BINDING_MISMATCH");
  const paths = [realpathOrResolve(trust.requestSpool), realpathOrResolve(trust.decisionSpool), realpathOrResolve(trust.signingPrivateKeyPath)];
  for (let left = 0; left < paths.length; left += 1) for (let right = left + 1; right < paths.length; right += 1) {
    if (paths[left] === paths[right] || paths[left].startsWith(`${paths[right]}/`) || paths[right].startsWith(`${paths[left]}/`)) throw new Error("ROOT_TRUST_SPOOL_PATHS_OVERLAP");
  }
  assertSpool(trust.requestSpool, trust.c0Uid, trust.gatewayGid, 0o2750, "request");
  assertSpool(trust.decisionSpool, trust.gatewayUid, trust.gatewayGid, 0o750, "decision");
  assertSpool(trust.executionSpool, trust.c0Uid, trust.gatewayGid, 0o700, "execution");
  return trust;
}

export function assertGatewayProcess(configuration, trust, options = {}) {
  const actualUid = typeof process.geteuid === "function" ? process.geteuid() : process.getuid?.();
  if (!options.testMode && actualUid !== trust.gatewayUid) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  if (!options.testMode) {
    if (realpathSync(PACKAGE_ROOT) !== trust.installedSourceRoot) throw new Error("GATEWAY_SOURCE_NOT_ROOT_SEALED");
    assertRootOwnedTree(trust.installedSourceRoot);
    const launcher = resolve(trust.installedSourceRoot, "scripts/forced-command.sh");
    assertRootOwnedRegular(launcher, "Forced-command launcher", 0o022);
    assertRootOwnedRegular(trust.nodeExecutablePath, "Sealed Node runtime", 0o022);
    if (process.execPath !== trust.nodeExecutablePath || sha256(readFileSync(trust.nodeExecutablePath)) !== trust.nodeExecutableSha256 || sha256(readFileSync(launcher)) !== trust.forcedCommandSha256) throw new Error("GATEWAY_EXECUTABLE_DIGEST_MISMATCH");
    verifyInstalledManifestSync(trust.installedSourceRoot, trust.packageManifestSha256);
    const privateStat = lstatSync(trust.signingPrivateKeyPath);
    if (!privateStat.isFile() || privateStat.isSymbolicLink() || privateStat.uid !== trust.gatewayUid || (privateStat.mode & 0o077) !== 0) throw new Error("GATEWAY_SIGNING_KEY_PERMISSIONS_INVALID");
    assertNoMacAcl(trust.signingPrivateKeyPath);
  }
  return true;
}

export async function verifyTrustedDecision(configuration, requestId, requestSha256) {
  const trust = configuration.trust || loadRootTrust(configuration, { allowUninstalledSource: true });
  const committed = await readCommittedRequest(resolve(trust.requestSpool, requestId), configuration);
  if (committed.digest !== requestSha256) throw new Error("GATEWAY_DECISION_REQUEST_DIGEST_ARGUMENT_MISMATCH");
  const request = committed.request;
  const directory = resolve(trust.decisionSpool, requestId);
  const readyPath = resolve(directory, ".ready");
  const decisionPath = resolve(directory, "decision.v2.json");
  if (!existsSync(readyPath) || !existsSync(decisionPath)) return null;
  assertGatewayOwnedDirectory(directory, trust.gatewayUid);
  for (const path of [decisionPath, readyPath]) await waitForGatewayOwnedFile(path, trust.gatewayUid);
  const bytes = await readFile(decisionPath);
  if (bytes.length > 32768) throw new Error("GATEWAY_DECISION_OVERSIZE");
  const digest = sha256(bytes);
  if ((await readFile(readyPath, "utf8")).trim() !== digest) throw new Error("GATEWAY_DECISION_READY_DIGEST_MISMATCH");
  const decision = parseStrictJson(bytes.toString("utf8"), "Gateway decision");
  verifySignedDecisionObject(decision, configuration, trust, { requestId, requestSha256, request });
  return { decision, payload: decision.payload, digest };
}

export function verifySignedDecisionObject(decision, configuration, trust, expected = {}) {
  assertExactKeys(decision, ["payload", "signatureAlgorithm", "signerPublicKeySha256", "signatureBase64url"], [], "Gateway decision");
  if (decision.signatureAlgorithm !== "Ed25519" || decision.signerPublicKeySha256 !== trust.decisionPublicKeySha256 || !/^[A-Za-z0-9_-]+$/.test(decision.signatureBase64url)) throw new Error("GATEWAY_DECISION_SIGNATURE_METADATA_INVALID");
  const signature = Buffer.from(decision.signatureBase64url, "base64url");
  if (signature.length !== 64 || signature.toString("base64url") !== decision.signatureBase64url) throw new Error("GATEWAY_DECISION_SIGNATURE_ENCODING_INVALID");
  const payload = decision.payload;
  const request = payload?.requestSnapshot;
  const requestSha256 = sha256(canonicalJson(request));
  if ((expected.requestId && payload.requestId !== expected.requestId) || (expected.requestSha256 && requestSha256 !== expected.requestSha256) || payload.requestSha256 !== requestSha256 || payload.requestSnapshotSha256 !== requestSha256 || payload.policySha256 !== trust.policySha256) throw new Error("GATEWAY_DECISION_REQUEST_BINDING_MISMATCH");
  if (expected.request && canonicalJson(expected.request) !== canonicalJson(request)) throw new Error("GATEWAY_DECISION_REQUEST_SNAPSHOT_MISMATCH");
  validateDecisionPayload(payload, request, requestSha256, configuration);
  const valid = verifySignature(null, Buffer.from(canonicalJson(payload), "utf8"), createPublicKey(trust.decisionPublicKeyPem), signature);
  if (!valid) throw new Error("GATEWAY_DECISION_SIGNATURE_INVALID");
  return { payload, request, requestSha256, decisionSha256: sha256(canonicalJson(decision)) };
}

export function assertGatewayOwnedFile(path, gatewayUid) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== gatewayUid || (stat.mode & 0o022) !== 0 || stat.nlink !== 1) throw new Error("GATEWAY_DECISION_OWNERSHIP_INVALID");
  return stat;
}

export function assertGatewayOwnedDirectory(path, gatewayUid) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== gatewayUid || (stat.mode & 0o022) !== 0) throw new Error("GATEWAY_DECISION_DIRECTORY_OWNERSHIP_INVALID");
  return stat;
}

export function assertRootOwnedRegular(path, label, forbiddenMode = 0o022) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & forbiddenMode) !== 0 || stat.nlink !== 1) throw new Error(`${label} is not a root-owned immutable regular file.`);
  assertNoMacAcl(path);
  return stat;
}

export function assertRootOwnedTree(root) {
  const realRoot = realpathSync(root);
  let cursor = realRoot;
  while (cursor.startsWith("/usr/local/libexec")) {
    const stat = lstatSync(cursor);
    if (stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) throw new Error("Root-owned installed source tree invariant failed.");
    if (cursor === "/usr/local/libexec") break;
    cursor = dirname(cursor);
  }
  for (const entry of walkSync(realRoot)) {
    const stat = lstatSync(entry);
    if (stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & 0o022) !== 0 || (!stat.isDirectory() && !stat.isFile())) throw new Error("Root-owned installed source entry invariant failed.");
    assertNoMacAcl(entry);
  }
}

function realpathOrResolve(path) {
  return existsSync(path) ? realpathSync(path) : resolve(path);
}

function assertSpool(path, uid, gid, expectedMode, label) {
  const stat = lstatSync(path);
  const mode = stat.mode & 0o7777;
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== uid || stat.gid !== gid || mode !== expectedMode) throw new Error(`ROOT_TRUST_${label.toUpperCase()}_SPOOL_PERMISSIONS_INVALID`);
  assertNoMacAcl(path);
}

function validateDecisionPayload(payload, request, requestSha256, configuration) {
  assertExactKeys(payload, [
    "schemaVersion", "documentClass", "protocol", "requestId", "requestSha256", "requestNonce", "policySha256",
    "requestSnapshot", "requestSnapshotSha256", "serverCommittedAtUtc", "serverDeadlineUtc", "testOnly", "status", "terminal", "responseEnvelopeSha256", "ownerMobileDecisionAuthenticated", "executingPredicate", "ownerMobileDelegationId",
    "e4Established", "oneShotExecutionAuthorized", "automaticDispatchRequired", "custodyTransferred", "externalEffectAuthorized", "semanticOutcomeEstablished",
  ], ["route", "canonicalRoute", "response", "responseCanonicalSha256", "bodySha256", "bodyBytes", "reasonCodes", "rawResponseStored"], "Signed decision payload");
  if (payload.schemaVersion !== "2.0" || payload.documentClass !== "C0_OWNER_MOBILE_SIGNED_DECISION_PAYLOAD" || payload.protocol !== PROTOCOL_VERSION || typeof payload.testOnly !== "boolean" || !/^[0-9a-f]{32}$/.test(payload.requestNonce) || !isIsoUtc(payload.serverCommittedAtUtc) || !isIsoUtc(payload.serverDeadlineUtc)) throw new Error("GATEWAY_DECISION_PAYLOAD_IDENTITY_INVALID");
  if (payload.requestId !== request.requestId || payload.requestSha256 !== requestSha256 || payload.requestNonce !== request.requestNonce || payload.serverDeadlineUtc !== request.expiresAtUtc || payload.requestSnapshotSha256 !== requestSha256 || sha256(canonicalJson(payload.requestSnapshot)) !== requestSha256 || canonicalJson(payload.requestSnapshot) !== canonicalJson(request)) throw new Error("GATEWAY_DECISION_PAYLOAD_REQUEST_FACTS_MISMATCH");
  validateCommittedRequest(payload.requestSnapshot, request.requestId, configuration);
  const statuses = [...RESPONSE_STATUSES, "EXPIRED", "QUARANTINED"];
  if (!statuses.includes(payload.status) || payload.terminal !== TERMINALS[payload.status]) throw new Error("GATEWAY_DECISION_TERMINAL_MAPPING_INVALID");
  const committedAt = Date.parse(payload.serverCommittedAtUtc);
  const deadline = Date.parse(payload.serverDeadlineUtc);
  if ((payload.status === "EXPIRED" && committedAt < deadline) || (payload.status !== "EXPIRED" && committedAt >= deadline)) throw new Error("GATEWAY_DECISION_DEADLINE_SEMANTICS_INVALID");
  const shouldExecute = !payload.testOnly && payload.status === "APPROVED" && EXTERNAL_EFFECT_CLASSES.has(request.effectClass);
  if (payload.ownerMobileDecisionAuthenticated !== !payload.testOnly || payload.executingPredicate !== shouldExecute || payload.ownerMobileDelegationId !== request.ownerMobileDelegationId || payload.e4Established !== shouldExecute || payload.oneShotExecutionAuthorized !== shouldExecute || payload.automaticDispatchRequired !== shouldExecute || payload.custodyTransferred !== false || payload.externalEffectAuthorized !== shouldExecute || payload.semanticOutcomeEstablished !== false) throw new Error("GATEWAY_DECISION_AUTHORITY_FLAGS_INVALID");
  if (RESPONSE_STATUSES.includes(payload.status)) {
    if (!payload.response) throw new Error("GATEWAY_DECISION_RESPONSE_REQUIRED");
    validateResponseEnvelope(payload.response);
    if (payload.response.status !== payload.status || !SHA256_RE.test(payload.responseEnvelopeSha256) || payload.responseCanonicalSha256 !== sha256(canonicalJson(payload.response)) || payload.route !== payload.response.route) throw new Error("GATEWAY_DECISION_RESPONSE_BINDING_INVALID");
    const validated = validateSubmittedDecision({ ...request, requestSha256 }, payload.response);
    if (payload.canonicalRoute !== validated.canonicalRoute || payload.bodySha256 !== sha256(Buffer.from(payload.response.body, "utf8")) || payload.bodyBytes !== Buffer.byteLength(payload.response.body, "utf8")) throw new Error("GATEWAY_DECISION_RESPONSE_SEMANTICS_INVALID");
  } else {
    if (payload.response !== undefined || payload.route !== undefined || payload.canonicalRoute !== undefined || payload.bodySha256 !== undefined || payload.bodyBytes !== undefined) throw new Error("GATEWAY_NONRESPONSE_TERMINAL_CONTAINS_RESPONSE");
    if (!Array.isArray(payload.reasonCodes) || payload.reasonCodes.length === 0 || payload.reasonCodes.some((code) => typeof code !== "string" || !/^[A-Z0-9_:-]{1,160}$/.test(code))) throw new Error("GATEWAY_NONRESPONSE_REASON_CODES_INVALID");
    if (payload.status === "QUARANTINED" && payload.rawResponseStored !== false) throw new Error("GATEWAY_QUARANTINE_RAW_RESPONSE_FORBIDDEN");
  }
}

async function waitForGatewayOwnedFile(path, gatewayUid) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try { return assertGatewayOwnedFile(path, gatewayUid); }
    catch (error) {
      let transient = false;
      try {
        const stat = lstatSync(path);
        transient = stat.isFile() && !stat.isSymbolicLink() && stat.uid === gatewayUid && (stat.mode & 0o022) === 0 && stat.nlink === 2;
      } catch { /* publication may still be in flight */ }
      if (!transient || attempt === 99) throw error;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
    }
  }
  throw new Error("GATEWAY_DECISION_PUBLICATION_INCOMPLETE");
}

export function verifyInstalledManifestSync(root, expectedManifestSha256) {
  const manifestPath = resolve(root, "MANIFEST.sha256");
  assertRootOwnedRegular(manifestPath, "Installed manifest", 0o022);
  const manifest = readFileSync(manifestPath);
  if (sha256(manifest) !== expectedManifestSha256) throw new Error("INSTALLED_MANIFEST_IDENTITY_MISMATCH");
  const listed = new Set();
  for (const line of manifest.toString("utf8").trim().split("\n")) {
    const match = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/.exec(line);
    if (!match || match[2].includes("..") || listed.has(match[2])) throw new Error("INSTALLED_MANIFEST_MALFORMED");
    listed.add(match[2]);
    const path = resolve(root, match[2]);
    assertRootOwnedRegular(path, `Installed package file ${match[2]}`, 0o022);
    if (sha256(readFileSync(path)) !== match[1]) throw new Error(`INSTALLED_PACKAGE_DIGEST_MISMATCH:${match[2]}`);
  }
  const actual = walkSync(root).filter((path) => lstatSync(path).isFile()).map((path) => path.slice(root.length + 1)).filter((path) => path !== "MANIFEST.sha256" && path !== "runtime/node").sort();
  if (JSON.stringify(actual) !== JSON.stringify([...listed].sort())) throw new Error("INSTALLED_PACKAGE_FILE_SET_MISMATCH");
}

function walkSync(root) {
  const out = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const path = resolve(root, entry.name);
    out.push(path);
    if (entry.isDirectory()) out.push(...walkSync(path));
  }
  return out;
}

export function assertRootOwnedAncestors(start, stop) {
  const realStop = realpathSync(stop);
  let cursor = realpathSync(start);
  if (cursor !== realStop && !cursor.startsWith(`${realStop}/`)) throw new Error("ROOT_TRUST_PARENT_PATH_INVALID");
  while (true) {
    const stat = lstatSync(cursor);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) throw new Error("ROOT_TRUST_PARENT_PERMISSIONS_INVALID");
    assertNoMacAcl(cursor);
    if (cursor === realStop) break;
    const next = dirname(cursor);
    if (next === cursor || !cursor.startsWith(`${realStop}/`)) throw new Error("ROOT_TRUST_PARENT_PATH_INVALID");
    cursor = next;
  }
}

function assertNoMacAcl(path) {
  if (process.platform !== "darwin") return;
  const result = spawnSync("/bin/ls", ["-lde", path], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C" } });
  if (result.status !== 0 || /^\s*\d+:/m.test(result.stdout || "")) throw new Error(`MACOS_ACL_PRESENT:${path}`);
}
