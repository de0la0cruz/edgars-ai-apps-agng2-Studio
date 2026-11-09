import { constants } from "node:fs";
import { cp, chmod, link, lstat, mkdir, open, readFile, readdir, rename, unlink } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, resolve } from "node:path";
import { canonicalJson, sha256, atomicWrite, fsyncDirectory, randomHex } from "./canonical.mjs";
import { ROOTS, PROTOCOL } from "./constants.mjs";
import { findSafeBinary, runDoctor } from "./doctor.mjs";
import { parseStrictJson, assertExactKeys, assertIsoUtc } from "./security.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";

const execFileAsync = promisify(execFile);
const LAUNCH_AGENT_LABELS = ["local.agng.sector9.redis", ...ROOTS.map((root) => `local.agng.sector9.${root.toLowerCase()}`)];

export function validateInstallAuthorization(value, hostConfiguration, operation, manifestSha256) {
  assertExactKeys(value, ["schemaVersion", "documentClass", "protocol", "issuedAtUtc", "expiresAtUtc", "rootId", "endpointSubject", "workflowId", "taskId", "epochId", "fence", "ledgerHeadSequence", "aenStatusSha256", "acceptedCustodySha256", "packageManifestSha256", "operations", "externalSurfaceEffectsAuthorized", "source"], [], "Install authorization");
  if (value.schemaVersion !== "1.0" || value.documentClass !== "SECTOR9_INSTALL_AUTHORIZATION_READBACK" || value.protocol !== PROTOCOL || value.rootId !== "G0") throw new Error("INSTALL_AUTHORIZATION_IDENTITY_INVALID");
  if (value.endpointSubject !== hostConfiguration.agentastic.roots.G0.endpointSubject) throw new Error("INSTALL_AUTHORIZATION_ENDPOINT_MISMATCH");
  assertIsoUtc(value.issuedAtUtc, "authorization.issuedAtUtc");
  assertIsoUtc(value.expiresAtUtc, "authorization.expiresAtUtc");
  const issued = Date.parse(value.issuedAtUtc);
  const expires = Date.parse(value.expiresAtUtc);
  if (Date.now() < issued - 60_000 || Date.now() >= expires || expires <= issued || expires - issued > 3_600_000) throw new Error("INSTALL_AUTHORIZATION_EXPIRED_OR_OVERSIZED");
  if (!Array.isArray(value.operations) || value.operations.length !== 1 || value.operations[0] !== operation) throw new Error(`INSTALL_OPERATION_NOT_AUTHORIZED_AS_ONE_SHOT:${operation}`);
  if (!/^[0-9a-f]{64}$/.test(value.aenStatusSha256) || !/^[0-9a-f]{64}$/.test(value.acceptedCustodySha256) || value.packageManifestSha256 !== manifestSha256) throw new Error("INSTALL_AUTHORIZATION_DIGEST_MISMATCH");
  if (value.externalSurfaceEffectsAuthorized !== false || value.source !== "AEN_MCP_READBACK_REQUIRES_ROOT_RECHECK") throw new Error("INSTALL_AUTHORIZATION_FLAGS_INVALID");
  return value;
}

