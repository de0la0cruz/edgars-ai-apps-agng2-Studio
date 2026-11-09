#!/usr/bin/env node
/**
 * Named open-body hop. Reuses cite→bytes. Not a second opener.
 * Missing path → CITE_HASH_NOT_OPEN_BODY. Never GREEN.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rel = process.argv[2];
if (!rel) {
  console.error("usage: node scripts/open-body.mjs <path-relative-to-agng2-or-absolute>");
  process.exit(2);
}

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const agng2 = resolve(pkgRoot, "../..");
const target = rel.startsWith("/") ? rel : resolve(agng2, rel);

const out = {
  openBodyReuse: true,
  inventSecondOpener: false,
  green: false,
  path: rel
};

if (!existsSync(target)) {
  out.status = "CITE_HASH_NOT_OPEN_BODY";
  out.digest = null;
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  process.exit(0);
}

out.status = "REUSED_CITE_TO_BYTES";
out.digest = createHash("sha256").update(readFileSync(target)).digest("hex");
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
