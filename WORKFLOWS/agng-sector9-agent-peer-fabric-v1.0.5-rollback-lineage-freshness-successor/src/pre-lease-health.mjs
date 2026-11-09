import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, open, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { AgentasticAdapter } from "./agentastic.mjs";
import { verifyAgentCard } from "./cards.mjs";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { PROTOCOL, ROOTS } from "./constants.mjs";
import { assertExactKeys, assertIsoUtc, parseStrictJson, publicError } from "./security.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";

const execFileAsync = promisify(execFile);
const MAXIMUM_HEALTH_AGE_MS = 5 * 60 * 1000;
const LAUNCH_AGENT_LABELS = ["local.agng.sector9.redis", ...ROOTS.map((root) => `local.agng.sector9.${root.toLowerCase()}`)];

export function validateAuthenticatedAenStatusEvidence(evidence, hostConfig, nowMs = Date.now()) {
  assertExactKeys(evidence, ["schemaVersion", "documentClass", "observedAtUtc", "source", "aenStatus"], [], "Authenticated AEN status evidence");
  if (evidence.schemaVersion !== "1.0" || evidence.documentClass !== "SECTOR9_AUTHENTICATED_AEN_STATUS_READBACK" || evidence.source !== "AEN_MCP_AUTHENTICATED_READBACK") throw new Error("PRE_LEASE_AEN_EVIDENCE_IDENTITY_INVALID");
  assertIsoUtc(evidence.observedAtUtc, "AEN status evidence observedAtUtc");
  const observedAt = Date.parse(evidence.observedAtUtc);
  if (observedAt > nowMs + 60_000 || nowMs - observedAt > MAXIMUM_HEALTH_AGE_MS) throw new Error("PRE_LEASE_AEN_STATUS_STALE");
  const status = evidence.aenStatus;
  if (!status || typeof status !== "object" || Array.isArray(status) || status.protocol_version !== "AEN-TRIAD/1.0.0" || status.epoch?.status !== "CURRENT" || typeof status.epoch?.epoch_id !== "string" || !Number.isInteger(status.epoch?.fence)) throw new Error("PRE_LEASE_AEN_STATUS_IDENTITY_INVALID");
  if (status.triad?.state !== "GREEN" || status.ledger?.valid !== true) throw new Error("PRE_LEASE_AEN_OR_LEDGER_NOT_GREEN");
  const roots = status.triad?.roots;
  if (!Array.isArray(roots) || roots.length !== ROOTS.length || new Set(roots.map((root) => root.root_id)).size !== ROOTS.length) throw new Error("PRE_LEASE_AEN_ROOT_SET_INVALID");
  const rootBindings = {};
  for (const rootId of ROOTS) {
    const root = roots.find((candidate) => candidate.root_id === rootId);
    const expected = hostConfig.agentastic.roots[rootId];
    if (!root || root.status !== "ATTESTED" || root.current_at_audit_time !== true || root.epoch_id !== status.epoch.epoch_id || root.endpoint_subject !== expected.endpointSubject) throw new Error(`PRE_LEASE_AEN_ROOT_BINDING_INVALID:${rootId}`);
    rootBindings[rootId] = { endpointSubject: root.endpoint_subject, terminalId: expected.terminalId };
  }
  return {
    status,
    aenStatusSha256: sha256(canonicalJson(status)),
    epochId: status.epoch.epoch_id,
    epochFence: status.epoch.fence,
    rootBindings,
  };
}

