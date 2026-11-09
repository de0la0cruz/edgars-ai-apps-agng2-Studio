import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseStrictJson } from "./security.mjs";
import { loadConfiguration } from "./config.mjs";
import { RedisClient } from "./redis.mjs";
import { CapsuleStore } from "./cas.mjs";
import { DurableSpool, TaskStore } from "./spool.mjs";
import { AgentasticAdapter } from "./agentastic.mjs";
import { A2APeer } from "./a2a.mjs";
import { PeerWorker, loadRegistry } from "./worker.mjs";
import { ResultWorker } from "./result-worker.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";
import { Sector9Telemetry } from "./telemetry.mjs";
import { verifyAgentCard } from "./cards.mjs";

export async function runPeerService({ root, configPath, policyPath, runtimeRoot }) {
  const configuration = await loadConfiguration(configPath, policyPath);
  if (runtimeRoot && runtimeRoot !== configuration.runtimeRoot) throw new Error("RUNTIME_ROOT_MISMATCH");
  await verifyPackage(configuration.packageRoot);
  const receipt = parseStrictJson(await readFile(resolve(configuration.runtimeRoot, "install-receipt.v1.json"), "utf8"), "Install receipt");
  const manifest = await readFile(resolve(configuration.packageRoot, "MANIFEST.sha256"));
  const { sha256 } = await import("./canonical.mjs");
  if (receipt.packageManifestSha256 !== sha256(manifest)) throw new Error("SERVICE_MANIFEST_RECEIPT_MISMATCH");
  const registry = await loadRegistry(resolve(configuration.runtimeRoot, "registry", "peers.v1.json"));
  const card = parseStrictJson(await readFile(resolve(configuration.runtimeRoot, "cards", `${root}.agent-card.json`), "utf8"), "Agent card");
  verifyAgentCard(card, registry.peers[root].publicKeyPem, registry.peers[root].keyId);
  const redis = new RedisClient(configuration.redisSocket, { streamMaxLen: configuration.policy.redis.streamMaxLenApprox });
  if (await redis.ping() !== "PONG") throw new Error("REDIS_PING_FAILED");
  const spool = new DurableSpool(configuration.runtimeRoot);
  const tasks = new TaskStore(configuration.runtimeRoot, root);
  const telemetry = new Sector9Telemetry(configuration.runtimeRoot, root, { otlpEndpoint: configuration.host.telemetry.otlpHttpEndpoint, otlpEnabled: process.env.SECTOR9_OTLP_ENABLE === "1" });
  const peer = new A2APeer({ root, card, policy: configuration.policy, registry, spool, taskStore: tasks, redis, telemetry });
  const worker = new PeerWorker({ root, policy: configuration.policy, hostConfig: configuration.host, registry, spool, taskStore: tasks, redis, agentastic: new AgentasticAdapter(configuration.host), runtimeRoot: configuration.runtimeRoot, telemetry });
  const resultWorker = new ResultWorker({ root, policy: configuration.policy, hostConfig: configuration.host, registry, spool, redis, agentastic: new AgentasticAdapter(configuration.host), runtimeRoot: configuration.runtimeRoot, telemetry });
  const abort = new AbortController();
  const stop = () => abort.abort();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  const port = configuration.host.agentastic.roots[root].peerPort;
  await peer.listen(port);
  process.stdout.write(`${JSON.stringify({ terminal: "SECTOR9_PEER_LISTENING", root, port })}\n`);
  try { await Promise.all([worker.run(abort.signal), resultWorker.run(abort.signal)]); }
  finally { await peer.close(); }
}

export async function loadRuntime(configuration) {
  const registry = await loadRegistry(resolve(configuration.runtimeRoot, "registry", "peers.v1.json"));
  const redis = new RedisClient(configuration.redisSocket, { streamMaxLen: configuration.policy.redis.streamMaxLenApprox });
  return { registry, redis, spool: new DurableSpool(configuration.runtimeRoot), capsules: new CapsuleStore(configuration.runtimeRoot) };
}
