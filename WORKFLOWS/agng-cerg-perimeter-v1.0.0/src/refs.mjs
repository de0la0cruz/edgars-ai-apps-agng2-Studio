import fs from "node:fs";
import path from "node:path";
import { digest, LIMITS } from "./canonical.mjs";
import { requireThat } from "./errors.mjs";
export function safeRelative(rel) {
  requireThat(
    typeof rel === "string" &&
      rel.length > 0 &&
      !path.isAbsolute(rel) &&
      !rel.includes("\\") &&
      !/[\x00-\x1f]/.test(rel),
    "PATH_ESCAPE",
  );
  requireThat(
    rel.split("/").every((p) => p && p !== "." && p !== ".."),
    "PATH_ESCAPE",
  );
  return rel;
}
export function contained(root, rel) {
  safeRelative(rel);
  const base = fs.realpathSync(root);
  let p = base;
  for (const part of rel.split("/")) {
    p = path.join(p, part);
    if (fs.existsSync(p) || fs.lstatSync(path.dirname(p)).isDirectory()) {
      try {
        requireThat(!fs.lstatSync(p).isSymbolicLink(), "PATH_SYMLINK");
      } catch (e) {
        if (e.code !== "ENOENT") throw e;
      }
    }
  }
  requireThat(p.startsWith(base + path.sep), "PATH_ESCAPE");
  return p;
}
export function readBounded(root, rel, { sha256, bytes, maxBytes = LIMITS.bytes } = {}) {
  const p = contained(root, rel);
  const fd = fs.openSync(p, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    requireThat(before.isFile() && before.nlink === 1, "NOT_SINGLE_REGULAR_FILE");
    requireThat(before.size <= maxBytes, "BYTE_BUDGET_EXCEEDED");
    if (bytes !== undefined) requireThat(bytes === before.size, "REFERENCE_DRIFT");
    const out = Buffer.alloc(before.size);
    let n = 0;
    while (n < out.length) {
      const got = fs.readSync(fd, out, n, out.length - n, null);
      requireThat(got > 0, "REFERENCE_DRIFT");
      n += got;
    }
    const after = fs.fstatSync(fd),
      named = fs.lstatSync(p);
    requireThat(
      after.size === before.size &&
        after.mtimeMs === before.mtimeMs &&
        named.ino === before.ino &&
        named.dev === before.dev,
      "REFERENCE_DRIFT",
    );
    if (sha256 !== undefined) requireThat(digest(out) === sha256, "REFERENCE_DRIFT");
    return out;
  } finally {
    fs.closeSync(fd);
  }
}
