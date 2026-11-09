import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { sha256 } from "../src/canonical.mjs";
import { buildPreLeaseHealthReceipt, validateAuthenticatedAenStatusEvidence, validatePreLeaseHealthReceipt, verifyPredecessorRollbackLineage } from "../src/pre-lease-health.mjs";
import { installRuntimeLease } from "../src/runtime-lease.mjs";
import { fixture, validLease, validLeaseInstallOptions } from "./helpers.mjs";

function aenEvidence(hostConfig, nowMs = Date.now()) {
  const epochId = "epoch_fixture";
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_AUTHENTICATED_AEN_STATUS_READBACK",
    observedAtUtc: new Date(nowMs - 1_000).toISOString(),
    source: "AEN_MCP_AUTHENTICATED_READBACK",
    aenStatus: {
      protocol_version: "AEN-TRIAD/1.0.0",
      epoch: { epoch_id: epochId, fence: 1, status: "CURRENT" },
      ledger: { valid: true },
      triad: {
        state: "GREEN",
        roots: ["C0", "A0", "G0"].map((rootId) => ({
          root_id: rootId,
          status: "ATTESTED",
          current_at_audit_time: true,
          epoch_id: epochId,
          endpoint_subject: hostConfig.agentastic.roots[rootId].endpointSubject,
        })),
      },
    },
  };
}

function predecessorLineagePath(configuration) {
  return resolve(configuration.runtimeRoot, "authority/history", `predecessor-v${configuration.host.successor.predecessorPackageVersion}`, "successor-lineage.v1.json");
}

test("pre-lease health binds fresh AEN, one exact Agentastic instance, runtime health, and quorum requirements", async () => {
  const f = await fixture();
  const nowMs = Date.now();
  const packageManifestSha256 = "c".repeat(64);
  const evidence = aenEvidence(f.configuration.host, nowMs);
  const validated = validateAuthenticatedAenStatusEvidence(evidence, f.configuration.host, nowMs);
  const receipt = await buildPreLeaseHealthReceipt(f.configuration, evidence, {
    nowMs,
    packageVerification: { manifestSha256: packageManifestSha256 },
    agentastic: { async resolveBindings() { return { instanceId: 38185, bindings: Object.fromEntries(["C0", "A0", "G0"].map((root) => [root, { terminalId: f.configuration.host.agentastic.roots[root].terminalId }])) }; } },
    runtimeHealth: {
      packageManifestSha256,
      redisPong: "PONG",
      peers: { C0: true, A0: true, G0: true },
      runningLaunchAgents: ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"],
      runtimeLeaseFilesPresent: false,
      preferredBuildTransport: "PEACH_MCP",
      predecessorRollbackLineageIntact: true,
    },
  });
  const lease = validLease({ root: "C0", hostConfig: f.configuration.host, nowMs });
  lease.aenStatusSha256 = validated.aenStatusSha256;
  validatePreLeaseHealthReceipt(receipt, lease, f.configuration.host, packageManifestSha256, nowMs);
});

test("pre-lease health fails closed on stale status, terminal mismatch, and absent receipt", async () => {
  const f = await fixture();
  const nowMs = Date.now();
  const stale = aenEvidence(f.configuration.host, nowMs - 600_000);
  assert.throws(() => validateAuthenticatedAenStatusEvidence(stale, f.configuration.host, nowMs), /PRE_LEASE_AEN_STATUS_STALE/);
  const evidence = aenEvidence(f.configuration.host, nowMs);
  await assert.rejects(buildPreLeaseHealthReceipt(f.configuration, evidence, {
    nowMs,
    packageVerification: { manifestSha256: "c".repeat(64) },
    agentastic: { async resolveBindings() { return { instanceId: 1, bindings: { C0: { terminalId: "00000000-0000-0000-0000-000000000000" } } }; } },
    runtimeHealth: {},
  }), /PRE_LEASE_AGENTASTIC_AEN_BINDING_MISMATCH/);
  const lease = validLease({ root: "C0", hostConfig: f.configuration.host, nowMs });
  await assert.rejects(installRuntimeLease(f.directory, lease, "C0", f.configuration.host, f.configuration.policy), /PRE_LEASE_HEALTH_REQUIRED/);
  const options = validLeaseInstallOptions({ hostConfig: f.configuration.host, lease, nowMs });
  options.preLeaseHealth.rootBindings.A0.terminalId = "00000000-0000-0000-0000-000000000000";
  await assert.rejects(installRuntimeLease(f.directory, lease, "C0", f.configuration.host, f.configuration.policy, options), /PRE_LEASE_HEALTH_ROOT_BINDING_INVALID:A0/);
});

test("pre-lease health rejects a missing predecessor rollback-lineage file", async () => {
  const f = await fixture();
  await assert.rejects(
    verifyPredecessorRollbackLineage(f.configuration, { successorLineageSha256: "a".repeat(64) }),
    /PRE_LEASE_ROLLBACK_LINEAGE_MISSING/,
  );
});

test("pre-lease health rejects predecessor rollback-lineage digest mismatch", async () => {
  const f = await fixture();
  const path = predecessorLineagePath(f.configuration);
  await mkdir(resolve(path, ".."), { recursive: true });
  await writeFile(path, '{"schemaVersion":"1.0"}', { mode: 0o600 });
  await assert.rejects(
    verifyPredecessorRollbackLineage(f.configuration, { successorLineageSha256: "a".repeat(64) }),
    /PRE_LEASE_ROLLBACK_LINEAGE_DIGEST_MISMATCH/,
  );
});

test("pre-lease health accepts exact regular single-link predecessor rollback-lineage bytes", async () => {
  const f = await fixture();
  const path = predecessorLineagePath(f.configuration);
  const bytes = Buffer.from('{"schemaVersion":"1.0"}');
  await mkdir(resolve(path, ".."), { recursive: true });
  await writeFile(path, bytes, { mode: 0o600 });
  assert.equal(await verifyPredecessorRollbackLineage(f.configuration, { successorLineageSha256: sha256(bytes) }), true);
});
