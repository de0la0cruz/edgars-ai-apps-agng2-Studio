import { createHash } from "node:crypto";

import { canonicalizeJson, type JsonValue } from "@agng/cloud-contracts";
import type { z } from "zod";

const MAX_CANONICAL_RECORD_BYTES = 4 * 1024 * 1024;
export const CONTINUITY_CANONICAL_SERIALIZATION = "agng.sorted-key-json.exact-lf.v1" as const;

export function canonicalJson(value: JsonValue): string {
  return canonicalizeJson(value);
}

export function canonicalRecordBytes(value: JsonValue): Buffer {
  return Buffer.from(`${canonicalizeJson(value)}\n`, "utf8");
}

export function sha256Hex(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalRecordSha256(value: JsonValue): string {
  return sha256Hex(canonicalRecordBytes(value));
}

export function parseCanonicalRecord<T>(bytes: Uint8Array, schema: z.ZodType<T>): T {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_CANONICAL_RECORD_BYTES) {
    throw new TypeError("Continuity record has an invalid byte length");
  }

  const text = Buffer.from(bytes).toString("utf8");
  if (!text.endsWith("\n") || text.endsWith("\n\n") || text.includes("\r")) {
    throw new TypeError("Continuity record must have exactly one LF terminator");
  }

  let candidate: unknown;
  try {
    candidate = JSON.parse(text.slice(0, -1));
  } catch {
    throw new TypeError("Continuity record is not complete JSON");
  }

  const value = schema.parse(candidate);
  const expected = canonicalRecordBytes(value as JsonValue);
  if (!Buffer.from(bytes).equals(expected)) {
    throw new TypeError("Continuity record is not in the canonical JSON encoding");
  }
  return value;
}
