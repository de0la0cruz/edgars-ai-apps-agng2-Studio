import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";

export function nowIso() {
  return new Date().toISOString();
}

export function id(prefix) {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}

export function nonce() {
  return randomBytes(24).toString("base64url");
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableValue(value[key])]),
    );
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(stableValue(value));
}

export function parseJsonObject(value, label = "JSON") {
  let parsed;
  try {
    parsed = typeof value === "string" ? JSON.parse(value) : value;
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  return parsed;
}

export function asCanonicalBytes(value, label = "payload") {
  const parsed = parseJsonObject(value, label);
  const bytes = canonicalJson(parsed);
  return { parsed, bytes, digest: sha256(bytes) };
}

export function normalizeResource(resource) {
  if (typeof resource !== "string" || resource.trim() === "") {
    throw new Error("Custody resource must be a non-empty string.");
  }
  const trimmed = resource.trim();
  const separator = trimmed.indexOf(":");
  if (separator < 1) {
    throw new Error(
      "Custody resource must have a namespace, for example fs:/repo/src or service:supabase.",
    );
  }
  const namespace = trimmed.slice(0, separator).toLowerCase();
  let target = trimmed.slice(separator + 1);
  if (namespace === "fs") {
    target = path.posix.normalize(target.replaceAll("\\", "/"));
    if (!target.startsWith("/")) target = `/${target}`;
  }
  return `${namespace}:${target}`;
}

export function resourcesOverlap(a, b) {
  const [aNs, ...aRest] = a.split(":");
  const [bNs, ...bRest] = b.split(":");
  if (aNs !== bNs) return false;
  const aTarget = aRest.join(":");
  const bTarget = bRest.join(":");
  if (aNs !== "fs") return aTarget === bTarget || aTarget === "*" || bTarget === "*";
  const withSlash = (value) => (value.endsWith("/") ? value : `${value}/`);
  return (
    aTarget === bTarget ||
    withSlash(aTarget).startsWith(withSlash(bTarget)) ||
    withSlash(bTarget).startsWith(withSlash(aTarget))
  );
}

export function modesConflict(a, b) {
  return !(a === "READ" && b === "READ");
}

export function redact(text) {
  return String(text ?? "")
    .replace(/(bearer\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(
      /([A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Z0-9_]*\s*[=:]\s*)[^\s,}"']+/gi,
      "$1[REDACTED]",
    )
    .slice(0, 12_000);
}

export function textResult(value, isError = false) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: "text", text }],
    ...(isError ? { isError: true } : {}),
  };
}
