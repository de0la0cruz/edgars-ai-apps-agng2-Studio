#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packageName = path.basename(root);
const generatedIndex = process.argv.indexOf("--generated-at-utc");
const generatedAtUtc = generatedIndex >= 0 ? process.argv[generatedIndex + 1] : undefined;

function fail(message) {
  process.stderr.write(`MANIFEST_BUILD_FAIL: ${message}\n`);
  process.exit(1);
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function sha256File(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function walk(directory, prefix = "") {
  const files = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)));
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (["PACKAGE_MANIFEST.v1.json", "PACKAGE_MANIFEST.v1.json.sha256"].includes(relative)) continue;
    const absolute = path.join(directory, entry.name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail(`symbolic link forbidden: ${relative}`);
    if (stat.isDirectory()) files.push(...walk(absolute, relative));
    else if (stat.isFile()) files.push(relative);
    else fail(`special file forbidden: ${relative}`);
  }
  return files;
}

if (!generatedAtUtc || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(generatedAtUtc)) fail("provide one frozen --generated-at-utc YYYY-MM-DDTHH:MM:SSZ");
const payloadPaths = walk(root).sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
const payloadFiles = [];
const aggregateLines = [];
let payloadBytes = 0;
for (const relative of payloadPaths) {
  const absolute = path.join(root, relative);
  fs.chmodSync(absolute, 0o644);
  const stat = fs.statSync(absolute);
  const digest = sha256File(absolute);
  payloadFiles.push({ path: relative, sha256: digest, bytes: stat.size });
  aggregateLines.push(`${digest}  ${stat.size}  ${relative}\n`);
  payloadBytes += stat.size;
}
const manifest = {
  schemaVersion: "1.0.0",
  documentClass: "FORK_A_STEP3_STEP4_EXECUTION_PACKAGE_MANIFEST",
  packageName,
  packageStatus: "OWNER_AUTHORIZED_EXECUTION_ORDER_READY_NO_LIVE_EFFECT",
  generatedAtUtc,
  payloadCount: payloadFiles.length,
  payloadBytes,
  payloadAggregateSha256: sha256(Buffer.from(aggregateLines.join(""))),
  payloadAggregateLineFormat: "<sha256><two-spaces><decimal-byte-count><two-spaces><package-relative-path><LF>; bytewise lexical path order",
  payloadFiles,
  manifestExclusionLaw: {
    payloadExcludesManifest: true,
    payloadExcludesManifestSidecar: true,
    manifestDoesNotContainOwnDigestOrArchiveDigest: true
  },
  embeddedDependencies: {
    step1AuthorizationV2: {
      path: "dependencies/FORK_A_STEP1_DIRECT_EXECUTION_AUTHORIZATION_v2.tar.gz",
      sha256: "b913a6bd9ffaa84cff9517733f72edb7dae041d433a360ea0a3cd47d389b71f8",
      sidecarPath: "dependencies/FORK_A_STEP1_DIRECT_EXECUTION_AUTHORIZATION_v2.tar.gz.sha256",
      purpose: "OWNER_AUTHORIZATION_AND_MACHINE_ORDER_FOR_REAL_STEP1_PUBLIC_BINDINGS"
    }
  },
  executionEntrypoints: {
    verify: "node bin/verify-package.mjs",
    bootstrap: "node bin/bootstrap-local-run.mjs --target /absolute/path/to/real/agng/repository",
    finalizer: "node bin/finalize-step3-step4.mjs --target <repo> --evidence <green-index> --output <output>"
  },
  archiveContract: {
    externalArchivePath: `../${packageName}.tar.gz`,
    externalArchiveSidecarPath: `../${packageName}.tar.gz.sha256`,
    recipePath: "verification/DETERMINISTIC_PACKAGING_RECIPE.v1.md",
    archiveDigestIntentionallyExternalToAvoidCycle: true
  },
  effectBoundary: {
    step3SourceBuildTestLoopbackEffectsAuthorized: true,
    step4DetachedAcceptanceAuthorizedOnlyAfterGreenFinalizer: true,
    step5LiveEffectAuthorized: false,
    install: false,
    start: false,
    sign: false,
    broadcast: false,
    cutover: false,
    publicRpc: false,
    funding: false
  }
};
const manifestPath = path.join(root, "PACKAGE_MANIFEST.v1.json");
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
const manifestSha = sha256File(manifestPath);
fs.writeFileSync(`${manifestPath}.sha256`, `${manifestSha}  PACKAGE_MANIFEST.v1.json\n`, { mode: 0o644 });
process.stdout.write(`${JSON.stringify({ manifestPath, manifestSha256: manifestSha, payloadCount: payloadFiles.length, payloadBytes, payloadAggregateSha256: manifest.payloadAggregateSha256 }, null, 2)}\n`);
