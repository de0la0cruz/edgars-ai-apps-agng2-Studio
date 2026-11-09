#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { args, shaFile, sha256, atomicJson, writeSidecar, fail } from "./common.mjs";
const a = args(); const root = path.resolve(a["package-root"] || "."); const manifestPath = path.join(root, "PACKAGE_MANIFEST.v1.3.json");
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => { const full = path.join(dir, e.name); if (e.isSymbolicLink()) fail(`symlink forbidden: ${full}`); return e.isDirectory() ? walk(full) : [full]; }); }
const files = walk(root).filter((f) => f !== manifestPath && f !== `${manifestPath}.sha256` && !f.endsWith(".sha256")).sort((x, y) => path.relative(root, x).localeCompare(path.relative(root, y), "en"));
const entries = files.map((file) => ({ path: path.relative(root, file).split(path.sep).join("/"), sha256: shaFile(file), bytes: fs.statSync(file).size })); for (const entry of entries) writeSidecar(path.join(root, entry.path), entry.sha256, true);
const aggregateBytes = entries.map((e) => `${e.sha256}  ${e.bytes}  ${e.path}\n`).join(""); const manifest = { schemaVersion: "1.3.0", documentClass: "AGNG_TRIAD_PEACH_ROOT_COREADER_PACKAGE_MANIFEST", packageName: path.basename(root), status: "SEALED_EXECUTABLE_WORK_ORDER_PACKAGE", generatedAtUtc: new Date().toISOString(), payloadFileCount: entries.length, payloadByteCount: entries.reduce((n, e) => n + e.bytes, 0), payloadAggregateSha256: sha256(aggregateBytes), payloadAggregateSerialization: "LEXICAL_PATH_ORDER_SHA256_TWO_SPACES_DECIMAL_BYTES_TWO_SPACES_PATH_LF", files: entries, archiveIncludedInPayload: false, manifestSelfIncludedInPayload: false, secretMaterialIncluded: false };
const result = atomicJson(manifestPath, manifest, 0o644); writeSidecar(manifestPath, result.sha256, true); process.stdout.write(`${JSON.stringify({ pass: true, manifestPath, manifestSha256: result.sha256, payloadAggregateSha256: manifest.payloadAggregateSha256, payloadFileCount: entries.length })}\n`);
