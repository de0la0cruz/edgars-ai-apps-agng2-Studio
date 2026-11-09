import { existsSync, lstatSync, realpathSync } from "node:fs";
import { relative, resolve, sep } from "node:path";

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const CONTROL_OR_BIDI_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;

export function parseStrictJson(text, label = "JSON") {
  if (typeof text !== "string") throw new Error(`${label} must be UTF-8 text.`);
  assertNoDuplicateJsonKeys(text, label);
  let value;
  try { value = JSON.parse(text); } catch { throw new Error(`${label} is malformed JSON.`); }
  rejectDangerousKeys(value, label);
  return value;
}

function assertNoDuplicateJsonKeys(text, label) {
  const tokens = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if ("{}[]:,".includes(char)) { tokens.push({ type: char }); index += 1; continue; }
    if (char === '"') {
      const start = index++;
      let escaped = false;
      let closed = false;
      for (; index < text.length; index += 1) {
        const current = text[index];
        if (escaped) { escaped = false; continue; }
        if (current === "\\") { escaped = true; continue; }
        if (current === '"') { index += 1; closed = true; break; }
      }
      if (!closed) throw new Error(`${label} has an unterminated string.`);
      let value;
      try { value = JSON.parse(text.slice(start, index)); } catch { throw new Error(`${label} has an invalid string token.`); }
      tokens.push({ type: "string", value });
      continue;
    }
    const start = index;
    while (index < text.length && !/[\s{}\[\],:]/.test(text[index])) index += 1;
    if (start === index) throw new Error(`${label} tokenization failed.`);
    tokens.push({ type: "primitive" });
  }
  const stack = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type === "{") stack.push({ type: "object", keys: new Set() });
    else if (token.type === "[") stack.push({ type: "array" });
    else if (token.type === "}" || token.type === "]") stack.pop();
    else if (token.type === "string" && tokens[index + 1]?.type === ":") {
      const object = stack.at(-1);
      if (object?.type === "object") {
        if (object.keys.has(token.value)) throw new Error(`${label} contains duplicate key '${token.value}'.`);
        object.keys.add(token.value);
      }
    }
  }
}

function rejectDangerousKeys(value, label, path = "$") {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) return value.forEach((item, index) => rejectDangerousKeys(item, label, `${path}[${index}]`));
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error(`${label} contains forbidden key at ${path}.${key}.`);
    rejectDangerousKeys(value[key], label, `${path}.${key}`);
  }
}

export function assertExactKeys(object, required, optional, label) {
  if (!object || typeof object !== "object" || Array.isArray(object)) throw new Error(`${label} must be an object.`);
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(object)) if (!allowed.has(key)) throw new Error(`${label} has additional property '${key}'.`);
  for (const key of required) if (!(key in object)) throw new Error(`${label} is missing '${key}'.`);
}

export function assertSafeText(value, label, maxBytes = 512, multiline = false) {
  if (typeof value !== "string" || value.length === 0 || Buffer.byteLength(value) > maxBytes || CONTROL_OR_BIDI_RE.test(value) || value.includes("\r") || (!multiline && value.includes("\n"))) {
    throw new Error(`${label} contains invalid, unsafe, or oversized text.`);
  }
  return value;
}

export function isIsoUtc(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function assertIsoUtc(value, label) {
  if (!isIsoUtc(value)) throw new Error(`${label} must be an ISO-8601 UTC timestamp.`);
  return value;
}

export function assertWithin(base, candidate, label = "path") {
  const baseResolved = resolve(base);
  const candidateResolved = resolve(candidate);
  const rel = relative(baseResolved, candidateResolved);
  if (rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep))) return candidateResolved;
  throw new Error(`${label} escapes configured base.`);
}

export function assertExactRealpath(actual, expected, label = "path") {
  const actualReal = realpathSync(actual);
  const expectedReal = realpathSync(expected);
  if (actualReal !== expectedReal) throw new Error(`${label} realpath mismatch:${actualReal}`);
  return actualReal;
}

export function assertNoSymlinkComponents(base, candidate) {
  const baseResolved = resolve(base);
  const target = assertWithin(baseResolved, candidate);
  const rel = relative(baseResolved, target);
  let cursor = baseResolved;
  for (const part of rel.split(sep).filter(Boolean)) {
    cursor = resolve(cursor, part);
    if (!existsSync(cursor)) break;
    if (lstatSync(cursor).isSymbolicLink()) throw new Error(`SYMLINK_COMPONENT_FORBIDDEN:${cursor}`);
  }
  return target;
}

export function secretFindings(text) {
  const patterns = [
    ["PEM_PRIVATE_KEY", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i],
    ["JWT_LIKE", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/],
    ["PROVIDER_SECRET", /\b(?:sk-|xai-|anthropic-|sb_secret_)[A-Za-z0-9_-]{12,}\b/i],
    ["SECRET_ASSIGNMENT", /\b(?:password|passwd|secret|service_role|private[_ -]?key|mnemonic|recovery[_ -]?phrase|access[_ -]?token|api[_ -]?key)\s*[:=]\s*\S+/i],
    ["DOTENV_ASSIGNMENT", /(?:^|\s)[A-Z][A-Z0-9_]{2,}=\S{8,}/],
  ];
  return patterns.filter(([, re]) => re.test(text)).map(([name]) => name);
}

export function publicError(error) {
  return (error instanceof Error ? error.message : String(error)).replace(/[\r\n\t]+/g, " ").slice(0, 500);
}

