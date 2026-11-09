#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { atomicWrite, canonicalJson } from "../src/canonical.mjs";
import { buildRegularExchangeProjection, SOURCE_REGISTRY_SHA256 } from "../src/registry.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const sourcePath = process.argv[2];
if (!sourcePath) throw new Error("USAGE: node scripts/generate-base-projection.mjs /absolute/path/to/Phenomenological_Differential_Topologics_Regex_Database.json");
const projection = buildRegularExchangeProjection(await readFile(sourcePath), { expectedSha256: SOURCE_REGISTRY_SHA256 });
await atomicWrite(resolve(root, "knowledge/regular-exchange/base-projection.v1.json"), canonicalJson(projection), 0o644);
process.stdout.write(`${JSON.stringify({ state: "BASE_PROJECTION_WRITTEN", entries: projection.entries.length, sourceSha256: projection.sourceRegistry.sha256 })}\n`);
