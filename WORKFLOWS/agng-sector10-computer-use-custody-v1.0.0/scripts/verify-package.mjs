import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalize } from "../src/canonical.mjs";
import { verifyPackage } from "./package-lib.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
try {
  process.stdout.write(`${canonicalize(await verifyPackage(root))}\n`);
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
