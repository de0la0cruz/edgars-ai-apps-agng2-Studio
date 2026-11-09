import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, open, readdir, realpath, type FileHandle } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import {
  AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
  a2PrelaunchCandidateSchema,
  type A2EvidenceReference,
  type A2PrelaunchCandidate,
} from "../../aen-config/src/a2-schemas.js";
import releaseContract from "../../../aen/release/contracts/d1a-release-contract.v1.json" with { type: "json" };
import {
  assertSecureRootSessionStable,
  openSecureRootSession,
  resolveWithinRuntimeRoot,
  type SecureRootSession,
} from "./filesystem.js";
import type { RuntimeRootPolicy } from "./schemas.js";

const OWNER_DIRECTORY_MODE = 0o700;
const OWNER_EVIDENCE_MODE = 0o600;
const OWNER_EXECUTABLE_MODE = 0o700;
const MAX_INVENTORY_BYTES = 4 * 1024 * 1024;
const MAX_INVENTORY_ENTRIES = 4_096;
const MAX_TOTAL_CAPTURE_BYTES = 1024 * 1024 * 1024;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const GIT_OBJECT_PATTERN = /^[a-f0-9]{40}$/u;
const SAFE_RELATIVE_PATH_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/u;
const RELEASE_DIRECTORY = "release";
const RELEASE_MANIFEST_NAME = "evidence-manifest.v1.json";
const RELEASE_MANIFEST_PATH = `${RELEASE_DIRECTORY}/${RELEASE_MANIFEST_NAME}`;
const RELEASE_CONTRACT_PATHS = Object.freeze(
  [...releaseContract.mandatoryEvidence].sort(compareUtf8),
);
const RELEASE_PAYLOAD_PATHS = Object.freeze(
  RELEASE_CONTRACT_PATHS.filter((filePath) => filePath !== RELEASE_MANIFEST_NAME),
);
const RELEASE_BINARY_NAMES = Object.freeze(["aend", "aen-process-probe", "aen-provision"]);
const RELEASE_ENTRYPOINT_PACKAGES = Object.freeze([
  "./cmd/aend",
  "./cmd/aen-process-probe",
  "./cmd/aen-provision",
]);
const RELEASE_HELPER_BINDINGS = Object.freeze([
  Object.freeze({
    name: "aen-process-probe",
    package: "./cmd/aen-process-probe",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-process-probe",
    packagesFile: "aen-process-probe.go-packages.json",
    versionFile: "aen-process-probe.go-version-m.txt",
  }),
  Object.freeze({
    name: "aen-provision",
    package: "./cmd/aen-provision",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-provision",
    packagesFile: "aen-provision.go-packages.json",
    versionFile: "aen-provision.go-version-m.txt",
  }),
]);
const RELEASE_EXECUTABLE_PATHS = new Set(
  ["build-a", "build-b"].flatMap((lane) =>
    RELEASE_BINARY_NAMES.map((binary) => `${RELEASE_DIRECTORY}/${lane}/${binary}`),
  ),
);
const OVERLAY_KIND_BY_PATH = Object.freeze({
  "overlay/source-lock.v1.json": "SOURCE_LOCK",
  "overlay/go.sum": "GO_SUM",
  "overlay/genesis/template.json": "GENESIS_TEMPLATE",
  "overlay/genesis/resolved.json": "RESOLVED_GENESIS",
  "overlay/manifests/network.json": "NETWORK_MANIFEST",
  "overlay/manifests/native-asset.json": "NATIVE_ASSET_MANIFEST",
  "overlay/manifests/address-mapping.json": "ADDRESS_MAPPING_EVIDENCE",
  "overlay/manifests/economic.json": "ECONOMIC_MANIFEST",
  "overlay/operator/compiled-surface.json": "COMPILED_SURFACE",
  "overlay/operator/supervisor.json": "SUPERVISOR_EVIDENCE",
  "overlay/operator/runtime-root-policy.json": "RUNTIME_ROOT_POLICY_EVIDENCE",
} as const);
const OVERLAY_PATHS = Object.freeze(Object.keys(OVERLAY_KIND_BY_PATH).sort(compareUtf8));
const CLOSED_BUILDER_STATUSES = new Set([
  "CLOSED_EXACT_BUILDER_IMAGE_SCAN_ZERO_FINDINGS_LICENSE_INPUT_SET_BOUND_NON_ACTIVATING",
  "CLOSED_EXACT_BUILDER_IMAGE_SCAN_NO_HIGHER_THAN_MODERATE_LICENSE_INPUT_SET_BOUND_NON_ACTIVATING",
]);
const BINARY_SECURITY_EVIDENCE_PATHS = [
  "binary.sbom.spdx.json",
  "closed-scanner-evidence.v1.json",
  "license-closure.v1.json",
  "scanner-capsule.v1.json",
  "scanner-execution.v1.json",
  "scanner-security-evidence.v1.json",
].sort(compareUtf8);
const HELPER_SECURITY_EVIDENCE_PATH = "helper-binary-scanner-evidence.v1.json";
const BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS = [
  "builder-image-acquisition.v1.json",
  "builder-image-advisory-closure.v1.json",
  "builder-image-closed-scanner-evidence.v1.json",
  "builder-image-license-inventory.v1.json",
  "builder-image-scanner-capsule.v1.json",
  "builder-image-scanner-execution.v1.json",
  "builder-image.sbom.v1.json",
].sort(compareUtf8);
const RELEASE_SCANNER_PROJECTION_PATHS = new Set([
  "binary.sbom.spdx.json",
  "closed-scanner-evidence.v1.json",
  HELPER_SECURITY_EVIDENCE_PATH,
  "invocation-gitleaks.v1.json",
  "invocation-govuln.v1.json",
  "invocation-govuln-aen-process-probe.v1.json",
  "invocation-govuln-aen-provision.v1.json",
  "invocation-osv.v1.json",
  "invocation-syft.v1.json",
  "invocation-syft-aen-process-probe.v1.json",
  "invocation-syft-aen-provision.v1.json",
  "license-capsule.v1.json",
  "license-closure.v1.json",
  "osv-alpine-archive-review.v1.json",
  "scanner-capsule.v1.json",
  "scanner-database-capsule.v1.json",
  "scanner-execution.v1.json",
  "scanner-security-evidence.v1.json",
  "scanner-source-bundle.v1.json",
]);
const RELEASE_BUILDER_PROJECTION_PATHS = new Set([
  ...BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
  "invocation-builder-image-advisory-scan.v1.json",
  "invocation-builder-image-sbom.v1.json",
]);
const CANONICAL_ROLE_PATHS: Readonly<Record<A2PrelaunchEvidenceRole, string>> = Object.freeze({
  cleanTreeEvidence: "release/source-binding.v1.json",
  sourceSet: "overlay/source-lock.v1.json",
  builderImageAcquisition: "release/builder-image-acquisition.v1.json",
  toolchainEvidence: "release/host-toolchain.v1.json",
  moduleGraph: "release/build-a/go-modules.json",
  goSum: "overlay/go.sum",
  builderImageSbom: "release/builder-image.sbom.v1.json",
  builderImageLicenseInventory: "release/builder-image-license-inventory.v1.json",
  builderImageAdvisoryClosure: "release/builder-image-advisory-closure.v1.json",
  binarySbom: "release/binary.sbom.spdx.json",
  licenseClosure: "release/license-closure.v1.json",
  advisoryClosure: "release/scanner-security-evidence.v1.json",
  releaseSecurityClosure: "release/release-security-closure.v1.json",
  twoBuildReceipt: "release/two-build-execution.v1.json",
  genesisTemplate: "overlay/genesis/template.json",
  resolvedGenesis: "overlay/genesis/resolved.json",
  networkManifest: "overlay/manifests/network.json",
  nativeAssetManifest: "overlay/manifests/native-asset.json",
  addressMappingEvidence: "overlay/manifests/address-mapping.json",
  economicManifest: "overlay/manifests/economic.json",
  compiledSurface: "overlay/operator/compiled-surface.json",
  secretScanReceipt: "release/scanner-security-evidence.v1.json",
  supervisorEvidence: "overlay/operator/supervisor.json",
  runtimeRootPolicyEvidence: "overlay/operator/runtime-root-policy.json",
});
const CANONICAL_NODE_BINARY_PATH = "release/build-a/aend";
const CANONICAL_INVENTORY_PATH = "a2-prelaunch-inventory.v1.json";
const FORBIDDEN_COMPILED_PREFIXES = [
  "cosmossdk.io/",
  "github.com/cosmos/cosmos-sdk",
  "github.com/cosmos/ibc-go",
  "github.com/cosmos/evm",
  "github.com/ethereum/go-ethereum",
];
const ROLE_INVENTORY_KINDS: Readonly<
  Partial<Record<A2PrelaunchEvidenceRole, ReadonlySet<string>>>
> = {
  cleanTreeEvidence: new Set(["RELEASE_RECEIPT"]),
  sourceSet: new Set(["SOURCE_LOCK"]),
  builderImageAcquisition: new Set(["BUILDER_IMAGE_SCANNER_PROJECTION"]),
  toolchainEvidence: new Set(["RELEASE_RECEIPT"]),
  moduleGraph: new Set(["BUILD_A_ARTIFACT"]),
  goSum: new Set(["GO_SUM"]),
  builderImageSbom: new Set(["BUILDER_IMAGE_SCANNER_PROJECTION"]),
  builderImageLicenseInventory: new Set(["BUILDER_IMAGE_SCANNER_PROJECTION"]),
  builderImageAdvisoryClosure: new Set(["BUILDER_IMAGE_SCANNER_PROJECTION"]),
  binarySbom: new Set(["SCANNER_PROJECTION"]),
  licenseClosure: new Set(["SCANNER_PROJECTION"]),
  advisoryClosure: new Set(["SCANNER_PROJECTION"]),
  releaseSecurityClosure: new Set(["RELEASE_SECURITY_CLOSURE"]),
  twoBuildReceipt: new Set(["RELEASE_RECEIPT"]),
  genesisTemplate: new Set(["GENESIS_TEMPLATE"]),
  resolvedGenesis: new Set(["RESOLVED_GENESIS"]),
  networkManifest: new Set(["NETWORK_MANIFEST"]),
  nativeAssetManifest: new Set(["NATIVE_ASSET_MANIFEST"]),
  addressMappingEvidence: new Set(["ADDRESS_MAPPING_EVIDENCE"]),
  economicManifest: new Set(["ECONOMIC_MANIFEST"]),
  compiledSurface: new Set(["COMPILED_SURFACE"]),
  secretScanReceipt: new Set(["SCANNER_PROJECTION"]),
  supervisorEvidence: new Set(["SUPERVISOR_EVIDENCE"]),
  runtimeRootPolicyEvidence: new Set(["RUNTIME_ROOT_POLICY_EVIDENCE"]),
};

const safeInventoryPathSchema = z
  .string()
  .min(1)
  .max(240)
  .regex(SAFE_RELATIVE_PATH_PATTERN)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.includes("//") &&
      !value.includes("\\") &&
      value.split("/").every((component) => component !== "." && component !== ".."),
    { message: "inventory path must be normalized, relative, and traversal-free" },
  );

const inventoryEntrySchema = z
  .object({
    path: safeInventoryPathSchema,
    bytes: z.number().int().nonnegative().max(536_870_912),
    sha256: z.string().regex(SHA256_PATTERN),
    kind: z.string().regex(/^[A-Z][A-Z0-9_]*$/u),
  })
  .strict();

const inventoryFilesSchema = z
  .array(inventoryEntrySchema)
  .min(1)
  .max(MAX_INVENTORY_ENTRIES)
  .superRefine((files, context) => {
    const paths = files.map((entry) => entry.path);
    if (new Set(paths).size !== paths.length) {
      context.addIssue({ code: "custom", message: "inventory paths must be unique" });
    }
    const sorted = [...paths].sort(compareUtf8);
    if (JSON.stringify(paths) !== JSON.stringify(sorted)) {
      context.addIssue({ code: "custom", message: "inventory paths must be canonically sorted" });
    }
  });

const releaseManifestReferenceSchema = inventoryEntrySchema.extend({
  path: z.literal(RELEASE_MANIFEST_PATH),
  bytes: z.number().int().positive().max(536_870_912),
  kind: z.literal("RELEASE_EVIDENCE_MANIFEST"),
});

const releaseEvidenceInventorySchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.d1a.evidence-manifest.v1"),
    status: z.literal("CLOSED_DIRECTORY_INVENTORY_EXCLUDING_SELF"),
    releaseId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/u),
    sourceCommit: z.string().regex(GIT_OBJECT_PATTERN),
    sourceTree: z.string().regex(GIT_OBJECT_PATTERN),
    sourceSetSha256: z.string().regex(SHA256_PATTERN),
    files: inventoryFilesSchema,
    activationAuthority: z.literal("NONE_UNTIL_HIGHER_LEVEL_ATTESTATION"),
  })
  .strict()
  .superRefine((manifest, context) => {
    const paths = manifest.files.map((entry) => entry.path);
    if (JSON.stringify(paths) !== JSON.stringify(RELEASE_PAYLOAD_PATHS)) {
      context.addIssue({
        code: "custom",
        path: ["files"],
        message: "release manifest paths must equal the authoritative release contract",
      });
    }
    manifest.files.forEach((entry, index) => {
      if (entry.kind !== releaseEvidenceKind(entry.path)) {
        context.addIssue({
          code: "custom",
          path: ["files", index, "kind"],
          message: "release manifest kind differs from the authoritative materializer",
        });
      }
    });
  });

const a2PrelaunchInventorySchema = z
  .object({
    schemaVersion: z.literal(1),
    kind: z.literal("agng.aen.a2.prelaunch-evidence-inventory.v1"),
    status: z.literal("CLOSED_PRELAUNCH_ATTESTATION_INVENTORY"),
    releaseRootIdentity: z.string().regex(/^agng-aen-d1a-[a-z0-9][a-z0-9._-]{0,95}$/u),
    sourceCommit: z.string().regex(GIT_OBJECT_PATTERN),
    sourceTree: z.string().regex(GIT_OBJECT_PATTERN),
    binarySha256: z.string().regex(SHA256_PATTERN),
    resolvedGenesisSha256: z.string().regex(SHA256_PATTERN),
    releaseManifest: releaseManifestReferenceSchema,
    files: inventoryFilesSchema,
    activationAuthority: z.literal("NONE"),
  })
  .strict();

export const A2PointOfUseInventorySchema = a2PrelaunchInventorySchema;
export type A2PointOfUseInventory = z.infer<typeof A2PointOfUseInventorySchema>;
export type A2PointOfUseInventoryEntry = z.infer<typeof inventoryEntrySchema>;

export interface ComposeA2PrelaunchEvidenceInventoryInput {
  readonly releaseRootIdentity: string;
  readonly releaseManifestBody: Buffer;
  readonly overlayFiles: readonly A2PointOfUseInventoryEntry[];
}

export const A2_POINT_OF_USE_ERROR_CODES = [
  "AEN_A2_CANDIDATE_SCHEMA_INVALID",
  "AEN_A2_EVIDENCE_ROOT_INVALID",
  "AEN_A2_EVIDENCE_ROOT_BINDING_MISMATCH",
  "AEN_A2_INVENTORY_INVALID",
  "AEN_A2_INVENTORY_MISMATCH",
  "AEN_A2_EVIDENCE_PATH_INVALID",
  "AEN_A2_EVIDENCE_TYPE_INVALID",
  "AEN_A2_EVIDENCE_OWNER_INVALID",
  "AEN_A2_EVIDENCE_MODE_INVALID",
  "AEN_A2_EVIDENCE_LINK_INVALID",
  "AEN_A2_EVIDENCE_BYTES_MISMATCH",
  "AEN_A2_EVIDENCE_RACE_DETECTED",
  "AEN_A2_RECEIPT_SEMANTICS_INVALID",
  "AEN_A2_MATERIALIZATION_CLOSED",
] as const;
export type A2PointOfUseErrorCode = (typeof A2_POINT_OF_USE_ERROR_CODES)[number];

export class A2PointOfUseError extends Error {
  readonly code: A2PointOfUseErrorCode;

  constructor(code: A2PointOfUseErrorCode, detail: string, cause?: unknown) {
    super(`${code}: ${detail}`, cause === undefined ? undefined : { cause });
    this.name = "A2PointOfUseError";
    this.code = code;
  }
}

