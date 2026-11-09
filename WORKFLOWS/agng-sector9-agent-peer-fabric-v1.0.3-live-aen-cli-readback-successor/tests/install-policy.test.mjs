import test from "node:test";
import assert from "node:assert/strict";
import { buildLaunchAgentPlists, validateInstallAuthorization, validateInstallReceipt } from "../src/install.mjs";
import { assertDarwinUnixSocketPath, DARWIN_UNIX_SOCKET_MAX_PATH_BYTES } from "../src/config.mjs";
import { versionAtLeast } from "../src/doctor.mjs";
import { sha256 } from "../src/canonical.mjs";
import { fixture } from "./helpers.mjs";

test("install authorization binds G0 endpoint, manifest, operation, and no external effect", async () => {
  const f = await fixture();
  const manifest = "a".repeat(64);
  const value = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_INSTALL_AUTHORIZATION_READBACK",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    issuedAtUtc: new Date(Date.now() - 1_000).toISOString(),
    expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
    rootId: "G0",
    endpointSubject: f.configuration.host.agentastic.roots.G0.endpointSubject,
    workflowId: "wf",
    taskId: "sector9-g0-materialize",
    epochId: "epoch_fixture",
    fence: 1,
    ledgerHeadSequence: 10,
    aenStatusSha256: "b".repeat(64),
    acceptedCustodySha256: "c".repeat(64),
    packageManifestSha256: manifest,
    operations: ["INSTALL"],
    externalSurfaceEffectsAuthorized: false,
    source: "AEN_MCP_READBACK_REQUIRES_ROOT_RECHECK"
  };
  assert.equal(validateInstallAuthorization(value, f.configuration.host, "INSTALL", manifest).rootId, "G0");
  assert.throws(() => validateInstallAuthorization({ ...value, externalSurfaceEffectsAuthorized: true }, f.configuration.host, "INSTALL", manifest), /FLAGS/);
  assert.throws(() => validateInstallAuthorization(value, f.configuration.host, "ACTIVATE", manifest), /NOT_AUTHORIZED/);
});

test("LaunchAgent plans use fixed argument arrays without shell or secrets", async () => {
  const f = await fixture();
  const plists = buildLaunchAgentPlists({ configuration: f.configuration, sealedPackagePath: "/sealed/package", redisServerPath: "/opt/homebrew/bin/redis-server", nodePath: "/opt/homebrew/bin/node" });
  assert.deepEqual(Object.keys(plists).sort(), ["local.agng.sector9.a0", "local.agng.sector9.c0", "local.agng.sector9.g0", "local.agng.sector9.redis"]);
  for (const xml of Object.values(plists)) {
    assert.doesNotMatch(xml, /<key>Shell<\/key>|API_KEY|TOKEN|service_role/);
    assert.match(xml, /<key>ProgramArguments<\/key>/);
  }
});

test("host doctor enforces the full minimum Node version", () => {
  assert.equal(versionAtLeast("22.13.0", "22.13.0"), true);
  assert.equal(versionAtLeast("22.12.9", "22.13.0"), false);
  assert.equal(versionAtLeast("23.0.0", "22.13.0"), true);
  assert.equal(versionAtLeast("not-a-version", "22.13.0"), false);
});

test("Darwin Redis socket guard admits the short successor and rejects the v1.0.1 path", () => {
  const shortPath = "/Users/edgardelacruz/.agng/s9/redis/sector9.sock";
  const predecessorPath = "/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2/.agng/state/sector9/redis/sector9.sock";
  assert.equal(assertDarwinUnixSocketPath(shortPath), Buffer.byteLength(shortPath));
  assert.ok(Buffer.byteLength(shortPath) <= DARWIN_UNIX_SOCKET_MAX_PATH_BYTES);
  assert.throws(() => assertDarwinUnixSocketPath(predecessorPath), /REDIS_UNIX_SOCKET_PATH_TOO_LONG/);
});

test("install receipt binds staged publication, exact roots, binaries, and host paths", async () => {
  const f = await fixture();
  const manifest = "a".repeat(64);
  const labels = ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"];
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_INSTALL_RECEIPT",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    installedAtUtc: new Date().toISOString(),
    installedByRoot: "G0",
    packageManifestSha256: manifest,
    sealedPackagePath: `${f.configuration.runtimeRoot}/sealed/${manifest}`,
    runtimeRoot: f.configuration.runtimeRoot,
    redisSocket: f.configuration.redisSocket,
    peerPorts: { C0: 8790, A0: 8791, G0: 8792 },
    agentasticTerminalDigests: Object.fromEntries(["C0", "A0", "G0"].map((root) => [root, sha256(f.configuration.host.agentastic.roots[root].terminalId)])),
    cardDigests: { C0: "b".repeat(64), A0: "c".repeat(64), G0: "d".repeat(64) },
    launchAgentDigests: Object.fromEntries(labels.map((label, index) => [label, String(index + 1).repeat(64)])),
    successorLineageSha256: "9".repeat(64),
    runtimeBinaries: {
      node: { candidatePath: process.execPath, path: process.execPath, sha256: "e".repeat(64) },
      redisServer: { candidatePath: f.configuration.host.redis.serverCandidates[0], path: "/opt/homebrew/Cellar/redis/example/bin/redis-server", sha256: "f".repeat(64) }
    },
    installationStrategy: "STAGED_ATOMIC_RUNTIME_PUBLISH_WITH_GUARDED_PREDECESSOR_REPLACEMENT",
    state: "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER",
    externalSurfaceEffectsAuthorized: false
  };
  assert.equal(validateInstallReceipt(receipt, f.configuration, manifest).installationStrategy, "STAGED_ATOMIC_RUNTIME_PUBLISH_WITH_GUARDED_PREDECESSOR_REPLACEMENT");
  assert.throws(() => validateInstallReceipt({ ...receipt, peerPorts: { ...receipt.peerPorts, A1: 8793 } }, f.configuration, manifest), /PEER_PORTS/);
});
