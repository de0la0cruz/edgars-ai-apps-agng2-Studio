#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifest } from "./package-lib.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
await writeFile(resolve(root, "MANIFEST.sha256"), await buildManifest(root), { mode: 0o644 });
process.stdout.write("MANIFEST_WRITTEN\n");

