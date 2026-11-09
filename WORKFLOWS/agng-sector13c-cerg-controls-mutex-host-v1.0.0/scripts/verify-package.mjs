#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const errors = [];
const required = [
  "README.md",
  "AGENTS_READ_FIRST.md",
  "SEATED_AS_ROW_13C.md",
  "package.json",
  "config/cerg-controls.v1.json",
  "config/host-mutex.v1.json",
  "scripts/verify-package.mjs",
  "scripts/phase-mutex.mjs",
];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(abs)));
    else if (entry.name !== "MANIFEST.sha256") out.push(relative(root, abs).replaceAll("\\", "/"));
  }
  return out.sort();
}

const files = await walk(root);
for (const path of required) {
  if (!files.includes(path)) errors.push(`missing ${path}`);
}
const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
if (pkg.protocol !== "AGNG-S13C-CERG-CONTROLS-MUTEX-HOST/1.0.0") errors.push(`protocol ${pkg.protocol}`);
const controls = JSON.parse(await readFile(resolve(root, "config/cerg-controls.v1.json"), "utf8"));
if (controls.modules?.length !== 7) errors.push("need seven CERG controls");
if (controls.inventFeed !== false) errors.push("inventFeed must be false");
if (controls.green !== false) errors.push("green must be false");
if (controls.bindPath?.producerKey !== "evidence_class") errors.push("producerKey");
const host = JSON.parse(await readFile(resolve(root, "config/host-mutex.v1.json"), "utf8"));
if (host.host?.main?.unifiedMemoryGB !== 24) errors.push("host main must be 24 GB Mini");
if (host.host?.sagemakerOverflow !== false) errors.push("sagemaker overflow forbidden");
if (host.spark?.dailyRuntime !== false) errors.push("spark is candidate not daily");
if (host.mlx?.writeAuthority !== false) errors.push("mlx write forbidden");
if (host.llamaIndex?.llmPathExtraction !== false) errors.push("llamaindex path extraction must stay off");
if (host.spark?.master !== "local[2]" || host.spark?.driverMemory !== "2g") errors.push("spark local[2] 2g");

const lines = [];
for (const path of files) {
  const sha = createHash("sha256").update(await readFile(resolve(root, path))).digest("hex");
  lines.push(`${sha}  ${path}`);
}
await writeFile(resolve(root, "MANIFEST.sha256"), lines.join("\n") + "\n");
const rec = {
  schema: "agng.sector13c.package-verification.v1",
  protocol: pkg.protocol,
  status: errors.length ? "PACKAGE_VERIFICATION_FAILED" : "CONTROLS_SOT_PRESENT_HOLDOUT_BINDS",
  ok: errors.length === 0,
  green: false,
  inventFeed: false,
  file_count: files.length,
  errors,
};
process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
if (errors.length) process.exitCode = 1;