export async function buildPreLeaseHealthReceipt(configuration, evidence, options = {}) {
  const nowMs = options.nowMs ?? Date.now();
  const aen = validateAuthenticatedAenStatusEvidence(evidence, configuration.host, nowMs);
  const packageVerification = options.packageVerification ?? await verifyPackage(configuration.packageRoot);
  const adapter = options.agentastic ?? new AgentasticAdapter(configuration.host, options.agentasticOptions);
  const agentastic = await adapter.resolveBindings();
  for (const root of ROOTS) if (agentastic.bindings[root]?.terminalId !== aen.rootBindings[root].terminalId) throw new Error(`PRE_LEASE_AGENTASTIC_AEN_BINDING_MISMATCH:${root}`);
  const runtime = options.runtimeHealth ?? await readRuntimeHealth(configuration, packageVerification.manifestSha256, options);
  validateRuntimeHealth(runtime, packageVerification.manifestSha256);
  const observedAtUtc = new Date(nowMs).toISOString();
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PRE_LEASE_HEALTH_RECEIPT",
    protocol: PROTOCOL,
    observedAtUtc,
    expiresAtUtc: new Date(nowMs + MAXIMUM_HEALTH_AGE_MS).toISOString(),
    packageManifestSha256: packageVerification.manifestSha256,
    aenStatusSha256: aen.aenStatusSha256,
    epochId: aen.epochId,
    epochFence: aen.epochFence,
    triadState: "GREEN",
    ledgerValid: true,
    rootBindings: aen.rootBindings,
    agentasticInstanceId: String(agentastic.instanceId),
    allExactTerminalsInOneLiveInstance: true,
    redisPong: true,
    verifiedPeerRoots: [...ROOTS],
    runningLaunchAgents: [...LAUNCH_AGENT_LABELS],
    runtimeLeaseFilesPresent: false,
    preferredBuildTransport: "PEACH_MCP",
    predecessorRollbackLineageIntact: true,
    receiptQuorumRequired: 2,
    requiredVerifierRoots: ["C0", "A0"],
    runtimeLeaseAuthorized: false,
    externalSurfaceEffectsAuthorized: false,
    source: "FRESH_AEN_MCP_PLUS_AGENTASTIC_PLUS_INSTALLED_RUNTIME_READBACK",
  };
}

export function validatePreLeaseHealthReceipt(receipt, lease, hostConfig, packageManifestSha256, nowMs = Date.now()) {
  assertExactKeys(receipt, ["schemaVersion", "documentClass", "protocol", "observedAtUtc", "expiresAtUtc", "packageManifestSha256", "aenStatusSha256", "epochId", "epochFence", "triadState", "ledgerValid", "rootBindings", "agentasticInstanceId", "allExactTerminalsInOneLiveInstance", "redisPong", "verifiedPeerRoots", "runningLaunchAgents", "runtimeLeaseFilesPresent", "preferredBuildTransport", "predecessorRollbackLineageIntact", "receiptQuorumRequired", "requiredVerifierRoots", "runtimeLeaseAuthorized", "externalSurfaceEffectsAuthorized", "source"], [], "Pre-lease health receipt");
  assertIsoUtc(receipt.observedAtUtc, "preLeaseHealth.observedAtUtc");
  assertIsoUtc(receipt.expiresAtUtc, "preLeaseHealth.expiresAtUtc");
  const observed = Date.parse(receipt.observedAtUtc);
  const expires = Date.parse(receipt.expiresAtUtc);
  if (nowMs < observed - 60_000 || nowMs >= expires || expires <= observed || expires - observed > MAXIMUM_HEALTH_AGE_MS) throw new Error("PRE_LEASE_HEALTH_STALE");
  if (receipt.schemaVersion !== "1.0" || receipt.documentClass !== "SECTOR9_PRE_LEASE_HEALTH_RECEIPT" || receipt.protocol !== PROTOCOL || receipt.packageManifestSha256 !== packageManifestSha256 || receipt.aenStatusSha256 !== lease.aenStatusSha256 || receipt.epochId !== lease.epochId || receipt.epochFence !== lease.epochFence) throw new Error("PRE_LEASE_HEALTH_BINDING_MISMATCH");
  if (receipt.triadState !== "GREEN" || receipt.ledgerValid !== true || receipt.allExactTerminalsInOneLiveInstance !== true || receipt.redisPong !== true || receipt.runtimeLeaseFilesPresent !== false || receipt.preferredBuildTransport !== "PEACH_MCP" || receipt.predecessorRollbackLineageIntact !== true) throw new Error("PRE_LEASE_HEALTH_NOT_GREEN");
  if (receipt.receiptQuorumRequired !== 2 || JSON.stringify(receipt.requiredVerifierRoots) !== JSON.stringify(["C0", "A0"]) || receipt.runtimeLeaseAuthorized !== false || receipt.externalSurfaceEffectsAuthorized !== false || receipt.source !== "FRESH_AEN_MCP_PLUS_AGENTASTIC_PLUS_INSTALLED_RUNTIME_READBACK") throw new Error("PRE_LEASE_HEALTH_AUTHORITY_FLAGS_INVALID");
  if (!receipt.rootBindings || Object.keys(receipt.rootBindings).sort().join(",") !== [...ROOTS].sort().join(",")) throw new Error("PRE_LEASE_HEALTH_ROOT_SET_INVALID");
  for (const root of ROOTS) {
    const binding = receipt.rootBindings[root];
    const expected = hostConfig.agentastic.roots[root];
    if (binding?.endpointSubject !== expected.endpointSubject || binding?.terminalId !== expected.terminalId) throw new Error(`PRE_LEASE_HEALTH_ROOT_BINDING_INVALID:${root}`);
  }
  if (receipt.rootBindings[lease.rootId].endpointSubject !== lease.endpointSubject || JSON.stringify(receipt.verifiedPeerRoots) !== JSON.stringify(ROOTS) || JSON.stringify(receipt.runningLaunchAgents) !== JSON.stringify(LAUNCH_AGENT_LABELS)) throw new Error("PRE_LEASE_HEALTH_RUNTIME_SET_INVALID");
  return receipt;
}

