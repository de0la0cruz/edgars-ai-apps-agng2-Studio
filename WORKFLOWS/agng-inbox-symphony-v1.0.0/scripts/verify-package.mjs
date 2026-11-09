#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStrictJson } from "../src/security.mjs";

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

function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

const required = [
  "README.md", "config/policy.v1.json", "config/host-bound.template.json",
  "docs/ARCHITECTURE.md", "docs/PROTOCOL.md", "docs/SECURITY_AND_FAILURE_MODEL.md",
  "docs/INSTALL_AND_ACTIVATE.md", "docs/TRANSPORT_INTEGRATION.md", "docs/OPERATIONS.md",
  "prompts/IDENTICAL_OWNER_INSTALL_AND_ACTIVATE_PROMPT.md", "prompts/UNIVERSAL_LANE_ADOPTION_PROMPT.md",
  "symphony/ADAPTER_PROFILE.md", "symphony/WORKFLOW.md", "report-source.md",
  "src/cli.mjs", "src/engine.mjs", "src/server.mjs", "tests/contracts.test.mjs"
];
const manifest = parseStrictJson(await readFile(resolve(ROOT, MANIFEST), "utf8"), "package manifest");
if (manifest.package !== "AGNG_Inbox_Symphony" || manifest.version !== "1.0.0" || manifest.status !== "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE") throw new Error("MANIFEST_IDENTITY_INVALID");
const actualFiles = (await filesUnder(ROOT)).map((path) => relative(ROOT, path)).sort();
const manifestedFiles = manifest.entries.map((entry) => entry.path).sort();
if (JSON.stringify(actualFiles) !== JSON.stringify(manifestedFiles)) throw new Error("MANIFEST_FILE_SET_MISMATCH");
for (const path of required) if (!actualFiles.includes(path)) throw new Error(`REQUIRED_FILE_MISSING:${path}`);
for (const entry of manifest.entries) {
  const bytes = await readFile(resolve(ROOT, entry.path));
  if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) throw new Error(`MANIFEST_DIGEST_MISMATCH:${entry.path}`);
  if (entry.path.endsWith(".json")) parseStrictJson(bytes.toString("utf8"), entry.path);
}
const scripts = actualFiles.filter((path) => path.endsWith(".mjs") || path.endsWith(".js"));
for (const path of scripts) execFileSync(process.execPath, ["--check", resolve(ROOT, path)], { stdio: "pipe" });
execFileSync(process.execPath, ["--test", resolve(ROOT, "tests/contracts.test.mjs")], { cwd: ROOT, stdio: "pipe" });
const template = parseStrictJson(await readFile(resolve(ROOT, "config/host-bound.template.json"), "utf8"), "host template");
if (template.status !== "UNBOUND_TEMPLATE_NOT_ACTIVE" || template.automatic_delivery.enabled !== false) throw new Error("TEMPLATE_FALSE_ACTIVATION");
process.stdout.write(JSON.stringify({ terminal: "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE", manifest_entries: manifest.entries.length, tests: 29, authority_established: false }) + "\n");
