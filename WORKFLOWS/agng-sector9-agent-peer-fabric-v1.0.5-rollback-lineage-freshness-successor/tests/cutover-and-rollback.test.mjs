import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "../src/canonical.mjs";
import { cutoverRuntime, rollbackRuntime } from "../src/cutover.mjs";
import { fixture } from "./helpers.mjs";

function authority(f, operation, manifest, issuedAtUtc) {
  return {
    schemaVersion: "1.0", documentClass: "SECTOR9_INSTALL_AUTHORIZATION_READBACK", protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    issuedAtUtc, expiresAtUtc: new Date(Date.parse(issuedAtUtc) + 60_000).toISOString(), rootId: "G0",
    endpointSubject: f.configuration.host.agentastic.roots.G0.endpointSubject, workflowId: "wf", taskId: `sector9-g0-${operation.toLowerCase()}`,
    epochId: "epoch_fixture", fence: 1, ledgerHeadSequence: 42, aenStatusSha256: "a".repeat(64), acceptedCustodySha256: "b".repeat(64),
    packageManifestSha256: manifest, operations: [operation], externalSurfaceEffectsAuthorized: false, source: "AEN_MCP_READBACK_REQUIRES_ROOT_RECHECK",
  };
}

test("cutover requires eligible benchmark, three post-benchmark root receipts, and a later one-shot Owner decision", async () => {
  const f = await fixture();
  const manifest = sha256(await readFile(resolve(f.configuration.packageRoot, "MANIFEST.sha256")));
  const install = { documentClass: "SECTOR9_INSTALL_RECEIPT", state: "SECTOR9_RUNTIME_INSTALLED_NOT_CUTOVER" };
  const installBytes = canonicalJson(install);
  await atomicWrite(resolve(f.directory, "install-receipt.v1.json"), installBytes, 0o600);
  const benchmarkCreatedAtUtc = new Date(Date.now() - 3_000).toISOString();
  const benchmark = { documentClass: "SECTOR9_BENCHMARK_RECEIPT", createdAtUtc: benchmarkCreatedAtUtc, thresholdsMet: true, decision: "CUTOVER_ELIGIBLE", semanticMismatches: 0, unauthorizedExecutions: 0, duplicateDeliveries: 0, sixEdgeSmokeGreen: true, sixEdgeResultReturnGreen: true, restartRecoveryGreen: true, hostMemoryBudgetGreen: true, contextByteReductionPercent: 60 };
  const benchmarkPath = resolve(f.directory, "benchmark.json");
  const benchmarkBytes = canonicalJson(benchmark);
  await atomicWrite(benchmarkPath, benchmarkBytes, 0o600);
  const receiptDirectory = resolve(f.directory, "verification");
  await mkdir(receiptDirectory, { recursive: true });
  const receiptTime = new Date(Date.now() - 2_000).toISOString();
  for (const root of ["C0", "A0", "G0"]) await atomicWrite(resolve(receiptDirectory, `${root}.verification-receipt.json`), canonicalJson({
    schemaVersion: "1.0", documentClass: "SECTOR9_ROOT_VERIFICATION_RECEIPT", rootId: root, createdAtUtc: receiptTime,
    packageManifestSha256: manifest, installReceiptSha256: sha256(installBytes), benchmarkReceiptSha256: sha256(benchmarkBytes),
    sixEdgeSmokeGreen: true, sixEdgeResultReturnGreen: true, providerPermitAccountingGreen: true, hostMemoryBudgetGreen: true, recoveryGreen: true, mismatchCount: 0, aenReceiptRef: `receipt_${root}`, terminal: "SECTOR9_ROOT_VERIFICATION_CLOSED",
  }), 0o600);
  const cutoverAuthority = authority(f, "CUTOVER", manifest, new Date(Date.now() - 1_000).toISOString());
  const pointer = await cutoverRuntime(f.configuration, cutoverAuthority, benchmarkPath, receiptDirectory);
  assert.equal(pointer.preferredBuildTransport, "SECTOR9");
  assert.equal(pointer.authorityTransport, "AEN_MCP");
  assert.equal(pointer.fallbackBuildTransport, "PEACH_MCP");
  assert.equal(pointer.externalSurfaceEffectsAuthorized, false);
  assert.equal(pointer.aenLedgerHeadSequence, 42);
  await assert.rejects(cutoverRuntime(f.configuration, authority(f, "CUTOVER", manifest, new Date(Date.now() - 10_000).toISOString()), benchmarkPath, receiptDirectory), /PREDATES_ROOT_EVIDENCE/);
});

test("rollback stops local services and restores PEACH without deleting Sector 9 history", async () => {
  const f = await fixture();
  const manifest = sha256(await readFile(resolve(f.configuration.packageRoot, "MANIFEST.sha256")));
  const calls = [];
  const pointer = await rollbackRuntime(f.configuration, authority(f, "ROLLBACK", manifest, new Date(Date.now() - 1_000).toISOString()), { uid: 501, exec: async (binary, args) => { calls.push({ binary, args }); return { stdout: "", stderr: "" }; } });
  assert.equal(calls.length, 4);
  assert.equal(pointer.preferredBuildTransport, "PEACH_MCP");
  assert.equal(pointer.historyPreserved, true);
  assert.equal(pointer.externalSurfaceEffectsAuthorized, false);
});
