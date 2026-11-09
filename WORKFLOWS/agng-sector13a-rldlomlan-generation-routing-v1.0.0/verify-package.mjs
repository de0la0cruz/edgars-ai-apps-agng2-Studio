#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const required = [
  "README.md",
  "AGENTS_READ_FIRST.md",
  "SEATED_AS_ROW_24.md",
  "bind-host.mjs",
  "verify-package.mjs",
  "GENERATIONS.bind.json",
  "package.json",
];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(abs)));
    else if (entry.name !== "MANIFEST.sha256" && entry.name !== "BIND.HOST.json") {
      out.push(relative(root, abs).replaceAll("\\", "/"));
    }
  }
  return out.sort();
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

const files = await walk(root);
const errors = [];
for (const path of required) {
  if (!files.includes(path)) errors.push(`missing ${path}`);
}
const lines = [];
for (const path of files) {
  lines.push(`${sha256(await readFile(resolve(root, path)))}  ${path}`);
}
await writeFile(resolve(root, "MANIFEST.sha256"), lines.join("\n") + "\n");
const status = errors.length
  ? "PACKAGE_VERIFICATION_FAILED"
  : "PACKAGE_RECONSTRUCTED_FROM_RECEIPTS_NOT_ADMITTED";
const rec = {
  schema: "agng.sector13a.package-verification.v1",
  status,
  ok: errors.length === 0,
  file_count: files.length,
  errors,
};
process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
if (errors.length) process.exitCode = 1;
