import { createHash } from "node:crypto";
import { requireThat } from "./errors.mjs";
export const LIMITS = Object.freeze({ bytes: 1048576, depth: 32, nodes: 20000, items: 100 });
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function validString(value) {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = value.charCodeAt(++i);
      requireThat(n >= 0xdc00 && n <= 0xdfff, "INVALID_UNICODE");
    } else requireThat(c < 0xdc00 || c > 0xdfff, "INVALID_UNICODE");
  }
  return value;
}
// Bounded recursive descent: duplicate decoded keys are rejected before object creation.
export function parseStrict(input) {
  const bytes = typeof input === "string" ? Buffer.from(validString(input)) : Buffer.from(input);
  requireThat(bytes.length <= LIMITS.bytes, "BYTE_BUDGET_EXCEEDED");
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    requireThat(false, "INVALID_UTF8");
  }
  let pos = 0,
    nodes = 0;
  function space() {
    while (pos < text.length && /[\x20\t\r\n]/.test(text[pos])) pos++;
  }
  function string() {
    requireThat(text[pos] === '"', "INVALID_JSON");
    const start = pos++;
    while (pos < text.length) {
      const ch = text[pos++];
      if (ch === '"') {
        try {
          return validString(JSON.parse(text.slice(start, pos)));
        } catch (e) {
          requireThat(false, e.code ?? "INVALID_JSON");
        }
      }
      if (ch === "\\") {
        requireThat(pos < text.length, "INVALID_JSON");
        pos++;
      } else requireThat(ch.charCodeAt(0) >= 32, "INVALID_JSON");
    }
    requireThat(false, "INVALID_JSON");
  }
  function value(depth) {
    requireThat(depth <= LIMITS.depth && ++nodes <= LIMITS.nodes, "STRUCTURE_BUDGET_EXCEEDED");
    space();
    const ch = text[pos];
    if (ch === '"') return string();
    if (ch === "{" || ch === "[") {
      const object = ch === "{",
        out = object ? Object.create(null) : [],
        end = object ? "}" : "]";
      pos++;
      space();
      if (text[pos] === end) {
        pos++;
        return out;
      }
      let count = 0;
      const keys = new Set();
      while (pos < text.length) {
        requireThat(++count <= LIMITS.nodes, "STRUCTURE_BUDGET_EXCEEDED");
        space();
        if (object) {
          const key = string();
          requireThat(!keys.has(key), "DUPLICATE_JSON_KEY");
          keys.add(key);
          requireThat(
            !["__proto__", "constructor", "prototype"].includes(key),
            "UNSAFE_OBJECT_KEY",
          );
          space();
          requireThat(text[pos++] === ":", "INVALID_JSON");
          out[key] = value(depth + 1);
        } else out.push(value(depth + 1));
        space();
        const sep = text[pos++];
        if (sep === end) return out;
        requireThat(sep === ",", "INVALID_JSON");
      }
      requireThat(false, "INVALID_JSON");
    }
    for (const [token, result] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ])
      if (text.startsWith(token, pos)) {
        pos += token.length;
        return result;
      }
    const m = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(pos));
    requireThat(Boolean(m), "INVALID_JSON");
    pos += m[0].length;
    const n = Number(m[0]);
    requireThat(Number.isFinite(n), "NONFINITE_NUMBER");
    return n;
  }
  const result = value(0);
  space();
  requireThat(pos === text.length, "INVALID_JSON");
  return result;
}
// JCS: ECMAScript primitive encoding, UTF-16 key sort, no Unicode normalization.
// Deliberately accepts only plain, bounded JSON data, never getters/toJSON/classes.
export function canonical(value) {
  let nodes = 0;
  const seen = new Set();
  function encode(v, depth) {
    requireThat(++nodes <= LIMITS.nodes && depth <= LIMITS.depth, "STRUCTURE_BUDGET_EXCEEDED");
    if (v === null || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "string") return JSON.stringify(validString(v));
    if (typeof v === "number") {
      requireThat(Number.isFinite(v), "NONFINITE_NUMBER");
      return JSON.stringify(v);
    }
    requireThat(typeof v === "object" && !seen.has(v), "NON_JSON_VALUE");
    seen.add(v);
    const proto = Object.getPrototypeOf(v);
    requireThat(Array.isArray(v) || proto === Object.prototype || proto === null, "NON_JSON_VALUE");
    const descriptors = Object.getOwnPropertyDescriptors(v);
    requireThat(
      Reflect.ownKeys(v).every((k) => typeof k === "string"),
      "NON_JSON_VALUE",
    );
    for (const [k, d] of Object.entries(descriptors)) {
      requireThat(!d.get && !d.set, "NON_JSON_VALUE");
      requireThat(!["__proto__", "constructor", "prototype"].includes(k), "UNSAFE_OBJECT_KEY");
    }
    let result;
    if (Array.isArray(v)) {
      requireThat(
        Object.getOwnPropertyNames(v).length === v.length + 1 &&
          Array.from({ length: v.length }, (_, i) => Object.hasOwn(v, String(i))).every(Boolean),
        "NON_JSON_VALUE",
      );
      result = "[" + v.map((x) => encode(x, depth + 1)).join(",") + "]";
    } else
      result =
        "{" +
        Object.keys(v)
          .sort()
          .map((k) => JSON.stringify(validString(k)) + ":" + encode(v[k], depth + 1))
          .join(",") +
        "}";
    seen.delete(v);
    return result;
  }
  const out = encode(value, 0);
  requireThat(Buffer.byteLength(out) <= LIMITS.bytes, "BYTE_BUDGET_EXCEEDED");
  return out;
}
export const payloadDigest = (value) => digest(canonical(value));
