import { writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildManifest } from "./package-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
await writeFile(resolve(root, "MANIFEST.sha256"), await buildManifest(root), { mode: 0o644 });
process.stdout.write("MANIFEST_WRITTEN\n");
