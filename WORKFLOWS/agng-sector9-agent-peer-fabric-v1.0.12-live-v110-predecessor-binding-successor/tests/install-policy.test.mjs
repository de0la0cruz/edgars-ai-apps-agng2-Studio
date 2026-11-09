import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { bootstrapLaunchAgentLabelsWithRollback, buildLaunchAgentPlists, validateInstallAuthorization, validateInstallReceipt, verifyInstalledPeerRegistryBinding } from "../src/install.mjs";
import { assertDarwinUnixSocketPath, DARWIN_UNIX_SOCKET_MAX_PATH_BYTES } from "../src/config.mjs";
import { versionAtLeast } from "../src/doctor.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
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

test("activation collision boots out exactly the earlier labels in reverse order", async () => {
  const labels = ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"];
  const calls = [];
  const exec = async (_file, args) => {
    calls.push(args);
    if (args[0] === "bootstrap" && args[2].endsWith("local.agng.sector9.g0.plist")) throw new Error("INJECTED_LABEL_COLLISION");
  };
  await assert.rejects(
    bootstrapLaunchAgentLabelsWithRollback({ labels, uid: 501, exec, launchAgentsAbsPath: "/tmp/sector9-plists" }),
    (error) => {
      assert.equal(error.message, "ACTIVATION_PARTIAL_BOOTSTRAP_ROLLED_BACK");
      assert.deepEqual(error.labelsStarted, labels.slice(0, 3));
      assert.deepEqual(error.cleanupFailures, []);
      return true;
    },
  );
  assert.deepEqual(calls, [
    ["bootstrap", "gui/501", "/tmp/sector9-plists/local.agng.sector9.redis.plist"],
    ["bootstrap", "gui/501", "/tmp/sector9-plists/local.agng.sector9.c0.plist"],
    ["bootstrap", "gui/501", "/tmp/sector9-plists/local.agng.sector9.a0.plist"],
    ["bootstrap", "gui/501", "/tmp/sector9-plists/local.agng.sector9.g0.plist"],
    ["bootout", "gui/501/local.agng.sector9.a0"],
    ["bootout", "gui/501/local.agng.sector9.c0"],
    ["bootout", "gui/501/local.agng.sector9.redis"],
  ]);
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
    peerRegistrySha256: "8".repeat(64),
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
  assert.throws(() => validateInstallReceipt({ ...receipt, peerRegistrySha256: "not-a-digest" }, f.configuration, manifest), /PEER_REGISTRY_DIGEST/);
});

test("installed peer registry is canonical, regular, single-link, and receipt-bound", async () => {
  const f = await fixture();
  const cardDigests = {};
  const peers = {};
  for (const root of ["C0", "A0", "G0"]) {
    const cardBytes = canonicalJson({ root, fixture: true });
    const publicKeyPem = `fixture-public-key-${root}\n`;
    await mkdir(resolve(f.configuration.runtimeRoot, "cards"), { recursive: true });
    await mkdir(resolve(f.configuration.runtimeRoot, "keys"), { recursive: true });
    await writeFile(resolve(f.configuration.runtimeRoot, "cards", `${root}.agent-card.json`), cardBytes, { mode: 0o644 });
    await writeFile(resolve(f.configuration.runtimeRoot, "keys", `${root}.public.pem`), publicKeyPem, { mode: 0o644 });
    cardDigests[root] = sha256(cardBytes);
    peers[root] = {
      keyId: `sector9-${root}-${sha256(publicKeyPem).slice(0, 16)}`,
      publicKeySha256: sha256(publicKeyPem),
      publicKeyPem,
      cardSha256: cardDigests[root],
      url: `http://127.0.0.1:${f.configuration.host.agentastic.roots[root].peerPort}/a2a`,
    };
  }
  const registryBytes = canonicalJson({
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PEER_TRUST_REGISTRY",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    createdAtUtc: new Date().toISOString(),
    authorityGranted: false,
    peers,
  });
  await mkdir(resolve(f.configuration.runtimeRoot, "registry"), { recursive: true });
  await writeFile(resolve(f.configuration.runtimeRoot, "registry", "peers.v1.json"), registryBytes, { mode: 0o644 });
  const receipt = { peerRegistrySha256: sha256(registryBytes), cardDigests };
  assert.equal((await verifyInstalledPeerRegistryBinding(f.configuration, receipt)).peerRegistrySha256, receipt.peerRegistrySha256);
  await assert.rejects(
    verifyInstalledPeerRegistryBinding(f.configuration, { ...receipt, peerRegistrySha256: "0".repeat(64) }),
    /PEER_REGISTRY_DIGEST_MISMATCH/,
  );
});
