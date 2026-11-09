import { canonical } from "./canonical.mjs";
import { requireThat } from "./errors.mjs";
const SUPPORTED = new Set([
  "$schema",
  "$id",
  "$comment",
  "title",
  "description",
  "type",
  "const",
  "enum",
  "required",
  "properties",
  "additionalProperties",
  "items",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minLength",
  "maxLength",
  "pattern",
  "format",
  "minimum",
  "maximum",
  "allOf",
  "oneOf",
  "anyOf",
  "if",
  "then",
]);
export function auditSchema(s) {
  requireThat(s && typeof s === "object" && !Array.isArray(s), "UNSUPPORTED_SCHEMA");
  for (const k of Object.keys(s)) requireThat(SUPPORTED.has(k), "UNSUPPORTED_SCHEMA_KEYWORD");
  if (s.format) requireThat(["date-time", "uri"].includes(s.format), "UNSUPPORTED_SCHEMA_FORMAT");
  if (s.pattern) new RegExp(s.pattern, "u");
  if (s.properties) for (const child of Object.values(s.properties)) auditSchema(child);
  if (s.items) auditSchema(s.items);
  for (const k of ["allOf", "oneOf", "anyOf"]) if (s[k]) s[k].forEach(auditSchema);
  if (s.if) auditSchema(s.if);
  if (s.then) auditSchema(s.then);
}
export function isUtc(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value))
    return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 19) === value.slice(0, 19);
}
export function schemaValid(s, v) {
  const match = (t) =>
    t === "null"
      ? v === null
      : t === "array"
        ? Array.isArray(v)
        : t === "object"
          ? v !== null && typeof v === "object" && !Array.isArray(v)
          : t === "integer"
            ? Number.isSafeInteger(v)
            : t === "number"
              ? typeof v === "number" && Number.isFinite(v)
              : typeof v === t;
  if (s.type && !(Array.isArray(s.type) ? s.type : [s.type]).some(match)) return false;
  if ("const" in s && canonical(s.const) !== canonical(v)) return false;
  if (s.enum && !s.enum.some((x) => canonical(x) === canonical(v))) return false;
  if (s.allOf && !s.allOf.every((x) => schemaValid(x, v))) return false;
  if (s.oneOf && s.oneOf.filter((x) => schemaValid(x, v)).length !== 1) return false;
  if (s.anyOf && !s.anyOf.some((x) => schemaValid(x, v))) return false;
  if (s.if && schemaValid(s.if, v) && s.then && !schemaValid(s.then, v)) return false;
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    if (s.required && !s.required.every((k) => Object.hasOwn(v, k))) return false;
    for (const k of Object.keys(v)) {
      if (s.properties && Object.hasOwn(s.properties, k)) {
        if (!schemaValid(s.properties[k], v[k])) return false;
      } else if (s.additionalProperties === false) return false;
    }
  }
  if (Array.isArray(v)) {
    if (
      (s.minItems !== undefined && v.length < s.minItems) ||
      (s.maxItems !== undefined && v.length > s.maxItems)
    )
      return false;
    if (s.uniqueItems && new Set(v.map(canonical)).size !== v.length) return false;
    if (s.items && !v.every((x) => schemaValid(s.items, x))) return false;
  }
  if (typeof v === "string") {
    const length = [...v].length;
    if (
      (s.minLength !== undefined && length < s.minLength) ||
      (s.maxLength !== undefined && length > s.maxLength)
    )
      return false;
    if (s.pattern && !new RegExp(s.pattern, "u").test(v)) return false;
    if (s.format === "date-time" && !isUtc(v)) return false;
    if (s.format === "uri") {
      try {
        new URL(v);
      } catch {
        return false;
      }
    }
  }
  if (
    typeof v === "number" &&
    ((s.minimum !== undefined && v < s.minimum) || (s.maximum !== undefined && v > s.maximum))
  )
    return false;
  return true;
}
export function validateShape(schema, value) {
  auditSchema(schema);
  requireThat(schemaValid(schema, value), "SCHEMA_REJECTED");
  return value;
}
