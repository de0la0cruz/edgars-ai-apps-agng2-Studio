import { z } from "zod";

export const CLOUD_PROTOCOL_VERSION = "1.0.0" as const;
export const CLOUD_PROTOCOL_MAJOR = 1 as const;

const SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export const ProtocolVersionSchema = z
  .string()
  .max(32)
  .regex(SEMVER_PATTERN, "Expected a stable major.minor.patch protocol version");

export const SupportedProtocolVersionSchema = ProtocolVersionSchema.refine(
  (version) => protocolMajor(version) === CLOUD_PROTOCOL_MAJOR,
  `Unsupported protocol major; this build accepts major ${CLOUD_PROTOCOL_MAJOR}`,
);

export const ProtocolCompatibilitySchema = z.discriminatedUnion("state", [
  z
    .object({
      state: z.literal("compatible"),
      localVersion: ProtocolVersionSchema,
      remoteVersion: ProtocolVersionSchema,
      negotiatedMajor: z.literal(CLOUD_PROTOCOL_MAJOR),
    })
    .strict(),
  z
    .object({
      state: z.literal("incompatible_protocol"),
      localVersion: ProtocolVersionSchema,
      remoteVersion: z.string().max(64),
      supportedMajor: z.literal(CLOUD_PROTOCOL_MAJOR),
      reason: z.enum(["malformed_version", "unsupported_major"]),
    })
    .strict(),
]);

export type ProtocolCompatibility = z.infer<typeof ProtocolCompatibilitySchema>;

export class IncompatibleProtocolError extends Error {
  readonly code = "incompatible_protocol";

  constructor(
    readonly remoteVersion: string,
    readonly reason: "malformed_version" | "unsupported_major",
  ) {
    super(
      reason === "malformed_version"
        ? "The remote protocol version is malformed"
        : `Protocol major ${String(safeProtocolMajor(remoteVersion) ?? "unknown")} is not supported`,
    );
    this.name = "IncompatibleProtocolError";
  }
}

export function protocolMajor(version: string): number {
  const match = SEMVER_PATTERN.exec(version);
  if (!match) {
    throw new IncompatibleProtocolError(version, "malformed_version");
  }

  return Number(match[1]);
}

function safeProtocolMajor(version: string): number | undefined {
  const match = SEMVER_PATTERN.exec(version);
  return match ? Number(match[1]) : undefined;
}

export function negotiateProtocolVersion(remoteVersion: string): ProtocolCompatibility {
  const parsed = ProtocolVersionSchema.safeParse(remoteVersion);
  if (!parsed.success) {
    return {
      state: "incompatible_protocol",
      localVersion: CLOUD_PROTOCOL_VERSION,
      remoteVersion: remoteVersion.slice(0, 64),
      supportedMajor: CLOUD_PROTOCOL_MAJOR,
      reason: "malformed_version",
    };
  }

  if (protocolMajor(parsed.data) !== CLOUD_PROTOCOL_MAJOR) {
    return {
      state: "incompatible_protocol",
      localVersion: CLOUD_PROTOCOL_VERSION,
      remoteVersion: parsed.data,
      supportedMajor: CLOUD_PROTOCOL_MAJOR,
      reason: "unsupported_major",
    };
  }

  return {
    state: "compatible",
    localVersion: CLOUD_PROTOCOL_VERSION,
    remoteVersion: parsed.data,
    negotiatedMajor: CLOUD_PROTOCOL_MAJOR,
  };
}

export function assertSupportedProtocolVersion(remoteVersion: string): void {
  const compatibility = negotiateProtocolVersion(remoteVersion);
  if (compatibility.state !== "compatible") {
    throw new IncompatibleProtocolError(remoteVersion, compatibility.reason);
  }
}

export type ProtocolVersion = z.infer<typeof ProtocolVersionSchema>;
