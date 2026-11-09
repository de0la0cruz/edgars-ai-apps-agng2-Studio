#!/usr/bin/env node
import { lstatSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadConfiguration } from "../src/config.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { validateEffectRegistry } from "../src/effect-registry.mjs";
import { parseStrictJson } from "../src/security.mjs";

const path = resolve(process.argv[2] || "");
if (!process.argv[2]) throw new Error("Usage: verify-effect-registry.mjs <effect-registry.json>");
const bytes = await readFile(path);
const configuration = loadConfiguration();
const registry = validateEffectRegistry(parseStrictJson(bytes.toString("utf8"), "Effect registry candidate"), configuration);
for (const entry of registry.entries) {
  for (const binding of [entry.command, entry.readback]) {
    const stat = lstatSync(binding.executablePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (stat.mode & 0o022) !== 0) throw new Error(`REGISTRY_EXECUTABLE_UNSAFE:${binding.executablePath}`);
    if (sha256(await readFile(binding.executablePath)) !== binding.executableSha256) throw new Error(`REGISTRY_EXECUTABLE_DIGEST_MISMATCH:${binding.executablePath}`);
    const script = binding.argvPrefix.find((arg) => typeof arg === "string" && arg.startsWith(configuration.host.trustedGateway.installedSourceRoot));
    if (binding.executablePath.endsWith("/node") && !script) throw new Error(`REGISTRY_NODE_ADAPTER_NOT_ROOT_INSTALL_BOUND:${entry.adapterId}`);
  }
}
process.stdout.write(`${JSON.stringify({ terminal: "EFFECT_REGISTRY_CANDIDATE_VERIFIED_NOT_SEALED", registryId: registry.registryId, entries: registry.entries.length, registrySha256: sha256(bytes), canonicalSha256: sha256(canonicalJson(registry)) }, null, 2)}\n`);
