#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function filesBelow(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolute = resolve(directory, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      return entry.isDirectory() ? filesBelow(absolute, name) : [name];
    })
    .sort();
}

const lines = filesBelow(root)
  .filter((p) => p !== "MANIFEST.sha256" && !p.startsWith("."))
  .map((p) => `${sha256(readFileSync(resolve(root, p)))}  ${p}`);
writeFileSync(resolve(root, "MANIFEST.sha256"), `${lines.join("\n")}\n`);
console.log(`wrote ${lines.length} entries`);
