import { mkdtemp, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { generatePeerKeyPair, sha256Json } from "../src/canonical.mjs";
import { buildAgentCard, buildPeerRegistry } from "../src/cards.mjs";
import { computeIdempotencyKey, signTaskEnvelope } from "../src/envelope.mjs";
import { loadConfiguration } from "../src/config.mjs";

export async function fixture() {
  const directory = await mkdtemp(resolve(tmpdir(), "sector9-test-"));
  const configuration = await loadConfiguration();
  configuration.runtimeRoot = directory;
  configuration.redisSocket = resolve(directory, "redis.sock");
  const keys = {};
  const cards = {};
  for (const root of ["C0", "A0", "G0"]) {
    keys[root] = generatePeerKeyPair(root);
    cards[root] = buildAgentCard(root, configuration.host, keys[root]);
  }
  const registry = buildPeerRegistry(cards, keys);
  await mkdir(resolve(directory, "authority"), { recursive: true });
  return { directory, configuration, keys, cards, registry };
}

export function validEnvelope({ from = "C0", to = "A0", key, nowMs = Date.now(), riskClass = "READ_ONLY", effectClass = "LOCAL_PROVIDER_INVOCATION", taskId = "s9task_0123456789abcdef0123456789abcdef" }) {
  const createdAtUtc = new Date(nowMs - 1_000).toISOString();
  const expiresAtUtc = new Date(nowMs + 3_600_000).toISOString();
  const scopes = ["fs:/tmp/sector9-fixture:READ"];
  const unsigned = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_TASK_ENVELOPE",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    messageId: "s9msg_0123456789abcdef0123456789abcdef",
    taskId,
    idempotencyKey: "0".repeat(64),
    createdAtUtc,
    expiresAtUtc,
    senderRoot: from,
    recipientRoots: [to],
    riskClass,
    effectClass,
    hopCount: 0,
    aen: {
      workflowId: "workflow_fixture",
      workOrderId: "work_order_fixture",
      aenTaskId: `aen_${taskId}`,
      epochId: "epoch_fixture",
      epochFence: 1,
      ledgerHeadSequence: 10,
      aenStatusSha256: "a".repeat(64),
      authorityState: "AEN_TASK_READY_OR_RUNNING_WITH_ACCEPTED_CUSTODY",
      custody: [{
        tokenId: `ct_${taskId}`,
        tokenSha256: "b".repeat(64),
        resource: "fs:/tmp/sector9-fixture",
        mode: "READ",
        fence: 1509,
        revision: 0,
        expiresAtUtc,
      }]
    },
    task: {
      summary: "Verify one bounded fixture.",
      objectiveSha256: "c".repeat(64),
      scopeSha256: sha256Json([...scopes].sort()),
      scopes,
      dependsOn: [],
      concurrencyKeys: ["fixture-read"],
      expectedTerminal: "FIXTURE_VERIFIED",
      receiptQuorum: 2,
    },
    contextRefs: [
      { layer: "L0", sha256: "d".repeat(64), uncompressedBytes: 100, codec: "br", required: true },
      { layer: "L1", sha256: "e".repeat(64), uncompressedBytes: 100, codec: "br", required: true },
    ]
  };
  unsigned.idempotencyKey = computeIdempotencyKey(unsigned);
  return signTaskEnvelope(unsigned, key);
}

export function fixtureAenReadback(envelope) {
  if (!envelope?.aen) throw new Error("AEN_AUTHORITY_STALE");
  return {
    epochId: envelope.aen.epochId,
    epochFence: envelope.aen.epochFence,
    acceptedCustody: envelope.aen.custody.map((item) => ({
      tokenId: item.tokenId,
      state: "ACCEPTED",
      fence: item.fence,
      resource: item.resource,
      mode: item.mode,
      revision: item.revision,
      expiresAtUtc: item.expiresAtUtc,
    })),
  };
}

export function fixtureAenLoader({ envelope } = {}) {
  return fixtureAenReadback(envelope);
}