export async function verifyPredecessorRollbackLineage(configuration, installReceipt) {
  const lineagePath = resolve(
    configuration.runtimeRoot,
    "authority/history",
    `predecessor-v${configuration.host.successor.predecessorPackageVersion}`,
    "successor-lineage.v1.json",
  );
  let pathStat;
  try {
    pathStat = await lstat(lineagePath);
  } catch (error) {
    if (error?.code === "ENOENT") throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_MISSING");
    throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_READ_FAILED");
  }
  if (!pathStat.isFile() || pathStat.isSymbolicLink() || pathStat.nlink !== 1) throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_FILE_INVALID");
  if (!/^[0-9a-f]{64}$/.test(installReceipt.successorLineageSha256 ?? "")) throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_RECEIPT_DIGEST_INVALID");
  let handle;
  try {
    handle = await open(lineagePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (error?.code === "ENOENT") throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_MISSING");
    if (error?.code === "ELOOP") throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_FILE_INVALID");
    throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_READ_FAILED");
  }
  try {
    const openedStat = await handle.stat();
    if (!openedStat.isFile() || openedStat.nlink !== 1 || openedStat.dev !== pathStat.dev || openedStat.ino !== pathStat.ino) throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_FILE_INVALID");
    const lineageBytes = await handle.readFile();
    const finalStat = await handle.stat();
    if (!finalStat.isFile() || finalStat.nlink !== 1 || finalStat.dev !== openedStat.dev || finalStat.ino !== openedStat.ino || finalStat.size !== lineageBytes.length) throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_FILE_CHANGED_DURING_READ");
    if (sha256(lineageBytes) !== installReceipt.successorLineageSha256) throw new Error("PRE_LEASE_ROLLBACK_LINEAGE_DIGEST_MISMATCH");
    return true;
  } finally {
    await handle.close();
  }
}

async function readRuntimeHealth(configuration, packageManifestSha256, options = {}) {
  const { loadRuntime } = await import("./service.mjs");
  const runtime = await loadRuntime(configuration);
  const redisPong = await runtime.redis.ping();
  const peers = {};
  for (const root of ROOTS) {
    const port = configuration.host.agentastic.roots[root].peerPort;
    const response = await (options.fetch ?? fetch)(`http://127.0.0.1:${port}/.well-known/agent-card.json`, { signal: AbortSignal.timeout(2_000) });
    const text = await readBoundedFetchBody(response, 65_536);
    if (!response.ok || !String(response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) throw new Error(`PRE_LEASE_AGENT_CARD_HTTP_INVALID:${root}:${response.status}`);
    const card = parseStrictJson(text, `${root} live Agent Card`);
    if (canonicalJson(card) !== text) throw new Error(`PRE_LEASE_AGENT_CARD_NOT_CANONICAL:${root}`);
    const trusted = runtime.registry.peers[root];
    verifyAgentCard(card, trusted.publicKeyPem, trusted.keyId);
    if (sha256(text) !== trusted.cardSha256) throw new Error(`PRE_LEASE_AGENT_CARD_REGISTRY_MISMATCH:${root}`);
    peers[root] = true;
  }
  const installReceiptBytes = await readFile(resolve(configuration.runtimeRoot, "install-receipt.v1.json"), "utf8");
  const installReceipt = parseStrictJson(installReceiptBytes, "Installed runtime receipt");
  if (canonicalJson(installReceipt) !== installReceiptBytes || installReceipt.packageManifestSha256 !== packageManifestSha256 || installReceipt.state !== "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER") throw new Error("PRE_LEASE_INSTALL_RECEIPT_MISMATCH");
  const launchctlExec = options.launchctlExec ?? execFileAsync;
  const uid = options.uid ?? process.getuid?.();
  if (!Number.isInteger(uid)) throw new Error("PRE_LEASE_UID_UNAVAILABLE");
  for (const label of LAUNCH_AGENT_LABELS) {
    const plistPath = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    const file = await lstat(plistPath);
    if (!file.isFile() || file.isSymbolicLink() || file.nlink !== 1 || (file.mode & 0o077) !== 0 || sha256(await readFile(plistPath)) !== installReceipt.launchAgentDigests[label]) throw new Error(`PRE_LEASE_LAUNCH_AGENT_BYTES_INVALID:${label}`);
    await launchctlExec("/bin/launchctl", ["print", `gui/${uid}/${label}`], { timeout: 10_000, env: { HOME: process.env.HOME, USER: process.env.USER, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
  }
  let preferredBuildTransport = "PEACH_MCP";
  try {
    const pointer = parseStrictJson(await readFile(resolve(configuration.runtimeRoot, "preferred-transport.v1.json"), "utf8"), "Preferred transport pointer");
    preferredBuildTransport = pointer.preferredBuildTransport;
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
  let runtimeLeaseFilesPresent = false;
  for (const root of ROOTS) {
    try { await lstat(resolve(configuration.runtimeRoot, "authority", `${root}.runtime-lease.v1.json`)); runtimeLeaseFilesPresent = true; }
    catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  const predecessorRollbackLineageIntact = await verifyPredecessorRollbackLineage(configuration, installReceipt);
  return { packageManifestSha256, redisPong, peers, runningLaunchAgents: [...LAUNCH_AGENT_LABELS], runtimeLeaseFilesPresent, preferredBuildTransport, predecessorRollbackLineageIntact };
}

function validateRuntimeHealth(runtime, packageManifestSha256) {
  if (runtime.packageManifestSha256 !== packageManifestSha256 || runtime.redisPong !== "PONG" || runtime.runtimeLeaseFilesPresent !== false || runtime.preferredBuildTransport !== "PEACH_MCP" || runtime.predecessorRollbackLineageIntact !== true) throw new Error("PRE_LEASE_RUNTIME_NOT_GREEN");
  if (!runtime.peers || ROOTS.some((root) => runtime.peers[root] !== true) || JSON.stringify(runtime.runningLaunchAgents) !== JSON.stringify(LAUNCH_AGENT_LABELS)) throw new Error("PRE_LEASE_RUNTIME_COMPONENT_SET_INVALID");
}

async function readBoundedFetchBody(response, maximumBytes) {
  if (!response.body) return "";
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maximumBytes) throw new Error("HTTP_RESPONSE_TOO_LARGE");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function publicPreLeaseHealthFailure(error) {
  return publicError(error);
}
