import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { parse, resolve, sep } from "node:path";

import { CustodyError, invariant } from "./errors.mjs";

const HEX_64 = /^[0-9a-f]{64}$/u;

export function canonicalize(value) {
  if (value === null) return "null";
  if (value === true) return "true";
  if (value === false) return "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    invariant(Number.isFinite(value), "NON_CANONICAL_NUMBER", "Canonical JSON forbids non-finite numbers.");
    invariant(Number.isSafeInteger(value) || !Number.isInteger(value), "UNSAFE_JSON_INTEGER", "Canonical JSON forbids unsafe integers.");
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  invariant(typeof value === "object", "NON_JSON_VALUE", "Only JSON values can be canonicalized.");
  const prototype = Object.getPrototypeOf(value);
  invariant(prototype === Object.prototype || prototype === null, "NON_PLAIN_OBJECT", "Only plain JSON objects can be canonicalized.");
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(",")}}`;
}

export function sha256Bytes(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function sha256Json(value) {
  return sha256Bytes(Buffer.from(canonicalize(value), "utf8"));
}

export function isSha256(value) {
  return typeof value === "string" && HEX_64.test(value);
}

export function cloneJson(value) {
  return JSON.parse(canonicalize(value));
}

export function assertExactKeys(object, allowed, context) {
  invariant(object !== null && typeof object === "object" && !Array.isArray(object), "INVALID_OBJECT", `${context} must be an object.`);
  const unknown = Object.keys(object).filter((key) => !allowed.includes(key));
  invariant(unknown.length === 0, "UNKNOWN_FIELD", `${context} contains unknown fields.`, { context, unknown });
}

export async function assertNoSymlinkComponents(path, { allowMissing = false } = {}) {
  invariant(typeof path === "string" && resolve(path) === path, "PATH_NOT_CANONICAL", "Path must be absolute and normalized before component validation.", { path });
  const root = parse(path).root;
  let current = root;
  for (const component of path.slice(root.length).split(sep).filter(Boolean)) {
    current = resolve(current, component);
    let metadata;
    try { metadata = await lstat(current); }
    catch (error) {
      if (error.code === "ENOENT" && allowMissing) return { exists: false, firstMissingPath: current };
      throw error;
    }
    invariant(!metadata.isSymbolicLink(), "SYMLINK_PATH_COMPONENT_REJECTED", "Security-sensitive paths may not traverse a symbolic-link component.", { path, componentPath: current });
  }
  return { exists: true };
}

export async function ensureDirectoryTreeNoSymlinks(path, mode = 0o700) {
  invariant(typeof path === "string" && resolve(path) === path, "PATH_NOT_CANONICAL", "Directory path must be absolute and normalized.", { path });
  const root = parse(path).root;
  let current = root;
  for (const component of path.slice(root.length).split(sep).filter(Boolean)) {
    current = resolve(current, component);
    let metadata;
    try { metadata = await lstat(current); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      try { await mkdir(current, { mode }); }
      catch (createError) { if (createError.code !== "EEXIST") throw createError; }
      metadata = await lstat(current);
    }
    invariant(!metadata.isSymbolicLink(), "SYMLINK_PATH_COMPONENT_REJECTED", "Security-sensitive directory creation may not traverse a symbolic link.", { path, componentPath: current });
    invariant(metadata.isDirectory(), "PATH_COMPONENT_NOT_DIRECTORY", "Security-sensitive directory path contains a non-directory component.", { path, componentPath: current });
  }
  await assertNoSymlinkComponents(path);
  return path;
}

export async function ensurePrivateDirectoryRoot(path) {
  await ensureDirectoryTreeNoSymlinks(path, 0o700);
  const metadata = await lstat(path);
  invariant(
    metadata.isDirectory() && metadata.uid === process.getuid() && (metadata.mode & 0o777) === 0o700,
    "PRIVATE_DIRECTORY_ROOT_UNSAFE",
    "Private Sector 10 target roots must be current-UID directories with exact mode 0700.",
    { path, uid: metadata.uid, mode: metadata.mode & 0o777 }
  );
  return path;
}

// JSON.parse accepts duplicate object names. This structural pass rejects them
// before parsing so security-relevant configuration has one unambiguous value.
function rejectDuplicateObjectKeys(text) {
  let offset = 0;
  const fail = (message) => {
    throw new CustodyError("MALFORMED_JSON", message, { offset });
  };
  const whitespace = () => {
    while (/\s/u.test(text[offset] ?? "")) offset += 1;
  };
  const string = () => {
    if (text[offset] !== '"') fail("Expected a JSON string.");
    const start = offset;
    offset += 1;
    while (offset < text.length) {
      const character = text[offset];
      if (character === '"') {
        offset += 1;
        return JSON.parse(text.slice(start, offset));
      }
      if (character === "\\") {
        offset += 1;
        if (text[offset] === "u") {
          const escape = text.slice(offset + 1, offset + 5);
          if (!/^[0-9a-fA-F]{4}$/u.test(escape)) fail("Invalid Unicode escape.");
          offset += 5;
          continue;
        }
        if (!/["\\/bfnrt]/u.test(text[offset] ?? "")) fail("Invalid JSON escape.");
      } else if (character.charCodeAt(0) < 0x20) {
        fail("Unescaped control character in string.");
      }
      offset += 1;
    }
    fail("Unterminated JSON string.");
  };
  const number = () => {
    const tail = text.slice(offset);
    const match = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/u.exec(tail);
    if (!match) fail("Invalid JSON number.");
    offset += match[0].length;
  };
  const literal = (expected) => {
    if (text.slice(offset, offset + expected.length) !== expected) fail("Invalid JSON literal.");
    offset += expected.length;
  };
  const value = () => {
    whitespace();
    const character = text[offset];
    if (character === '"') return void string();
    if (character === "{") return void object();
    if (character === "[") return void array();
    if (character === "t") return void literal("true");
    if (character === "f") return void literal("false");
    if (character === "n") return void literal("null");
    if (character === "-" || /[0-9]/u.test(character ?? "")) return void number();
    fail("Unexpected token in JSON value.");
  };
  const object = () => {
    offset += 1;
    whitespace();
    const keys = new Set();
    if (text[offset] === "}") {
      offset += 1;
      return;
    }
    while (offset < text.length) {
      whitespace();
      const key = string();
      if (keys.has(key)) throw new CustodyError("DUPLICATE_JSON_KEY", "JSON object contains a duplicate key.", { key });
      keys.add(key);
      whitespace();
      if (text[offset] !== ":") fail("Expected a colon after an object key.");
      offset += 1;
      value();
      whitespace();
      if (text[offset] === "}") {
        offset += 1;
        return;
      }
      if (text[offset] !== ",") fail("Expected a comma between object members.");
      offset += 1;
    }
    fail("Unterminated JSON object.");
  };
  const array = () => {
    offset += 1;
    whitespace();
    if (text[offset] === "]") {
      offset += 1;
      return;
    }
    while (offset < text.length) {
      value();
      whitespace();
      if (text[offset] === "]") {
        offset += 1;
        return;
      }
      if (text[offset] !== ",") fail("Expected a comma between array elements.");
      offset += 1;
    }
    fail("Unterminated JSON array.");
  };
  value();
  whitespace();
  if (offset !== text.length) fail("Trailing data after JSON value.");
}

export function parseJsonStrict(text, context = "JSON") {
  invariant(typeof text === "string", "INVALID_JSON_INPUT", `${context} must be UTF-8 text.`);
  rejectDuplicateObjectKeys(text);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CustodyError("MALFORMED_JSON", `${context} is not valid JSON.`, { cause: error.message });
  }
}

export async function readRegularFile(path, { maxBytes = 1_048_576, context = "file" } = {}) {
  await assertNoSymlinkComponents(path);
  const metadata = await lstat(path);
  invariant(metadata.isFile(), "NOT_REGULAR_FILE", `${context} must be a regular file.`, { path });
  invariant(metadata.nlink === 1, "MULTILINK_FILE_REJECTED", `${context} must have exactly one hard link.`, { path, nlink: metadata.nlink });
  invariant(metadata.size <= maxBytes, "FILE_TOO_LARGE", `${context} exceeds the byte limit.`, { path, size: metadata.size, maxBytes });
  const canonicalPath = await realpath(path);
  return { bytes: await readFile(canonicalPath), canonicalPath, metadata };
}
