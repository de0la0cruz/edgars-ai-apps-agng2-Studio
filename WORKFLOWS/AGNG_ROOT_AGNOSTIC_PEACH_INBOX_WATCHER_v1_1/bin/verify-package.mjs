#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fail, parseJsonFile, scanNoSecrets, sha256, shaFile, validateSidecar } from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const packageRoot = path.resolve(argument("--package-root") || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")); const skipSelfTest = process.argv.includes("--skip-self-test");
function filesBelow(directory, prefix = "") {
  const result = [];
  const entries = fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)));
  for (const entry of entries) { const relative = prefix ? `${prefix}/${entry.name}` : entry.name; const absolute = path.join(directory, entry.name); if (entry.isSymbolicLink() || (!entry.isFile() && !entry.isDirectory())) fail(`unsafe package member ${relative}`); if (entry.isDirectory()) result.push(...filesBelow(absolute, relative)); else result.push(relative); }
  return result;
}
try {
  const manifestPath = path.join(packageRoot, "PACKAGE_MANIFEST.v1.1.json"); const manifestSha = validateSidecar(manifestPath, `${manifestPath}.sha256`); const manifest = parseJsonFile(manifestPath); if (manifest.documentClass !== "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_PACKAGE_MANIFEST" || manifest.packageId !== "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1" || manifest.protocolId !== "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1_1" || manifest.supersedesPackageId !== "AGNG_ROOT_AGNOSTIC_PEACH_INBOX_WATCHER_V1" || manifest.authorityBoundary?.replaysHistoricalFlatInbox !== false || manifest.manifestSelfIncluded !== false || manifest.manifestSidecarIncluded !== false || manifest.secretMaterialIncluded !== false) fail("package manifest identity/boundary invalid");
  const actual = filesBelow(packageRoot).filter((file) => !["PACKAGE_MANIFEST.v1.1.json", "PACKAGE_MANIFEST.v1.1.json.sha256"].includes(file)); const expected = manifest.payload.map((item) => item.path); if (new Set(expected).size !== expected.length || actual.length !== expected.length || actual.some((value, index) => value !== expected[index])) fail("package payload inventory differs from manifest or is not lexical");
  let byteCount = 0; for (const item of manifest.payload) { const file = path.join(packageRoot, item.path); const stat = fs.statSync(file); if (!stat.isFile() || shaFile(file) !== item.sha256 || stat.size !== item.bytes || item.mode !== "0644") fail(`payload mismatch ${item.path}`); byteCount += stat.size; if (!item.path.endsWith(".sha256")) validateSidecar(file, `${file}.sha256`); if (item.path.endsWith(".json")) parseJsonFile(file); }
  const aggregate = manifest.payload.map((item) => `${item.sha256}  ${item.bytes}  ${item.path}\n`).join(""); if (sha256(Buffer.from(aggregate)) !== manifest.payloadAggregateSha256 || byteCount !== manifest.payloadByteCount || actual.length !== manifest.payloadFileCount) fail("payload aggregate/count mismatch");
  const canary = parseJsonFile(path.join(packageRoot, "canary", "PACKAGE_MANIFEST.canary.json")); if (shaFile(path.join(packageRoot, "canary", canary.entrypoint.path)) !== canary.entrypoint.sha256 || shaFile(path.join(packageRoot, "canary", canary.authority.path)) !== canary.authority.sha256 || canary.maximumExternalEffectCount !== 0) fail("canary manifest pin mismatch");
  const criticalDocuments = ["README.md", "OWNER_ROOT_AGNOSTIC_PEACH_WATCHER_AUTHORIZATION.v1.md", "PEACH_REFERENTIAL_MESSAGING_CONSTITUTION.v1.md", "execution/ROOT_AGNOSTIC_INSTALL_AND_OPERATION_WAVES.v1.md", "execution/PASTE_THIS_TO_ANY_HANDSHAKE_ROOT.v1.md", "execution/PASTE_THIS_TO_REPAIR_FLAT_INBOX_INGRESS.v1.1.md"]; for (const relative of criticalDocuments) scanNoSecrets(fs.readFileSync(path.join(packageRoot, relative), "utf8"), relative);
  let selfTest = "SKIPPED_BY_EXPLICIT_FLAG"; if (!skipSelfTest) { const result = spawnSync(process.execPath, [path.join(packageRoot, "bin", "self-test.mjs")], { encoding: "utf8" }); if (result.status !== 0) fail(`self-test failed\n${result.stderr}`); const parsed = JSON.parse(result.stdout); if (parsed.status !== "PEACH_WATCHER_V1_1_SELF_TEST_GREEN" || parsed.externalEffectCount !== 0) fail("self-test did not reach exact zero-effect terminal"); selfTest = parsed.status; }
  process.stdout.write(`${JSON.stringify({ status: "PEACH_WATCHER_PACKAGE_VERIFIED", packageRoot, manifestSha256: manifestSha, payloadAggregateSha256: manifest.payloadAggregateSha256, payloadFileCount: manifest.payloadFileCount, payloadByteCount: manifest.payloadByteCount, jsonStrictParse: true, symlinkAndSpecialFileCount: 0, sidecarMismatchCount: 0, canaryPinMismatchCount: 0, selfTest, installed: false, started: false, semanticEffectCount: 0, externalEffectCount: 0 }, null, 2)}\n`);
} catch (error) { process.stderr.write(`${error.stack || error.message}\n`); process.exit(1); }
