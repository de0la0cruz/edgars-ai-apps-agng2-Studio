import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export function fail(message, code = 1) {
  const error = new Error(message);
  error.exitCode = code;
  throw error;
}

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function canonicalBytes(value) {
  return Buffer.from(`${JSON.stringify(canonical(value))}\n`, "utf8");
}

export function sha256Bytes(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export function sha256File(filePath) {
  return sha256Bytes(fs.readFileSync(filePath));
}

export function sha256Value(value) {
  return sha256Bytes(canonicalBytes(value));
}

export function parseStrictJsonBytes(bytes, label = "JSON") {
  const source = Buffer.isBuffer(bytes) ? bytes.toString("utf8") : String(bytes);
  let index = 0;
  const white = /[\u0020\u000a\u000d\u0009]/;
  function skip() { while (index < source.length && white.test(source[index])) index += 1; }
  function string() {
    const start = index;
    if (source[index++] !== '"') fail(`${label}: expected string at byte ${start}`);
    let escaped = false;
    while (index < source.length) {
      const character = source[index++];
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === '"') return JSON.parse(source.slice(start, index));
      if (character.charCodeAt(0) < 0x20) fail(`${label}: control character in string`);
    }
    fail(`${label}: unterminated string`);
  }
  function number() {
    const rest = source.slice(index);
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(rest);
    if (!match) fail(`${label}: invalid number at byte ${index}`);
    index += match[0].length;
    return Number(match[0]);
  }
  function value() {
    skip();
    const character = source[index];
    if (character === '"') return string();
    if (character === "{") return object();
    if (character === "[") return array();
    for (const [token, parsed] of [["true", true], ["false", false], ["null", null]]) {
      if (source.startsWith(token, index)) { index += token.length; return parsed; }
    }
    if (character === "-" || /\d/.test(character || "")) return number();
    fail(`${label}: invalid value at byte ${index}`);
  }
  function object() {
    index += 1;
    const output = {};
    const keys = new Set();
    skip();
    if (source[index] === "}") { index += 1; return output; }
    while (true) {
      skip();
      const key = string();
      if (keys.has(key)) fail(`${label}: duplicate object key ${JSON.stringify(key)}`);
      keys.add(key);
      skip();
      if (source[index++] !== ":") fail(`${label}: expected colon at byte ${index - 1}`);
      output[key] = value();
      skip();
      if (source[index] === "}") { index += 1; return output; }
      if (source[index++] !== ",") fail(`${label}: expected comma at byte ${index - 1}`);
    }
  }
  function array() {
    index += 1;
    const output = [];
    skip();
    if (source[index] === "]") { index += 1; return output; }
    while (true) {
      output.push(value());
      skip();
      if (source[index] === "]") { index += 1; return output; }
      if (source[index++] !== ",") fail(`${label}: expected comma at byte ${index - 1}`);
    }
  }
  const parsed = value();
  skip();
  if (index !== source.length) fail(`${label}: trailing bytes at byte ${index}`);
  return parsed;
}

export function readStrictJson(filePath) {
  return parseStrictJsonBytes(fs.readFileSync(filePath), filePath);
}

export function writeJsonAtomic(filePath, value) {
  const temporary = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o755 });
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644 });
  fs.renameSync(temporary, filePath);
}

export function appendHashChainedJournal(runRoot, event) {
  const journalPath = path.join(runRoot, "ACTIVATION_JOURNAL.jsonl");
  const lines = fs.existsSync(journalPath)
    ? fs.readFileSync(journalPath, "utf8").split("\n").filter(Boolean)
    : [];
  let previousEventSha256 = null;
  if (lines.length) {
    const previous = parseStrictJsonBytes(lines.at(-1), `${journalPath}:last-line`);
    previousEventSha256 = previous.eventSha256;
  }
  const body = {
    sequence: lines.length + 1,
    atUtc: new Date().toISOString(),
    previousEventSha256,
    ...event
  };
  const record = { ...body, eventSha256: sha256Value(body) };
  fs.appendFileSync(journalPath, `${JSON.stringify(record)}\n`, { mode: 0o644 });
  return record;
}

export function invokeJson(command, environment, timeoutMs, cwd) {
  if (!Array.isArray(command) || command.length === 0 || command.some((item) => typeof item !== "string")) {
    fail("adapter command must be a nonempty string array");
  }
  const result = spawnSync(command[0], command.slice(1), {
    cwd,
    env: { ...process.env, ...environment },
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 32 * 1024 * 1024
  });
  if (result.error) fail(`adapter command failed to start: ${result.error.message}`);
  if (result.status !== 0) fail(`adapter command exited ${result.status}: ${result.stderr.trim()}`);
  return parseStrictJsonBytes(result.stdout, `adapter stdout for ${environment.AGNG_ACTION_ID || "unknown action"}`);
}

export function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function assertSha(value, label) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/.test(value)) fail(`${label} must be lowercase SHA-256`);
}

export function isSafeRelativePath(value) {
  return typeof value === "string"
    && value.length > 0
    && !value.startsWith("/")
    && !value.includes("\\")
    && !value.split("/").includes("..");
}
