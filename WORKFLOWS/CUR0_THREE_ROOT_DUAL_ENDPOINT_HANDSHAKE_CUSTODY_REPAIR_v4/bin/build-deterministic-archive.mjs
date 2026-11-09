#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sha256File } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const parent = path.dirname(root);
const basename = path.basename(root);
const archive = path.join(parent, `${basename}.tar.gz`);
const sidecar = `${archive}.sha256`;

function normalize(directory) {
  fs.chmodSync(directory, 0o755);
  for (const name of fs.readdirSync(directory)) {
    const absolute = path.join(directory, name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) throw new Error(`symlink forbidden: ${absolute}`);
    if (stat.isDirectory()) normalize(absolute);
    else if (stat.isFile()) fs.chmodSync(absolute, 0o644);
    else throw new Error(`special file forbidden: ${absolute}`);
  }
}

try {
  normalize(root);
  fs.rmSync(archive, { force: true });
  fs.rmSync(sidecar, { force: true });
  const result = spawnSync("tar", [
    "--sort=name", "--format=ustar", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner",
    "--mode=u+rwX,go+rX,go-w", "-I", "gzip -n -9", "-cf", archive, "-C", parent, basename
  ], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(result.stderr.trim() || "tar failed");
  const archiveSha256 = sha256File(archive);
  fs.writeFileSync(sidecar, `${archiveSha256}  ${path.basename(archive)}\n`, { mode: 0o644 });
  process.stdout.write(`${JSON.stringify({ status: "DETERMINISTIC_ARCHIVE_WRITTEN", archive, archiveSha256, archiveBytes: fs.statSync(archive).size, sidecar }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`ARCHIVE_BUILD_FAIL: ${error.message}\n`);
  process.exitCode = 1;
}
