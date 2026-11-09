import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = path.resolve(packageRoot, "../..");
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function need(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { code });
}
export function readExact(ref, max = 1048576) {
  need(ref && typeof ref.path === "string" && path.isAbsolute(ref.path), "ABSOLUTE_REF_REQUIRED");
  need(/^[a-f0-9]{64}$/.test(ref.sha256), "SHA_REQUIRED");
  need(Number.isSafeInteger(ref.bytes) && ref.bytes > 0 && ref.bytes <= max, "REF_SIZE");
  let walked = path.parse(ref.path).root;
  const parts = ref.path.slice(walked.length).split("/");
  need(parts.every((p) => p && p !== "." && p !== ".."), "PATH_ESCAPE");
  for (const part of parts) {
    walked = path.join(walked, part);
    need(!fs.lstatSync(walked).isSymbolicLink(), "PATH_SYMLINK");
  }
  const fd = fs.openSync(ref.path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd);
    need(before.isFile() && before.nlink === 1 && before.size === ref.bytes, "REF_TYPE_OR_SIZE");
    const out = Buffer.alloc(ref.bytes);
    let offset = 0;
    while (offset < out.length) {
      const got = fs.readSync(fd, out, offset, out.length - offset, null);
      need(got > 0, "REF_CHANGED");
      offset += got;
    }
    const after = fs.fstatSync(fd), named = fs.lstatSync(ref.path);
    need(before.ino === named.ino && before.dev === named.dev &&
      before.size === after.size && before.mtimeMs === after.mtimeMs &&
      before.ctimeMs === after.ctimeMs && named.nlink === 1, "REF_CHANGED");
    need(sha(out) === ref.sha256, "REF_HASH");
    return out;
  } finally { fs.closeSync(fd); }
}

export function verifyManifest(root, expected) {
  const manifest = path.join(root, "MANIFEST.sha256");
  const data = fs.readFileSync(manifest);
  if (expected) need(sha(data) === expected, "DEPENDENCY_MANIFEST_DRIFT");
  const seen = new Set();
  for (const line of data.toString("utf8").trim().split("\n")) {
    const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
    need(match && !path.isAbsolute(match[2]) &&
      match[2].split("/").every((p) => p && p !== "." && p !== ".."), "MANIFEST_FORMAT");
    need(!seen.has(match[2]), "MANIFEST_DUPLICATE");
    seen.add(match[2]);
    const absolute = path.join(root, match[2]);
    readExact({path: absolute, sha256: match[1], bytes: fs.lstatSync(absolute).size}, 8 * 1048576);
  }
  return { sha256: sha(data), files: seen.size };
}

export function dependencies() {
  return {
    perimeter: verifyManifest(path.join(repoRoot, "WORKFLOWS/agng-cerg-perimeter-v1.0.0"),
      "2e20ea1ba8a6ea231b68efa26114fde58aff2f75a625bc876cb5563b731fd718"),
    core: verifyManifest(path.join(repoRoot,
      "WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product"),
      "d8ca2cf58d085faf3713273c1339402aae82a6cfaaed038623d8c8102649adf7"),
  };
}