export function validLease({ root = "A0", hostConfig, nowMs = Date.now(), maximumDeliveries = 30 }) {
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_RUNTIME_LEASE",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    rootId: root,
    endpointSubject: hostConfig.agentastic.roots[root].endpointSubject,
    issuedAtUtc: new Date(nowMs - 1_000).toISOString(),
    expiresAtUtc: new Date(nowMs + 3_600_000).toISOString(),
    epochId: "epoch_fixture",
    epochFence: 1,
    aenTaskId: `sector9-${root.toLowerCase()}-runtime-lease`,
    aenStatusSha256: "a".repeat(64),
    acceptedCustodySha256: "b".repeat(64),
    allowedRiskClasses: ["READ_ONLY", "LOCAL_LOW"],
    maximumDeliveries,
    invocationPermits: Array.from({ length: maximumDeliveries }, (_, index) => `s9permit_${index.toString(16).padStart(32, "0")}`),
    providerInvocationAuthorized: true,
    newProviderSessionAuthorized: false,
    externalSurfaceEffectsAuthorized: false,
    source: "AEN_MCP_AND_OWNER_ACTIVATION_READBACK",
  };
}

export function validPreLeaseHealth({
  hostConfig,
  lease,
  nowMs = Date.now(),
  packageManifestSha256 = "c".repeat(64),
}) {
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PRE_LEASE_HEALTH_RECEIPT",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    observedAtUtc: new Date(nowMs - 1_000).toISOString(),
    expiresAtUtc: new Date(nowMs + 299_000).toISOString(),
    packageManifestSha256,
    aenStatusSha256: lease.aenStatusSha256,
    epochId: lease.epochId,
    epochFence: lease.epochFence,
    triadState: "GREEN",
    ledgerValid: true,
    rootBindings: Object.fromEntries(["A0", "C0", "G0"].map((rootId) => [rootId, {
      endpointSubject: hostConfig.agentastic.roots[rootId].endpointSubject,
      terminalId: hostConfig.agentastic.roots[rootId].terminalId,
    }])),
    agentasticInstanceId: "1",
    allExactTerminalsInOneLiveInstance: true,
    redisPong: true,
    verifiedPeerRoots: ["C0", "A0", "G0"],
    runningLaunchAgents: ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"],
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

export function validLeaseInstallOptions({ hostConfig, lease, nowMs = Date.now() }) {
  const packageManifestSha256 = "c".repeat(64);
  return {
    packageManifestSha256,
    preLeaseHealth: validPreLeaseHealth({ hostConfig, lease, nowMs, packageManifestSha256 }),
  };
}

export class FakeRedis {
  constructor() { this.entries = []; this.acks = []; this.resultAcks = []; this.deliveries = new Set(); this.resultDeliveries = new Set(); this.slot = null; this.results = []; }
  async enqueue(root, record) { this.entries.push({ root, record }); return `${this.entries.length}-0`; }
  async enqueueResult(root, record) { this.results.push({ root, record }); return `${this.results.length}-0`; }
  async ack(root, id) { this.acks.push({ root, id }); return 1; }
  async ackResult(root, id) { this.resultAcks.push({ root, id }); return 1; }
  async claimDelivery(taskId) { if (this.deliveries.has(taskId)) return false; this.deliveries.add(taskId); return true; }
  async claimResultDelivery(taskId, digest) { const key = `${taskId}:${digest}`; if (this.resultDeliveries.has(key)) return false; this.resultDeliveries.add(key); return true; }
  async releaseDelivery(taskId) { return this.deliveries.delete(taskId) ? 1 : 0; }
  async releaseResultDelivery(taskId, digest) { return this.resultDeliveries.delete(`${taskId}:${digest}`) ? 1 : 0; }
  async getRootSlot() { return this.slot; }
  async claimRootSlot(root, value) { if (this.slot) return false; this.slot = value; return true; }
  async releaseRootSlot(root, expected) { if (this.slot !== expected) return 0; this.slot = null; return 1; }
  async consumeHourlyBudget() { return true; }
  async ensureConsumerGroup() {}
  async ensureResultConsumerGroup() {}
  async ping() { return "PONG"; }
}
