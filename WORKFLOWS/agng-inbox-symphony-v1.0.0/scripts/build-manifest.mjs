#!/usr/bin/env node
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST = "MANIFEST.sha256.json";

async function filesUnder(directory) {
  const out = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === MANIFEST || entry.name === ".DS_Store") continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) out.push(...await filesUnder(path));
    else if (entry.isFile()) out.push(path);
  }
  return out;
}

const files = (await filesUnder(ROOT)).sort();
const entries = [];
for (const path of files) {
  const bytes = await readFile(path);
  entries.push({ path: relative(ROOT, path), bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
}
const manifest = { schema_version: "1.0.0", package: "AGNG_Inbox_Symphony", version: "1.0.0", status: "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE", entries };
await writeFile(resolve(ROOT, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
process.stdout.write(`${entries.length}\n`);
