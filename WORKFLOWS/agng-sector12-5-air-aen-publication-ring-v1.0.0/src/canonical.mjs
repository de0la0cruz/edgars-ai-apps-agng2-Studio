import { createHash, randomBytes } from "node:crypto";

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stableValue(value[key]);
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return `${JSON.stringify(stableValue(value))}\n`;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function randomHex(bytes = 16) {
  return randomBytes(bytes).toString("hex");
}

export function canonicalDigest(value) {
  return sha256(canonicalJson(value));
}

export function decodeCanonicalBase64(value, label = "base64 bytes") {
  if (typeof value !== "string" || value.length === 0 || value.length > 2_000_000) throw new Error(`${label} invalid.`);
  const bytes = Buffer.from(value, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== value) throw new Error(`${label} is not canonical base64.`);
  return bytes;
}
