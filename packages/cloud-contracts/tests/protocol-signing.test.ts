import { describe, expect, it } from "vitest";

import {
  CLOUD_PROTOCOL_VERSION,
  IncompatibleProtocolError,
  SignedBridgeRequestSchema,
  assertSupportedProtocolVersion,
  canonicalBridgeSigningPayload,
  canonicalBridgeQueryFromUrl,
  canonicalizeJson,
  isBridgeTimestampFresh,
  negotiateProtocolVersion,
  sha256Hex,
} from "../src/index.js";

const deviceId = "9f9467d1-7236-44f0-9f4c-fb3f4fc890e0";

describe("cloud protocol negotiation", () => {
  it("accepts the current protocol major and reports the exact negotiated state", () => {
    expect(negotiateProtocolVersion("1.9.7")).toEqual({
      state: "compatible",
      localVersion: CLOUD_PROTOCOL_VERSION,
      remoteVersion: "1.9.7",
      negotiatedMajor: 1,
    });
  });

  it("fails closed for malformed and unknown major versions", () => {
    expect(negotiateProtocolVersion("2.0.0")).toMatchObject({
      state: "incompatible_protocol",
      reason: "unsupported_major",
    });
    expect(negotiateProtocolVersion("next")).toMatchObject({
      state: "incompatible_protocol",
      reason: "malformed_version",
    });
    expect(() => assertSupportedProtocolVersion("2.0.0")).toThrow(IncompatibleProtocolError);
  });
});

describe("canonical request signing", () => {
  const request = {
    protocolVersion: CLOUD_PROTOCOL_VERSION,
    keyVersion: 1,
    method: "POST" as const,
    canonicalPath: "/bridge/v1/jobs/claim",
    canonicalQuery: [],
    bodySha256: "a".repeat(64),
    timestamp: "2026-07-16T16:00:00.000Z",
    nonce: "AZaz09_-AZaz09_-AZaz09_-",
    deviceId,
  };

  it("canonicalizes JSON independent of object insertion order", () => {
    expect(canonicalizeJson({ z: 1, a: { y: true, x: null } })).toBe(
      '{"a":{"x":null,"y":true},"z":1}',
    );
  });

  it("produces a stable domain-separated length-prefixed signing fixture", () => {
    const payload = new TextDecoder().decode(canonicalBridgeSigningPayload(request));
    expect(payload).toBe(
      "25:AGNG-CLOUD-BRIDGE-REQUEST|5:1.0.0|1:1|4:POST|21:/bridge/v1/jobs/claim|0:|64:" +
        `${"a".repeat(64)}|24:2026-07-16T16:00:00.000Z|24:AZaz09_-AZaz09_-AZaz09_-|36:${deviceId}`,
    );
  });

  it("accepts only sorted allowlisted canonical query parameters", () => {
    expect(
      canonicalBridgeQueryFromUrl(new URL("https://bridge.example/bridge/v1/jobs/claim?limit=5")),
    ).toEqual([{ name: "limit", value: "5" }]);
    expect(() =>
      canonicalBridgeQueryFromUrl(new URL("https://bridge.example/bridge/v1/jobs/claim?unknown=5")),
    ).toThrow();
    expect(() =>
      canonicalBridgeQueryFromUrl(
        new URL("https://bridge.example/bridge/v1/jobs/claim?limit=5&limit=6"),
      ),
    ).toThrow();
  });

  it("hashes the exact bytes and rejects extra signed-envelope fields", () => {
    expect(sha256Hex(new TextEncoder().encode("{}"))).toBe(
      "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a",
    );
    expect(
      SignedBridgeRequestSchema.safeParse({
        request,
        signature: "AZaz09_-AZaz09_-AZaz09_-",
        forgedRole: "owner",
      }).success,
    ).toBe(false);
  });

  it("rejects stale and future-dated requests outside the replay window", () => {
    const now = new Date("2026-07-16T16:05:00.000Z");
    expect(isBridgeTimestampFresh("2026-07-16T16:00:00.000Z", now)).toBe(true);
    expect(isBridgeTimestampFresh("2026-07-16T15:59:59.999Z", now)).toBe(false);
    expect(isBridgeTimestampFresh("2026-07-16T16:10:00.001Z", now)).toBe(false);
  });
});
