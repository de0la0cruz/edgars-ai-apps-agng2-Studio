import fs from "node:fs";
import path from "node:path";
import { readBounded, safeRelative } from "./refs.mjs";
import { requireThat } from "./errors.mjs";
import { digest } from "./canonical.mjs";
import { ROOT } from "./contracts.mjs";
export function verifyManifest(root = ROOT) {
  const bytes = readBounded(root, "MANIFEST.sha256"),
    lines = bytes.toString("utf8").trimEnd().split("\n"),
    seen = new Set();
  requireThat(lines.length > 0, "MANIFEST_EMPTY");
  for (const line of lines) {
    const m = /^([a-f0-9]{64})  (.+)$/.exec(line);
    requireThat(m, "MANIFEST_INVALID");
    const [, sha, rel] = m;
    safeRelative(rel);
    requireThat(rel !== "MANIFEST.sha256" && !seen.has(rel), "MANIFEST_INVALID");
    seen.add(rel);
    readBounded(root, rel, { sha256: sha });
  }
  function visit(dir, relative = "") {
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relative + d.name;
      requireThat(!d.isSymbolicLink(), "MANIFEST_SYMLINK");
      if (d.isDirectory()) visit(path.join(dir, d.name), rel + "/");
      else
        requireThat(
          d.isFile() && (rel === "MANIFEST.sha256" || seen.has(rel)),
          "UNMANIFESTED_FILE",
        );
    }
  }
  visit(root);
  return { files: seen.size, sha256: digest(bytes) };
}
