import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { A2A_METHODS, PROTOCOL, ROOTS } from "./constants.mjs";
import { parseStrictJson, assertExactKeys } from "./security.mjs";

export const PACKAGE_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DARWIN_UNIX_SOCKET_MAX_PATH_BYTES = 103;

export function assertDarwinUnixSocketPath(path) {
  const bytes = Buffer.byteLength(path, "utf8");
  if (!path.startsWith("/") || bytes > DARWIN_UNIX_SOCKET_MAX_PATH_BYTES) throw new Error(`REDIS_UNIX_SOCKET_PATH_TOO_LONG:${bytes}`);
  return bytes;
}

export async function loadConfiguration(configPath = resolve(PACKAGE_ROOT, "config/host-bound.v1.0.json"), policyPath = resolve(PACKAGE_ROOT, "config/policy.v1.0.json")) {
  const resolvedConfigPath = resolve(configPath);
  const resolvedPolicyPath = resolve(policyPath);
  const packageRoot = dirname(dirname(resolvedConfigPath));
  if (resolvedConfigPath !== resolve(packageRoot, "config/host-bound.v1.0.json") || resolvedPolicyPath !== resolve(packageRoot, "config/policy.v1.0.json")) throw new Error("CONFIGURATION_PACKAGE_LAYOUT_INVALID");
  const host = parseStrictJson(await readFile(configPath, "utf8"), "host configuration");
  const policy = parseStrictJson(await readFile(policyPath, "utf8"), "policy configuration");
  validateHost(host);
  validatePolicy(policy);
  const runtimeRoot = host.host.runtimeRootAbsPath;
  const redisSocket = resolve(runtimeRoot, host.redis.unixSocketRelativePath);
  assertDarwinUnixSocketPath(redisSocket);
  return {
    host,
    policy,
    configPath: resolvedConfigPath,
    policyPath: resolvedPolicyPath,
    packageRoot,
    runtimeRoot,
    redisSocket,
    redisData: resolve(runtimeRoot, host.redis.dataRelativePath),
    redisConfig: resolve(runtimeRoot, host.redis.configRelativePath),
  };
}