export async function installRuntime(configuration, authority, options = {}) {
  const packageVerification = await verifyPackage(configuration.packageRoot);
  validateInstallAuthorization(authority, configuration.host, "INSTALL", packageVerification.manifestSha256);
  const existing = await readExistingInstallReceipt(configuration, packageVerification.manifestSha256);
  if (existing) {
    await verifyInstalledRuntimeAndCompleteLaunchAgents(configuration, existing);
    return existing;
  }
  const predecessor = await readAndVerifyInactivePredecessor(configuration, options);
  const replacingPredecessorInPlace = configuration.runtimeRoot === configuration.host.successor.predecessorRuntimeRootAbsPath;
  if (!replacingPredecessorInPlace) {
    try { await lstat(configuration.runtimeRoot); throw new Error("INSTALL_RUNTIME_WITHOUT_VALID_RECEIPT_REQUIRES_RECOVERY"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  const doctor = options.doctor ?? await runDoctor(configuration, options.doctorOptions);
  if (!doctor.ready && options.allowNonMacTest !== true) throw new Error(`HOST_DOCTOR_NOT_READY:${doctor.terminal}`);
  const runtimeRoot = configuration.runtimeRoot;
  await mkdir(dirname(runtimeRoot), { recursive: true, mode: 0o700 });
  const stageRoot = resolve(dirname(runtimeRoot), `.sector9.installing.${packageVerification.manifestSha256.slice(0, 16)}.${process.pid}.${randomHex(8)}`);
  await mkdir(stageRoot, { recursive: false, mode: 0o700 });
  const sealedPackagePath = resolve(runtimeRoot, "sealed", packageVerification.manifestSha256);
  const stagedSealedPackagePath = resolve(stageRoot, "sealed", packageVerification.manifestSha256);
  await mkdir(dirname(stagedSealedPackagePath), { recursive: true, mode: 0o700 });
  await cp(configuration.packageRoot, stagedSealedPackagePath, { recursive: true, dereference: false, errorOnExist: true, force: false, preserveTimestamps: true });
  const sealedVerification = await verifyPackage(stagedSealedPackagePath);
  if (sealedVerification.manifestSha256 !== packageVerification.manifestSha256) throw new Error("SEALED_PACKAGE_COPY_IDENTITY_MISMATCH");
  await makeTreeReadOnly(stagedSealedPackagePath);
  const preservedPaths = ["redis/data", "spool/incoming", "spool/outgoing", "spool/results", "cas/sha256", "tasks", "deliveries", "results", "telemetry", "logs", "keys", "cards", "registry", "authority/history", "benchmarks"];
  for (const path of preservedPaths) await copyPreservedPredecessorPath(configuration.runtimeRoot, stageRoot, path);
  for (const path of [...preservedPaths, "generated"]) await mkdir(resolve(stageRoot, path), { recursive: true, mode: 0o700 });
  const cardDigests = {};
  for (const root of ROOTS) {
    const cardRecord = await readCanonicalRegularSingleLink(resolve(stageRoot, "cards", `${root}.agent-card.json`), `${root} preserved Agent Card`, 262_144);
    cardDigests[root] = cardRecord.sha256;
  }
  const registryRecord = await readCanonicalRegularSingleLink(resolve(stageRoot, "registry", "peers.v1.json"), "Preserved peer registry", 262_144);
  const peerRegistrySha256 = registryRecord.sha256;
  const redisServer = doctor.redisServer ?? await findSafeBinary(configuration.host.redis.serverCandidates);
  if (!redisServer) throw new Error("REDIS_PREREQUISITE_UNAVAILABLE");
  const nodeBinary = await findSafeBinary([process.execPath]);
  if (!nodeBinary) throw new Error("NODE_RUNTIME_BINARY_UNSAFE");
  const redisTemplate = await readFile(resolve(configuration.packageRoot, "config/redis.conf.template"), "utf8");
  const redisConfig = redisTemplate
    .replaceAll("{{REDIS_DATA_DIR}}", configuration.redisData)
    .replaceAll("{{REDIS_SOCKET}}", configuration.redisSocket)
    .replaceAll("{{REDIS_LOG}}", resolve(runtimeRoot, "logs", "redis.log"));
  if (redisConfig.includes("{{")) throw new Error("REDIS_TEMPLATE_UNRESOLVED");
  await atomicWrite(resolve(stageRoot, configuration.host.redis.configRelativePath), redisConfig, 0o600);
  const plists = buildLaunchAgentPlists({ configuration, sealedPackagePath, redisServerPath: redisServer.path, nodePath: nodeBinary.path });
  const launchAgentDigests = Object.fromEntries(Object.entries(plists).map(([label, xml]) => [label, sha256(xml)]));
  await preflightLaunchAgentSet(configuration, plists, predecessor);
  const successorLineage = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_SUCCESSOR_LINEAGE_RECEIPT",
    protocol: PROTOCOL,
    predecessorPackageVersion: configuration.host.successor.predecessorPackageVersion,
    predecessorRuntimeRoot: configuration.host.successor.predecessorRuntimeRootAbsPath,
    predecessorPackageManifestSha256: configuration.host.successor.predecessorPackageManifestSha256,
    predecessorInstallReceiptSha256: configuration.host.successor.predecessorInstallReceiptSha256,
    predecessorLaunchAgentDigests: configuration.host.successor.predecessorLaunchAgentDigests,
    predecessorLaunchAgentsInactive: true,
    predecessorRuntimePreserved: true,
    preservedPredecessorRuntimePath: replacingPredecessorInPlace
      ? resolve(dirname(runtimeRoot), `.sector9.predecessor-v${configuration.host.successor.predecessorPackageVersion}.${configuration.host.successor.predecessorInstallReceiptSha256.slice(0, 16)}`)
      : configuration.host.successor.predecessorRuntimeRootAbsPath,
    successorRuntimeRoot: configuration.runtimeRoot,
    successorRedisSocket: configuration.redisSocket,
    successorRedisSocketPathBytes: Buffer.byteLength(configuration.redisSocket, "utf8"),
  };
  const successorLineageBytes = canonicalJson(successorLineage);
  const successorLineageSha256 = sha256(successorLineageBytes);
  const predecessorArchiveName = `predecessor-v${configuration.host.successor.predecessorPackageVersion}`;
  const predecessorArchiveRoot = resolve(stageRoot, "authority/history", predecessorArchiveName);
  await mkdir(resolve(predecessorArchiveRoot, "launch-agents"), { recursive: true, mode: 0o700 });
  await atomicWrite(resolve(predecessorArchiveRoot, "install-receipt.v1.json"), predecessor.receiptBytes, 0o600);
  for (const [label, bytes] of Object.entries(predecessor.plistBytes)) await atomicWrite(resolve(predecessorArchiveRoot, "launch-agents", `${label}.plist`), bytes, 0o600);
  await atomicWrite(resolve(predecessorArchiveRoot, "successor-lineage.v1.json"), successorLineageBytes, 0o600);
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_INSTALL_RECEIPT",
    protocol: PROTOCOL,
    installedAtUtc: new Date().toISOString(),
    installedByRoot: "G0",
    packageManifestSha256: packageVerification.manifestSha256,
    sealedPackagePath,
    runtimeRoot,
    redisSocket: configuration.redisSocket,
    peerPorts: Object.fromEntries(ROOTS.map((root) => [root, configuration.host.agentastic.roots[root].peerPort])),
    agentasticTerminalDigests: Object.fromEntries(ROOTS.map((root) => [root, sha256(configuration.host.agentastic.roots[root].terminalId)])),
    cardDigests,
    peerRegistrySha256,
    launchAgentDigests,
    successorLineageSha256,
    runtimeBinaries: {
      node: { candidatePath: nodeBinary.candidatePath, path: nodeBinary.path, sha256: nodeBinary.sha256 },
      redisServer: { candidatePath: redisServer.candidatePath, path: redisServer.path, sha256: redisServer.sha256 },
    },
    installationStrategy: "STAGED_ATOMIC_RUNTIME_PUBLISH_WITH_GUARDED_PREDECESSOR_REPLACEMENT",
    state: "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER",
    externalSurfaceEffectsAuthorized: false,
  };
  validateInstallReceipt(receipt, configuration, packageVerification.manifestSha256);
  await atomicWrite(resolve(stageRoot, "install-receipt.v1.json"), canonicalJson(receipt), 0o600);
  const writtenReceiptRecord = await readCanonicalRegularSingleLink(
    resolve(stageRoot, "install-receipt.v1.json"),
    "Installed receipt",
    65_536,
  );
  validateInstallReceipt(writtenReceiptRecord.value, configuration, packageVerification.manifestSha256);
  await verifyInstalledPeerRegistryBinding(configuration, writtenReceiptRecord.value, { runtimeRoot: stageRoot });
  await fsyncDirectory(stageRoot);
  let preservedPredecessorRuntimePath = null;
  if (replacingPredecessorInPlace) {
    preservedPredecessorRuntimePath = successorLineage.preservedPredecessorRuntimePath;
    try { await lstat(preservedPredecessorRuntimePath); throw new Error("PREDECESSOR_ARCHIVE_COLLISION_REQUIRES_RECONCILIATION"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
    await rename(runtimeRoot, preservedPredecessorRuntimePath);
    try { await rename(stageRoot, runtimeRoot); }
    catch (error) { await rename(preservedPredecessorRuntimePath, runtimeRoot); throw error; }
  } else {
    await rename(stageRoot, runtimeRoot);
  }
  await fsyncDirectory(dirname(runtimeRoot));
  try {
    await publishLaunchAgentSet(configuration, plists, predecessor);
  } catch (error) {
    if (preservedPredecessorRuntimePath) await rollbackGuardedRuntimeReplacement(configuration, runtimeRoot, preservedPredecessorRuntimePath, plists, predecessor);
    throw error;
  }
  return receipt;
}

export async function activateRuntime(configuration, authority, options = {}) {
  const verification = await verifyPackage(configuration.packageRoot);
  validateInstallAuthorization(authority, configuration.host, "ACTIVATE", verification.manifestSha256);
  const receipt = parseStrictJson(await readFile(resolve(configuration.runtimeRoot, "install-receipt.v1.json"), "utf8"), "Install receipt");
  validateInstallReceipt(receipt, configuration, verification.manifestSha256);
  await verifyInstalledRuntimeAndCompleteLaunchAgents(configuration, receipt, { repairMissing: false });
  if ((options.platform ?? process.platform) !== "darwin" && options.allowNonMacTest !== true) throw new Error("ACTIVATION_REQUIRES_MACOS");
  const uid = options.uid ?? process.getuid?.();
  if (!Number.isInteger(uid)) throw new Error("ACTIVATION_UID_UNAVAILABLE");
  const labels = ["local.agng.sector9.redis", ...ROOTS.map((root) => `local.agng.sector9.${root.toLowerCase()}`)];
  const exec = options.exec ?? execFileAsync;
  await bootstrapLaunchAgentLabelsWithRollback({
    labels,
    uid,
    exec,
    launchAgentsAbsPath: configuration.host.host.launchAgentsAbsPath,
  });
  return { terminal: "SECTOR9_SERVICES_ACTIVATED_AWAITING_LIVE_SMOKE", labels, externalSurfaceEffectsAuthorized: false };
}

export async function bootstrapLaunchAgentLabelsWithRollback({ labels, uid, exec, launchAgentsAbsPath }) {
  const started = [];
  const invocation = { timeout: 15_000, env: { HOME: process.env.HOME, USER: process.env.USER, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } };
  try {
    for (const label of labels) {
      const plist = resolve(launchAgentsAbsPath, `${label}.plist`);
      await exec("/bin/launchctl", ["bootstrap", `gui/${uid}`, plist], invocation);
      started.push(label);
    }
    return started;
  } catch (activationError) {
    const cleanupFailures = [];
    for (const label of [...started].reverse()) {
      try {
        await exec("/bin/launchctl", ["bootout", `gui/${uid}/${label}`], invocation);
      } catch (cleanupError) {
        cleanupFailures.push({ label, message: cleanupError instanceof Error ? cleanupError.message : String(cleanupError) });
      }
    }
    const error = new Error(cleanupFailures.length === 0 ? "ACTIVATION_PARTIAL_BOOTSTRAP_ROLLED_BACK" : "ACTIVATION_PARTIAL_BOOTSTRAP_ROLLBACK_FAILED", { cause: activationError });
    error.labelsStarted = started;
    error.cleanupFailures = cleanupFailures;
    throw error;
  }
}

export function validateInstallReceipt(receipt, configuration, manifestSha256) {
  assertExactKeys(receipt, ["schemaVersion", "documentClass", "protocol", "installedAtUtc", "installedByRoot", "packageManifestSha256", "sealedPackagePath", "runtimeRoot", "redisSocket", "peerPorts", "agentasticTerminalDigests", "cardDigests", "peerRegistrySha256", "launchAgentDigests", "successorLineageSha256", "runtimeBinaries", "installationStrategy", "state", "externalSurfaceEffectsAuthorized"], [], "Install receipt");
  assertIsoUtc(receipt.installedAtUtc, "receipt.installedAtUtc");
  if (receipt.schemaVersion !== "1.0" || receipt.documentClass !== "SECTOR9_INSTALL_RECEIPT" || receipt.protocol !== PROTOCOL || receipt.installedByRoot !== "G0" || receipt.packageManifestSha256 !== manifestSha256 || receipt.runtimeRoot !== configuration.runtimeRoot || receipt.sealedPackagePath !== resolve(configuration.runtimeRoot, "sealed", manifestSha256) || receipt.redisSocket !== configuration.redisSocket || !/^[0-9a-f]{64}$/.test(receipt.successorLineageSha256) || receipt.installationStrategy !== "STAGED_ATOMIC_RUNTIME_PUBLISH_WITH_GUARDED_PREDECESSOR_REPLACEMENT" || receipt.state !== "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER" || receipt.externalSurfaceEffectsAuthorized !== false) throw new Error("INSTALL_RECEIPT_IDENTITY_OR_PATH_INVALID");
  if (!receipt.peerPorts || typeof receipt.peerPorts !== "object" || Array.isArray(receipt.peerPorts) || Object.keys(receipt.peerPorts).sort().join(",") !== [...ROOTS].sort().join(",")) throw new Error("INSTALL_RECEIPT_PEER_PORTS_INVALID");
  assertDigestMap(receipt.agentasticTerminalDigests, ROOTS, "INSTALL_RECEIPT_TERMINAL_DIGESTS_INVALID");
  assertDigestMap(receipt.cardDigests, ROOTS, "INSTALL_RECEIPT_CARD_DIGESTS_INVALID");
  if (!/^[0-9a-f]{64}$/.test(receipt.peerRegistrySha256)) throw new Error("INSTALL_RECEIPT_PEER_REGISTRY_DIGEST_INVALID");
  for (const root of ROOTS) if (receipt.agentasticTerminalDigests[root] !== sha256(configuration.host.agentastic.roots[root].terminalId) || receipt.peerPorts[root] !== configuration.host.agentastic.roots[root].peerPort) throw new Error(`INSTALL_RECEIPT_HOST_BINDING_INVALID:${root}`);
  const labels = ["local.agng.sector9.redis", ...ROOTS.map((root) => `local.agng.sector9.${root.toLowerCase()}`)];
  assertDigestMap(receipt.launchAgentDigests, labels, "INSTALL_RECEIPT_LAUNCH_DIGESTS_INVALID");
  assertExactKeys(receipt.runtimeBinaries, ["node", "redisServer"], [], "Install receipt runtime binaries");
  for (const [name, binary] of Object.entries(receipt.runtimeBinaries)) {
    assertExactKeys(binary, ["candidatePath", "path", "sha256"], [], `Install receipt ${name} binary`);
    if (typeof binary.candidatePath !== "string" || !binary.candidatePath.startsWith("/") || typeof binary.path !== "string" || !binary.path.startsWith("/") || !/^[0-9a-f]{64}$/.test(binary.sha256)) throw new Error(`INSTALL_RECEIPT_BINARY_INVALID:${name}`);
  }
  if (receipt.runtimeBinaries.node.candidatePath !== process.execPath || !configuration.host.redis.serverCandidates.includes(receipt.runtimeBinaries.redisServer.candidatePath)) throw new Error("INSTALL_RECEIPT_BINARY_PATH_NOT_ALLOWLISTED");
  return receipt;
}

async function readExistingInstallReceipt(configuration, manifestSha256) {
  const receiptPath = resolve(configuration.runtimeRoot, "install-receipt.v1.json");
  try {
    const runtime = await lstat(configuration.runtimeRoot);
    const file = await lstat(receiptPath);
    if (!runtime.isDirectory() || runtime.isSymbolicLink() || !file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || file.size > 65_536) throw new Error("INSTALL_RECEIPT_FILE_OR_RUNTIME_INVALID");
    const bytes = await readFile(receiptPath, "utf8");
    const receipt = parseStrictJson(bytes, "Existing install receipt");
    if (canonicalJson(receipt) !== bytes) throw new Error("INSTALL_RECEIPT_NOT_CANONICAL");
    if (receipt.packageManifestSha256 === manifestSha256) return validateInstallReceipt(receipt, configuration, manifestSha256);
    if (configuration.runtimeRoot === configuration.host.successor.predecessorRuntimeRootAbsPath && sha256(bytes) === configuration.host.successor.predecessorInstallReceiptSha256 && receipt.packageManifestSha256 === configuration.host.successor.predecessorPackageManifestSha256) return null;
    throw new Error("INSTALL_RUNTIME_WITHOUT_VALID_RECEIPT_REQUIRES_RECOVERY");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function rollbackGuardedRuntimeReplacement(configuration, runtimeRoot, predecessorRuntimePath, successorPlists, predecessor) {
  const failedRoot = resolve(dirname(runtimeRoot), `.sector9.failed-successor.${process.pid}.${randomHex(8)}`);
  await rename(runtimeRoot, failedRoot);
  await rename(predecessorRuntimePath, runtimeRoot);
  for (const [label, predecessorBytes] of Object.entries(predecessor.plistBytes)) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    await publishExactGuardedSuccessor(path, predecessorBytes, label, Buffer.from(successorPlists[label]));
  }
  await fsyncDirectory(dirname(runtimeRoot));
}

export async function readAndVerifyInactivePredecessor(configuration, options = {}) {
  const successor = configuration.host.successor;
  const receiptPath = resolve(successor.predecessorRuntimeRootAbsPath, "install-receipt.v1.json");
  const receiptFile = await lstat(receiptPath);
  if (!receiptFile.isFile() || receiptFile.isSymbolicLink() || receiptFile.nlink !== 1 || receiptFile.size > 65_536) throw new Error("PREDECESSOR_INSTALL_RECEIPT_FILE_INVALID");
  const receiptBytes = await readFile(receiptPath);
  if (sha256(receiptBytes) !== successor.predecessorInstallReceiptSha256) throw new Error("PREDECESSOR_INSTALL_RECEIPT_DIGEST_MISMATCH");
  const receipt = parseStrictJson(receiptBytes.toString("utf8"), "Predecessor install receipt");
  if (canonicalJson(receipt) !== receiptBytes.toString("utf8") || receipt.packageManifestSha256 !== successor.predecessorPackageManifestSha256 || receipt.runtimeRoot !== successor.predecessorRuntimeRootAbsPath || receipt.state !== "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER" || receipt.externalSurfaceEffectsAuthorized !== false) throw new Error("PREDECESSOR_INSTALL_RECEIPT_BINDING_INVALID");
  const plistBytes = {};
  for (const label of LAUNCH_AGENT_LABELS) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0) throw new Error(`PREDECESSOR_LAUNCH_AGENT_FILE_INVALID:${label}`);
    const bytes = await readFile(path);
    if (sha256(bytes) !== successor.predecessorLaunchAgentDigests[label]) throw new Error(`PREDECESSOR_LAUNCH_AGENT_DIGEST_MISMATCH:${label}`);
    plistBytes[label] = bytes;
  }
  if (successor.mustProveAllLaunchAgentsInactive !== true) throw new Error("PREDECESSOR_INACTIVE_PROOF_NOT_REQUIRED_BY_CONFIG");
  const inactiveProbe = options.predecessorInactiveProbe ?? ((label) => probeLaunchAgentInactive(label, options));
  for (const label of LAUNCH_AGENT_LABELS) if (await inactiveProbe(label) !== true) throw new Error(`PREDECESSOR_LAUNCH_AGENT_STILL_ACTIVE:${label}`);
  return { receipt, receiptBytes, plistBytes };
}

async function probeLaunchAgentInactive(label, options = {}) {
  if ((options.platform ?? process.platform) !== "darwin") {
    if (options.allowNonMacTest === true) return true;
    throw new Error("PREDECESSOR_INACTIVE_PROBE_REQUIRES_MACOS");
  }
  const uid = options.uid ?? process.getuid?.();
  if (!Number.isInteger(uid)) throw new Error("PREDECESSOR_INACTIVE_PROBE_UID_UNAVAILABLE");
  const exec = options.launchctlExec ?? execFileAsync;
  try {
    await exec("/bin/launchctl", ["print", `gui/${uid}/${label}`], { timeout: 10_000, env: { HOME: process.env.HOME, USER: process.env.USER, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
    return false;
  } catch {
    return true;
  }
}

async function verifyInstalledRuntimeAndCompleteLaunchAgents(configuration, receipt, options = {}) {
  const sealed = await verifyPackage(receipt.sealedPackagePath);
  if (sealed.manifestSha256 !== receipt.packageManifestSha256) throw new Error("INSTALLED_SEALED_PACKAGE_IDENTITY_MISMATCH");
  for (const [name, binary] of Object.entries(receipt.runtimeBinaries)) {
    const verified = await findSafeBinary([binary.candidatePath]);
    if (!verified || verified.path !== binary.path || verified.sha256 !== binary.sha256) throw new Error(`INSTALLED_RUNTIME_BINARY_DRIFT:${name}`);
  }
  const plists = buildLaunchAgentPlists({ configuration, sealedPackagePath: receipt.sealedPackagePath, redisServerPath: receipt.runtimeBinaries.redisServer.path, nodePath: receipt.runtimeBinaries.node.path });
  for (const [label, xml] of Object.entries(plists)) if (sha256(xml) !== receipt.launchAgentDigests[label]) throw new Error(`INSTALL_RECEIPT_LAUNCH_RECONSTRUCTION_MISMATCH:${label}`);
  const lineageBytes = await readFile(resolve(configuration.runtimeRoot, "authority/history", `predecessor-v${configuration.host.successor.predecessorPackageVersion}`, "successor-lineage.v1.json"));
  if (sha256(lineageBytes) !== receipt.successorLineageSha256) throw new Error("INSTALLED_SUCCESSOR_LINEAGE_DIGEST_MISMATCH");
  await verifyInstalledPeerRegistryBinding(configuration, receipt);
  if (options.repairMissing === false) await verifyLaunchAgentSet(configuration, plists);
  else await publishLaunchAgentSet(configuration, plists);
}

export async function verifyInstalledPeerRegistryBinding(configuration, receipt, options = {}) {
  const runtimeRoot = options.runtimeRoot ?? configuration.runtimeRoot;
  const registryRecord = await readCanonicalRegularSingleLink(
    resolve(runtimeRoot, "registry", "peers.v1.json"),
    "Installed peer registry",
    262_144,
  );
  if (registryRecord.sha256 !== receipt.peerRegistrySha256) throw new Error("INSTALL_RECEIPT_PEER_REGISTRY_DIGEST_MISMATCH");
  const registry = registryRecord.value;
  assertExactKeys(registry, ["schemaVersion", "documentClass", "protocol", "createdAtUtc", "authorityGranted", "peers"], [], "Installed peer registry");
  assertIsoUtc(registry.createdAtUtc, "registry.createdAtUtc");
  if (registry.schemaVersion !== "1.0" || registry.documentClass !== "SECTOR9_PEER_TRUST_REGISTRY" || registry.protocol !== PROTOCOL || registry.authorityGranted !== false) throw new Error("INSTALLED_PEER_REGISTRY_IDENTITY_INVALID");
  if (!registry.peers || typeof registry.peers !== "object" || Array.isArray(registry.peers) || Object.keys(registry.peers).sort().join(",") !== [...ROOTS].sort().join(",")) throw new Error("INSTALLED_PEER_REGISTRY_ROOT_SET_INVALID");
  for (const root of ROOTS) {
    const peer = registry.peers[root];
    assertExactKeys(peer, ["keyId", "publicKeySha256", "publicKeyPem", "cardSha256", "url"], [], `Installed peer registry ${root}`);
    const expectedUrl = `http://127.0.0.1:${configuration.host.agentastic.roots[root].peerPort}/a2a`;
    if (!/^sector9-(?:C0|A0|G0)-[0-9a-f]{16}$/.test(peer.keyId) || !/^[0-9a-f]{64}$/.test(peer.publicKeySha256) || !/^[0-9a-f]{64}$/.test(peer.cardSha256) || peer.url !== expectedUrl || peer.cardSha256 !== receipt.cardDigests[root]) throw new Error(`INSTALLED_PEER_REGISTRY_BINDING_INVALID:${root}`);
    const cardRecord = await readCanonicalRegularSingleLink(resolve(runtimeRoot, "cards", `${root}.agent-card.json`), `${root} installed Agent Card`, 262_144);
    if (cardRecord.sha256 !== peer.cardSha256) throw new Error(`INSTALLED_PEER_REGISTRY_CARD_DIGEST_MISMATCH:${root}`);
    const publicKeyRecord = await readRegularSingleLink(resolve(runtimeRoot, "keys", `${root}.public.pem`), `${root} installed public key`, 65_536);
    if (publicKeyRecord.sha256 !== peer.publicKeySha256 || publicKeyRecord.bytes.toString("utf8") !== peer.publicKeyPem) throw new Error(`INSTALLED_PEER_REGISTRY_PUBLIC_KEY_MISMATCH:${root}`);
  }
  return { peerRegistrySha256: registryRecord.sha256, roots: [...ROOTS] };
}

async function readCanonicalRegularSingleLink(path, label, maximumBytes) {
  const record = await readRegularSingleLink(path, label, maximumBytes);
  const text = record.bytes.toString("utf8");
  const value = parseStrictJson(text, label);
  if (canonicalJson(value) !== text) throw new Error(`${label.toUpperCase().replaceAll(/[^A-Z0-9]+/g, "_")}_NOT_CANONICAL`);
  return { ...record, value };
}

async function readRegularSingleLink(path, label, maximumBytes) {
  let pathStat;
  try { pathStat = await lstat(path); }
  catch (error) { if (error?.code === "ENOENT") throw new Error(`${label} missing.`); throw error; }
  if (!pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.nlink !== 1 || pathStat.size > maximumBytes) throw new Error(`${label} is not an exact bounded regular single-link file.`);
  let handle;
  try { handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) { if (error?.code === "ELOOP") throw new Error(`${label} is a symlink.`); throw error; }
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.nlink !== 1 || openedStat.dev !== pathStat.dev || openedStat.ino !== pathStat.ino || openedStat.size > maximumBytes) throw new Error(`${label} changed before read.`);
    const bytes = await handle.readFile();
    const finalStat = await handle.stat();
    if (!finalStat.isFile() || finalStat.nlink !== 1 || finalStat.dev !== openedStat.dev || finalStat.ino !== openedStat.ino || finalStat.size !== bytes.length || bytes.length > maximumBytes) throw new Error(`${label} changed during read.`);
    return { bytes, sha256: sha256(bytes) };
  } finally { await handle.close(); }
}

async function copyPreservedPredecessorPath(predecessorRoot, stageRoot, relativePath) {
  const source = resolve(predecessorRoot, relativePath);
  const destination = resolve(stageRoot, relativePath);
  try {
    const sourceStat = await lstat(source);
    if (sourceStat.isSymbolicLink()) throw new Error(`PRESERVED_PREDECESSOR_SYMLINK_FORBIDDEN:${relativePath}`);
    await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
    await cp(source, destination, { recursive: sourceStat.isDirectory(), dereference: false, errorOnExist: true, force: false, preserveTimestamps: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function preflightLaunchAgentSet(configuration, plists, predecessor = null) {
  for (const [label, xml] of Object.entries(plists)) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    try {
      const file = await lstat(path);
      if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0) throw new Error(`LAUNCH_AGENT_COLLISION:${label}`);
      const existing = await readFile(path);
      const existingDigest = sha256(existing);
      if (existingDigest !== sha256(xml) && existingDigest !== predecessor?.receipt?.launchAgentDigests?.[label]) throw new Error(`LAUNCH_AGENT_COLLISION:${label}`);
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
}

async function verifyLaunchAgentSet(configuration, plists) {
  for (const [label, xml] of Object.entries(plists)) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0 || sha256(await readFile(path)) !== sha256(xml)) throw new Error(`LAUNCH_AGENT_INSTALLED_BYTES_INVALID:${label}`);
  }
}

async function publishLaunchAgentSet(configuration, plists, predecessor = null) {
  await mkdir(configuration.host.host.launchAgentsAbsPath, { recursive: true, mode: 0o700 });
  for (const [label, xml] of Object.entries(plists)) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    const bytes = Buffer.from(xml);
    if (predecessor?.plistBytes?.[label]) await publishExactGuardedSuccessor(path, bytes, label, predecessor.plistBytes[label]);
    else await publishExactNoClobber(path, bytes, label);
  }
}

async function publishExactGuardedSuccessor(path, bytes, label, predecessorBytes) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0) throw new Error(`LAUNCH_AGENT_COLLISION:${label}`);
    const existing = await readFile(path);
    if (sha256(existing) === sha256(bytes)) return;
    if (sha256(existing) !== sha256(predecessorBytes)) throw new Error(`LAUNCH_AGENT_COLLISION:${label}`);
  } catch (error) {
    if (error?.code === "ENOENT") return publishExactNoClobber(path, bytes, label);
    throw error;
  }
  const temporary = `${path}.sector9-successor.${process.pid}.${randomHex(8)}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
  try { await rename(temporary, path); await fsyncDirectory(dirname(path)); }
  catch (error) { await unlink(temporary).catch(() => undefined); throw error; }
}

async function publishExactNoClobber(path, bytes, label) {
  try {
    const file = await lstat(path);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0 || sha256(await readFile(path)) !== sha256(bytes)) throw new Error(`LAUNCH_AGENT_COLLISION:${label}`);
    return;
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  const temporary = `${path}.sector9.${process.pid}.${randomHex(8)}.tmp`;
  const handle = await open(temporary, "wx", 0o600);
  try { await handle.writeFile(bytes); await handle.sync(); }
  finally { await handle.close(); }
  try {
    await link(temporary, path);
    await unlink(temporary);
    await fsyncDirectory(dirname(path));
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    if (error?.code === "EEXIST") return publishExactNoClobber(path, bytes, label);
    throw error;
  }
}

function assertDigestMap(value, exactKeys, code) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join(",") !== [...exactKeys].sort().join(",") || exactKeys.some((key) => !/^[0-9a-f]{64}$/.test(value[key]))) throw new Error(code);
}

export function buildLaunchAgentPlists({ configuration, sealedPackagePath, redisServerPath, nodePath }) {
  const worktree = configuration.host.host.worktreeAbsPath;
  const runtime = configuration.runtimeRoot;
  const common = (label, args, out) => plist(label, args, worktree, resolve(runtime, "logs", `${out}.out.log`), resolve(runtime, "logs", `${out}.err.log`));
  const result = {
    "local.agng.sector9.redis": common("local.agng.sector9.redis", [redisServerPath, configuration.redisConfig], "redis-launchd")
  };
  for (const root of ROOTS) result[`local.agng.sector9.${root.toLowerCase()}`] = common(`local.agng.sector9.${root.toLowerCase()}`, [nodePath, resolve(sealedPackagePath, "src/cli.mjs"), "peer", "--root", root, "--runtime", runtime, "--config", resolve(sealedPackagePath, "config/host-bound.v1.0.json"), "--policy", resolve(sealedPackagePath, "config/policy.v1.0.json")], `peer-${root.toLowerCase()}`);
  return result;
}

function plist(label, args, cwd, stdout, stderr) {
  const array = args.map((arg) => `<string>${xmlEscape(arg)}</string>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>${xmlEscape(label)}</string><key>ProgramArguments</key><array>${array}</array><key>WorkingDirectory</key><string>${xmlEscape(cwd)}</string><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ProcessType</key><string>Background</string><key>StandardOutPath</key><string>${xmlEscape(stdout)}</string><key>StandardErrorPath</key><string>${xmlEscape(stderr)}</string></dict></plist>\n`;
}

function xmlEscape(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

async function makeTreeReadOnly(root) {
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const path = resolve(root, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`SEALED_COPY_SYMLINK_FORBIDDEN:${path}`);
    if (entry.isDirectory()) { await makeTreeReadOnly(path); await chmod(path, 0o555); }
    else if (entry.isFile()) await chmod(path, (entry.name.endsWith(".mjs") || entry.name.endsWith(".sh")) ? 0o555 : 0o444);
    else throw new Error(`SEALED_COPY_NONREGULAR:${path}`);
  }
  await chmod(root, 0o555);
}
