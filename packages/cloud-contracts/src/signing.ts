import { createHash } from "node:crypto";

import { z } from "zod";

import {
  Base64UrlSchema,
  IsoDateTimeSchema,
  KeyVersionSchema,
  NonceSchema,
  Sha256HexSchema,
  UuidSchema,
} from "./primitives.js";
import { SupportedProtocolVersionSchema } from "./protocol.js";

export type JsonPrimitive = boolean | number | string | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export const DEFAULT_BRIDGE_MAX_CLOCK_SKEW_SECONDS = 300;

const CanonicalPathSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^\/bridge\/v1(?:\/[A-Za-z0-9._~-]+)*$/, "Expected a canonical /bridge/v1 path")
  .refine((path) => !path.includes(".."), "Path traversal segments are not permitted");

export const BridgeQueryParameterNameSchema = z.enum([
  "after_sequence",
  "cursor",
  "limit",
  "wait_seconds",
]);
const BridgeQueryParameterValueSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._~-]+$/, "Expected an opaque canonical query value");
export const BridgeCanonicalQueryParameterSchema = z
  .object({
    name: BridgeQueryParameterNameSchema,
    value: BridgeQueryParameterValueSchema,
  })
  .strict();
export const BridgeCanonicalQuerySchema = z
  .array(BridgeCanonicalQueryParameterSchema)
  .max(8)
  .superRefine((parameters, context) => {
    const keys = parameters.map(({ name, value }) => `${name}\u0000${value}`);
    if (new Set(parameters.map(({ name }) => name)).size !== parameters.length) {
      context.addIssue({ code: "custom", message: "Canonical query names cannot repeat" });
    }
    if (keys.some((key, index) => index > 0 && key <= keys[index - 1]!)) {
      context.addIssue({
        code: "custom",
        message: "Canonical query parameters must be strictly sorted by name and value",
      });
    }
  });

export const BridgeHttpMethodSchema = z.enum(["DELETE", "GET", "PATCH", "POST", "PUT"]);

export const BridgeCanonicalRequestSchema = z
  .object({
    protocolVersion: SupportedProtocolVersionSchema,
    keyVersion: KeyVersionSchema,
    method: BridgeHttpMethodSchema,
    canonicalPath: CanonicalPathSchema,
    canonicalQuery: BridgeCanonicalQuerySchema,
    bodySha256: Sha256HexSchema,
    timestamp: IsoDateTimeSchema,
    nonce: NonceSchema,
    deviceId: UuidSchema,
  })
  .strict();

export const SignedBridgeRequestSchema = z
  .object({
    request: BridgeCanonicalRequestSchema,
    signature: Base64UrlSchema,
  })
  .strict();

export type BridgeCanonicalRequest = z.infer<typeof BridgeCanonicalRequestSchema>;
export type SignedBridgeRequest = z.infer<typeof SignedBridgeRequestSchema>;

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Canonical JSON for hashes/idempotency only. Request authentication still hashes the exact
 * transported body bytes, so parsing and reserializing a body cannot validate a signature.
 */
export function canonicalizeJson(value: JsonValue): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError("Canonical JSON does not permit non-finite numbers");
    }
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalizeJson(entry)).join(",")}]`;
  }

  const entries = Object.entries(value).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `{${entries
    .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalizeJson(entry)}`)
    .join(",")}}`;
}

/**
 * Stable, domain-separated signing payload. All fields are schema-validated first and encoded
 * as length-prefixed UTF-8 strings to prevent delimiter or cross-protocol ambiguity.
 */
export function canonicalBridgeSigningPayload(input: BridgeCanonicalRequest): Uint8Array {
  const request = BridgeCanonicalRequestSchema.parse(input);
  const fields = [
    "AGNG-CLOUD-BRIDGE-REQUEST",
    request.protocolVersion,
    String(request.keyVersion),
    request.method,
    request.canonicalPath,
    canonicalBridgeQueryString(request.canonicalQuery),
    request.bodySha256,
    request.timestamp,
    request.nonce,
    request.deviceId,
  ];
  const canonical = fields.map((field) => `${Buffer.byteLength(field, "utf8")}:${field}`).join("|");
  return new TextEncoder().encode(canonical);
}

/** Serialize only schema-allowlisted, pre-sorted query parameters. Empty query is the empty string. */
export function canonicalBridgeQueryString(
  input: z.input<typeof BridgeCanonicalQuerySchema>,
): string {
  const parameters = BridgeCanonicalQuerySchema.parse(input);
  return parameters
    .map(({ name, value }) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
    .join("&");
}

/** Parse a request URL's query while rejecting unknown, repeated, or non-canonical parameters. */
export function canonicalBridgeQueryFromUrl(url: URL): z.infer<typeof BridgeCanonicalQuerySchema> {
  const parameters = [...url.searchParams.entries()].map(([name, value]) => ({ name, value }));
  const parsed = BridgeCanonicalQuerySchema.parse(parameters);
  if (url.search !== (parsed.length === 0 ? "" : `?${canonicalBridgeQueryString(parsed)}`)) {
    throw new TypeError("Request query is not in canonical allowlisted form");
  }
  return parsed;
}

/** Both stale and future-dated requests fail the same bounded replay-window check. */
export function isBridgeTimestampFresh(
  timestamp: string,
  now: Date = new Date(),
  maxClockSkewSeconds = DEFAULT_BRIDGE_MAX_CLOCK_SKEW_SECONDS,
): boolean {
  const parsed = IsoDateTimeSchema.safeParse(timestamp);
  if (!parsed.success || !Number.isInteger(maxClockSkewSeconds) || maxClockSkewSeconds <= 0) {
    return false;
  }

  const deltaMilliseconds = Math.abs(now.getTime() - Date.parse(parsed.data));
  return deltaMilliseconds <= maxClockSkewSeconds * 1_000;
}
