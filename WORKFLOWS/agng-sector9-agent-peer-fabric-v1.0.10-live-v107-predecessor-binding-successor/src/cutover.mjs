import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { ROOTS, PROTOCOL, SHA256_RE } from "./constants.mjs";
import { parseStrictJson, assertExactKeys, assertIsoUtc } from "./security.mjs";
import { validateInstallAuthorization } from "./install.mjs";
import { verifyPackage } from "../scripts/package-lib.mjs";

const execFileAsync = promisify(execFile);

export async function cutoverRuntime(configuration, authority, benchmarkPath, verificationDirectory) {
  const packageVerification = await verifyPackage(configuration.packageRoot);
  validateInstallAuthorization(authority, configuration.host, "CUTOVER", packageVerification.manifestSha256);
  const installBytes = await readFile(resolve(configuration.runtimeRoot, "install-receipt.v1.json"));
  const benchmarkBytes = await readFile(benchmarkPath);
  const benchmark = parseStrictJson(benchmarkBytes.toString("utf8"), "Benchmark receipt");
  if (benchmark.documentClass !== "SECTOR9_BENCHMARK_RECEIPT" || benchmark.thresholdsMet !== true || benchmark.decision !== "CUTOVER_ELIGIBLE" || benchmark.semanticMismatches !== 0 || benchmark.unauthorizedExecutions !== 0 || benchmark.duplicateDeliveries !== 0 || benchmark.sixEdgeSmokeGreen !== true || benchmark.sixEdgeResultReturnGreen !== true || benchmark.restartRecoveryGreen !== true || benchmark.hostMemoryBudgetGreen !== true || benchmark.contextByteReductionPercent < 50) throw new Error("CUTOVER_BENCHMARK_NOT_ELIGIBLE");
  const installDigest = sha256(installBytes);
  const benchmarkDigest = sha256(benchmarkBytes);
  const receipts = {};
  const receiptTimes = [];
  for (const root of ROOTS) {
    const path = resolve(verificationDirectory, `${root}.verification-receipt.json`);
    const receipt = parseStrictJson(await readFile(path, "utf8"), `${root} verification receipt`);
    validateRootReceipt(receipt, root, packageVerification.manifestSha256, installDigest, benchmarkDigest, benchmark.createdAtUtc);
    receipts[root] = sha256(canonicalJson(receipt));
    receiptTimes.push(Date.parse(receipt.createdAtUtc));
  }
  if (Date.parse(authority.issuedAtUtc) < Math.max(...receiptTimes)) throw new Error("CUTOVER_OWNER_DECISION_PREDATES_ROOT_EVIDENCE");
  const pointer = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PREFERRED_TRANSPORT",
    protocol: PROTOCOL,
    cutoverAtUtc: new Date().toISOString(),
    packageManifestSha256: packageVerification.manifestSha256,
    installReceiptSha256: installDigest,
    benchmarkReceiptSha256: benchmarkDigest,
    verificationReceiptDigests: receipts,
    cutoverAuthoritySha256: sha256(canonicalJson(authority)),
    aenLedgerHeadSequence: authority.ledgerHeadSequence,
    aenStatusSha256: authority.aenStatusSha256,
    preferredBuildTransport: "SECTOR9",
    authorityTransport: "AEN_MCP",
    fallbackBuildTransport: "PEACH_MCP",
    externalSurfaceEffectsAuthorized: false,
    terminal: "SECTOR9_PREFERRED_BUILD_TRANSPORT_ACTIVE",
  };
  await atomicWrite(resolve(configuration.runtimeRoot, "preferred-transport.v1.json"), canonicalJson(pointer), 0o600);
  return pointer;
}

export async function rollbackRuntime(configuration, authority, options = {}) {
  const packageVerification = await verifyPackage(configuration.packageRoot);
  validateInstallAuthorization(authority, configuration.host, "ROLLBACK", packageVerification.manifestSha256);
  const uid = options.uid ?? process.getuid?.();
  if (!Number.isInteger(uid)) throw new Error("ROLLBACK_UID_UNAVAILABLE");
  const exec = options.exec ?? execFileAsync;
  const labels = [...ROOTS.map((root) => `local.agng.sector9.${root.toLowerCase()}`), "local.agng.sector9.redis"];
  const outcomes = [];
  for (const label of labels) {
    try {
      await exec("/bin/launchctl", ["bootout", `gui/${uid}/${label}`], { timeout: 15_000, env: { HOME: process.env.HOME, USER: process.env.USER, PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
      outcomes.push({ label, state: "STOPPED" });
    } catch (error) { outcomes.push({ label, state: "NOT_RUNNING_OR_STOP_FAILED", error: String(error.message).slice(0, 200) }); }
  }
  const pointer = {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PREFERRED_TRANSPORT",
    protocol: PROTOCOL,
    rolledBackAtUtc: new Date().toISOString(),
    packageManifestSha256: packageVerification.manifestSha256,
    preferredBuildTransport: "PEACH_MCP",
    authorityTransport: "AEN_MCP",
    archivedSector9Runtime: configuration.runtimeRoot,
    historyPreserved: true,
    externalSurfaceEffectsAuthorized: false,
    terminal: "SECTOR9_ROLLED_BACK_HISTORY_PRESERVED",
    outcomes,
  };
  await atomicWrite(resolve(configuration.runtimeRoot, "preferred-transport.v1.json"), canonicalJson(pointer), 0o600);
  return pointer;
}

function validateRootReceipt(receipt, root, manifest, install, benchmark, benchmarkCreatedAtUtc) {
  assertExactKeys(receipt, ["schemaVersion", "documentClass", "rootId", "createdAtUtc", "packageManifestSha256", "installReceiptSha256", "benchmarkReceiptSha256", "sixEdgeSmokeGreen", "sixEdgeResultReturnGreen", "providerPermitAccountingGreen", "hostMemoryBudgetGreen", "recoveryGreen", "mismatchCount", "aenReceiptRef", "terminal"], [], "Root verification receipt");
  assertIsoUtc(receipt.createdAtUtc, "root receipt createdAtUtc");
  if (Date.parse(receipt.createdAtUtc) < Date.parse(benchmarkCreatedAtUtc) || receipt.schemaVersion !== "1.0" || receipt.documentClass !== "SECTOR9_ROOT_VERIFICATION_RECEIPT" || receipt.rootId !== root || receipt.packageManifestSha256 !== manifest || receipt.installReceiptSha256 !== install || receipt.benchmarkReceiptSha256 !== benchmark || receipt.sixEdgeSmokeGreen !== true || receipt.sixEdgeResultReturnGreen !== true || receipt.providerPermitAccountingGreen !== true || receipt.hostMemoryBudgetGreen !== true || receipt.recoveryGreen !== true || receipt.mismatchCount !== 0 || receipt.terminal !== "SECTOR9_ROOT_VERIFICATION_CLOSED" || typeof receipt.aenReceiptRef !== "string" || !receipt.aenReceiptRef) throw new Error(`ROOT_VERIFICATION_RECEIPT_INVALID:${root}`);
}
