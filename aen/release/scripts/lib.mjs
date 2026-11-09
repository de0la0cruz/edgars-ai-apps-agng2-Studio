import { constants as fsConstants } from "node:fs";
import { Buffer } from "node:buffer";
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import process from "node:process";

export const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
export const GIT_OBJECT_PATTERN = /^[a-f0-9]{40}$/u;

export class ReleaseVerificationError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = "ReleaseVerificationError";
    this.code = code;
  }
}

export function fail(code, message) {
  throw new ReleaseVerificationError(code, message);
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function gitObjectSha1(type, body) {
  if (!["blob", "tree", "commit"].includes(type) || !Buffer.isBuffer(body)) {
    fail("AEN_RELEASE_GIT_OBJECT_INVALID", "Git object identity requires a known type and Buffer");
  }
  const header = Buffer.from(`${type} ${body.byteLength}\0`, "ascii");
  return createHash("sha1").update(header).update(body).digest("hex");
}

function sameStat(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

export function readStableRegularFile(filePath, code = "AEN_RELEASE_FILE_UNSAFE") {
  let before;
  try {
    before = lstatSync(filePath, { bigint: true });
  } catch (error) {
    fail(code, `${filePath} is unavailable (${error.code ?? "unknown error"})`);
  }
  if (!before.isFile() || before.isSymbolicLink()) {
    fail(code, `${filePath} must be a regular non-symlink file`);
  }
  if (before.nlink !== 1n) {
    fail(code, `${filePath} must have exactly one hard link`);
  }

  const noFollow = fsConstants.O_NOFOLLOW ?? 0;
  let descriptor;
  try {
    descriptor = openSync(filePath, fsConstants.O_RDONLY | noFollow);
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail(code, `${filePath} changed before it was opened`);
    }
    const body = readFileSync(descriptor);
    const after = fstatSync(descriptor, { bigint: true });
    if (!sameStat(opened, after) || BigInt(body.byteLength) !== after.size) {
      fail(code, `${filePath} changed while it was read`);
    }
    return { body, stat: after };
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function parseJsonFile(filePath, code = "AEN_RELEASE_JSON_INVALID") {
  const { body } = readStableRegularFile(filePath, code);
  try {
    return { value: JSON.parse(body.toString("utf8")), body };
  } catch {
    fail(code, `${filePath} must contain valid UTF-8 JSON`);
  }
}

export function assertExactKeys(value, expected, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail("AEN_RELEASE_SCHEMA_INVALID", `${label} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(wanted)) {
    fail("AEN_RELEASE_SCHEMA_INVALID", `${label} keys must be exactly ${wanted.join(", ")}`);
  }
}

export function assertString(value, pattern, label) {
  if (typeof value !== "string" || !pattern.test(value)) {
    fail("AEN_RELEASE_SCHEMA_INVALID", `${label} is invalid`);
  }
}

export function assertPositiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail("AEN_RELEASE_SCHEMA_INVALID", `${label} must be a positive safe integer`);
  }
}

export function validateRelativePath(value, excludedBasename, label) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.includes("\\") ||
    value.includes("\0") ||
    path.posix.isAbsolute(value) ||
    path.posix.normalize(value) !== value ||
    value.split("/").some((part) => part === "" || part === "." || part === "..") ||
    path.posix.basename(value) === excludedBasename
  ) {
    fail("AEN_RELEASE_PATH_INVALID", `${label} is not a canonical relative path`);
  }
}

function assertSafeDirectory(directory) {
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_RELEASE_DIRECTORY_UNSAFE",
      `${directory} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    fail("AEN_RELEASE_DIRECTORY_UNSAFE", `${directory} must be a non-symlink directory`);
  }
}

export function inventoryRegularFilesWithBodies(rootDirectory) {
  assertSafeDirectory(rootDirectory);
  const entries = [];

  function visit(directory, prefix) {
    const names = readdirSync(directory).sort();
    for (const name of names) {
      const absolute = path.join(directory, name);
      const relative = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) {
        fail("AEN_RELEASE_DIRECTORY_UNSAFE", `${relative} must not be a symlink`);
      }
      if (stat.isDirectory()) {
        visit(absolute, relative);
        continue;
      }
      if (!stat.isFile()) {
        fail("AEN_RELEASE_DIRECTORY_UNSAFE", `${relative} must be a regular file`);
      }
      if (stat.nlink !== 1n) {
        fail("AEN_RELEASE_DIRECTORY_UNSAFE", `${relative} must have one hard link`);
      }
      const { body, stat: stableStat } = readStableRegularFile(absolute);
      entries.push({
        path: relative,
        bytes: body.byteLength,
        sha256: sha256(body),
        body,
        mode: stableStat.mode,
      });
    }
  }

  visit(rootDirectory, "");
  return entries.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}

export function inventoryRegularFiles(rootDirectory) {
  return inventoryRegularFilesWithBodies(rootDirectory).map(
    ({ path: filePath, bytes, sha256 }) => ({
      path: filePath,
      bytes,
      sha256,
    }),
  );
}

export function sourceSetDigest(files) {
  const canonical = files.map(({ path: filePath, bytes, sha256: digest }) => ({
    path: filePath,
    bytes,
    sha256: digest,
  }));
  return sha256(Buffer.from(JSON.stringify(canonical), "utf8"));
}

function tarOctal(value, width, label) {
  const encoded = value.toString(8);
  if (encoded.length > width - 1) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", `${label} exceeds the canonical tar field`);
  }
  return `${encoded.padStart(width - 1, "0")}\0`;
}

function tarHeader(entry) {
  const name = Buffer.from(entry.path, "utf8");
  if (name.byteLength === 0 || name.byteLength > 100 || name.toString("utf8") !== entry.path) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", `${entry.path} is not a canonical ustar path`);
  }
  const header = Buffer.alloc(512);
  name.copy(header, 0);
  header.write(tarOctal(0o644, 8, "mode"), 100, "ascii");
  header.write(tarOctal(0, 8, "uid"), 108, "ascii");
  header.write(tarOctal(0, 8, "gid"), 116, "ascii");
  header.write(tarOctal(entry.body.byteLength, 12, "size"), 124, "ascii");
  header.write(tarOctal(0, 12, "mtime"), 136, "ascii");
  header.fill(0x20, 148, 156);
  header.write("0", 156, "ascii");
  header.write("ustar\0", 257, "ascii");
  header.write("00", 263, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return header;
}

export function canonicalContextArchive(captured) {
  const chunks = [];
  const canonical = [...captured].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const seen = new Set();
  for (const entry of canonical) {
    validateRelativePath(entry.path, "", "canonical archive path");
    if (seen.has(entry.path) || !Buffer.isBuffer(entry.body)) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", "canonical archive entries must be unique buffers");
    }
    seen.add(entry.path);
    chunks.push(tarHeader(entry), entry.body);
    const padding = (512 - (entry.body.byteLength % 512)) % 512;
    if (padding > 0) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

export function printFailureAndExit(error) {
  const code = error instanceof ReleaseVerificationError ? error.code : "AEN_RELEASE_VERIFY_FAILED";
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = code === "AEN_A2_NODE_INPUT_MISSING" ? 2 : 1;
}