function fail(code: A2PointOfUseErrorCode, detail: string, cause?: unknown): never {
  throw new A2PointOfUseError(code, detail, cause);
}

function assert(
  condition: boolean,
  code: A2PointOfUseErrorCode,
  detail: string,
): asserts condition {
  if (!condition) fail(code, detail);
}

function compareUtf8(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

function releaseEvidenceKind(filePath: string): string {
  if (RELEASE_SCANNER_PROJECTION_PATHS.has(filePath)) return "SCANNER_PROJECTION";
  if (RELEASE_BUILDER_PROJECTION_PATHS.has(filePath)) {
    return "BUILDER_IMAGE_SCANNER_PROJECTION";
  }
  if (filePath === "release-security-closure.v1.json") return "RELEASE_SECURITY_CLOSURE";
  if (filePath.startsWith("build-a/")) return "BUILD_A_ARTIFACT";
  if (filePath.startsWith("build-b/")) return "BUILD_B_ARTIFACT";
  return "RELEASE_RECEIPT";
}

if (
  RELEASE_CONTRACT_PATHS.length !== 78 ||
  RELEASE_PAYLOAD_PATHS.length !== 77 ||
  RELEASE_CONTRACT_PATHS.filter((filePath) => filePath === RELEASE_MANIFEST_NAME).length !== 1 ||
  RELEASE_BINARY_NAMES.some(
    (binary) =>
      !RELEASE_PAYLOAD_PATHS.includes(`build-a/${binary}`) ||
      !RELEASE_PAYLOAD_PATHS.includes(`build-b/${binary}`),
  ) ||
  !RELEASE_PAYLOAD_PATHS.includes(HELPER_SECURITY_EVIDENCE_PATH)
) {
  throw new Error("AEN_A2_RELEASE_CONTRACT_INVALID: authoritative release inventory drifted");
}

function sha256(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function canonicalJson(value: unknown, depth = 0): string {
  assert(
    depth <= 128,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    "semantic JSON nesting exceeds the reviewed bound",
  );
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    assert(
      Number.isFinite(value),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      "semantic JSON rejects non-finite numbers",
    );
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item, depth + 1)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort(compareUtf8)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key], depth + 1)}`)
      .join(",")}}`;
  }
  fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", "semantic JSON accepts JSON values only");
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function assertNoDuplicateJsonKeys(text: string, label: string): void {
  let cursor = 0;
  function skipWhitespace(): void {
    while (cursor < text.length && /[\u0009\u000a\u000d\u0020]/u.test(text[cursor] ?? "")) {
      cursor += 1;
    }
  }
  function parseString(): string {
    const start = cursor;
    if (text[cursor] !== '"') throw new Error("object key must be a string");
    cursor += 1;
    while (cursor < text.length) {
      const character = text[cursor];
      if (character === '"') {
        cursor += 1;
        return JSON.parse(text.slice(start, cursor)) as string;
      }
      if (character === "\\") {
        cursor += 1;
        const escape = text[cursor];
        if (escape === "u") {
          const codePoint = text.slice(cursor + 1, cursor + 5);
          if (!/^[a-fA-F0-9]{4}$/u.test(codePoint)) throw new Error("invalid unicode escape");
          cursor += 5;
          continue;
        }
        if (!escape || !/["\\/bfnrt]/u.test(escape)) throw new Error("invalid JSON escape");
        cursor += 1;
        continue;
      }
      if (!character || character.charCodeAt(0) < 0x20) {
        throw new Error("invalid JSON string character");
      }
      cursor += 1;
    }
    throw new Error("unterminated JSON string");
  }
  function parseArray(depth: number): void {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    for (;;) {
      parseValue(depth + 1);
      skipWhitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") throw new Error("invalid array separator");
      cursor += 1;
      skipWhitespace();
    }
  }
  function parseObject(depth: number): void {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    const keys = new Set<string>();
    for (;;) {
      const key = parseString();
      if (keys.has(key)) throw new Error(`duplicate key ${key}`);
      keys.add(key);
      skipWhitespace();
      if (text[cursor] !== ":") throw new Error("invalid object separator");
      cursor += 1;
      parseValue(depth + 1);
      skipWhitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") throw new Error("invalid object separator");
      cursor += 1;
      skipWhitespace();
    }
  }
  function parseValue(depth = 0): void {
    if (depth > 128) throw new Error("JSON nesting exceeds the reviewed bound");
    skipWhitespace();
    const character = text[cursor];
    if (character === "{") return parseObject(depth);
    if (character === "[") return parseArray(depth);
    if (character === '"') {
      parseString();
      return;
    }
    for (const literal of ["true", "false", "null"] as const) {
      if (text.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    const number = text.slice(cursor).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u)?.[0];
    if (!number) throw new Error("invalid JSON value");
    cursor += number.length;
  }
  try {
    skipWhitespace();
    parseValue();
    skipWhitespace();
    if (cursor !== text.length) throw new Error("trailing JSON data");
  } catch (error) {
    fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", `${label} is not unambiguous JSON`, error);
  }
}

function parseExactJson(body: Buffer, label: string): unknown {
  const text = body.toString("utf8");
  assert(
    Buffer.from(text, "utf8").equals(body),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not canonical UTF-8`,
  );
  assertNoDuplicateJsonKeys(text, label);
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", `${label} is not JSON`, error);
  }
}

function record(value: unknown, label: string): Record<string, unknown> {
  assert(
    value !== null && typeof value === "object" && !Array.isArray(value),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} must be one JSON object`,
  );
  return value as Record<string, unknown>;
}

function parseAuthoritativeReleaseManifest(body: Buffer, label: string) {
  const parsed = releaseEvidenceInventorySchema.safeParse(parseExactJson(body, label));
  if (!parsed.success) {
    fail(
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} is not the exact authoritative 77-file release manifest`,
      parsed.error,
    );
  }
  return parsed.data;
}

export function composeA2PrelaunchEvidenceInventory(
  input: ComposeA2PrelaunchEvidenceInventoryInput,
): A2PointOfUseInventory {
  const manifestBody = Buffer.from(input.releaseManifestBody);
  const manifest = parseAuthoritativeReleaseManifest(manifestBody, RELEASE_MANIFEST_PATH);
  assert(
    input.releaseRootIdentity === manifest.releaseId,
    "AEN_A2_INVENTORY_INVALID",
    "A2 release-root identity must equal the embedded release-manifest identity",
  );
  const overlayFiles = [...input.overlayFiles].sort((left, right) =>
    compareUtf8(left.path, right.path),
  );
  assert(
    JSON.stringify(overlayFiles.map((entry) => entry.path)) === JSON.stringify(OVERLAY_PATHS),
    "AEN_A2_INVENTORY_INVALID",
    "A2 overlay must contain the exact source, genesis, and operator artifact set",
  );
  overlayFiles.forEach((entry) => {
    const parsed = inventoryEntrySchema.safeParse(entry);
    const expectedKind = OVERLAY_KIND_BY_PATH[entry.path as keyof typeof OVERLAY_KIND_BY_PATH];
    assert(
      parsed.success &&
        expectedKind !== undefined &&
        entry.kind === expectedKind &&
        entry.bytes > 0,
      "AEN_A2_INVENTORY_INVALID",
      `${entry.path} is not one exact typed overlay artifact`,
    );
  });
  const releaseManifest = {
    path: RELEASE_MANIFEST_PATH,
    bytes: manifestBody.byteLength,
    sha256: sha256(manifestBody),
    kind: "RELEASE_EVIDENCE_MANIFEST" as const,
  };
  const releaseFiles = manifest.files.map((entry) => ({
    ...entry,
    path: `${RELEASE_DIRECTORY}/${entry.path}`,
  }));
  const binary = releaseFiles.find((entry) => entry.path === CANONICAL_NODE_BINARY_PATH);
  const resolvedGenesis = overlayFiles.find(
    (entry) => entry.path === CANONICAL_ROLE_PATHS.resolvedGenesis,
  );
  assert(
    binary !== undefined && resolvedGenesis !== undefined,
    "AEN_A2_INVENTORY_INVALID",
    "release node binary or resolved genesis is absent from composition",
  );
  const candidate = {
    schemaVersion: 1 as const,
    kind: "agng.aen.a2.prelaunch-evidence-inventory.v1" as const,
    status: "CLOSED_PRELAUNCH_ATTESTATION_INVENTORY" as const,
    releaseRootIdentity: input.releaseRootIdentity,
    sourceCommit: manifest.sourceCommit,
    sourceTree: manifest.sourceTree,
    binarySha256: binary.sha256,
    resolvedGenesisSha256: resolvedGenesis.sha256,
    releaseManifest,
    files: [...releaseFiles, releaseManifest, ...overlayFiles].sort((left, right) =>
      compareUtf8(left.path, right.path),
    ),
    activationAuthority: "NONE" as const,
  };
  const parsed = A2PointOfUseInventorySchema.safeParse(candidate);
  if (!parsed.success) {
    fail(
      "AEN_A2_INVENTORY_INVALID",
      "composed A2 inventory does not satisfy the exact combined-artifact schema",
      parsed.error,
    );
  }
  return deepFreeze(parsed.data);
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  label: string,
): void {
  const actual = Object.keys(value).sort(compareUtf8);
  const wanted = [...expected].sort(compareUtf8);
  assert(
    JSON.stringify(actual) === JSON.stringify(wanted),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not have the exact reviewed semantic fields`,
  );
}

function deepValuesForKey(value: unknown, key: string, depth = 0): unknown[] {
  assert(
    depth <= 128,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    "semantic receipt nesting exceeds the reviewed bound",
  );
  if (Array.isArray(value)) {
    return value.flatMap((item) => deepValuesForKey(item, key, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    const current = value as Record<string, unknown>;
    return [
      ...(Object.hasOwn(current, key) ? [current[key]] : []),
      ...Object.values(current).flatMap((item) => deepValuesForKey(item, key, depth + 1)),
    ];
  }
  return [];
}

function containsDeepValue(value: unknown, expected: unknown): boolean {
  const wanted = canonicalJson(expected);
  const visit = (candidate: unknown, depth = 0): boolean => {
    if (depth > 128) return false;
    if (canonicalJson(candidate) === wanted) return true;
    if (Array.isArray(candidate)) return candidate.some((item) => visit(item, depth + 1));
    return (
      candidate !== null &&
      typeof candidate === "object" &&
      Object.values(candidate).some((item) => visit(item, depth + 1))
    );
  };
  return visit(value);
}

function requireDeepValue(value: unknown, expected: unknown, label: string): void {
  assert(
    containsDeepValue(value, expected),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not bound to ${String(expected)}`,
  );
}

function assertNonAuthorizing(value: unknown, label: string): void {
  const allowedNone = new Set(["NONE", "NONE_PATH_NEUTRAL", "NONE_UNTIL_HIGHER_LEVEL_ATTESTATION"]);
  for (const key of ["activationAuthority", "runtimeAuthority", "networkAuthority"]) {
    for (const observed of deepValuesForKey(value, key)) {
      assert(
        typeof observed === "string" && allowedNone.has(observed),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label} contains nonzero ${key}`,
      );
    }
  }
  for (const key of [
    "activationAllowed",
    "distributionAuthorized",
    "publicReleaseAllowed",
    "publicRpc",
    "publicP2p",
    "publicTestnet",
    "mainnet",
    "realValue",
    "cloudToAen",
    "phase6bBridge",
    "custody",
    "sale",
    "airdrop",
  ]) {
    for (const observed of deepValuesForKey(value, key)) {
      assert(
        observed === false,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label} does not carry literal false for forbidden ${key}`,
      );
    }
  }
}

export type A2PrelaunchEvidenceRole =
  | "cleanTreeEvidence"
  | "sourceSet"
  | "builderImageAcquisition"
  | "toolchainEvidence"
  | "moduleGraph"
  | "goSum"
  | "builderImageSbom"
  | "builderImageLicenseInventory"
  | "builderImageAdvisoryClosure"
  | "binarySbom"
  | "licenseClosure"
  | "advisoryClosure"
  | "releaseSecurityClosure"
  | "twoBuildReceipt"
  | "genesisTemplate"
  | "resolvedGenesis"
  | "networkManifest"
  | "nativeAssetManifest"
  | "addressMappingEvidence"
  | "economicManifest"
  | "compiledSurface"
  | "secretScanReceipt"
  | "supervisorEvidence"
  | "runtimeRootPolicyEvidence";

export interface A2NamedEvidenceReference {
  readonly role: A2PrelaunchEvidenceRole;
  readonly reference: A2EvidenceReference;
}

export function collectA2PrelaunchEvidenceReferences(
  candidate: A2PrelaunchCandidate,
): readonly A2NamedEvidenceReference[] {
  return Object.freeze([
    { role: "cleanTreeEvidence", reference: candidate.releaseIdentity.cleanTreeEvidence },
    { role: "sourceSet", reference: candidate.releaseIdentity.sourceSet },
    { role: "builderImageAcquisition", reference: candidate.build.builderImageAcquisition },
    { role: "toolchainEvidence", reference: candidate.build.toolchainEvidence },
    { role: "moduleGraph", reference: candidate.build.moduleGraph },
    { role: "goSum", reference: candidate.build.goSum },
    { role: "builderImageSbom", reference: candidate.build.builderImageSbom },
    {
      role: "builderImageLicenseInventory",
      reference: candidate.build.builderImageLicenseInventory,
    },
    {
      role: "builderImageAdvisoryClosure",
      reference: candidate.build.builderImageAdvisoryClosure,
    },
    { role: "binarySbom", reference: candidate.build.binarySbom },
    { role: "licenseClosure", reference: candidate.build.licenseClosure },
    { role: "advisoryClosure", reference: candidate.build.advisoryClosure },
    { role: "releaseSecurityClosure", reference: candidate.build.releaseSecurityClosure },
    { role: "twoBuildReceipt", reference: candidate.build.twoBuildReceipt },
    { role: "genesisTemplate", reference: candidate.genesis.template },
    { role: "resolvedGenesis", reference: candidate.genesis.resolvedInstance },
    { role: "networkManifest", reference: candidate.genesis.networkManifest },
    { role: "nativeAssetManifest", reference: candidate.genesis.nativeAssetManifest },
    { role: "addressMappingEvidence", reference: candidate.genesis.addressMappingEvidence },
    { role: "economicManifest", reference: candidate.genesis.economicManifest },
    { role: "compiledSurface", reference: candidate.compiledSurface.allowlistEvidence },
    { role: "secretScanReceipt", reference: candidate.prelaunchSecurity.secretScanReceipt },
    { role: "supervisorEvidence", reference: candidate.operatorBoundary.supervisorEvidence },
    {
      role: "runtimeRootPolicyEvidence",
      reference: candidate.operatorBoundary.runtimeRootPolicyEvidence,
    },
  ]);
}

function assertCanonicalCandidatePaths(candidate: A2PrelaunchCandidate): void {
  for (const { role, reference } of collectA2PrelaunchEvidenceReferences(candidate)) {
    assert(
      reference.path === CANONICAL_ROLE_PATHS[role],
      "AEN_A2_CANDIDATE_SCHEMA_INVALID",
      `${role} must use canonical combined-evidence path ${CANONICAL_ROLE_PATHS[role]}`,
    );
  }
  assert(
    candidate.node.binaryPath === CANONICAL_NODE_BINARY_PATH &&
      candidate.prelaunchEvidenceRoot.inventory.path === CANONICAL_INVENTORY_PATH,
    "AEN_A2_CANDIDATE_SCHEMA_INVALID",
    "candidate node and inventory paths must use the canonical combined-evidence layout",
  );
}

interface CapturedFileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly mode: bigint;
  readonly nlink: bigint;
  readonly uid: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}

interface CapturedFile {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly handle: FileHandle;
  readonly identity: CapturedFileIdentity;
  readonly body: Buffer;
  readonly sha256: string;
  readonly kind: string;
}

function fileIdentity(stats: BigIntStats): CapturedFileIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    mode: stats.mode,
    nlink: stats.nlink,
    uid: stats.uid,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  };
}

function sameFileIdentity(left: CapturedFileIdentity, right: CapturedFileIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.uid === right.uid &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function permissionMode(stats: BigIntStats): number {
  return Number(stats.mode & 0o777n);
}

function expectedUid(policy: RuntimeRootPolicy): bigint {
  if (policy.expectedUid !== undefined) return BigInt(policy.expectedUid);
  assert(
    typeof process.getuid === "function",
    "AEN_A2_EVIDENCE_OWNER_INVALID",
    "point-of-use verification requires a numeric POSIX uid",
  );
  return BigInt(process.getuid());
}

async function readDescriptorExactly(
  handle: FileHandle,
  size: bigint,
  relativePath: string,
): Promise<Buffer> {
  assert(
    size >= 0n && size <= BigInt(Number.MAX_SAFE_INTEGER),
    "AEN_A2_EVIDENCE_BYTES_MISMATCH",
    `${relativePath} has an unsafe byte length`,
  );
  const body = Buffer.alloc(Number(size));
  let offset = 0;
  while (offset < body.length) {
    const length = Math.min(64 * 1024, body.length - offset);
    const result = await handle.read(body, offset, length, offset);
    assert(
      result.bytesRead === length,
      "AEN_A2_EVIDENCE_RACE_DETECTED",
      `${relativePath} ended during descriptor capture`,
    );
    offset += result.bytesRead;
    if (offset < body.length) await new Promise<void>((resolve) => setImmediate(resolve));
  }
  return body;
}

async function assertDirectoryChain(
  session: SecureRootSession,
  relativePath: string,
  uid: bigint,
): Promise<void> {
  const components = relativePath.split("/").slice(0, -1);
  let current = session.absolutePath;
  for (const component of components) {
    current = path.join(current, component);
    const stats = await lstat(current, { bigint: true });
    assert(
      !stats.isSymbolicLink() && stats.isDirectory(),
      "AEN_A2_EVIDENCE_TYPE_INVALID",
      `${relativePath} traverses a non-directory or symbolic-link component`,
    );
    assert(
      stats.uid === uid,
      "AEN_A2_EVIDENCE_OWNER_INVALID",
      `${current} is not owned by the effective evidence owner`,
    );
    assert(
      permissionMode(stats) === OWNER_DIRECTORY_MODE,
      "AEN_A2_EVIDENCE_MODE_INVALID",
      `${current} must have mode 0700`,
    );
  }
}

async function captureFile(
  session: SecureRootSession,
  relativePath: string,
  kind: string,
  executable: boolean,
  hooks: A2PointOfUseTestHooks | undefined,
): Promise<CapturedFile> {
  const uid = expectedUid(session.policy);
  const absolutePath = resolveWithinRuntimeRoot(
    session.absolutePath,
    relativePath.split("/").join(path.sep),
  );
  try {
    await assertDirectoryChain(session, relativePath, uid);
    const before = await lstat(absolutePath, { bigint: true });
    assert(
      !before.isSymbolicLink() && before.isFile(),
      "AEN_A2_EVIDENCE_TYPE_INVALID",
      `${relativePath} must be one regular non-symlink file`,
    );
    assert(
      before.uid === uid,
      "AEN_A2_EVIDENCE_OWNER_INVALID",
      `${relativePath} is not owned by the effective evidence owner`,
    );
    assert(
      before.nlink === 1n,
      "AEN_A2_EVIDENCE_LINK_INVALID",
      `${relativePath} must have exactly one hard link`,
    );
    const wantedMode = executable ? OWNER_EXECUTABLE_MODE : OWNER_EVIDENCE_MODE;
    assert(
      permissionMode(before) === wantedMode,
      "AEN_A2_EVIDENCE_MODE_INVALID",
      `${relativePath} must have mode ${wantedMode.toString(8).padStart(4, "0")}`,
    );
    const handle = await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const opened = await handle.stat({ bigint: true });
      assert(
        opened.isFile() &&
          opened.uid === uid &&
          opened.nlink === 1n &&
          permissionMode(opened) === wantedMode &&
          sameFileIdentity(fileIdentity(before), fileIdentity(opened)),
        "AEN_A2_EVIDENCE_RACE_DETECTED",
        `${relativePath} changed between pathname inspection and descriptor open`,
      );
      await hooks?.afterFileOpened?.(relativePath);
      const body = await readDescriptorExactly(handle, opened.size, relativePath);
      const after = await handle.stat({ bigint: true });
      const afterPath = await lstat(absolutePath, { bigint: true });
      const resolved = await realpath(absolutePath);
      assert(
        sameFileIdentity(fileIdentity(opened), fileIdentity(after)) &&
          sameFileIdentity(fileIdentity(opened), fileIdentity(afterPath)) &&
          resolved === absolutePath &&
          BigInt(body.byteLength) === after.size,
        "AEN_A2_EVIDENCE_RACE_DETECTED",
        `${relativePath} changed during descriptor capture`,
      );
      await assertSecureRootSessionStable(session);
      await assertDirectoryChain(session, relativePath, uid);
      await hooks?.afterFileCaptured?.(relativePath);
      return {
        relativePath,
        absolutePath,
        handle,
        identity: fileIdentity(after),
        body,
        sha256: sha256(body),
        kind,
      };
    } catch (error) {
      await handle.close();
      throw error;
    }
  } catch (error) {
    if (error instanceof A2PointOfUseError) throw error;
    fail("AEN_A2_EVIDENCE_PATH_INVALID", `${relativePath} cannot be captured safely`, error);
  }
}

async function inventoryFilesystem(
  session: SecureRootSession,
): Promise<{ readonly files: readonly string[]; readonly directories: readonly string[] }> {
  const files: string[] = [];
  const directories: string[] = [];
  const uid = expectedUid(session.policy);
  async function visit(absoluteDirectory: string, prefix: string): Promise<void> {
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    entries.sort((left, right) => compareUtf8(left.name, right.name));
    for (const entry of entries) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      assert(
        safeInventoryPathSchema.safeParse(relative).success,
        "AEN_A2_EVIDENCE_PATH_INVALID",
        `${relative} is not a canonical evidence path`,
      );
      const absolute = path.join(absoluteDirectory, entry.name);
      const stats = await lstat(absolute, { bigint: true });
      assert(
        !stats.isSymbolicLink(),
        "AEN_A2_EVIDENCE_TYPE_INVALID",
        `${relative} must not be a symbolic link`,
      );
      assert(
        stats.uid === uid,
        "AEN_A2_EVIDENCE_OWNER_INVALID",
        `${relative} is not owned by the effective evidence owner`,
      );
      if (stats.isDirectory()) {
        assert(
          permissionMode(stats) === OWNER_DIRECTORY_MODE,
          "AEN_A2_EVIDENCE_MODE_INVALID",
          `${relative} must have mode 0700`,
        );
        directories.push(relative);
        await visit(absolute, relative);
      } else {
        assert(stats.isFile(), "AEN_A2_EVIDENCE_TYPE_INVALID", `${relative} is not a regular file`);
        files.push(relative);
      }
    }
  }
  await visit(session.absolutePath, "");
  await assertSecureRootSessionStable(session);
  return { files: files.sort(compareUtf8), directories: directories.sort(compareUtf8) };
}

function expectedDirectories(paths: readonly string[]): readonly string[] {
  const result = new Set<string>();
  for (const filePath of paths) {
    const parts = filePath.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      result.add(parts.slice(0, index).join("/"));
    }
  }
  return [...result].sort(compareUtf8);
}

function parseModuleGraph(body: Buffer, label: string): readonly Record<string, unknown>[] {
  const text = body.toString("utf8");
  assert(
    Buffer.from(text, "utf8").equals(body),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not UTF-8`,
  );
  let values: unknown[];
  try {
    const parsed = JSON.parse(text) as unknown;
    assertNoDuplicateJsonKeys(text, label);
    values = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    try {
      values = text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line, index) => {
          assertNoDuplicateJsonKeys(line, `${label}[${index}]`);
          return JSON.parse(line) as unknown;
        });
    } catch (error) {
      fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", `${label} is not a JSON module graph`, error);
    }
  }
  const modules = values.map((value, index) => record(value, `${label}[${index}]`));
  const paths = modules.map((module) => module.Path);
  assert(
    paths.every((modulePath) => typeof modulePath === "string") &&
      new Set(paths).size === paths.length,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} has duplicate or invalid module paths`,
  );
  assert(
    modules.some(
      (module) => module.Path === "github.com/cometbft/cometbft" && module.Version === "v1.0.1",
    ),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not bind CometBFT v1.0.1`,
  );
  assert(
    !paths.some(
      (modulePath) =>
        typeof modulePath === "string" &&
        FORBIDDEN_COMPILED_PREFIXES.some(
          (prefix) => modulePath === prefix.slice(0, -1) || modulePath.startsWith(prefix),
        ),
    ),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} includes a forbidden compiled family`,
  );
  return modules;
}

function verifyGoSum(body: Buffer, label: string): void {
  const text = body.toString("utf8");
  assert(
    Buffer.from(text, "utf8").equals(body) && text.endsWith("\n"),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} must be nonempty newline-terminated UTF-8`,
  );
  const lines = text.trimEnd().split("\n");
  assert(
    lines.length > 0 &&
      new Set(lines).size === lines.length &&
      JSON.stringify(lines) === JSON.stringify([...lines].sort(compareUtf8)) &&
      lines.every((line) => /^[^\s]+\s+v[^\s]+(?:\/go\.mod)?\s+h1:[A-Za-z0-9+/=]+$/u.test(line)),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} contains a malformed Go checksum line`,
  );
  assert(
    lines.some((line) => line.startsWith("github.com/cometbft/cometbft v1.0.1 ")),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} omits the selected CometBFT checksum`,
  );
}