export function validateHost(host) {
  assertExactKeys(host, ["schemaVersion", "documentClass", "status", "protocol", "a2aProtocolVersion", "baseProtocol", "host", "successor", "expectedAen", "agentastic", "redis", "telemetry"], [], "Host configuration");
  if (host.schemaVersion !== "1.0" || host.documentClass !== "SECTOR9_HOST_CONFIGURATION" || host.status !== "INSTALL_CANDIDATE_NOT_ACTIVE" || host.protocol !== PROTOCOL) throw new Error("HOST_CONFIGURATION_IDENTITY_MISMATCH");
  if (host.a2aProtocolVersion !== "1.0" || host.baseProtocol !== "AEN-TRIAD/1.0.0") throw new Error("HOST_PROTOCOL_BINDING_INVALID");
  assertExactKeys(host.host, ["computerName", "osUser", "minimumMacosMajor", "minimumNode", "worktreeAbsPath", "packageRelativePath", "runtimeRootAbsPath", "launchAgentsAbsPath"], [], "Host facts");
  if (host.host.computerName !== "Edgars-Air" || host.host.osUser !== "edgardelacruz" || host.host.minimumMacosMajor !== 14 || host.host.minimumNode !== "22.13.0" || host.host.worktreeAbsPath !== "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2" || host.host.packageRelativePath !== "WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.3-live-aen-cli-readback-successor" || host.host.runtimeRootAbsPath !== "/Users/edgardelacruz/.agng/s9" || host.host.launchAgentsAbsPath !== "/Users/edgardelacruz/Library/LaunchAgents") throw new Error("HOST_BOUND_PATH_OR_VERSION_INVALID");
  assertExactKeys(host.successor, ["predecessorPackageVersion", "predecessorRuntimeRootAbsPath", "predecessorPackageManifestSha256", "predecessorInstallReceiptSha256", "predecessorLaunchAgentDigests", "mustProveAllLaunchAgentsInactive", "preservePredecessorRuntime"], [], "Successor binding");
  const predecessorLabels = ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"];
  const predecessorLaunchAgentDigests = {
    "local.agng.sector9.redis": "c848b86d62322511930cc145eec407bb9c685ec65e899be78d8ce8b192099d8b",
    "local.agng.sector9.c0": "134be31171b8d7e28bacdd7c7c42bfa6c9de165a44441ecd82c8ace5f196313d",
    "local.agng.sector9.a0": "43b3db498ebf21886d04cb263a2651d6f6b26e9e6c58eead1e34b44809f402d0",
    "local.agng.sector9.g0": "420ed982da4c557f046116273825d11d30657bff2e444dd57102e155ebc065f8",
  };
  if (host.successor.predecessorPackageVersion !== "1.0.1" || host.successor.predecessorRuntimeRootAbsPath !== resolve(host.host.worktreeAbsPath, ".agng/state/sector9") || host.successor.predecessorPackageManifestSha256 !== "71670345a560932405d3e9f4c9f8950a1926ae0bd8d3863121711934e5a76422" || host.successor.predecessorInstallReceiptSha256 !== "980b687ecd8d1d713a874a082181923591bdbf779ce053b5a552e11bdb1c6838" || host.successor.mustProveAllLaunchAgentsInactive !== true || host.successor.preservePredecessorRuntime !== true) throw new Error("SUCCESSOR_BINDING_INVALID");
  if (!host.successor.predecessorLaunchAgentDigests || Object.keys(host.successor.predecessorLaunchAgentDigests).sort().join(",") !== predecessorLabels.sort().join(",") || predecessorLabels.some((label) => host.successor.predecessorLaunchAgentDigests[label] !== predecessorLaunchAgentDigests[label])) throw new Error("SUCCESSOR_LAUNCH_AGENT_BINDING_INVALID");
  assertExactKeys(host.expectedAen, ["epochIdAtAuthoring", "fenceAtAuthoring", "mustRereadCurrentStatus", "directSqliteWritesAllowed", "authorityPlane"], [], "Expected AEN facts");
  if (typeof host.expectedAen.epochIdAtAuthoring !== "string" || !host.expectedAen.epochIdAtAuthoring || !Number.isInteger(host.expectedAen.fenceAtAuthoring) || host.expectedAen.fenceAtAuthoring < 1) throw new Error("AEN_AUTHORING_BINDING_INVALID");
  assertExactKeys(host.agentastic, ["appInstanceSubject", "observedProcessInstanceHint", "resolveLiveInstanceEveryStart", "devCliCandidates", "roots", "a1"], [], "Agentastic host binding");
  if (!/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(host.agentastic.appInstanceSubject) || !Number.isInteger(host.agentastic.observedProcessInstanceHint) || host.agentastic.observedProcessInstanceHint < 1 || host.agentastic.resolveLiveInstanceEveryStart !== true) throw new Error("AGENTASTIC_INSTANCE_BINDING_INVALID");
  const expectedDev = ["/usr/local/bin/dev", "/opt/homebrew/bin/dev", "/Users/edgardelacruz/.local/bin/dev", "/Users/edgardelacruz/.agentastic/bin/dev"];
  if (JSON.stringify(host.agentastic.devCliCandidates) !== JSON.stringify(expectedDev) || Object.keys(host.agentastic.roots).sort().join(",") !== [...ROOTS].sort().join(",")) throw new Error("HOST_ROOT_OR_DEV_SET_INVALID");
  const ports = new Set();
  for (const root of ROOTS) {
    const peer = host.agentastic.roots[root];
    assertExactKeys(peer, ["terminalId", "endpointSubject", "providerLabelNonAuthoritative", "peerPort"], [], `${root} host binding`);
    const expectedPort = { C0: 8790, A0: 8791, G0: 8792 }[root];
    const expectedProvider = { C0: "codex", A0: "claude", G0: "grok" }[root];
    if (!/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/.test(peer.terminalId) || peer.endpointSubject !== `agentastic://${host.agentastic.appInstanceSubject}/${peer.terminalId}/${root}` || peer.providerLabelNonAuthoritative !== expectedProvider) throw new Error(`HOST_ROOT_BINDING_INVALID:${root}`);
    if (peer.peerPort !== expectedPort || ports.has(peer.peerPort)) throw new Error(`HOST_PEER_PORT_INVALID:${root}`);
    ports.add(peer.peerPort);
  }
  assertExactKeys(host.agentastic.a1, ["terminalId", "status"], [], "A1 non-root binding");
  if (host.agentastic.a1.terminalId !== "612102C2-CF69-4FF1-9047-79B3168E6129" || host.agentastic.a1.status !== "EXTRA_TRIAD_NONROOT_NOT_A_SECTOR9_PEER_V1") throw new Error("A1_NONROOT_BINDING_INVALID");
  assertExactKeys(host.redis, ["serverCandidates", "cliCandidates", "unixSocketRelativePath", "dataRelativePath", "configRelativePath", "tcpPort"], [], "Redis host binding");
  if (JSON.stringify(host.redis.serverCandidates) !== JSON.stringify(["/opt/homebrew/bin/redis-server", "/usr/local/bin/redis-server"]) || JSON.stringify(host.redis.cliCandidates) !== JSON.stringify(["/opt/homebrew/bin/redis-cli", "/usr/local/bin/redis-cli"]) || host.redis.unixSocketRelativePath !== "redis/sector9.sock" || host.redis.dataRelativePath !== "redis/data" || host.redis.configRelativePath !== "generated/redis.conf" || host.redis.tcpPort !== 0) throw new Error("REDIS_HOST_CONFIGURATION_INVALID");
  assertExactKeys(host.telemetry, ["localJsonlRelativePath", "otlpHttpEndpoint", "collectorRequiredForActivation"], [], "Telemetry host binding");
  if (host.telemetry.localJsonlRelativePath !== "telemetry/sector9-spans.jsonl" || host.telemetry.otlpHttpEndpoint !== "http://127.0.0.1:4318" || host.telemetry.collectorRequiredForActivation !== false) throw new Error("TELEMETRY_HOST_CONFIGURATION_INVALID");
  if (host.expectedAen.authorityPlane !== "EXISTING_AEN_MCP_ONLY" || host.expectedAen.directSqliteWritesAllowed !== false || host.expectedAen.mustRereadCurrentStatus !== true) throw new Error("AEN_AUTHORITY_BOUNDARY_INVALID");
  return host;
}

