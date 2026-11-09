#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isSafeRelativePath, sha256Bytes, sha256File, writeJsonAtomic } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestRelative = "verification/PACKAGE_MANIFEST.v3.json";
const sidecarRelative = `${manifestRelative}.sha256`;

function walk(directory, prefix = "") {
  const result = [];
  for (const name of fs.readdirSync(directory).sort((a, b) => Buffer.from(a).compare(Buffer.from(b)))) {
    const relative = prefix ? `${prefix}/${name}` : name;
    if (relative === manifestRelative || relative === sidecarRelative) continue;
    const absolute = path.join(directory, name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`symlink forbidden: ${relative}`);
    if (stat.isDirectory()) result.push(...walk(absolute, relative));
    else if (stat.isFile()) result.push(relative);
    else throw new Error(`special file forbidden: ${relative}`);
  }
  return result;
}

try {
  const files = walk(root).sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  const entries = [];
  const aggregateLines = [];
  let payloadTotalBytes = 0;
  for (const relative of files) {
    if (!isSafeRelativePath(relative)) throw new Error(`unsafe relative path: ${relative}`);
    const absolute = path.join(root, relative);
    const bytes = fs.statSync(absolute).size;
    const sha256 = sha256File(absolute);
    entries.push({ path: relative, bytes, sha256 });
    aggregateLines.push(`${sha256}  ${bytes}  ${relative}\n`);
    payloadTotalBytes += bytes;
  }
  const manifest = {
    schemaVersion: "3.0.0",
    documentClass: "CUR0_THREE_ROOT_HANDSHAKE_PEACH_ACTIVATION_PACKAGE_MANIFEST",
    status: "LIVE_EXECUTION_AUTHORIZED_PACKAGE_BYTES_FROZEN_NOT_LIVE_STATE",
    accountableRoot: "CUR0",
    sourcePackageEffectCount: 0,
    packageBytesProveLiveHandshakeCount: 0,
    packageBytesProveLiveCustodyTransferCount: 0,
    liveExecutionAuthorized: true,
    canonicalRootPairsInSealedOrder: ["CUR0_A0", "CUR0_C0", "CUR0_G0"],
    payloadEntryCount: entries.length,
    payloadTotalBytes,
    payloadAggregateSha256: sha256Bytes(Buffer.from(aggregateLines.join(""), "utf8")),
    entries
  };
  writeJsonAtomic(path.join(root, manifestRelative), manifest);
  const manifestSha256 = sha256File(path.join(root, manifestRelative));
  fs.writeFileSync(path.join(root, sidecarRelative), `${manifestSha256}  PACKAGE_MANIFEST.v3.json\n`, { mode: 0o644 });
  process.stdout.write(`${JSON.stringify({ status: "PACKAGE_MANIFEST_WRITTEN", manifestSha256, ...manifest }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`PACKAGE_MANIFEST_BUILD_FAIL: ${error.message}\n`);
  process.exitCode = 1;
}