function verifySourceSet(value: unknown, label: string): void {
  const source = record(value, label);
  assert(
    canonicalJson(Object.keys(source).sort(compareUtf8)) ===
      canonicalJson(
        ["entrypointPackages", "files", "kind", "schemaVersion", "sourceSetSha256"].sort(
          compareUtf8,
        ),
      ) &&
      source.schemaVersion === 1 &&
      source.kind === "agng.aen.node.source-lock.v1" &&
      canonicalJson(source.entrypointPackages) === canonicalJson(RELEASE_ENTRYPOINT_PACKAGES) &&
      typeof source.sourceSetSha256 === "string" &&
      SHA256_PATTERN.test(source.sourceSetSha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not the exact AEN source-lock receipt`,
  );
  assert(
    Array.isArray(source.files) && source.files.length > 0,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} has no closed source files`,
  );
  const files = source.files.map((entry, index) => {
    const parsed = inventoryEntrySchema.omit({ kind: true }).safeParse(entry);
    assert(
      parsed.success,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}.files[${index}] is invalid`,
    );
    return parsed.data;
  });
  const paths = files.map((entry) => entry.path);
  assert(
    new Set(paths).size === paths.length &&
      JSON.stringify(paths) === JSON.stringify([...paths].sort(compareUtf8)) &&
      RELEASE_BINARY_NAMES.every((binary) => paths.includes(`cmd/${binary}/main.go`)),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} source files are not unique, canonical, and complete for all entrypoints`,
  );
  const calculated = sha256(
    Buffer.from(
      JSON.stringify(
        files.map(({ path: filePath, bytes, sha256: digest }) => ({
          path: filePath,
          bytes,
          sha256: digest,
        })),
      ),
      "utf8",
    ),
  );
  assert(
    calculated === source.sourceSetSha256,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} source-set digest is not independently reproducible`,
  );
}

function assertKindStatus(
  value: unknown,
  label: string,
  kind: string,
  statuses: ReadonlySet<string>,
): Record<string, unknown> {
  const receipt = record(value, label);
  assert(
    receipt.schemaVersion === 1 &&
      receipt.kind === kind &&
      statuses.has(String(receipt.status)) &&
      receipt.activationAuthority === "NONE",
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} has the wrong semantic kind, closure status, or authority`,
  );
  assertNonAuthorizing(receipt, label);
  return receipt;
}

function positiveIdentity(
  value: unknown,
  label: string,
): { readonly bytes: number; readonly sha256: string } {
  const identity = record(value, label);
  assertExactKeys(identity, ["bytes", "sha256"], label);
  assert(
    Number.isSafeInteger(identity.bytes) &&
      Number(identity.bytes) > 0 &&
      typeof identity.sha256 === "string" &&
      SHA256_PATTERN.test(identity.sha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not one positive byte identity`,
  );
  return { bytes: Number(identity.bytes), sha256: identity.sha256 };
}

function verifyCanonicalSpdx(
  value: unknown,
  expectedName: string,
  expectedBinarySha256: string,
  label: string,
): void {
  const document = record(value, label);
  assertExactKeys(
    document,
    [
      "SPDXID",
      "spdxVersion",
      "name",
      "dataLicense",
      "documentNamespace",
      "creationInfo",
      "packages",
      "files",
      "hasExtractedLicensingInfos",
      "relationships",
    ],
    label,
  );
  const creationInfo = record(document.creationInfo, `${label}.creationInfo`);
  assertExactKeys(
    creationInfo,
    ["licenseListVersion", "creators", "created"],
    `${label}.creationInfo`,
  );
  assert(
    document.SPDXID === "SPDXRef-DOCUMENT" &&
      document.spdxVersion === "SPDX-2.3" &&
      document.name === expectedName &&
      document.dataLicense === "CC0-1.0" &&
      document.documentNamespace === "https://agng.local/aen/d1a/syft-spdx/canonical-v1" &&
      creationInfo.licenseListVersion === "3.28" &&
      creationInfo.created === "1970-01-01T00:00:00Z" &&
      canonicalJson(creationInfo.creators) ===
        canonicalJson(["Organization: Anchore, Inc", "Tool: syft-1.48.0"]) &&
      Array.isArray(document.packages) &&
      document.packages.length > 0 &&
      Array.isArray(document.files) &&
      document.files.length === 1 &&
      Array.isArray(document.hasExtractedLicensingInfos) &&
      Array.isArray(document.relationships),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not the canonical Syft SPDX 2.3 producer shape`,
  );
  const binaryFile = record(document.files[0], `${label}.files[0]`);
  const checksums = binaryFile.checksums;
  assert(
    binaryFile.fileName === expectedName &&
      typeof binaryFile.SPDXID === "string" &&
      Array.isArray(checksums) &&
      checksums.length > 0 &&
      checksums.filter((value) => {
        const checksum = record(value, `${label}.files[0].checksums`);
        return checksum.algorithm === "SHA256" && checksum.checksumValue === expectedBinarySha256;
      }).length === 1,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not bind the exact node binary`,
  );
  for (const [index, value] of document.packages.entries()) {
    const packageEntry = record(value, `${label}.packages[${index}]`);
    for (const key of ["SPDXID", "name", "versionInfo", "licenseConcluded", "licenseDeclared"]) {
      assert(
        typeof packageEntry[key] === "string" && String(packageEntry[key]).length > 0,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label}.packages[${index}] omits required Syft package field ${key}`,
      );
    }
  }
  const names = deepValuesForKey(document, "name").filter(
    (value): value is string => typeof value === "string",
  );
  assert(
    !names.some((name) =>
      FORBIDDEN_COMPILED_PREFIXES.some(
        (prefix) => name === prefix.slice(0, -1) || name.startsWith(prefix),
      ),
    ),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} names a forbidden compiled family`,
  );
}

function verifySpdx(value: unknown, candidate: A2PrelaunchCandidate, label: string): void {
  verifyCanonicalSpdx(value, "aend", candidate.node.binarySha256, label);
}

function verifyBuilderSyftProjection(value: unknown, label: string): void {
  const projection = record(value, label);
  assertExactKeys(
    projection,
    [
      "scanner",
      "scannerVersion",
      "format",
      "packageCount",
      "packageObservationCount",
      "packages",
      "toolchain",
      "licenseCoverage",
      "embeddedSource",
      "observedPlatformSentinels",
    ],
    label,
  );
  const toolchain = record(projection.toolchain, `${label}.toolchain`);
  const coverage = record(projection.licenseCoverage, `${label}.licenseCoverage`);
  const sentinels = record(projection.observedPlatformSentinels, `${label}.sentinels`);
  const embeddedSource = record(projection.embeddedSource, `${label}.embeddedSource`);
  assertExactKeys(
    embeddedSource,
    ["manifest", "config", "imageSize", "layers", "layerDescriptorSetSha256", "rootfsDiffIds"],
    `${label}.embeddedSource`,
  );
  positiveIdentity(embeddedSource.manifest, `${label}.embeddedSource.manifest`);
  positiveIdentity(embeddedSource.config, `${label}.embeddedSource.config`);
  const distribution = record(
    toolchain.distributionLicenseInputInventory,
    `${label}.toolchain.distributionLicenseInputInventory`,
  );
  assert(
    projection.scanner === "syft" &&
      projection.scannerVersion === "1.48.0" &&
      projection.format === "syft-json@16.1.10" &&
      Array.isArray(projection.packages) &&
      projection.packages.length > 0 &&
      projection.packageCount === projection.packages.length &&
      Number.isSafeInteger(projection.packageObservationCount) &&
      Number(projection.packageObservationCount) >= projection.packages.length &&
      toolchain.licenseCoverageStatus === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
      toolchain.unresolvedLicenseObservationCount === 0 &&
      Array.isArray(toolchain.observations) &&
      toolchain.observations.length > 0 &&
      distribution.status === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
      distribution.licenseInputCount === 35 &&
      distribution.licenseInputBytes === 67_124 &&
      typeof distribution.licenseInputSetSha256 === "string" &&
      SHA256_PATTERN.test(distribution.licenseInputSetSha256) &&
      coverage.status === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
      coverage.unresolvedPackageLicenseObservationCount === 0 &&
      coverage.unresolvedToolchainObservationCount === 0 &&
      sentinels.alpineRelease === "3.24" &&
      sentinels.goVersion === "1.25.12" &&
      Number.isSafeInteger(embeddedSource.imageSize) &&
      Number(embeddedSource.imageSize) > 0 &&
      Array.isArray(embeddedSource.layers) &&
      embeddedSource.layers.length > 0 &&
      Array.isArray(embeddedSource.rootfsDiffIds) &&
      embeddedSource.rootfsDiffIds.length === embeddedSource.layers.length &&
      typeof embeddedSource.layerDescriptorSetSha256 === "string" &&
      SHA256_PATTERN.test(embeddedSource.layerDescriptorSetSha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not the complete pinned builder-image Syft projection`,
  );
}

