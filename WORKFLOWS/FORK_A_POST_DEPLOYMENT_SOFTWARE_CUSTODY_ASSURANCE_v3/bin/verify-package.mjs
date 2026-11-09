#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fail, parseJsonFile, sha256, shaFile } from "./common.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "PACKAGE_MANIFEST.v3.json");
const safe = (relative) => typeof relative === "string" && relative.length > 0 && !path.isAbsolute(relative) && !relative.split("/").includes("..") && !relative.includes("\\");
function walk(directory, prefix = "") {
  const output = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name; const absolute = path.join(directory, entry.name); const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail(`symlink forbidden: ${relative}`, "PACKAGE_VERIFY_FAIL");
    if (stat.isDirectory()) output.push(...walk(absolute, relative)); else if (stat.isFile()) output.push(relative); else fail(`special file forbidden: ${relative}`, "PACKAGE_VERIFY_FAIL");
  }
  return output;
}

if (!fs.statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) fail("PACKAGE_MANIFEST.v3.json missing", "PACKAGE_VERIFY_FAIL");
const manifest = parseJsonFile(manifestPath);
if (manifest.documentClass !== "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_ASSURANCE_PACKAGE_MANIFEST" || manifest.packageStatus !== "DIRECT_OWNER_AUTHORIZED_DORMANT_UNTIL_EXACT_DEPLOYMENT_GREEN") fail("manifest class/status mismatch", "PACKAGE_VERIFY_FAIL");
const payloadPaths = manifest.payloadFiles?.map((entry) => entry.path) || [];
if (!payloadPaths.length || new Set(payloadPaths).size !== payloadPaths.length || payloadPaths.join("\n") !== [...payloadPaths].sort((a, b) => Buffer.from(a).compare(Buffer.from(b))).join("\n")) fail("payload path list invalid", "PACKAGE_VERIFY_FAIL");
let totalBytes = 0; let strictJsonCount = 1; const aggregateLines = [];
for (const entry of manifest.payloadFiles) {
  if (!safe(entry.path) || !/^[0-9a-f]{64}$/.test(entry.sha256 || "") || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1) fail(`invalid manifest entry ${entry.path}`, "PACKAGE_VERIFY_FAIL");
  const file = path.join(root, entry.path); const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size !== entry.bytes || shaFile(file) !== entry.sha256 || (stat.mode & 0o777) !== 0o644) fail(`payload mismatch ${entry.path}`, "PACKAGE_VERIFY_FAIL");
  if (entry.path.endsWith(".json")) { parseJsonFile(file); strictJsonCount += 1; }
  totalBytes += stat.size; aggregateLines.push(`${entry.sha256}  ${entry.bytes}  ${entry.path}\n`);
}
if (manifest.payloadCount !== payloadPaths.length || manifest.payloadBytes !== totalBytes || manifest.payloadAggregateSha256 !== sha256(Buffer.from(aggregateLines.join("")))) fail("payload aggregate mismatch", "PACKAGE_VERIFY_FAIL");
const actual = walk(root).filter((entry) => !["PACKAGE_MANIFEST.v3.json", "PACKAGE_MANIFEST.v3.json.sha256"].includes(entry));
if (actual.join("\n") !== payloadPaths.join("\n")) fail("actual package inventory differs from manifest", "PACKAGE_VERIFY_FAIL");
const manifestDigest = shaFile(manifestPath); const sidecar = path.join(root, "PACKAGE_MANIFEST.v3.json.sha256");
if (fs.readFileSync(sidecar, "utf8") !== `${manifestDigest}  PACKAGE_MANIFEST.v3.json\n`) fail("manifest sidecar mismatch", "PACKAGE_VERIFY_FAIL");
if (manifest.pinnedPredecessor?.v2ArchiveSha256 !== "6b532b61e60e9eb79b79412f24666e215480ffc22d5d87e0525ee554e9d83ade" || manifest.pinnedPredecessor?.v2ManifestSha256 !== "e6239562fc576701db023c729332f0eca8472e47109c0c7982ad979c2c356709" || manifest.pinnedPredecessor?.externalBytesRequiredForPackageVerification !== false) fail("predecessor pin/boundary mismatch", "PACKAGE_VERIFY_FAIL");
const machine = parseJsonFile(path.join(root, "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_MACHINE_ORDER.v3.json"));
if (machine.modeLaw?.selectedImmediateMode !== "ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM" || machine.modeLaw?.onChainMultisig !== false || machine.modeLaw?.chainSignatureThreshold !== 1 || machine.modeLaw?.optionalTrueMultisigSelected !== false || machine.modeLaw?.postLiveBalanceMigrationAdditionallyRequired !== true || machine.greenReceiptMinimums?.hardwareDependencyCount !== 0 || machine.greenReceiptMinimums?.secretExportCount !== 0) fail("machine-order custody law mismatch", "PACKAGE_VERIFY_FAIL");
for (const [script, expected] of [["finalize-post-deployment-custody.mjs", "POST_DEPLOYMENT_CUSTODY_FINALIZER_SELF_TEST_PASS"], ["validate-true-multisig-plan.mjs", "TRUE_MULTISIG_PLAN_VALIDATOR_SELF_TEST_PASS"]]) {
  const result = spawnSync(process.execPath, [path.join(root, "bin", script), "--self-test"], { encoding: "utf8" });
  if (result.status !== 0 || result.stdout.trim() !== expected) fail(`${script} self-test failed: ${result.stderr || result.stdout}`, "PACKAGE_VERIFY_FAIL");
}
const endToEnd = spawnSync(process.execPath, [path.join(root, "bin", "self-test.mjs")], { encoding: "utf8" });
if (endToEnd.status !== 0 || endToEnd.stdout.trim() !== "POST_DEPLOYMENT_CUSTODY_END_TO_END_SELF_TEST_PASS") fail(`end-to-end self-test failed: ${endToEnd.stderr || endToEnd.stdout}`, "PACKAGE_VERIFY_FAIL");
process.stdout.write(`${JSON.stringify({ schemaVersion: "3.0.0", documentClass: "FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_PACKAGE_VERIFICATION_RECEIPT", status: "PACKAGE_VERIFY_GREEN", manifestSha256: manifestDigest, payloadAggregateSha256: manifest.payloadAggregateSha256, payloadCount: manifest.payloadCount, payloadBytes: manifest.payloadBytes, strictJsonCount, duplicateKeyCount: 0, symlinkOrSpecialFileCount: 0, finalizerSelfTests: "PASS", externalPredecessorRequiredForPackageVerification: false, selectedImmediateMode: "ADDRESS_PRESERVING_ENCRYPTED_KEYRINGS_WITH_POLICY_QUORUM", onChainMultisig: false, optionalTrueMultisigSelected: false, softwareOnly: true, hardwareDependencyCount: 0, liveEffectCount: 0 }, null, 2)}\n`);
