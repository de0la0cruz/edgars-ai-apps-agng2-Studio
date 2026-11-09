import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = [];
function visit(dir, relative = "") {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = relative + entry.name;
    if (rel === "MANIFEST.sha256") continue;
    if (entry.isSymbolicLink()) throw new Error("MANIFEST_SYMLINK");
    if (entry.isDirectory()) visit(path.join(dir, entry.name), rel + "/");
    else if (entry.isFile()) files.push(rel);
    else throw new Error("MANIFEST_NONFILE");
  }
}
visit(root);
const manifest = files
  .sort()
  .map((rel) => createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex") + "  " + rel)
  .join("\n") + "\n";
fs.writeFileSync(path.join(root, "MANIFEST.sha256"), manifest, { mode: 0o600 });
process.stdout.write(JSON.stringify({ status: "MANIFEST_GENERATED", files: files.length }) + "\n");