function verifyBuilderOsvProjection(value: unknown, label: string): void {
  const projection = record(value, label);
  assertExactKeys(
    projection,
    [
      "scanner",
      "scannerVersion",
      "format",
      "packageCount",
      "packageObservationCount",
      "packages",
      "findingCount",
      "findingObservationCount",
      "findings",
      "imageMetadata",
    ],
    label,
  );
  const metadata = record(projection.imageMetadata, `${label}.imageMetadata`);
  assert(
    projection.scanner === "osv-scanner" &&
      projection.scannerVersion === "2.4.0" &&
      projection.format === "osv-scanner-json@2" &&
      Array.isArray(projection.packages) &&
      projection.packages.length > 0 &&
      projection.packageCount === projection.packages.length &&
      Array.isArray(projection.findings) &&
      projection.findingCount === projection.findings.length &&
      Number.isSafeInteger(projection.findingObservationCount) &&
      metadata.os === "Alpine Linux v3.24" &&
      Number.isSafeInteger(metadata.historyRecordCount) &&
      Number(metadata.historyRecordCount) > 0 &&
      Array.isArray(metadata.rootfsDiffIds) &&
      metadata.rootfsDiffIds.length > 0 &&
      typeof metadata.normalizedLayerMetadataSha256 === "string" &&
      SHA256_PATTERN.test(metadata.normalizedLayerMetadataSha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not the complete pinned builder-image OSV projection`,
  );
}

function verifyScannerSecurityEvidenceShape(
  value: Record<string, unknown>,
  candidate: A2PrelaunchCandidate,
  label: string,
): void {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "kind",
      "status",
      "scope",
      "raw",
      "subjects",
      "tools",
      "databases",
      "advisory",
      "compiledReachability",
      "secretScan",
      "claimBoundary",
      "activationAuthority",
    ],
    label,
  );
  assert(
    value.scope === "OWNER_LOCAL_D1A_ONLY",
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not preserve the owner-local scanner scope`,
  );

  const raw = record(value.raw, `${label}.raw`);
  assertExactKeys(raw, ["osv", "govuln", "gitleaks"], `${label}.raw`);
  const expectedStatuses = { osv: 1, govuln: 0, gitleaks: 0 } as const;
  for (const [key, status] of Object.entries(expectedStatuses)) {
    const identity = record(raw[key], `${label}.raw.${key}`);
    assertExactKeys(identity, ["status", "bytes", "sha256"], `${label}.raw.${key}`);
    positiveIdentity(
      { bytes: identity.bytes, sha256: identity.sha256 },
      `${label}.raw.${key}.identity`,
    );
    assert(
      identity.status === status,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}.raw.${key} status differs from the pinned scanner policy`,
    );
  }

  const subjects = record(value.subjects, `${label}.subjects`);
  assertExactKeys(subjects, ["binary", "goMod", "sourceBundle"], `${label}.subjects`);
  const subjectDigests = Object.entries(subjects).map(([key, subject]) => {
    const identity = record(subject, `${label}.subjects.${key}`);
    assertExactKeys(identity, ["sha256"], `${label}.subjects.${key}`);
    assert(
      typeof identity.sha256 === "string" && SHA256_PATTERN.test(identity.sha256),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}.subjects.${key} is not a SHA-256 identity`,
    );
    return identity.sha256;
  });
  assert(
    subjectDigests[0] === candidate.node.binarySha256 &&
      new Set(subjectDigests).size === subjectDigests.length,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} scanner subjects are not distinct and bound to the candidate binary`,
  );

  const tools = record(value.tools, `${label}.tools`);
  assertExactKeys(tools, ["osv", "govuln", "gitleaks"], `${label}.tools`);
  const toolContract = {
    osv: ["osv-scanner", "2.4.0", "2.4.0"],
    govuln: ["govulncheck", "1.6.0", "v0.0.0"],
    gitleaks: ["gitleaks", "8.30.1", "8.30.1"],
  } as const;
  for (const [key, expected] of Object.entries(toolContract)) {
    const tool = record(tools[key], `${label}.tools.${key}`);
    assertExactKeys(
      tool,
      ["id", "distributionVersion", "selfReportedVersion", "binary"],
      `${label}.tools.${key}`,
    );
    positiveIdentity(tool.binary, `${label}.tools.${key}.binary`);
    assert(
      tool.id === expected[0] &&
        tool.distributionVersion === expected[1] &&
        tool.selfReportedVersion === expected[2],
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}.tools.${key} differs from the pinned scanner identity`,
    );
  }

  const databases = record(value.databases, `${label}.databases`);
  assertExactKeys(databases, ["osv", "govuln"], `${label}.databases`);
  const osvDatabase = record(databases.osv, `${label}.databases.osv`);
  const govulnDatabase = record(databases.govuln, `${label}.databases.govuln`);
  assertExactKeys(osvDatabase, ["id", "archive"], `${label}.databases.osv`);
  assertExactKeys(
    govulnDatabase,
    ["id", "archive", "tree", "modified", "expandedRootRelativePath"],
    `${label}.databases.govuln`,
  );
  positiveIdentity(osvDatabase.archive, `${label}.databases.osv.archive`);
  positiveIdentity(govulnDatabase.archive, `${label}.databases.govuln.archive`);
  const databaseTree = record(govulnDatabase.tree, `${label}.databases.govuln.tree`);
  assertExactKeys(
    databaseTree,
    ["fileCount", "totalBytes", "sourceSetSha256"],
    `${label}.databases.govuln.tree`,
  );
  assert(
    osvDatabase.id === "osv-go-all" &&
      govulnDatabase.id === "go-vulndb" &&
      govulnDatabase.modified === "2026-07-08T17:05:00Z" &&
      govulnDatabase.expandedRootRelativePath === "databases/govuln/db" &&
      databaseTree.fileCount === 3_927 &&
      databaseTree.totalBytes === 5_872_620 &&
      typeof databaseTree.sourceSetSha256 === "string" &&
      SHA256_PATTERN.test(databaseTree.sourceSetSha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not bind the pinned offline vulnerability databases`,
  );

  const advisory = record(value.advisory, `${label}.advisory`);
  assertExactKeys(
    advisory,
    [
      "status",
      "advisoryId",
      "selectedModule",
      "selectedVersion",
      "sourcePath",
      "packageInventorySha256",
      "severityDisposition",
      "projection",
    ],
    `${label}.advisory`,
  );
  const advisoryProjection = record(advisory.projection, `${label}.advisory.projection`);
  assert(
    advisory.status === "ONE_SELECTED_MODULE_ADVISORY_REQUIRES_COMPILED_REACHABILITY" &&
      advisory.advisoryId === "GO-2026-5932" &&
      advisory.selectedModule === "golang.org/x/crypto" &&
      advisory.selectedVersion === "0.53.0" &&
      advisory.sourcePath === "subjects/aen/node/go.mod" &&
      typeof advisory.packageInventorySha256 === "string" &&
      SHA256_PATTERN.test(advisory.packageInventorySha256) &&
      advisory.severityDisposition === "NO_SEVERITY_DATA_IN_PINNED_ADVISORY_RECORD" &&
      advisoryProjection.scanner === "osv-scanner" &&
      advisoryProjection.format === "json-v2.4" &&
      advisoryProjection.vulnerabilityCount === 1 &&
      canonicalJson(advisoryProjection.vulnerabilityIds) === canonicalJson(["GO-2026-5932"]) &&
      Array.isArray(advisoryProjection.vulnerabilities) &&
      advisoryProjection.vulnerabilities.length === 1 &&
      Array.isArray(advisoryProjection.vulnerablePackages) &&
      advisoryProjection.vulnerablePackages.length === 1,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not contain the exact selected module advisory projection`,
  );

  const compiled = record(value.compiledReachability, `${label}.compiledReachability`);
  assertExactKeys(
    compiled,
    [
      "status",
      "advisoryId",
      "module",
      "moduleVersion",
      "goVersion",
      "moduleCount",
      "rootCount",
      "packageCount",
      "moduleInventorySha256",
      "rootInventorySha256",
      "packageInventorySha256",
      "absentAffectedPackages",
      "modules",
      "roots",
      "packages",
      "projection",
    ],
    `${label}.compiledReachability`,
  );
  const affectedPackages = [
    "golang.org/x/crypto/openpgp",
    "golang.org/x/crypto/openpgp/armor",
    "golang.org/x/crypto/openpgp/clearsign",
    "golang.org/x/crypto/openpgp/elgamal",
    "golang.org/x/crypto/openpgp/errors",
    "golang.org/x/crypto/openpgp/packet",
    "golang.org/x/crypto/openpgp/s2k",
  ].sort(compareUtf8);
  const packages = compiled.packages;
  const modules = compiled.modules;
  const roots = compiled.roots;
  const govulnProjection = record(compiled.projection, `${label}.compiledReachability.projection`);
  assert(
    compiled.status === "MODULE_LEVEL_ONLY_OPENPGP_PACKAGES_ABSENT_FROM_EXACT_BINARY_GRAPH" &&
      compiled.advisoryId === "GO-2026-5932" &&
      compiled.module === "golang.org/x/crypto" &&
      compiled.moduleVersion === "v0.53.0" &&
      compiled.goVersion === "go1.25.12" &&
      Array.isArray(modules) &&
      modules.length > 0 &&
      compiled.moduleCount === modules.length &&
      Array.isArray(roots) &&
      roots.length > 0 &&
      compiled.rootCount === roots.length &&
      Array.isArray(packages) &&
      packages.length > 0 &&
      compiled.packageCount === packages.length &&
      canonicalJson(compiled.absentAffectedPackages) === canonicalJson(affectedPackages) &&
      affectedPackages.every((packagePath) => !packages.includes(packagePath)) &&
      ["moduleInventorySha256", "rootInventorySha256", "packageInventorySha256"].every(
        (key) => typeof compiled[key] === "string" && SHA256_PATTERN.test(compiled[key]),
      ) &&
      govulnProjection.scanner === "govulncheck" &&
      govulnProjection.goVersion === "go1.25.12" &&
      govulnProjection.database === "databases/govuln/db" &&
      govulnProjection.packageFindingCount === 0 &&
      govulnProjection.symbolFindingCount === 0 &&
      Array.isArray(govulnProjection.findings) &&
      govulnProjection.findings.length === govulnProjection.findingCount,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not prove affected OpenPGP packages absent from the exact binary graph`,
  );

  const secretScan = record(value.secretScan, `${label}.secretScan`);
  assertExactKeys(
    secretScan,
    ["status", "sourceBundleSha256", "projection"],
    `${label}.secretScan`,
  );
  const secretProjection = record(secretScan.projection, `${label}.secretScan.projection`);
  assert(
    secretScan.status === "ZERO_FINDINGS_IN_EXACT_PINNED_SOURCE_BUNDLE_SCAN" &&
      typeof secretScan.sourceBundleSha256 === "string" &&
      SHA256_PATTERN.test(secretScan.sourceBundleSha256) &&
      secretProjection.scanner === "gitleaks" &&
      secretProjection.findingCount === 0 &&
      Array.isArray(secretProjection.fingerprints) &&
      secretProjection.fingerprints.length === 0,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not contain the exact zero-secret projection`,
  );

  const boundary = record(value.claimBoundary, `${label}.claimBoundary`);
  assertExactKeys(
    boundary,
    [
      "advisoryScope",
      "globalZeroAdvisoryClaim",
      "callerCountClaimsAccepted",
      "scannerExecutionAuthority",
      "networkAuthority",
      "runtimeAuthority",
      "activationAuthority",
      "legalDispositionAuthority",
      "distributionAuthority",
    ],
    `${label}.claimBoundary`,
  );
  assert(
    boundary.advisoryScope === "PINNED_OWNER_LOCAL_DATABASE_SNAPSHOTS_AND_SUBJECTS_ONLY" &&
      boundary.globalZeroAdvisoryClaim === false &&
      boundary.callerCountClaimsAccepted === false &&
      [
        "scannerExecutionAuthority",
        "networkAuthority",
        "runtimeAuthority",
        "activationAuthority",
        "legalDispositionAuthority",
        "distributionAuthority",
      ].every((key) => boundary[key] === "NONE"),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} overstates the scanner evidence claim boundary`,
  );
}

function parseHelperPackageGraph(body: Buffer, label: string): readonly string[] {
  const text = body.toString("utf8");
  assert(
    Buffer.from(text, "utf8").equals(body),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not canonical UTF-8`,
  );
  const values: Record<string, unknown>[] = [];
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (inString) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
      continue;
    }
    if (character === "}") {
      depth -= 1;
      assert(
        depth >= 0 && start >= 0,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label} has unbalanced JSON objects`,
      );
      if (depth === 0) {
        const document = text.slice(start, index + 1);
        assertNoDuplicateJsonKeys(document, `${label}[${values.length}]`);
        try {
          values.push(record(JSON.parse(document) as unknown, `${label}[${values.length}]`));
        } catch (error) {
          if (error instanceof A2PointOfUseError) throw error;
          fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", `${label} contains invalid JSON`, error);
        }
      }
      continue;
    }
    assert(
      depth !== 0 || /\s/u.test(character),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} contains data outside JSON objects`,
    );
  }
  assert(
    depth === 0 && !inString && values.length > 0 && values.length <= 100_000,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} is not one bounded Go package JSON stream`,
  );
  const packages = values.map((value, index) => {
    assert(
      typeof value.ImportPath === "string" && value.ImportPath.length > 0,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}[${index}] has no canonical ImportPath`,
    );
    return value.ImportPath;
  });
  packages.sort(compareUtf8);
  assert(
    new Set(packages).size === packages.length &&
      !packages.some((packagePath) =>
        FORBIDDEN_COMPILED_PREFIXES.some(
          (prefix) => packagePath === prefix.slice(0, -1) || packagePath.startsWith(prefix),
        ),
      ),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} contains duplicate or forbidden compiled packages`,
  );
  return Object.freeze(packages);
}

function helperBuildGraph(
  captured: ReadonlyMap<string, CapturedFile>,
  lane: "build-a" | "build-b",
  binding: (typeof RELEASE_HELPER_BINDINGS)[number],
): Readonly<Record<string, unknown>> {
  const versionPath = `${RELEASE_DIRECTORY}/${lane}/${binding.versionFile}`;
  const packagesPath = `${RELEASE_DIRECTORY}/${lane}/${binding.packagesFile}`;
  const versionFile = captured.get(versionPath);
  const packagesFile = captured.get(packagesPath);
  assert(
    versionFile !== undefined && packagesFile !== undefined,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${lane} omits ${binding.name} build metadata`,
  );
  const text = versionFile.body.toString("utf8").replaceAll("\r\n", "\n");
  assert(
    Buffer.from(text, "utf8").equals(versionFile.body) && text.endsWith("\n"),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${versionPath} is not canonical newline-terminated UTF-8`,
  );
  const lines = text.trimEnd().split("\n");
  assert(
    lines.shift() === "binary: go1.25.12",
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${versionPath} has the wrong Go version`,
  );
  let root: string | undefined;
  let mainCount = 0;
  const modules: { readonly path: string; readonly version: string }[] = [];
  for (const line of lines) {
    const fields = line.trimStart().split("\t");
    if (fields[0] === "path") {
      assert(
        fields.length === 2 && root === undefined,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${versionPath} has an ambiguous binary root`,
      );
      root = fields[1];
    } else if (fields[0] === "mod") {
      assert(
        fields.length >= 3 && mainCount === 0,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${versionPath} has an ambiguous main module`,
      );
      mainCount += 1;
      modules.push({ path: fields[1] ?? "", version: fields[2] ?? "" });
    } else if (fields[0] === "dep") {
      assert(
        fields.length >= 3,
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${versionPath} has an invalid dependency module`,
      );
      modules.push({ path: fields[1] ?? "", version: fields[2] ?? "" });
    } else if (fields[0] === "=>") {
      fail("AEN_A2_RECEIPT_SEMANTICS_INVALID", `${versionPath} contains a module replacement`);
    } else {
      assert(
        fields[0] === "build",
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${versionPath} contains unsupported binary metadata`,
      );
    }
  }
  modules.sort((left, right) =>
    compareUtf8(`${left.path}\0${left.version}`, `${right.path}\0${right.version}`),
  );
  const packages = parseHelperPackageGraph(packagesFile.body, packagesPath);
  assert(
    root === binding.root &&
      mainCount === 1 &&
      modules.length > 0 &&
      modules.every(
        ({ path: modulePath, version }) => modulePath.length > 0 && version.length > 0,
      ) &&
      new Set(modules.map(({ path: modulePath, version }) => `${modulePath}\0${version}`)).size ===
        modules.length &&
      packages.includes(binding.root),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${lane} does not carry the exact ${binding.name} compiled graph`,
  );
  return deepFreeze({ goVersion: "go1.25.12", modules, roots: [root], packages });
}

function verifyHelperBinaryScannerEvidenceAtPointOfUse(
  captured: ReadonlyMap<string, CapturedFile>,
): void {
  const evidencePath = `${RELEASE_DIRECTORY}/${HELPER_SECURITY_EVIDENCE_PATH}`;
  const evidenceFile = captured.get(evidencePath);
  assert(
    evidenceFile !== undefined,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    "helper-binary scanner evidence is absent from the captured authoritative release",
  );
  const evidence = record(parseExactJson(evidenceFile.body, evidencePath), evidencePath);
  assertExactKeys(
    evidence,
    [
      "schemaVersion",
      "kind",
      "status",
      "helpers",
      "rawScannerOutputCommitted",
      "activationAuthority",
    ],
    evidencePath,
  );
  assert(
    evidence.schemaVersion === 1 &&
      evidence.kind === "agng.aen.d1a.helper-binary-scanner-evidence.v1" &&
      evidence.status === "HELPER_BINARIES_SCANNED_AND_BYTE_BOUND_NON_ACTIVATING" &&
      evidence.rawScannerOutputCommitted === false &&
      evidence.activationAuthority === "NONE" &&
      Array.isArray(evidence.helpers) &&
      evidence.helpers.length === 2,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${evidencePath} is not the exact two-helper scanner closure`,
  );
  for (const [index, binding] of RELEASE_HELPER_BINDINGS.entries()) {
    const binaryName = binding.name;
    const helper = record(evidence.helpers[index], `${evidencePath}.helpers[${index}]`);
    assertExactKeys(
      helper,
      ["name", "package", "binary", "graph", "sbom", "advisory"],
      `${evidencePath}.helpers[${index}]`,
    );
    const binaryIdentity = positiveIdentity(
      helper.binary,
      `${evidencePath}.helpers[${index}].binary`,
    );
    const laneA = captured.get(`${RELEASE_DIRECTORY}/build-a/${binaryName}`);
    const laneB = captured.get(`${RELEASE_DIRECTORY}/build-b/${binaryName}`);
    assert(
      helper.name === binaryName &&
        helper.package === binding.package &&
        laneA !== undefined &&
        laneB !== undefined &&
        laneA.body.byteLength === binaryIdentity.bytes &&
        laneA.sha256 === binaryIdentity.sha256 &&
        laneB.body.byteLength === binaryIdentity.bytes &&
        laneB.sha256 === binaryIdentity.sha256,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${evidencePath} does not bind both exact ${binaryName} build artifacts`,
    );

    const graph = record(helper.graph, `${evidencePath}.helpers[${index}].graph`);
    assertExactKeys(
      graph,
      ["goVersion", "modules", "roots", "packages"],
      `${evidencePath}.helpers[${index}].graph`,
    );
    const laneAGraph = helperBuildGraph(captured, "build-a", binding);
    const laneBGraph = helperBuildGraph(captured, "build-b", binding);
    assert(
      graph.goVersion === "go1.25.12" &&
        Array.isArray(graph.modules) &&
        graph.modules.length > 0 &&
        canonicalJson(graph.roots) === canonicalJson([binding.root]) &&
        Array.isArray(graph.packages) &&
        graph.packages.includes(binding.root) &&
        canonicalJson(graph) === canonicalJson(laneAGraph) &&
        canonicalJson(graph) === canonicalJson(laneBGraph),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${evidencePath} does not bind the exact two-lane ${binaryName} compiled graph`,
    );

    const sbom = record(helper.sbom, `${evidencePath}.helpers[${index}].sbom`);
    assertExactKeys(
      sbom,
      ["raw", "invocationReceiptSha256", "canonical", "canonicalSha256"],
      `${evidencePath}.helpers[${index}].sbom`,
    );
    positiveIdentity(sbom.raw, `${evidencePath}.helpers[${index}].sbom.raw`);
    verifyCanonicalSpdx(
      sbom.canonical,
      binaryName,
      binaryIdentity.sha256,
      `${evidencePath}.helpers[${index}].sbom.canonical`,
    );
    const canonicalSha256 = sha256(Buffer.from(`${canonicalJson(sbom.canonical)}\n`, "utf8"));
    const syftInvocation = captured.get(
      `${RELEASE_DIRECTORY}/invocation-syft-${binaryName}.v1.json`,
    );
    assert(
      typeof sbom.invocationReceiptSha256 === "string" &&
        SHA256_PATTERN.test(sbom.invocationReceiptSha256) &&
        syftInvocation !== undefined &&
        sbom.invocationReceiptSha256 === syftInvocation.sha256 &&
        sbom.canonicalSha256 === canonicalSha256,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${evidencePath} helper SBOM and invocation identities are not independently reproducible`,
    );

    const advisory = record(helper.advisory, `${evidencePath}.helpers[${index}].advisory`);
    assertExactKeys(
      advisory,
      ["status", "raw", "invocationReceiptSha256", "projection"],
      `${evidencePath}.helpers[${index}].advisory`,
    );
    positiveIdentity(advisory.raw, `${evidencePath}.helpers[${index}].advisory.raw`);
    const projection = record(
      advisory.projection,
      `${evidencePath}.helpers[${index}].advisory.projection`,
    );
    const govulnInvocation = captured.get(
      `${RELEASE_DIRECTORY}/invocation-govuln-${binaryName}.v1.json`,
    );
    assert(
      (advisory.status === 0 || advisory.status === 3) &&
        typeof advisory.invocationReceiptSha256 === "string" &&
        SHA256_PATTERN.test(advisory.invocationReceiptSha256) &&
        govulnInvocation !== undefined &&
        advisory.invocationReceiptSha256 === govulnInvocation.sha256 &&
        projection.scanner === "govulncheck" &&
        projection.database === "PINNED_OFFLINE_GO_VULNDB" &&
        projection.goVersion === "go1.25.12" &&
        projection.packageFindingCount === 0 &&
        projection.symbolFindingCount === 0 &&
        Array.isArray(projection.modules) &&
        projection.modules.length > 0 &&
        canonicalJson(projection.roots) === canonicalJson(graph.roots) &&
        Array.isArray(projection.findings) &&
        projection.findings.length === projection.findingCount,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${evidencePath} helper advisory is not the real bounded govuln projection`,
    );
  }
}

