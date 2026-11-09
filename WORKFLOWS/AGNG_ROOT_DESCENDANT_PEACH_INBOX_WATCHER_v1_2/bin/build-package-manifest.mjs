#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createOnceBytes, fail, sha256, shaFile } from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const packageRoot = path.resolve(argument("--package-root") || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")); const generatedAtUtc = argument("--generated-at-utc");
if (!generatedAtUtc || !generatedAtUtc.endsWith("Z") || !Number.isFinite(Date.parse(generatedAtUtc))) { process.stderr.write("usage: build-package-manifest.mjs --package-root <dir> --generated-at-utc <RFC3339Z>\n"); process.exit(2); }

function filesBelow(directory, prefix = "") {
  const result = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)));
  for (const entry of entries) { const relative = prefix ? `${prefix}/${entry.name}` : entry.name; const absolute = path.join(directory, entry.name); if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) fail(`unsafe package member ${relative}`); if (entry.isDirectory()) result.push(...filesBelow(absolute, relative)); else result.push(relative); }
  return result;
}
try {
  const manifestRelative = "PACKAGE_MANIFEST.v1.2.json"; const manifestSidecarRelative = `${manifestRelative}.sha256`; let files = filesBelow(packageRoot);
  if (files.some((file) => file.endsWith(".sha256") && file !== manifestSidecarRelative)) fail("source sidecars already exist; build manifest only once after source freeze");
  const sources = files.filter((file) => ![manifestRelative, manifestSidecarRelative].includes(file));
  if (sources.length < 1) fail("empty package");
  for (const relative of sources) { const absolute = path.join(packageRoot, relative); const digest = shaFile(absolute); createOnceBytes(`${absolute}.sha256`, `${digest}  ${path.basename(absolute)}\n`, 0o644); }
  files = filesBelow(packageRoot).filter((file) => ![manifestRelative, manifestSidecarRelative].includes(file));
  const payload = files.map((relative) => { const absolute = path.join(packageRoot, relative); const stat = fs.statSync(absolute); return { path: relative, sha256: shaFile(absolute), bytes: stat.size, mode: "0644" }; });
  const aggregateBytes = payload.map((item) => `${item.sha256}  ${item.bytes}  ${item.path}\n`).join(""); const manifest = { schemaVersion: "1.2.0", documentClass: "AGNG_ROOT_DESCENDANT_PEACH_INBOX_WATCHER_PACKAGE_MANIFEST", packageId: "AGNG_ROOT_DESCENDANT_PEACH_INBOX_WATCHER_V1_2", protocolId: "AGNG_ROOT_DESCENDANT_PEACH_INBOX_WATCHER_V1_2", supersedesPackageId: "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1", status: "SEALED_EXECUTABLE_REFERENCE_PACKAGE_NOT_INSTALLED", generatedAtUtc, payloadFileCount: payload.length, payloadByteCount: payload.reduce((sum, item) => sum + item.bytes, 0), payloadAggregateSerialization: "LC_ALL=C lexical path order; one UTF-8 line per payload file: <sha256><two spaces><decimal bytes><two spaces><package-relative path><LF>", payloadAggregateSha256: sha256(Buffer.from(aggregateBytes)), sidecarSerialization: "<sha256><two spaces><same-directory basename><LF>", manifestSelfIncluded: false, manifestSidecarIncluded: false, deterministicArchiveIncludedInPayload: false, payload, authorityBoundary: { installsItself: false, startsItself: false, executesMessageSuppliedCommands: false, replaysHistoricalFlatInbox: false, createsHandshakeOrCustody: false, childMayMintHandshakeOrCustody: false, childMayExpandParentAuthority: false, createsChainAuthority: false }, secretMaterialIncluded: false };
  const manifestBytes = `${JSON.stringify(manifest, null, 2)}\n`; const manifestPath = path.join(packageRoot, manifestRelative); const written = createOnceBytes(manifestPath, manifestBytes, 0o644); createOnceBytes(`${manifestPath}.sha256`, `${written.sha256}  ${path.basename(manifestPath)}\n`, 0o644); process.stdout.write(`${JSON.stringify({ status: "PACKAGE_MANIFEST_SEALED", packageRoot, manifestSha256: written.sha256, payloadAggregateSha256: manifest.payloadAggregateSha256, payloadFileCount: payload.length, payloadByteCount: manifest.payloadByteCount }, null, 2)}\n`);
} catch (error) { process.stderr.write(`${error.stack || error.message}\n`); process.exit(1); }