export function validatePolicy(policy) {
  assertExactKeys(policy, ["schemaVersion", "documentClass", "status", "automaticDelivery", "routing", "task", "context", "redis", "a2a", "agentastic", "authority"], [], "Runtime policy");
  if (policy.schemaVersion !== "1.0" || policy.documentClass !== "SECTOR9_RUNTIME_POLICY" || policy.status !== "OWNER_ACTIVATION_REQUIRED") throw new Error("POLICY_IDENTITY_INVALID");
  assertExactKeys(policy.automaticDelivery, ["allowedRiskClasses", "forbiddenRiskClasses", "maxOutstandingPerRoot", "maxAutomaticDeliveriesPerRootPerHour", "runtimeLeaseRequired", "maximumRuntimeLeaseSeconds", "requiresExistingLiveTerminal", "providerInvocationIsExecutingEffect", "requiresOneShotInvocationPermit", "taskAndResultWakeEachConsumePermit", "mayLaunchNewProviderSession", "mayUseAgentasticAutoApprove"], [], "Automatic delivery policy");
  if (JSON.stringify(policy.automaticDelivery.allowedRiskClasses) !== JSON.stringify(["READ_ONLY", "LOCAL_LOW"]) || JSON.stringify(policy.automaticDelivery.forbiddenRiskClasses) !== JSON.stringify(["LOCAL_HIGH", "EXTERNAL"]) || policy.automaticDelivery.maxOutstandingPerRoot !== 1 || policy.automaticDelivery.maxAutomaticDeliveriesPerRootPerHour !== 30 || policy.automaticDelivery.runtimeLeaseRequired !== true || policy.automaticDelivery.maximumRuntimeLeaseSeconds !== 21600 || policy.automaticDelivery.requiresExistingLiveTerminal !== true || policy.automaticDelivery.providerInvocationIsExecutingEffect !== true || policy.automaticDelivery.requiresOneShotInvocationPermit !== true || policy.automaticDelivery.taskAndResultWakeEachConsumePermit !== true || policy.automaticDelivery.mayLaunchNewProviderSession !== false || policy.automaticDelivery.mayUseAgentasticAutoApprove !== false) throw new Error("AUTOMATIC_DELIVERY_POLICY_INVALID");
  assertExactKeys(policy.routing, ["roots", "allowedDirectedEdges", "maxHopCount", "broadcastExpandsToExactRecipients", "a1IsRoot", "cursorIsPeer"], [], "Routing policy");
  if (JSON.stringify(policy.routing.roots) !== JSON.stringify(ROOTS) || policy.routing.maxHopCount !== 8 || policy.routing.broadcastExpandsToExactRecipients !== true || policy.routing.a1IsRoot !== false || policy.routing.cursorIsPeer !== false) throw new Error("ROUTING_POLICY_INVALID");
  assertExactKeys(policy.task, ["defaultTtlSeconds", "maximumTtlSeconds", "maximumEnvelopeBytes", "maximumInlineBytes", "maximumCapsuleBytes", "requiredAuthorityState", "permitProposedReadOnlyWithoutCustody", "externalSurfaceEffectsAuthorized"], [], "Task policy");
  if (policy.task.defaultTtlSeconds !== 3600 || policy.task.maximumTtlSeconds !== 21600 || policy.task.maximumEnvelopeBytes !== 65536 || policy.task.maximumInlineBytes !== 2048 || policy.task.maximumCapsuleBytes !== 16777216 || policy.task.requiredAuthorityState !== "AEN_TASK_READY_OR_RUNNING_WITH_ACCEPTED_CUSTODY" || policy.task.permitProposedReadOnlyWithoutCustody !== false) throw new Error("TASK_POLICY_INVALID");
  assertExactKeys(policy.context, ["alwaysLoad", "resolveByDigestOnDemand", "compression", "digest", "embeddingsRequired", "rawChainOfThoughtAllowed", "secretsAllowed"], [], "Context policy");
  if (JSON.stringify(policy.context.alwaysLoad) !== JSON.stringify(["L0", "L1"]) || JSON.stringify(policy.context.resolveByDigestOnDemand) !== JSON.stringify(["L2", "L3", "L4"]) || policy.context.compression !== "BROTLI" || policy.context.digest !== "SHA-256" || policy.context.embeddingsRequired !== false || policy.context.rawChainOfThoughtAllowed !== false || policy.context.secretsAllowed !== false) throw new Error("CONTEXT_POLICY_INVALID");
  assertExactKeys(policy.redis, ["deliveryPrimitive", "pubsubForAuthoritativeDeliveryAllowed", "appendOnly", "appendFsync", "maxMemoryMb", "evictionPolicy", "streamMaxLenApprox", "socketOnly"], [], "Redis policy");
  if (policy.redis.appendOnly !== true || policy.redis.appendFsync !== "everysec" || policy.redis.maxMemoryMb !== 256 || policy.redis.evictionPolicy !== "noeviction" || policy.redis.streamMaxLenApprox !== 10000) throw new Error("REDIS_DURABILITY_POLICY_INVALID");
  assertExactKeys(policy.a2a, ["protocolVersion", "binding", "loopbackOnly", "supportedMethods", "streaming", "pushNotifications", "digestReferenceExtension", "cardSignatureGrantsAenAuthority"], [], "A2A policy");
  if (policy.a2a.protocolVersion !== "1.0" || policy.a2a.binding !== "JSONRPC" || JSON.stringify(policy.a2a.supportedMethods) !== JSON.stringify(A2A_METHODS) || policy.a2a.streaming !== false || policy.a2a.pushNotifications !== false || policy.a2a.digestReferenceExtension !== "urn:agng:sector9:digest-reference:1.0") throw new Error("A2A_METHOD_OR_PROFILE_INVALID");
  if (policy.a2a.loopbackOnly !== true || policy.a2a.cardSignatureGrantsAenAuthority !== false) throw new Error("A2A_AUTHORITY_FLAGS_INVALID");
  assertExactKeys(policy.agentastic, ["interface", "deliveryCommand", "promptTemplate", "rawSocketExposureAllowed", "arbitraryShellFromEnvelopeAllowed"], [], "Agentastic policy");
  if (policy.agentastic.interface !== "SYSTEM_DEV_CLI_JSON_RPC_OVER_UNIX_SOCKET" || policy.agentastic.deliveryCommand !== "dev send" || policy.agentastic.promptTemplate !== "SECTOR9_TASK {taskId} {envelopeSha256}; run agng-sector9 consume --root {root} --task {taskId}" || policy.agentastic.rawSocketExposureAllowed !== false || policy.agentastic.arbitraryShellFromEnvelopeAllowed !== false) throw new Error("AGENTASTIC_POLICY_INVALID");
  assertExactKeys(policy.authority, ["mcpRetainedFor", "mcpUsedForBulkContext", "sector9MayMintCustody", "sector9MaySetE1ThroughE7", "sector9MayExecuteExternalSurfaceEffects", "peachReceiptTransfersCustody"], [], "Authority policy");
  if (JSON.stringify(policy.authority.mcpRetainedFor) !== JSON.stringify(["AEN_STATUS_AND_ATTESTATION", "WORK_PACKAGE", "CUSTODY", "OWNER_GATES", "LEDGER_RECEIPTS"]) || policy.authority.mcpUsedForBulkContext !== false || policy.authority.peachReceiptTransfersCustody !== false) throw new Error("AUTHORITY_TRANSPORT_POLICY_INVALID");
  if (policy.task.externalSurfaceEffectsAuthorized !== false || policy.authority.sector9MayMintCustody !== false || policy.authority.sector9MaySetE1ThroughE7 !== false || policy.authority.sector9MayExecuteExternalSurfaceEffects !== false) throw new Error("POLICY_AUTHORITY_FLAGS_INVALID");
  if (policy.redis.deliveryPrimitive !== "STREAMS_CONSUMER_GROUPS" || policy.redis.pubsubForAuthoritativeDeliveryAllowed !== false || policy.redis.socketOnly !== true) throw new Error("REDIS_POLICY_INVALID");
  const expectedEdges = new Set(["C0>A0", "C0>G0", "A0>C0", "A0>G0", "G0>C0", "G0>A0"]);
  if (policy.routing.allowedDirectedEdges.length !== expectedEdges.size || policy.routing.allowedDirectedEdges.some((edge) => !expectedEdges.has(edge))) throw new Error("ROUTING_EDGE_SET_INVALID");
  return policy;
}
