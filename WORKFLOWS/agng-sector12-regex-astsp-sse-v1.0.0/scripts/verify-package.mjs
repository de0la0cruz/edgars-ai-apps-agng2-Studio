#!/usr/bin/env node
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyPackage } from "./package-lib.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
try {
  process.stdout.write(`${JSON.stringify(await verifyPackage(root), null, 2)}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "PACKAGE_VERIFICATION_FAILED", error: error.message })}\n`);
  process.exitCode = 1;
}