function verifyNetworkManifest(
  value: unknown,
  candidate: A2PrelaunchCandidate,
  label: string,
): void {
  const manifest = record(value, label);
  assert(
    manifest.domain === "AEN" &&
      manifest.claim === "AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET" &&
      manifest.validatorCount === 1 &&
      manifest.operatorFailureDomains === 1 &&
      manifest.bftClaim === false &&
      manifest.decentralizedClaim === false,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not describe the single-operator non-BFT AEN`,
  );
  requireDeepValue(manifest, candidate.genesis.cosmosChainId, label);
  assertNonAuthorizing(manifest, label);
  const endpoints = deepValuesForKey(manifest, "endpoints")[0];
  assert(
    Array.isArray(endpoints) &&
      endpoints.length > 0 &&
      endpoints.every((entry) => {
        if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return false;
        const endpoint = entry as Record<string, unknown>;
        return (
          (endpoint.host === "127.0.0.1" || endpoint.host === "::1") &&
          endpoint.public === false &&
          endpoint.unsafe === false
        );
      }),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} must contain one or more private loopback-only safe endpoints`,
  );
}

function verifyResolvedGenesis(
  value: unknown,
  candidate: A2PrelaunchCandidate,
  label: string,
): void {
  const genesis = record(value, label);
  const chainId = genesis.chain_id ?? genesis.chainId ?? genesis.cosmosChainId;
  assert(
    chainId === candidate.genesis.cosmosChainId,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} has the wrong chain identity`,
  );
  const validators = genesis.validators;
  assert(
    Array.isArray(validators) && validators.length === 1,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} must bind exactly one validator`,
  );
  const validator = record(validators[0], `${label}.validators[0]`);
  assert(
    validator.power === 1 || validator.power === "1",
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} validator consensus power must be exactly one`,
  );
  assertNonAuthorizing(genesis, label);
}

function verifyMachOArm64Executable(body: Buffer): void {
  const headerBytes = 32;
  assert(
    body.byteLength >= headerBytes &&
      body.readUInt32LE(0) === 0xfeedfacf &&
      body.readInt32LE(4) === 0x0100000c &&
      body.readUInt32LE(12) === 2,
    "AEN_A2_EVIDENCE_TYPE_INVALID",
    "release executable is not a native 64-bit Darwin arm64 Mach-O executable",
  );
  const commandCount = body.readUInt32LE(16);
  const commandBytes = body.readUInt32LE(20);
  assert(
    commandCount > 0 &&
      commandCount <= 4_096 &&
      commandBytes >= commandCount * 8 &&
      headerBytes + commandBytes <= body.byteLength,
    "AEN_A2_EVIDENCE_TYPE_INVALID",
    "release executable has an invalid Mach-O load-command table",
  );
  let offset = headerBytes;
  const commandEnd = headerBytes + commandBytes;
  for (let index = 0; index < commandCount; index += 1) {
    assert(
      offset + 8 <= commandEnd,
      "AEN_A2_EVIDENCE_TYPE_INVALID",
      "release executable truncates a Mach-O load-command header",
    );
    const commandSize = body.readUInt32LE(offset + 4);
    assert(
      commandSize >= 8 && commandSize % 4 === 0 && offset + commandSize <= commandEnd,
      "AEN_A2_EVIDENCE_TYPE_INVALID",
      "release executable contains an invalid Mach-O load command",
    );
    offset += commandSize;
  }
  assert(
    offset === commandEnd,
    "AEN_A2_EVIDENCE_TYPE_INVALID",
    "release executable Mach-O load commands do not consume the declared table",
  );
}

function verifyCompiledSurface(
  value: unknown,
  candidate: A2PrelaunchCandidate,
  label: string,
): void {
  const surface = record(value, label);
  const expected = {
    modules: candidate.compiledSurface.modules,
    messages: candidate.compiledSurface.messages,
    precompiles: candidate.compiledSurface.precompiles,
    moduleAccounts: candidate.compiledSurface.moduleAccounts,
    governanceMessages: candidate.compiledSurface.governanceMessages,
  };
  for (const [key, wanted] of Object.entries(expected)) {
    assert(
      canonicalJson(surface[key]) === canonicalJson(wanted),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}.${key} differs from the candidate's compiled surface`,
    );
  }
  const rpc = record(surface.rpcSurface, `${label}.rpcSurface`);
  assert(
    rpc.routeFingerprintSha256 === AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256 &&
      rpc.allTransactionIngressRejected === true &&
      rpc.transactionRejectionBoundary === "CHECK_TX_APPLICATION_AND_NOP_MEMPOOL" &&
      surface.activationAuthority === "NONE",
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not bind the exact transaction-disabled RPC surface`,
  );
  assertNonAuthorizing(surface, label);
}

function releaseEvidenceSet(
  value: unknown,
  expectedPaths: readonly string[],
  label: string,
): readonly { readonly path: string; readonly bytes: number; readonly sha256: string }[] {
  assert(
    Array.isArray(value) && value.length === expectedPaths.length,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} does not contain the exact positive evidence set`,
  );
  const entries = value.map((item, index) => {
    const entry = record(item, `${label}[${index}]`);
    assertExactKeys(entry, ["path", "bytes", "sha256"], `${label}[${index}]`);
    const evidencePath = entry.path;
    const evidenceSha256 = entry.sha256;
    assert(
      typeof evidencePath === "string" &&
        evidencePath === expectedPaths[index] &&
        Number.isSafeInteger(entry.bytes) &&
        Number(entry.bytes) > 0 &&
        typeof evidenceSha256 === "string" &&
        SHA256_PATTERN.test(evidenceSha256),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label}[${index}] is not one exact canonically ordered evidence identity`,
    );
    return {
      path: evidencePath,
      bytes: Number(entry.bytes),
      sha256: evidenceSha256,
    };
  });
  assert(
    new Set(entries.map((entry) => entry.sha256)).size === entries.length,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    `${label} evidence document identities are not distinct`,
  );
  return entries;
}

function semanticVerify(
  role: A2PrelaunchEvidenceRole,
  body: Buffer,
  candidate: A2PrelaunchCandidate,
): A2SemanticReceiptResult {
  const label = role;
  if (role === "moduleGraph") {
    const modules = parseModuleGraph(body, label);
    return {
      role,
      format: "JSON_STREAM",
      semanticKind: "GO_MODULE_GRAPH",
      semanticStatus: `${modules.length}_MODULES_BOUND`,
    };
  }
  if (role === "goSum") {
    verifyGoSum(body, label);
    return {
      role,
      format: "UTF8_TEXT",
      semanticKind: "GO_SUM",
      semanticStatus: "SELECTED_MODULE_CHECKSUM_BOUND",
    };
  }
  const value = parseExactJson(body, label);
  if (role === "cleanTreeEvidence") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.source-binding.v1",
      new Set(["CLEAN_COMMITTED_SOURCE_BOUND"]),
    );
    assert(
      receipt.sourceCommit === candidate.releaseIdentity.sourceCommit &&
        receipt.sourceTree === candidate.releaseIdentity.sourceTree,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} differs from the exact committed release identity`,
    );
    assertExactKeys(
      receipt,
      [
        "schemaVersion",
        "kind",
        "status",
        "sourceCommit",
        "sourceTree",
        "sourceSetSha256",
        "sourceLockSha256",
        "contextArchiveSha256",
        "dockerfileSha256",
        "releaseContractSha256",
        "releaseVerifierSha256",
        "scannerPolicySha256",
        "goModSha256",
        "goSumSha256",
        "builderPlatform",
        "runtimePlatform",
        "cgoEnabled",
        "activationAuthority",
      ],
      label,
    );
    for (const key of [
      "sourceSetSha256",
      "sourceLockSha256",
      "contextArchiveSha256",
      "dockerfileSha256",
      "releaseContractSha256",
      "releaseVerifierSha256",
      "scannerPolicySha256",
      "goModSha256",
      "goSumSha256",
    ]) {
      assert(
        typeof receipt[key] === "string" && SHA256_PATTERN.test(receipt[key]),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label}.${key} is not one exact SHA-256 identity`,
      );
    }
  } else if (role === "sourceSet") {
    verifySourceSet(value, label);
  } else if (role === "builderImageAcquisition") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.builder-image-acquisition.v1",
      new Set(["PINNED_BUILDER_IMAGE_ARCHIVE_CAPTURED_PRIVATE_NON_ACTIVATING"]),
    );
    assertExactKeys(
      receipt,
      [
        "schemaVersion",
        "kind",
        "status",
        "sourceBindingSha256",
        "buildPlanSha256",
        "buildLineageSha256",
        "builderImageSubject",
        "builderImageSubjectSha256",
        "archiveEvidence",
        "scannerSourceManifest",
        "filesystemPathAuthority",
        "networkAuthority",
        "activationAuthority",
      ],
      label,
    );
    const subject = record(receipt.builderImageSubject, `${label}.builderImageSubject`);
    const archive = record(receipt.archiveEvidence, `${label}.archiveEvidence`);
    const imageBinding = record(archive.imageBinding, `${label}.archiveEvidence.imageBinding`);
    const scannerSource = record(receipt.scannerSourceManifest, `${label}.scannerSourceManifest`);
    assert(
      subject.digest === candidate.build.builderImageDigest &&
        typeof receipt.builderImageSubjectSha256 === "string" &&
        SHA256_PATTERN.test(receipt.builderImageSubjectSha256) &&
        sha256(Buffer.from(canonicalJson(subject), "utf8")) === receipt.builderImageSubjectSha256 &&
        archive.schemaVersion === 1 &&
        archive.kind === "agng.aen.d1a.builder-image-archive.v1" &&
        archive.status === "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING" &&
        canonicalJson(archive.builderImageSubject) === canonicalJson(subject) &&
        archive.builderImageSubjectSha256 === receipt.builderImageSubjectSha256 &&
        typeof archive.imageBindingSha256 === "string" &&
        sha256(Buffer.from(canonicalJson(imageBinding), "utf8")) === archive.imageBindingSha256 &&
        archive.filesystemPathAuthority === "NONE_PATH_NEUTRAL" &&
        archive.networkAuthority === "NONE" &&
        archive.activationAuthority === "NONE" &&
        Number.isSafeInteger(scannerSource.bytes) &&
        Number(scannerSource.bytes) > 0 &&
        typeof scannerSource.sha256 === "string" &&
        SHA256_PATTERN.test(scannerSource.sha256) &&
        receipt.filesystemPathAuthority === "NONE_PATH_NEUTRAL" &&
        receipt.networkAuthority === "NONE",
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} does not bind the pinned builder image and exact path-neutral archive subject`,
    );
    for (const key of ["sourceBindingSha256", "buildPlanSha256", "buildLineageSha256"]) {
      assert(
        typeof receipt[key] === "string" && SHA256_PATTERN.test(receipt[key]),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label}.${key} is not one exact SHA-256 identity`,
      );
    }
  } else if (role === "toolchainEvidence") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.host-toolchain.v1",
      new Set(["OWNER_PRIVATE_EXECUTORS_AND_SERVER_VERIFIED"]),
    );
    const goToolchain = record(receipt.goToolchain, `${label}.goToolchain`);
    assert(
      goToolchain.version === "go version go1.25.12 darwin/arm64",
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} does not bind the exact reviewed host Go toolchain`,
    );
  } else if (role === "builderImageSbom") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.builder-image-sbom.v1",
      CLOSED_BUILDER_STATUSES,
    );
    assertExactKeys(
      receipt,
      ["schemaVersion", "kind", "status", "projection", "activationAuthority"],
      label,
    );
    verifyBuilderSyftProjection(receipt.projection, `${label}.projection`);
  } else if (role === "builderImageLicenseInventory") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.builder-image-license-inventory.v1",
      new Set(["COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND"]),
    );
    assertExactKeys(
      receipt,
      [
        "schemaVersion",
        "kind",
        "status",
        "packages",
        "toolchain",
        "licenseCoverage",
        "distributionLicenseInputInventory",
        "distributionLicenseInputInventoryReceipt",
        "bodiesPublished",
        "artifactSpdxConjunctionClaim",
        "legalAdvice",
        "legalConclusion",
        "distributionAuthorized",
        "publicReleaseAllowed",
        "activationAuthority",
      ],
      label,
    );
    const coverage = record(receipt.licenseCoverage, `${label}.licenseCoverage`);
    const distribution = record(
      receipt.distributionLicenseInputInventory,
      `${label}.distributionLicenseInputInventory`,
    );
    positiveIdentity(
      receipt.distributionLicenseInputInventoryReceipt,
      `${label}.distributionLicenseInputInventoryReceipt`,
    );
    assert(
      Array.isArray(receipt.packages) &&
        receipt.packages.length > 0 &&
        receipt.toolchain !== null &&
        typeof receipt.toolchain === "object" &&
        coverage.status === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
        coverage.unresolvedPackageLicenseObservationCount === 0 &&
        coverage.unresolvedToolchainObservationCount === 0 &&
        distribution.status === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
        distribution.licenseInputCount === 35 &&
        distribution.licenseInputBytes === 67_124 &&
        Array.isArray(distribution.licenseInputs) &&
        distribution.licenseInputs.length === 35 &&
        typeof distribution.licenseInputSetSha256 === "string" &&
        SHA256_PATTERN.test(distribution.licenseInputSetSha256) &&
        receipt.bodiesPublished === false &&
        receipt.artifactSpdxConjunctionClaim === false &&
        receipt.legalAdvice === false &&
        receipt.legalConclusion === false &&
        receipt.distributionAuthorized === false &&
        receipt.publicReleaseAllowed === false,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} is not the complete 35-input pinned builder license inventory`,
    );
  } else if (role === "builderImageAdvisoryClosure") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.builder-image-advisory-closure.v1",
      CLOSED_BUILDER_STATUSES,
    );
    assertExactKeys(
      receipt,
      [
        "schemaVersion",
        "kind",
        "status",
        "projection",
        "databasePolicyAdoption",
        "historicalCandidateReview",
        "globalZeroAdvisoryClaim",
        "activationAuthority",
      ],
      label,
    );
    verifyBuilderOsvProjection(receipt.projection, `${label}.projection`);
    const adoption = record(receipt.databasePolicyAdoption, `${label}.databasePolicyAdoption`);
    const historical = record(
      receipt.historicalCandidateReview,
      `${label}.historicalCandidateReview`,
    );
    assertExactKeys(
      adoption,
      ["bytes", "sha256", "status", "purpose"],
      `${label}.databasePolicyAdoption`,
    );
    assertExactKeys(
      historical,
      ["bytes", "sha256", "status", "trustedProductionPin"],
      `${label}.historicalCandidateReview`,
    );
    const adoptionIdentity = positiveIdentity(
      { bytes: adoption.bytes, sha256: adoption.sha256 },
      `${label}.databasePolicyAdoption.identity`,
    );
    const historicalIdentity = positiveIdentity(
      { bytes: historical.bytes, sha256: historical.sha256 },
      `${label}.historicalCandidateReview.identity`,
    );
    assert(
      typeof adoption.status === "string" &&
        adoption.status.length > 0 &&
        typeof adoption.purpose === "string" &&
        adoption.purpose.length > 0 &&
        typeof historical.status === "string" &&
        historical.status.length > 0 &&
        historical.trustedProductionPin === false &&
        adoptionIdentity.sha256 !== historicalIdentity.sha256 &&
        receipt.globalZeroAdvisoryClaim === false,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} does not separate adopted policy from historical candidate review`,
    );
    for (const severity of deepValuesForKey(receipt, "severity")) {
      assert(
        !["CRITICAL", "HIGH", "UNKNOWN"].includes(String(severity).toUpperCase()),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label} contains an unresolved blocking severity`,
      );
    }
  } else if (role === "binarySbom") {
    verifySpdx(value, candidate, label);
  } else if (role === "licenseClosure") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.license-closure.v1",
      new Set(["COMPLETE_ENGINEERING_INVENTORY_NO_UNKNOWN_THIRD_PARTY_OBSERVATIONS"]),
    );
    assert(
      receipt.binarySha256 === candidate.node.binarySha256 &&
        receipt.unresolvedCount === 0 &&
        receipt.unknownThirdPartyObservationCount === 0,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} is not closed over the exact node binary`,
    );
  } else if (role === "advisoryClosure" || role === "secretScanReceipt") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.scanner-security-evidence.v1",
      new Set(["PINNED_OWNER_LOCAL_SECURITY_DISPOSITION_VERIFIED_NON_ACTIVATING"]),
    );
    verifyScannerSecurityEvidenceShape(receipt, candidate, label);
  } else if (role === "releaseSecurityClosure") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.release-security-closure.v1",
      new Set(["BINARY_AND_BUILDER_SECURITY_DOMAINS_CROSS_BOUND_NON_ACTIVATING"]),
    );
    const source = record(receipt.source, `${label}.source`);
    const build = record(receipt.build, `${label}.build`);
    const databases = record(receipt.databases, `${label}.databases`);
    const closure = record(receipt.closure, `${label}.closure`);
    assertExactKeys(
      receipt,
      [
        "schemaVersion",
        "kind",
        "status",
        "source",
        "build",
        "scannerPolicySha256",
        "databases",
        "binaryEvidence",
        "builderImageEvidence",
        "closure",
        "releaseSecurityClosureSha256",
        "legalConclusion",
        "distributionAuthorized",
        "runtimeAuthority",
        "activationAuthority",
      ],
      label,
    );
    assertExactKeys(source, ["sourceCommit", "sourceTree", "sourceSetSha256"], `${label}.source`);
    const buildKeys = [
      "binarySha256",
      "buildLineageSha256",
      "buildPlanSha256",
      "builderImageArchiveBindingSha256",
      "builderImageSubjectSha256",
    ];
    assertExactKeys(build, buildKeys, `${label}.build`);
    const databaseKeys = [
      "alpinePolicyAdoptionSha256",
      "alpineReviewSha256",
      "goVulnerabilityArchiveSha256",
      "goVulnerabilityTreeSha256",
      "osvAlpineArchiveSha256",
      "osvGoArchiveSha256",
    ];
    assertExactKeys(databases, databaseKeys, `${label}.databases`);
    const closureKeys = [
      "binaryBlockedFindingCount",
      "binaryDetectedSecretCount",
      "binaryUnresolvedLicenseCount",
      "builderBlockedFindingCount",
      "builderUnresolvedLicenseCount",
      "globalZeroAdvisoryClaim",
      "rawOutputsPublished",
    ];
    assertExactKeys(closure, closureKeys, `${label}.closure`);
    const binaryEvidence = releaseEvidenceSet(
      receipt.binaryEvidence,
      BINARY_SECURITY_EVIDENCE_PATHS,
      `${label}.binaryEvidence`,
    );
    const builderImageEvidence = releaseEvidenceSet(
      receipt.builderImageEvidence,
      BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
      `${label}.builderImageEvidence`,
    );
    assert(
      source.sourceCommit === candidate.releaseIdentity.sourceCommit &&
        source.sourceTree === candidate.releaseIdentity.sourceTree &&
        build.binarySha256 === candidate.node.binarySha256 &&
        typeof build.buildLineageSha256 === "string" &&
        SHA256_PATTERN.test(build.buildLineageSha256) &&
        typeof build.buildPlanSha256 === "string" &&
        SHA256_PATTERN.test(build.buildPlanSha256) &&
        typeof build.builderImageSubjectSha256 === "string" &&
        SHA256_PATTERN.test(build.builderImageSubjectSha256) &&
        typeof build.builderImageArchiveBindingSha256 === "string" &&
        SHA256_PATTERN.test(build.builderImageArchiveBindingSha256) &&
        closure.binaryUnresolvedLicenseCount === 0 &&
        closure.builderUnresolvedLicenseCount === 0 &&
        closure.binaryBlockedFindingCount === 0 &&
        closure.builderBlockedFindingCount === 0 &&
        closure.binaryDetectedSecretCount === 0 &&
        closure.globalZeroAdvisoryClaim === false &&
        closure.rawOutputsPublished === false &&
        typeof receipt.scannerPolicySha256 === "string" &&
        SHA256_PATTERN.test(receipt.scannerPolicySha256) &&
        databaseKeys.every(
          (key) => typeof databases[key] === "string" && SHA256_PATTERN.test(databases[key]),
        ) &&
        databases.alpinePolicyAdoptionSha256 !== databases.alpineReviewSha256 &&
        new Set([...binaryEvidence, ...builderImageEvidence].map((entry) => entry.sha256)).size ===
          binaryEvidence.length + builderImageEvidence.length &&
        receipt.legalConclusion === false &&
        receipt.distributionAuthorized === false &&
        receipt.runtimeAuthority === "NONE",
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} is not the exact zero-blocker cross-domain closure`,
    );
    const closureInput = {
      source: {
        sourceCommit: source.sourceCommit,
        sourceTree: source.sourceTree,
        sourceSetSha256: source.sourceSetSha256,
      },
      build: Object.fromEntries(buildKeys.map((key) => [key, build[key]])),
      scannerPolicySha256: receipt.scannerPolicySha256,
      databases: Object.fromEntries(databaseKeys.map((key) => [key, databases[key]])),
      binaryEvidence,
      builderImageEvidence,
      closure: {
        binaryUnresolvedLicenseCount: closure.binaryUnresolvedLicenseCount,
        builderUnresolvedLicenseCount: closure.builderUnresolvedLicenseCount,
        binaryBlockedFindingCount: closure.binaryBlockedFindingCount,
        builderBlockedFindingCount: closure.builderBlockedFindingCount,
        binaryDetectedSecretCount: closure.binaryDetectedSecretCount,
        globalZeroAdvisoryClaim: closure.globalZeroAdvisoryClaim,
        rawOutputsPublished: closure.rawOutputsPublished,
      },
    };
    const closureIdentity = sha256(
      Buffer.from(
        `AGNG:AEN:D1A:RELEASE_SECURITY_CLOSURE:v1\0${JSON.stringify(closureInput)}\n`,
        "utf8",
      ),
    );
    assert(
      receipt.releaseSecurityClosureSha256 === closureIdentity,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} does not carry the independently reproduced closure identity`,
    );
  } else if (role === "twoBuildReceipt") {
    const receipt = assertKindStatus(
      value,
      label,
      "agng.aen.d1a.two-build-execution.v1",
      new Set(["TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED"]),
    );
    assert(
      receipt.sourceCommit === candidate.releaseIdentity.sourceCommit &&
        receipt.sourceTree === candidate.releaseIdentity.sourceTree &&
        Array.isArray(receipt.lanes) &&
        receipt.lanes.length === 2,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} is not the exact two-lane release execution`,
    );
    requireDeepValue(receipt, candidate.node.binarySha256, label);
  } else if (role === "resolvedGenesis") {
    verifyResolvedGenesis(value, candidate, label);
  } else if (role === "networkManifest") {
    verifyNetworkManifest(value, candidate, label);
  } else if (role === "nativeAssetManifest") {
    const manifest = record(value, label);
    requireDeepValue(manifest, candidate.genesis.nativeAssetCanonicalId, label);
    requireDeepValue(manifest, candidate.genesis.cosmosChainId, label);
    assert(
      deepValuesForKey(manifest, "activationAllowed").includes(false),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must preserve inactive native-asset authority`,
    );
    assertNonAuthorizing(manifest, label);
  } else if (role === "addressMappingEvidence") {
    const manifest = record(value, label);
    requireDeepValue(manifest, candidate.genesis.addressMappingVersionReservedNotActive, label);
    assert(
      deepValuesForKey(manifest, "activationAllowed").includes(false),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must preserve the reserved-not-active mapping`,
    );
    assertNonAuthorizing(manifest, label);
  } else if (role === "economicManifest") {
    const manifest = record(value, label);
    assert(
      deepValuesForKey(manifest, "implementationVerified").includes(false) &&
        !deepValuesForKey(manifest, "implementationVerified").includes(true),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must preserve the unresolved fee/burn gate`,
    );
    assert(
      deepValuesForKey(manifest, "activationAllowed").includes(false),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must not activate the unresolved transaction economy`,
    );
    assertNonAuthorizing(manifest, label);
  } else if (role === "compiledSurface") {
    verifyCompiledSurface(value, candidate, label);
  } else if (role === "supervisorEvidence") {
    const receipt = record(value, label);
    requireDeepValue(receipt, "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2", label);
    assert(
      deepValuesForKey(receipt, "pathOrArgumentActivationAuthority").includes(false),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} does not disable path/argument activation authority`,
    );
    assert(
      receipt.activationAuthority === "NONE",
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must carry literal zero activation authority`,
    );
    assertNonAuthorizing(receipt, label);
  } else if (role === "runtimeRootPolicyEvidence") {
    const receipt = record(value, label);
    for (const key of [
      "absolutePathRequired",
      "ownerOnlyPermissionsRequired",
      "outsideRepositoryRequired",
      "outsideSyncedRootsRequired",
    ]) {
      assert(
        deepValuesForKey(receipt, key).includes(true),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        `${label} does not require ${key}`,
      );
    }
    assert(
      receipt.activationAuthority === "NONE",
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must carry literal zero activation authority`,
    );
    assertNonAuthorizing(receipt, label);
  } else {
    const manifest = record(value, label);
    requireDeepValue(manifest, candidate.genesis.cosmosChainId, label);
    assert(
      deepValuesForKey(manifest, "activationAllowed").includes(false),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${label} must remain explicitly non-activating`,
    );
    assertNonAuthorizing(manifest, label);
  }
  const semantic = record(value, label);
  return {
    role,
    format: "JSON",
    semanticKind: typeof semantic.kind === "string" ? semantic.kind : role,
    semanticStatus: typeof semantic.status === "string" ? semantic.status : "SEMANTICALLY_BOUND",
  };
}

function sameInventoryIdentity(
  left: { readonly bytes: number; readonly sha256: string; readonly kind: string },
  right: { readonly bytes: number; readonly sha256: string; readonly kind: string },
): boolean {
  return left.bytes === right.bytes && left.sha256 === right.sha256 && left.kind === right.kind;
}

function verifyAuthoritativeReleaseComposition(
  candidate: A2PrelaunchCandidate,
  inventory: A2PointOfUseInventory,
  captured: ReadonlyMap<string, CapturedFile>,
): void {
  const expectedPaths = [
    ...RELEASE_PAYLOAD_PATHS.map((filePath) => `${RELEASE_DIRECTORY}/${filePath}`),
    RELEASE_MANIFEST_PATH,
    ...OVERLAY_PATHS,
  ].sort(compareUtf8);
  assert(
    canonicalJson(inventory.files.map((entry) => entry.path)) === canonicalJson(expectedPaths),
    "AEN_A2_INVENTORY_INVALID",
    "A2 inventory is not the exact 78-file release subtree (77 payloads plus embedded manifest) and 11-file overlay composition",
  );
  const inventoryByPath = new Map(inventory.files.map((entry) => [entry.path, entry]));
  const manifestEntry = inventoryByPath.get(RELEASE_MANIFEST_PATH);
  const manifestFile = captured.get(RELEASE_MANIFEST_PATH);
  assert(
    manifestEntry !== undefined &&
      manifestFile !== undefined &&
      sameInventoryIdentity(manifestEntry, inventory.releaseManifest) &&
      manifestFile.body.byteLength === inventory.releaseManifest.bytes &&
      manifestFile.sha256 === inventory.releaseManifest.sha256,
    "AEN_A2_INVENTORY_MISMATCH",
    "embedded authoritative release manifest is not byte-for-byte bound by the A2 inventory",
  );
  const manifest = parseAuthoritativeReleaseManifest(manifestFile.body, RELEASE_MANIFEST_PATH);
  assert(
    manifest.releaseId === candidate.releaseIdentity.releaseRootIdentity &&
      manifest.sourceCommit === candidate.releaseIdentity.sourceCommit &&
      manifest.sourceTree === candidate.releaseIdentity.sourceTree &&
      inventory.sourceCommit === manifest.sourceCommit &&
      inventory.sourceTree === manifest.sourceTree,
    "AEN_A2_INVENTORY_MISMATCH",
    "embedded release manifest and A2 candidate do not share one release/source identity",
  );
  for (const releaseEntry of manifest.files) {
    const combinedPath = `${RELEASE_DIRECTORY}/${releaseEntry.path}`;
    const combinedEntry = inventoryByPath.get(combinedPath);
    const file = captured.get(combinedPath);
    assert(
      combinedEntry !== undefined &&
        file !== undefined &&
        sameInventoryIdentity(combinedEntry, releaseEntry) &&
        file.body.byteLength === releaseEntry.bytes &&
        file.sha256 === releaseEntry.sha256 &&
        file.kind === releaseEntry.kind,
      "AEN_A2_INVENTORY_MISMATCH",
      `${combinedPath} differs from the embedded authoritative release manifest`,
    );
  }
  for (const overlayPath of OVERLAY_PATHS) {
    const entry = inventoryByPath.get(overlayPath);
    assert(
      entry !== undefined &&
        entry.kind === OVERLAY_KIND_BY_PATH[overlayPath as keyof typeof OVERLAY_KIND_BY_PATH] &&
        entry.bytes > 0,
      "AEN_A2_INVENTORY_MISMATCH",
      `${overlayPath} is not the exact typed A2 overlay artifact`,
    );
  }
  const sourceSetFile = captured.get(CANONICAL_ROLE_PATHS.sourceSet);
  assert(sourceSetFile !== undefined, "AEN_A2_INVENTORY_MISMATCH", "overlay source lock is absent");
  const sourceSet = record(
    parseExactJson(sourceSetFile.body, CANONICAL_ROLE_PATHS.sourceSet),
    CANONICAL_ROLE_PATHS.sourceSet,
  );
  assert(
    sourceSet.sourceSetSha256 === manifest.sourceSetSha256,
    "AEN_A2_INVENTORY_MISMATCH",
    "embedded release manifest does not bind the exact overlay source lock",
  );
  for (const binaryName of RELEASE_BINARY_NAMES) {
    const laneAPath = `${RELEASE_DIRECTORY}/build-a/${binaryName}`;
    const laneBPath = `${RELEASE_DIRECTORY}/build-b/${binaryName}`;
    const laneA = captured.get(laneAPath);
    const laneB = captured.get(laneBPath);
    const laneAEntry = inventoryByPath.get(laneAPath);
    const laneBEntry = inventoryByPath.get(laneBPath);
    assert(
      laneA !== undefined &&
        laneB !== undefined &&
        laneAEntry?.kind === "BUILD_A_ARTIFACT" &&
        laneBEntry?.kind === "BUILD_B_ARTIFACT" &&
        laneA.body.byteLength === laneB.body.byteLength &&
        laneA.sha256 === laneB.sha256,
      "AEN_A2_INVENTORY_MISMATCH",
      `${binaryName} is not byte-identical across exact build A/build B artifacts`,
    );
  }
}

function verifyCrossReceiptBindings(
  candidate: A2PrelaunchCandidate,
  inventory: A2PointOfUseInventory,
  captured: ReadonlyMap<string, CapturedFile>,
): void {
  const references = new Map(
    collectA2PrelaunchEvidenceReferences(candidate).map(({ role, reference }) => [role, reference]),
  );
  const jsonReceipt = (role: A2PrelaunchEvidenceRole): Record<string, unknown> => {
    const reference = references.get(role);
    assert(
      reference !== undefined,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${role} reference is absent`,
    );
    const file = captured.get(reference.path);
    assert(file !== undefined, "AEN_A2_RECEIPT_SEMANTICS_INVALID", `${role} bytes are absent`);
    return record(parseExactJson(file.body, role), role);
  };

  const sourceBinding = jsonReceipt("cleanTreeEvidence");
  const sourceSet = jsonReceipt("sourceSet");
  const twoBuild = jsonReceipt("twoBuildReceipt");
  const releaseSecurity = jsonReceipt("releaseSecurityClosure");
  const acquisition = jsonReceipt("builderImageAcquisition");
  const scannerSecurity = jsonReceipt("advisoryClosure");
  const secretScan = record(scannerSecurity.secretScan, "advisoryClosure.secretScan");
  const releaseSource = record(releaseSecurity.source, "releaseSecurityClosure.source");
  const releaseBuild = record(releaseSecurity.build, "releaseSecurityClosure.build");
  const sourceSetSha256 = sourceSet.sourceSetSha256;
  const sourceSetFile = captured.get(candidate.releaseIdentity.sourceSet.path);
  const goSumFile = captured.get(candidate.build.goSum.path);
  const sourceBindingFile = captured.get(candidate.releaseIdentity.cleanTreeEvidence.path);
  assert(
    typeof sourceSetSha256 === "string" &&
      SHA256_PATTERN.test(sourceSetSha256) &&
      sourceSetFile !== undefined &&
      goSumFile !== undefined &&
      sourceBindingFile !== undefined &&
      sourceBinding.sourceSetSha256 === sourceSetSha256 &&
      sourceBinding.sourceLockSha256 === sourceSetFile.sha256 &&
      sourceBinding.goSumSha256 === goSumFile.sha256 &&
      secretScan.sourceBundleSha256 === sourceBinding.contextArchiveSha256 &&
      sourceBinding.builderPlatform === candidate.build.builderPlatform &&
      sourceBinding.runtimePlatform === candidate.build.targetPlatform &&
      sourceBinding.cgoEnabled === candidate.build.cgoEnabled &&
      twoBuild.sourceSetSha256 === sourceSetSha256 &&
      releaseSource.sourceSetSha256 === sourceSetSha256 &&
      inventory.sourceCommit === candidate.releaseIdentity.sourceCommit,
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    "source lock, clean checkout, Go checksum, two-build, and release-security receipts are not one exact source identity",
  );

  const subjectSha256 = acquisition.builderImageSubjectSha256;
  const subject = record(acquisition.builderImageSubject, "builderImageAcquisition.subject");
  const archiveBindings = deepValuesForKey(acquisition, "imageBindingSha256");
  assert(
    typeof subjectSha256 === "string" &&
      SHA256_PATTERN.test(subjectSha256) &&
      sha256(Buffer.from(canonicalJson(subject), "utf8")) === subjectSha256 &&
      acquisition.sourceBindingSha256 === sourceBindingFile.sha256 &&
      releaseBuild.buildLineageSha256 === acquisition.buildLineageSha256 &&
      releaseBuild.buildPlanSha256 === acquisition.buildPlanSha256 &&
      releaseSecurity.scannerPolicySha256 === sourceBinding.scannerPolicySha256 &&
      releaseBuild.builderImageSubjectSha256 === subjectSha256 &&
      typeof releaseBuild.builderImageArchiveBindingSha256 === "string" &&
      archiveBindings.includes(releaseBuild.builderImageArchiveBindingSha256),
    "AEN_A2_RECEIPT_SEMANTICS_INVALID",
    "builder acquisition and cross-domain release closure are not one exact image subject",
  );

  const releaseEvidence = new Map<string, Record<string, unknown>>();
  for (const list of [releaseSecurity.binaryEvidence, releaseSecurity.builderImageEvidence]) {
    assert(
      Array.isArray(list),
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      "release-security evidence sets are absent during cross-binding",
    );
    for (const item of list) {
      const identity = record(item, "releaseSecurityClosure.evidence");
      assert(
        typeof identity.path === "string" && !releaseEvidence.has(identity.path),
        "AEN_A2_RECEIPT_SEMANTICS_INVALID",
        "release-security evidence path is invalid or duplicated",
      );
      releaseEvidence.set(identity.path, identity);
    }
  }
  const evidenceRolePaths: readonly [A2PrelaunchEvidenceRole, string][] = [
    ["binarySbom", "binary.sbom.spdx.json"],
    ["licenseClosure", "license-closure.v1.json"],
    ["advisoryClosure", "scanner-security-evidence.v1.json"],
    ["builderImageAcquisition", "builder-image-acquisition.v1.json"],
    ["builderImageAdvisoryClosure", "builder-image-advisory-closure.v1.json"],
    ["builderImageLicenseInventory", "builder-image-license-inventory.v1.json"],
    ["builderImageSbom", "builder-image.sbom.v1.json"],
  ];
  for (const [role, evidencePath] of evidenceRolePaths) {
    const reference = references.get(role);
    const identity = releaseEvidence.get(evidencePath);
    assert(
      reference !== undefined &&
        identity !== undefined &&
        identity.bytes === reference.bytes &&
        identity.sha256 === reference.sha256,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${role} is not the exact component bound by the release-security closure`,
    );
  }
  for (const [evidencePath, identity] of releaseEvidence) {
    const file = captured.get(`${RELEASE_DIRECTORY}/${evidencePath}`);
    assert(
      file !== undefined &&
        identity.bytes === file.body.byteLength &&
        identity.sha256 === file.sha256,
      "AEN_A2_RECEIPT_SEMANTICS_INVALID",
      `${evidencePath} is not the exact captured component bound by release-security closure`,
    );
  }
  verifyHelperBinaryScannerEvidenceAtPointOfUse(captured);
}

export interface A2SemanticReceiptResult {
  readonly role: A2PrelaunchEvidenceRole;
  readonly format: "JSON" | "JSON_STREAM" | "UTF8_TEXT";
  readonly semanticKind: string;
  readonly semanticStatus: string;
}

interface A2PointOfUseTestHooks {
  readonly afterRootOpened?: () => void | Promise<void>;
  readonly afterFileOpened?: (relativePath: string) => void | Promise<void>;
  readonly afterFileCaptured?: (relativePath: string) => void | Promise<void>;
  readonly afterInventoryCaptured?: () => void | Promise<void>;
  readonly beforeSemanticVerification?: () => void | Promise<void>;
  readonly beforeFinalStability?: () => void | Promise<void>;
}

export interface VerifyA2PrelaunchPointOfUseOptions {
  readonly evidenceRootPolicy: RuntimeRootPolicy;
  readonly expectedEvidenceRootBindingSha256?: string;
}

export interface A2MaterializedFileIdentity {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly kind: string;
  readonly ownerUid: number;
  readonly mode: 384 | 448;
  readonly hardLinkCount: 1;
  readonly type: "REGULAR_FILE";
}

export interface A2PrelaunchPointOfUseMaterialization extends AsyncDisposable {
  readonly kind: "agng.aen.a2.point-of-use-materialization.v1";
  readonly status: "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING";
  readonly candidate: A2PrelaunchCandidate;
  readonly candidateIdentitySha256: string;
  readonly evidenceRootBindingSha256: string;
  readonly completeInventorySha256: string;
  readonly materializationIdentitySha256: string;
  readonly inventory: A2PointOfUseInventory;
  readonly files: readonly A2MaterializedFileIdentity[];
  readonly semanticReceipts: readonly A2SemanticReceiptResult[];
  readonly executable: false;
  readonly runtimeAuthority: "NONE";
  readonly activationAuthority: "NONE";
  capturedBytes(relativePath: string): Buffer;
  assertStable(): Promise<void>;
  close(): Promise<void>;
}

const authenticPointOfUseMaterializations = new WeakSet<object>();

class PointOfUseMaterialization implements A2PrelaunchPointOfUseMaterialization {
  readonly kind = "agng.aen.a2.point-of-use-materialization.v1" as const;
  readonly status = "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING" as const;
  readonly executable = false as const;
  readonly runtimeAuthority = "NONE" as const;
  readonly activationAuthority = "NONE" as const;
  readonly candidateIdentitySha256: string;
  readonly files: readonly A2MaterializedFileIdentity[];
  readonly #expectedFiles: readonly string[];
  readonly #expectedDirectories: readonly string[];
  readonly #session: SecureRootSession;
  readonly #captured: ReadonlyMap<string, CapturedFile>;
  #closed = false;

  constructor(
    readonly candidate: A2PrelaunchCandidate,
    readonly evidenceRootBindingSha256: string,
    readonly completeInventorySha256: string,
    readonly materializationIdentitySha256: string,
    readonly inventory: A2PointOfUseInventory,
    readonly semanticReceipts: readonly A2SemanticReceiptResult[],
    session: SecureRootSession,
    captured: ReadonlyMap<string, CapturedFile>,
  ) {
    this.#session = session;
    this.#captured = captured;
    this.candidateIdentitySha256 = candidate.candidateIdentitySha256;
    this.files = Object.freeze(
      [...captured.values()].map((entry) =>
        Object.freeze({
          path: entry.relativePath,
          bytes: entry.body.byteLength,
          sha256: entry.sha256,
          kind: entry.kind,
          ownerUid: Number(entry.identity.uid),
          mode: Number(entry.identity.mode & 0o777n) as 384 | 448,
          hardLinkCount: 1 as const,
          type: "REGULAR_FILE" as const,
        }),
      ),
    );
    Object.freeze(this.semanticReceipts);
    this.#expectedFiles = Object.freeze(
      [
        ...inventory.files.map((entry) => entry.path),
        candidate.prelaunchEvidenceRoot.inventory.path,
      ].sort(compareUtf8),
    );
    this.#expectedDirectories = Object.freeze(expectedDirectories(this.#expectedFiles));
    authenticPointOfUseMaterializations.add(this);
    Object.freeze(this);
  }

  capturedBytes(relativePath: string): Buffer {
    this.assertOpen();
    const entry = this.#captured.get(relativePath);
    assert(
      entry !== undefined,
      "AEN_A2_EVIDENCE_PATH_INVALID",
      `${relativePath} is not one captured point-of-use file`,
    );
    return Buffer.from(entry.body);
  }

  async assertStable(): Promise<void> {
    await this.#assertStableInternal();
  }

  static async assertAuthenticStable(materialization: PointOfUseMaterialization): Promise<void> {
    await materialization.#assertStableInternal();
  }

  async #assertStableInternal(): Promise<void> {
    this.assertOpen();
    try {
      await assertSecureRootSessionStable(this.#session);
      const filesystem = await inventoryFilesystem(this.#session);
      assert(
        JSON.stringify(filesystem.files) === JSON.stringify(this.#expectedFiles),
        "AEN_A2_INVENTORY_MISMATCH",
        "evidence root contains a missing, extra, or renamed entry after point-of-use capture",
      );
      assert(
        JSON.stringify(filesystem.directories) === JSON.stringify(this.#expectedDirectories),
        "AEN_A2_INVENTORY_MISMATCH",
        "evidence root directory inventory changed after point-of-use capture",
      );
      for (const entry of this.#captured.values()) {
        const [opened, pathname, resolved] = await Promise.all([
          entry.handle.stat({ bigint: true }),
          lstat(entry.absolutePath, { bigint: true }),
          realpath(entry.absolutePath),
        ]);
        assert(
          sameFileIdentity(entry.identity, fileIdentity(opened)) &&
            sameFileIdentity(entry.identity, fileIdentity(pathname)) &&
            resolved === entry.absolutePath,
          "AEN_A2_EVIDENCE_RACE_DETECTED",
          `${entry.relativePath} moved or changed after point-of-use capture`,
        );
        const body = await readDescriptorExactly(entry.handle, opened.size, entry.relativePath);
        assert(
          sha256(body) === entry.sha256 && body.equals(entry.body),
          "AEN_A2_EVIDENCE_RACE_DETECTED",
          `${entry.relativePath} bytes changed after point-of-use capture`,
        );
      }
      await assertSecureRootSessionStable(this.#session);
    } catch (error) {
      if (error instanceof A2PointOfUseError) throw error;
      fail("AEN_A2_EVIDENCE_RACE_DETECTED", "evidence root changed after capture", error);
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const failures = await Promise.allSettled([
      ...[...this.#captured.values()].map((entry) => entry.handle.close()),
      this.#session.handle.close(),
    ]);
    const rejected = failures.find((result) => result.status === "rejected");
    if (rejected?.status === "rejected") throw rejected.reason;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  private assertOpen(): void {
    assert(
      !this.#closed,
      "AEN_A2_MATERIALIZATION_CLOSED",
      "point-of-use materialization is already closed",
    );
  }
}

function requireAuthenticPointOfUseMaterialization(value: unknown): PointOfUseMaterialization {
  assert(
    typeof value === "object" && value !== null && authenticPointOfUseMaterializations.has(value),
    "AEN_A2_CANDIDATE_SCHEMA_INVALID",
    "point-of-use materialization was not issued by the production verifier",
  );
  return value as PointOfUseMaterialization;
}

/** @internal Production supervisor boundary; intentionally absent from the package-root exports. */
export function assertAuthenticA2PrelaunchPointOfUseMaterialization(
  value: unknown,
): asserts value is A2PrelaunchPointOfUseMaterialization {
  requireAuthenticPointOfUseMaterialization(value);
}

/** @internal Production supervisor boundary; bypasses caller-dispatchable methods. */
export async function assertAuthenticA2PrelaunchPointOfUseMaterializationStable(
  value: unknown,
): Promise<void> {
  await PointOfUseMaterialization.assertAuthenticStable(
    requireAuthenticPointOfUseMaterialization(value),
  );
}

export function parseA2PrelaunchCandidateAtPointOfUse(input: unknown): A2PrelaunchCandidate {
  const parsed = a2PrelaunchCandidateSchema.safeParse(input);
  if (!parsed.success) {
    fail(
      "AEN_A2_CANDIDATE_SCHEMA_INVALID",
      "candidate does not satisfy the strict complete A2 prelaunch schema",
      parsed.error,
    );
  }
  const candidate = deepFreeze(parsed.data);
  assertCanonicalCandidatePaths(candidate);
  return candidate;
}

function validateInventoryBindings(
  inventory: A2PointOfUseInventory,
  candidate: A2PrelaunchCandidate,
  inventoryPath: string,
): void {
  assert(
    !inventory.files.some((entry) => entry.path === inventoryPath),
    "AEN_A2_INVENTORY_INVALID",
    "the closed inventory must exclude its own recursive identity",
  );
  assert(
    inventory.sourceCommit === candidate.releaseIdentity.sourceCommit &&
      inventory.sourceTree === candidate.releaseIdentity.sourceTree,
    "AEN_A2_INVENTORY_INVALID",
    "inventory source identity differs from the candidate",
  );
  const manifestEntry = inventory.files.find((entry) => entry.path === RELEASE_MANIFEST_PATH);
  assert(
    inventory.releaseRootIdentity === candidate.releaseIdentity.releaseRootIdentity &&
      inventory.binarySha256 === candidate.node.binarySha256 &&
      inventory.resolvedGenesisSha256 === candidate.genesis.resolvedInstance.sha256 &&
      manifestEntry !== undefined &&
      sameInventoryIdentity(manifestEntry, inventory.releaseManifest),
    "AEN_A2_INVENTORY_INVALID",
    "prelaunch inventory is not bound to the release, embedded manifest, binary, and resolved genesis",
  );
}

function assertReferenceBound(
  reference: A2EvidenceReference,
  inventory: ReadonlyMap<string, A2PointOfUseInventoryEntry>,
  role: A2PrelaunchEvidenceRole,
): void {
  const entry = inventory.get(reference.path);
  const allowedKinds = ROLE_INVENTORY_KINDS[role];
  assert(
    entry !== undefined &&
      entry.bytes === reference.bytes &&
      entry.sha256 === reference.sha256 &&
      allowedKinds !== undefined &&
      allowedKinds.has(entry.kind),
    "AEN_A2_INVENTORY_MISMATCH",
    `${role} is not byte-for-byte and type-for-type bound by the closed inventory`,
  );
}

async function verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseCore(
  candidateInput: unknown,
  options: VerifyA2PrelaunchPointOfUseOptions,
  testHooks?: A2PointOfUseTestHooks,
): Promise<A2PrelaunchPointOfUseMaterialization> {
  const candidate = parseA2PrelaunchCandidateAtPointOfUse(candidateInput);
  let session: SecureRootSession | undefined;
  const captured = new Map<string, CapturedFile>();
  let transferred = false;
  try {
    try {
      session = await openSecureRootSession(options.evidenceRootPolicy);
    } catch (error) {
      fail("AEN_A2_EVIDENCE_ROOT_INVALID", "evidence root is not owner-only and stable", error);
    }
    await testHooks?.afterRootOpened?.();
    await assertSecureRootSessionStable(session);
    const rootBindingSha256 = createHash("sha256")
      .update("AGNG_AEN_A2_EVIDENCE_ROOT_BINDING_V1\0", "utf8")
      .update(
        canonicalJson({
          resolvedPath: session.resolvedPath,
          dev: session.rootIdentity.dev.toString(),
          ino: session.rootIdentity.ino.toString(),
          uid: session.rootIdentity.uid.toString(),
          mode: session.rootIdentity.mode,
        }),
        "utf8",
      )
      .digest("hex");
    if (options.expectedEvidenceRootBindingSha256 !== undefined) {
      assert(
        options.expectedEvidenceRootBindingSha256 === rootBindingSha256,
        "AEN_A2_EVIDENCE_ROOT_BINDING_MISMATCH",
        "evidence root does not match the prior materialization binding",
      );
    }

    const inventoryReference = candidate.prelaunchEvidenceRoot.inventory;
    const inventoryCaptured = await captureFile(
      session,
      inventoryReference.path,
      "CLOSED_PRELAUNCH_INVENTORY",
      false,
      testHooks,
    );
    captured.set(inventoryReference.path, inventoryCaptured);
    assert(
      inventoryCaptured.body.byteLength <= MAX_INVENTORY_BYTES &&
        inventoryCaptured.body.byteLength === inventoryReference.bytes &&
        inventoryCaptured.sha256 === inventoryReference.sha256,
      "AEN_A2_INVENTORY_MISMATCH",
      "candidate inventory reference differs from the captured inventory bytes",
    );
    const parsedInventory = A2PointOfUseInventorySchema.safeParse(
      parseExactJson(inventoryCaptured.body, inventoryReference.path),
    );
    if (!parsedInventory.success) {
      fail(
        "AEN_A2_INVENTORY_INVALID",
        "captured prelaunch inventory does not satisfy its strict schema",
        parsedInventory.error,
      );
    }
    const inventory = deepFreeze(parsedInventory.data);
    validateInventoryBindings(inventory, candidate, inventoryReference.path);
    await testHooks?.afterInventoryCaptured?.();

    const inventoryByPath = new Map(inventory.files.map((entry) => [entry.path, entry]));
    const namedReferences = collectA2PrelaunchEvidenceReferences(candidate);
    for (const { role, reference } of namedReferences) {
      assertReferenceBound(reference, inventoryByPath, role);
    }
    const nodeEntry = inventoryByPath.get(candidate.node.binaryPath);
    assert(
      nodeEntry !== undefined &&
        nodeEntry.bytes === candidate.node.binaryBytes &&
        nodeEntry.sha256 === candidate.node.binarySha256 &&
        nodeEntry.kind === "BUILD_A_ARTIFACT",
      "AEN_A2_INVENTORY_MISMATCH",
      "node binary bytes, digest, and inventory type are not exact",
    );
    assert(
      !namedReferences.some(({ reference }) => reference.path === candidate.node.binaryPath) &&
        candidate.node.binaryPath !== inventoryReference.path,
      "AEN_A2_INVENTORY_INVALID",
      "node binary, receipts, and inventory must use distinct paths",
    );

    const expectedFiles = [
      ...inventory.files.map((entry) => entry.path),
      inventoryReference.path,
    ].sort(compareUtf8);
    const filesystem = await inventoryFilesystem(session);
    assert(
      JSON.stringify(filesystem.files) === JSON.stringify(expectedFiles),
      "AEN_A2_INVENTORY_MISMATCH",
      `evidence root contains a missing, extra, or renamed filesystem entry (expected ${expectedFiles.length}, observed ${filesystem.files.length})`,
    );
    assert(
      JSON.stringify(filesystem.directories) === JSON.stringify(expectedDirectories(expectedFiles)),
      "AEN_A2_INVENTORY_MISMATCH",
      "evidence root contains a missing or extra directory",
    );
    const totalBytes = inventory.files.reduce(
      (sum, entry) => sum + entry.bytes,
      inventoryReference.bytes,
    );
    assert(
      Number.isSafeInteger(totalBytes) && totalBytes <= MAX_TOTAL_CAPTURE_BYTES,
      "AEN_A2_INVENTORY_INVALID",
      "evidence root exceeds the bounded point-of-use capture size",
    );

    for (const entry of inventory.files) {
      const file = await captureFile(
        session,
        entry.path,
        entry.kind,
        RELEASE_EXECUTABLE_PATHS.has(entry.path),
        testHooks,
      );
      captured.set(entry.path, file);
      assert(
        file.body.byteLength === entry.bytes && file.sha256 === entry.sha256,
        "AEN_A2_EVIDENCE_BYTES_MISMATCH",
        `${entry.path} differs from its closed inventory identity`,
      );
    }
    verifyAuthoritativeReleaseComposition(candidate, inventory, captured);
    for (const executablePath of [...RELEASE_EXECUTABLE_PATHS].sort(compareUtf8)) {
      const executable = captured.get(executablePath);
      assert(
        executable !== undefined,
        "AEN_A2_INVENTORY_MISMATCH",
        `${executablePath} was not captured from the closed inventory`,
      );
      verifyMachOArm64Executable(executable.body);
    }

    await testHooks?.beforeSemanticVerification?.();
    const semanticReceipts = namedReferences.map(({ role, reference }) => {
      const file = captured.get(reference.path);
      assert(file !== undefined, "AEN_A2_INVENTORY_MISMATCH", `${role} was not captured`);
      return Object.freeze(semanticVerify(role, file.body, candidate));
    });
    verifyCrossReceiptBindings(candidate, inventory, captured);

    const observedEntries = expectedFiles.map((filePath) => {
      const file = captured.get(filePath);
      assert(file !== undefined, "AEN_A2_INVENTORY_MISMATCH", `${filePath} was not captured`);
      return {
        path: file.relativePath,
        bytes: file.body.byteLength,
        sha256: file.sha256,
        kind: file.kind,
        ownerUid: file.identity.uid.toString(),
        mode: Number(file.identity.mode & 0o777n),
        nlink: file.identity.nlink.toString(),
        type: "REGULAR_FILE",
      };
    });
    const completeInventorySha256 = createHash("sha256")
      .update("AGNG_AEN_A2_COMPLETE_POINT_OF_USE_INVENTORY_V1\0", "utf8")
      .update(canonicalJson(observedEntries), "utf8")
      .digest("hex");
    const materializationIdentitySha256 = createHash("sha256")
      .update("AGNG_AEN_A2_POINT_OF_USE_MATERIALIZATION_V1\0", "utf8")
      .update(
        canonicalJson({
          candidateIdentitySha256: candidate.candidateIdentitySha256,
          evidenceRootBindingSha256: rootBindingSha256,
          completeInventorySha256,
          semanticReceipts,
        }),
        "utf8",
      )
      .digest("hex");

    await testHooks?.beforeFinalStability?.();
    const result = new PointOfUseMaterialization(
      candidate,
      rootBindingSha256,
      completeInventorySha256,
      materializationIdentitySha256,
      inventory,
      Object.freeze(semanticReceipts),
      session,
      captured,
    );
    await PointOfUseMaterialization.assertAuthenticStable(result);
    transferred = true;
    return result;
  } finally {
    if (!transferred) {
      await Promise.allSettled([
        ...[...captured.values()].map((entry) => entry.handle.close()),
        ...(session === undefined ? [] : [session.handle.close()]),
      ]);
    }
  }
}

export function verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
  candidateInput: unknown,
  options: VerifyA2PrelaunchPointOfUseOptions,
): Promise<A2PrelaunchPointOfUseMaterialization> {
  return verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseCore(candidateInput, options);
}

/** @internal Race-injection seam; intentionally absent from the package-root exports. */
export function verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly(
  candidateInput: unknown,
  options: VerifyA2PrelaunchPointOfUseOptions,
  testHooks: A2PointOfUseTestHooks,
): Promise<A2PrelaunchPointOfUseMaterialization> {
  return verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseCore(
    candidateInput,
    options,
    testHooks,
  );
}

export const verifyA2PrelaunchCandidateAtPointOfUse =
  verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse;
