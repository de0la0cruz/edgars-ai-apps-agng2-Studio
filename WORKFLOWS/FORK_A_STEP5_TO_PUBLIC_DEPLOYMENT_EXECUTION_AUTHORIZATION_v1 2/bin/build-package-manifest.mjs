#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const timestamp = process.argv[process.argv.indexOf("--generated-at-utc") + 1];
const fail = (message) => { process.stderr.write(`MANIFEST_BUILD_FAIL: ${message}\n`); process.exit(1); };
const digest = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const digestFile = (file) => digest(fs.readFileSync(file));
function walk(directory, prefix = "") {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name; if (["PACKAGE_MANIFEST.v1.json", "PACKAGE_MANIFEST.v1.json.sha256"].includes(relative)) continue;
    const absolute = path.join(directory, entry.name); const stat = fs.lstatSync(absolute); if (stat.isSymbolicLink()) fail(`symlink forbidden: ${relative}`);
    if (stat.isDirectory()) files.push(...walk(absolute, relative)); else if (stat.isFile()) files.push(relative); else fail(`special file forbidden: ${relative}`);
  }
  return files;
}
if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp || "")) fail("provide frozen --generated-at-utc YYYY-MM-DDTHH:MM:SSZ");
const paths = walk(root).sort((a, b) => Buffer.from(a).compare(Buffer.from(b))); const payloadFiles = []; const aggregate = []; let bytes = 0;
for (const relative of paths) { const absolute = path.join(root, relative); fs.chmodSync(absolute, 0o644); const stat = fs.statSync(absolute); const sha256 = digestFile(absolute); payloadFiles.push({ path: relative, sha256, bytes: stat.size }); aggregate.push(`${sha256}  ${stat.size}  ${relative}\n`); bytes += stat.size; }
const dependencyPath = "dependencies/FORK_A_STEP3_STEP4_EXECUTABLE_FREEZE_AND_OWNER_ACCEPTANCE_v1.tar.gz"; const dependency = payloadFiles.find((entry) => entry.path === dependencyPath); if (!dependency || dependency.sha256 !== "d6868032def80eea21af87557ee2d91cd2ccb1f6aeeedcf699b620ec7e1129dd") fail("embedded Steps 3-4 dependency missing or changed");
const manifest = {
  schemaVersion: "1.0.0", documentClass: "FORK_A_STEP5_TO_PUBLIC_DEPLOYMENT_EXECUTION_PACKAGE_MANIFEST", packageName: path.basename(root), packageStatus: "DIRECT_OWNER_AUTHORIZED_EXECUTION_ORDER_READY_NO_EFFECTS_YET", generatedAtUtc: timestamp,
  payloadCount: payloadFiles.length, payloadBytes: bytes, payloadAggregateSha256: digest(Buffer.from(aggregate.join(""))), payloadAggregateLineFormat: "<sha256><two-spaces><decimal-bytes><two-spaces><package-relative-path><LF>; bytewise lexical order", payloadFiles,
  manifestExclusionLaw: { payloadExcludesManifest: true, payloadExcludesManifestSidecar: true, manifestDoesNotContainOwnOrArchiveDigest: true },
  embeddedDependencies: { step3Step4ExecutionPackage: { path: dependencyPath, sha256: dependency.sha256, sidecarPath: `${dependencyPath}.sha256`, purpose: "EXACT_PREVIOUS_STEP3_STEP4_EXECUTION_AUTHORIZATION_PACKAGE" } },
  executionEntrypoints: { verify: "node bin/verify-package.mjs", bootstrap: "node bin/bootstrap-deployment-run.mjs --target <absolute-repository>", readOnlyFinalizer: "node bin/finalize-public-read-only-pilot.mjs --target <repo> --evidence <index> --output <directory>", fullFinalizer: "node bin/finalize-public-deployment.mjs --target <repo> --evidence <index> --output <directory>" },
  authorityBoundary: { publicReadOnlyPilotAuthorizedAfterItsExactGates: true, publicValueMutationRequiresProductionCustodyAndValidatorIndependence: true, exactCanaryOnly: true, arbitraryTransfers: false, paidPurchaseWithoutConfirmation: false, managedCapabilityBypass: false }
};
const manifestPath = path.join(root, "PACKAGE_MANIFEST.v1.json"); fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 }); const sha256 = digestFile(manifestPath); fs.writeFileSync(`${manifestPath}.sha256`, `${sha256}  PACKAGE_MANIFEST.v1.json\n`, { mode: 0o644 });
process.stdout.write(`${JSON.stringify({ manifestPath, manifestSha256: sha256, payloadCount: payloadFiles.length, payloadBytes: bytes, payloadAggregateSha256: manifest.payloadAggregateSha256 }, null, 2)}\n`);
