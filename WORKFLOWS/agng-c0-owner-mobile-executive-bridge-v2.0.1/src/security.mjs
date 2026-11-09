import { lstatSync, realpathSync, existsSync } from "node:fs";
import { resolve, relative, sep } from "node:path";
import {
  MAX_BODY_BYTES,
  MAX_ENVELOPE_BYTES,
  REQUEST_ID_RE,
  RESPONSE_STATUSES,
  SHA256_RE,
} from "./constants.mjs";
import { sha256 } from "./canonical.mjs";

const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const CONTROL_OR_BIDI_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;

export function parseStrictJson(text, label = "JSON") {
  assertNoDuplicateJsonKeys(text, label);
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${label} is malformed JSON.`);
  }
  rejectDangerousKeys(value, label);
  return value;
}

function assertNoDuplicateJsonKeys(text, label) {
  if (typeof text !== "string") throw new Error(`${label} must be text.`);
  const tokens = [];
  for (let index = 0; index < text.length;) {
    const char = text[index];
    if (/\s/.test(char)) { index += 1; continue; }
    if ('{}[]:,'.includes(char)) { tokens.push({ type: char }); index += 1; continue; }
    if (char === '"') {
      const start = index;
      index += 1;
      let escaped = false;
      for (; index < text.length; index += 1) {
        const current = text[index];
        if (escaped) { escaped = false; continue; }
        if (current === "\\") { escaped = true; continue; }
        if (current === '"') { index += 1; break; }
      }
      const raw = text.slice(start, index);
      let value;
      try { value = JSON.parse(raw); } catch { throw new Error(`${label} has an invalid string token.`); }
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
  if (Array.isArray(value)) {
    value.forEach((item, index) => rejectDangerousKeys(item, label, `${path}[${index}]`));
    return;
  }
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

export function decodeBase64urlStrict(encoded) {
  if (typeof encoded !== "string" || encoded.length === 0 || encoded.length > Math.ceil(MAX_ENVELOPE_BYTES * 4 / 3) + 8) {
    throw new Error("Response envelope encoding has an invalid length.");
  }
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("Response envelope must be unpadded base64url.");
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.length > MAX_ENVELOPE_BYTES || bytes.toString("base64url") !== encoded) {
    throw new Error("Response envelope has a non-canonical base64url encoding.");
  }
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new Error("Response envelope is not valid UTF-8.");
  return { bytes, text };
}

export function validateResponseEnvelope(envelope) {
  assertExactKeys(
    envelope,
    ["schemaVersion", "documentClass", "requestId", "requestSha256", "requestNonce", "status", "route", "body"],
    ["ownerDeviceTimeUtc"],
    "Response envelope",
  );
  if (envelope.schemaVersion !== "2.0") throw new Error("Response envelope schemaVersion must be 1.1.");
  if (envelope.documentClass !== "C0_OWNER_MOBILE_RESPONSE") throw new Error("Response envelope documentClass is invalid.");
  if (!REQUEST_ID_RE.test(envelope.requestId)) throw new Error("Response envelope requestId is invalid.");
  if (!SHA256_RE.test(envelope.requestSha256)) throw new Error("Response envelope requestSha256 is invalid.");
  if (!/^[0-9a-f]{32}$/.test(envelope.requestNonce)) throw new Error("Response envelope requestNonce is invalid.");
  if (!RESPONSE_STATUSES.includes(envelope.status)) throw new Error("Response envelope status is invalid.");
  if (typeof envelope.route !== "string" || envelope.route.length > 32) throw new Error("Response envelope route is invalid.");
  if (typeof envelope.body !== "string" || Buffer.byteLength(envelope.body, "utf8") > MAX_BODY_BYTES) {
    throw new Error("Response envelope body is invalid or too large.");
  }
  if (envelope.body.includes("\r") || CONTROL_OR_BIDI_RE.test(envelope.body)) {
    throw new Error("Response envelope body contains forbidden control or bidirectional characters.");
  }
  if (envelope.ownerDeviceTimeUtc !== undefined && !isIsoUtc(envelope.ownerDeviceTimeUtc)) {
    throw new Error("ownerDeviceTimeUtc must be an ISO-8601 UTC timestamp when present.");
  }
  return envelope;
}

// Audit/conversion parser for the legacy visible line. The SSH gateway never
// accepts this form; JSON remains authoritative. Only the first two ASCII
// delimiters are structural, so later delimiters remain exact BODY bytes.
export function parseLegacyResponseLine(line) {
  if (typeof line !== "string" || Buffer.byteLength(line, "utf8") > MAX_BODY_BYTES + 96) throw new Error("Legacy response line is invalid or too large.");
  if (line.includes("\r") || CONTROL_OR_BIDI_RE.test(line)) throw new Error("Legacy response line contains forbidden controls.");
  const first = line.indexOf("||");
  const second = first < 0 ? -1 : line.indexOf("||", first + 2);
  if (first < 1 || second < 0) throw new Error("Legacy response line requires exactly two structural delimiters.");
  const status = line.slice(0, first);
  const route = line.slice(first + 2, second);
  const body = line.slice(second + 2);
  if (!RESPONSE_STATUSES.includes(status)) throw new Error("Legacy response status is invalid.");
  if (route.length > 32) throw new Error("Legacy response route is invalid.");
  return { status, route, body };
}

export function secretFindings(text, env = process.env) {
  const findings = [];
  const patterns = [
    ["PEM_PRIVATE_KEY", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i],
    ["JWT_LIKE", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/],
    ["PROVIDER_SECRET_PREFIX", /\b(?:sk-|xai-|anthropic-|sb_secret_)[A-Za-z0-9_-]{12,}\b/i],
    ["SECRET_ASSIGNMENT", /\b(?:password|passwd|secret|service_role|private[_ -]?key|mnemonic|recovery[_ -]?phrase|access[_ -]?token|api[_ -]?key)\s*[:=]\s*\S+/i],
    ["DOTENV_ASSIGNMENT", /(?:^|\s)[A-Z][A-Z0-9_]{2,}=(?:[^\s]{8,})/],
  ];
  for (const [code, pattern] of patterns) if (pattern.test(text)) findings.push(code);
  for (const name of [
    "AGNG_PUSHOVER_TOKEN",
    "AGNG_PUSHOVER_USER",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_SECRET_KEY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "XAI_API_KEY",
  ]) {
    const value = env[name];
    if (typeof value === "string" && value.length >= 8 && text.includes(value)) findings.push(`MATCHED_ENV_${name}`);
  }
  return [...new Set(findings)].sort();
}

export function safeBodyDigest(body) {
  return { bodySha256: sha256(Buffer.from(body, "utf8")), bodyBytes: Buffer.byteLength(body, "utf8") };
}

export function isIsoUtc(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function parseTailscaleIpv4(value, label = "Tailscale IPv4") {
  if (typeof value !== "string" || !/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) throw new Error(`${label} is not canonical IPv4.`);
  const octets = value.split(".").map(Number);
  if (octets.some((octet) => octet < 0 || octet > 255) || octets.map(String).join(".") !== value) throw new Error(`${label} is not canonical IPv4.`);
  const integer = (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]) >>> 0;
  const start = (((100 * 256 + 64) * 256) * 256) >>> 0;
  const end = (((100 * 256 + 127) * 256 + 255) * 256 + 255) >>> 0;
  if (integer < start || integer > end) throw new Error(`${label} is outside Tailscale CGNAT 100.64.0.0/10.`);
  return value;
}

export function assertSafeDisplayText(value, label, maxBytes) {
  if (typeof value !== "string" || value.length === 0 || Buffer.byteLength(value, "utf8") > maxBytes || /[\r\n]/.test(value) || CONTROL_OR_BIDI_RE.test(value)) {
    throw new Error(`${label} must be bounded single-line text without controls.`);
  }
  return value;
}

export function assertSafeMultilineText(value, label, maxBytes) {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > maxBytes || value.includes("\r") || CONTROL_OR_BIDI_RE.test(value)) throw new Error(`${label} contains forbidden or oversized text.`);
  return value;
}

export function assertSafeRequestId(value) {
  if (!REQUEST_ID_RE.test(value)) throw new Error("INVALID_REQUEST_ID");
  return value;
}

export function assertExactRealpath(actual, expected, label = "path") {
  const actualReal = realpathSync(actual);
  const expectedReal = realpathSync(expected);
  if (actualReal !== expectedReal) throw new Error(`${label} realpath mismatch: ${actualReal}`);
  return actualReal;
}

export function assertWithin(base, candidate, label = "path") {
  const baseResolved = resolve(base);
  const candidateResolved = resolve(candidate);
  const rel = relative(baseResolved, candidateResolved);
  if (rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep))) return candidateResolved;
  throw new Error(`${label} escapes the configured base.`);
}

export function assertNoSymlinkComponents(base, candidate) {
  const baseResolved = resolve(base);
  const candidateResolved = assertWithin(baseResolved, candidate);
  const rel = relative(baseResolved, candidateResolved);
  let cursor = baseResolved;
  for (const component of rel.split(sep).filter(Boolean)) {
    cursor = resolve(cursor, component);
    if (!existsSync(cursor)) break;
    if (lstatSync(cursor).isSymbolicLink()) throw new Error(`Symlink component is forbidden: ${cursor}`);
  }
  return candidateResolved;
}

export function publicError(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/[\r\n\t]+/g, " ").slice(0, 500);
}
