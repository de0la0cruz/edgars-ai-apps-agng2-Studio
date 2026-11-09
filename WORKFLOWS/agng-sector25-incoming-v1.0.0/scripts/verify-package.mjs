#!/usr/bin/env node
/**
 * Cheap verify. File + identity + six-seat contract + live sinks.
 * Does NOT spawn node --test. Verify is not a test run.
 */
import { createHash } from "node:crypto";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(new URL("../package.json", import.meta.url)));
const errors = [];
const required = [
  "README.md",
  "AGENTS_READ_FIRST.md",
  "INSTRUCTION.md",
  "SEATED_AS_ROW_25.md",
  "package.json",
  "config/incoming.v1.json",
  "docs/SURFACES.md",
  "docs/PROCESS.md",
  "docs/LANES.md",
  "scripts/verify-package.mjs",
  "scripts/incoming-look.mjs",
  "scripts/incoming-write.mjs",
  "scripts/incoming-fan-repair.mjs",
];

const FORBIDDEN_IDS = new Set([
  "AGNG-COSMOS-IL-INBOX-LENS/1.0.0",
  "agng-cosmos-il-inbox-lens",
]);
const SEATS = ["C0", "A0", "G0", "A1", "C1", "G1"];

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const abs = resolve(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(abs)));
    else if (entry.name !== "MANIFEST.sha256") {
      out.push(relative(root, abs).replaceAll("\\", "/"));
    }
  }
  return out.sort();
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

const files = await walk(root);
for (const path of required) {
  if (!files.includes(path)) errors.push(`missing ${path}`);
}

const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
if (pkg.name !== "agng-sector25-incoming") errors.push(`name ${pkg.name}`);
if (pkg.protocol !== "AGNG-S25-INCOMING/1.1.0") errors.push(`protocol ${pkg.protocol}`);
if (FORBIDDEN_IDS.has(pkg.name) || FORBIDDEN_IDS.has(pkg.protocol)) {
  errors.push("identity collision with COSMOS-IL inbox lens");
}

const contract = JSON.parse(await readFile(resolve(root, "config/incoming.v1.json"), "utf8"));
if (contract.protocol !== pkg.protocol) errors.push("contract protocol mismatch");
if (JSON.stringify(contract.seats) !== JSON.stringify(SEATS)) {
  errors.push(`seats must be ${SEATS.join(",")} (got ${contract.seats})`);
}
if (contract.green !== false) errors.push("green must be false");
if (contract.actuator !== false) errors.push("actuator must be false");
if (contract.fourthBus !== false) errors.push("fourthBus must be false");

const worktree = resolve(root, "../..");
for (const seat of SEATS) {
  const sink = contract.sink[seat];
  const incoming = resolve(worktree, ".agng/inbox", sink, "incoming");
  try {
    const st = await stat(incoming);
    if (!st.isDirectory()) errors.push(`${seat} incoming is not a directory`);
  } catch {
    errors.push(`missing live sink .agng/inbox/${sink}/incoming`);
  }
}

const lines = [];
for (const path of files) {
  lines.push(`${sha256(await readFile(resolve(root, path)))}  ${path}`);
}
await writeFile(resolve(root, "MANIFEST.sha256"), lines.join("\n") + "\n");

const rec = {
  schema: "agng.sector25.incoming.package-verification.v1",
  protocol: pkg.protocol,
  status: errors.length ? "PACKAGE_VERIFICATION_FAILED" : "PACKAGE_PRESENT_NOT_GREEN",
  ok: errors.length === 0,
  green: false,
  file_count: files.length,
  seats: SEATS,
  spawned_tests: false,
  errors,
};
process.stdout.write(JSON.stringify(rec, null, 2) + "\n");
if (errors.length) process.exitCode = 1;
