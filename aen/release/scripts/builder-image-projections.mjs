import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";

import { PINNED_DATABASE_ARCHIVES, PINNED_SCANNER_TOOLS } from "./scanner-capsule.mjs";
import {
  PINNED_GO_DISTRIBUTION_LICENSE_INPUTS,
  PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256,
} from "./builder-image-license-inventory.mjs";
import { BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES } from "./builder-image-public-result-files.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
} from "./scanner-database-capsule.mjs";
import { assertExactKeys, fail, sha256 } from "./lib.mjs";

const ERROR = "AEN_D1A_BUILDER_IMAGE_EVIDENCE_INVALID";
const CLOSURE_ERROR = "AEN_D1A_BUILDER_IMAGE_CLOSURE_REJECTED";
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const MAX_RAW_BYTES = 256 * 1024 * 1024;
const MAX_COLLECTION_ENTRIES = 100_000;
const MAX_JSON_DEPTH = 128;
const MAX_JSON_VALUES = 1_000_000;
const MAX_EMBEDDED_MANIFEST_BYTES = 4 * 1024 * 1024;
const MAX_EMBEDDED_CONFIG_BYTES = 4 * 1024 * 1024;
const MAX_IMAGE_LAYERS = 128;
const MAX_LAYER_BYTES = 1024 * 1024 * 1024;
const MAX_TOTAL_UNCOMPRESSED_LAYER_BYTES = 1536 * 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;
const ALPINE_NAME = /^[A-Za-z0-9][A-Za-z0-9+_.-]{0,255}$/u;
const GO_NAME =
  /^(?:stdlib|[A-Za-z0-9][A-Za-z0-9.~+-]*\.[A-Za-z0-9._~+-]+(?:\/[A-Za-z0-9._~+-]+)*)$/u;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9+_.~-]{0,255}$/u;
const VULNERABILITY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u;
const BUILDER_LICENSE_ALLOWLIST = new Set([
  "Apache-2.0",
  "BSD-3-Clause",
  "GPL-2.0-only",
  "MIT",
  "MIT AND BSD-2-Clause AND GPL-2.0-or-later",
  "MPL-2.0 AND MIT",
  "Zlib",
]);
const GO_TOOLCHAIN_COMMAND_PATHS = new Map([
  ["cmd/asm", "/usr/local/go/pkg/tool/linux_arm64/asm"],
  ["cmd/cgo", "/usr/local/go/pkg/tool/linux_arm64/cgo"],
  ["cmd/compile", "/usr/local/go/pkg/tool/linux_arm64/compile"],
  ["cmd/cover", "/usr/local/go/pkg/tool/linux_arm64/cover"],
  ["cmd/go", "/usr/local/go/bin/go"],
  ["cmd/gofmt", "/usr/local/go/bin/gofmt"],
  ["cmd/link", "/usr/local/go/pkg/tool/linux_arm64/link"],
  ["cmd/preprofile", "/usr/local/go/pkg/tool/linux_arm64/preprofile"],
  ["cmd/vet", "/usr/local/go/pkg/tool/linux_arm64/vet"],
]);

export const BUILDER_IMAGE_REFERENCE =
  "docker.io/library/golang@sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777";
export const BUILDER_IMAGE_PLATFORM = "linux/arm64/v8";
export const BUILDER_ALPINE_RELEASE = "3.24";
export const BUILDER_GO_VERSION = "1.25.12";
// These are immutable paths inside the exact pinned container filesystem, not owner-host paths.
// Public evidence may carry only these literal in-image locators after full raw rederivation.
export const BUILDER_IMAGE_PUBLIC_IN_IMAGE_LOCATORS = Object.freeze(
  ["/lib/apk/db/installed", "/usr/local/go", ...GO_TOOLCHAIN_COMMAND_PATHS.values()].sort(),
);
export const CLOSED_BUILDER_IMAGE_ZERO_FINDINGS_STATUS =
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[0];
export const CLOSED_BUILDER_IMAGE_BOUNDED_FINDINGS_STATUS =
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[1];
export const PINNED_BUILDER_TOOLCHAIN_LICENSE = Object.freeze({
  ecosystem: "Go",
  version: BUILDER_GO_VERSION,
  spdxExpression: "BSD-3-Clause",
  sourceClassification: "PINNED_D1A_LICENSE_CAPSULE_STDLIB",
  bytes: 1453,
  sha256: "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
});
const GO_DISTRIBUTION_SCOPE_ARTIFACTS = Object.freeze([
  Object.freeze({
    artifactClass: "GO_STDLIB_SCANNER_OBSERVATION",
    imagePaths: Object.freeze([...GO_TOOLCHAIN_COMMAND_PATHS.values()].sort()),
  }),
  Object.freeze({
    artifactClass: "GO_TOOLCHAIN_BINARY",
    imagePaths: Object.freeze([GO_TOOLCHAIN_COMMAND_PATHS.get("cmd/go")]),
  }),
  Object.freeze({
    artifactClass: "GO_TOOLCHAIN_COMMAND",
    imagePaths: Object.freeze([...GO_TOOLCHAIN_COMMAND_PATHS.values()].sort()),
  }),
]);

export const REQUIRED_GO_DISTRIBUTION_LICENSE_SCOPE_REVIEW = Object.freeze({
  schemaVersion: 1,
  kind: "agng.aen.d1a.go-distribution-license-scope-review.v1",
  status: "INDEPENDENT_REVIEW_REQUIRED_NONAUTHORIZING",
  goVersion: BUILDER_GO_VERSION,
  observedRootLicense: Object.freeze({ ...PINNED_BUILDER_TOOLCHAIN_LICENSE }),
  coveredArtifactClasses: GO_DISTRIBUTION_SCOPE_ARTIFACTS,
  requiredLicenseInputInventory: Object.freeze({
    status: "COMPLETE_REVIEWED_GO_DISTRIBUTION_LICENSE_INPUT_INVENTORY_REQUIRED",
    imageRoot: "/usr/local/go",
    topology: "ALL_REGULAR_LICENSE_AND_PATENT_FILES_UNDER_PINNED_IMAGE_ROOT",
    requiredEntryFields: Object.freeze(["relativePath", "bytes", "sha256", "classification"]),
    entryCount: null,
    inventorySha256: null,
  }),
  scopeConclusion: null,
  independentReviewReceipt: null,
  engineeringBoundary: "ENGINEERING_INVENTORY_ONLY_NO_LEGAL_OR_DISTRIBUTION_CONCLUSION",
  legalAuthority: "NONE_NOT_LEGAL_ADVICE",
  distributionAuthority: "NONE",
  activationAuthority: "NONE",
});
const BUILDER_PROVENANCE_URI =
  "pkg:docker/golang?digest=sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777&platform=linux%2Farm64";

function exactKeys(value, keys, label) {
  try {
    assertExactKeys(value, keys, label);
  } catch {
    fail(ERROR, `${label} keys are not exact`);
  }
}

function record(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(ERROR, `${label} must be an object`);
  }
  return value;
}

function array(value, label, { nonempty = false } = {}) {
  if (
    !Array.isArray(value) ||
    value.length > MAX_COLLECTION_ENTRIES ||
    (nonempty && value.length === 0)
  ) {
    fail(ERROR, `${label} must be a bounded${nonempty ? " nonempty" : ""} array`);
  }
  return value;
}

function string(value, label, pattern, { allowEmpty = false, maximum = 4096 } = {}) {
  if (
    typeof value !== "string" ||
    (!allowEmpty && value.length === 0) ||
    value.length > maximum ||
    (pattern && !pattern.test(value))
  ) {
    fail(ERROR, `${label} is invalid`);
  }
  return value;
}

function boundedRaw(raw, label) {
  const body = Buffer.isBuffer(raw)
    ? raw
    : typeof raw === "string"
      ? Buffer.from(raw, "utf8")
      : null;
  if (!body || body.byteLength === 0 || body.byteLength > MAX_RAW_BYTES) {
    fail(ERROR, `${label} must contain 1..${MAX_RAW_BYTES} bytes`);
  }
  let text;
  try {
    text = UTF8.decode(body);
  } catch {
    fail(ERROR, `${label} is not valid UTF-8`);
  }
  return { body, text };
}

function assertNoDuplicateJsonKeys(text, label) {
  let cursor = 0;
  let values = 0;

  function countValue(depth) {
    values += 1;
    if (values > MAX_JSON_VALUES || depth > MAX_JSON_DEPTH) {
      fail(ERROR, `${label} exceeds the JSON complexity bound`);
    }
  }

  function skipWhitespace() {
    while (cursor < text.length && [0x09, 0x0a, 0x0d, 0x20].includes(text.charCodeAt(cursor))) {
      cursor += 1;
    }
  }

  function parseString() {
    const start = cursor;
    if (text[cursor] !== '"') fail(ERROR, `${label} contains an invalid JSON string`);
    cursor += 1;
    while (cursor < text.length) {
      const character = text[cursor];
      if (character === '"') {
        cursor += 1;
        try {
          return JSON.parse(text.slice(start, cursor));
        } catch {
          fail(ERROR, `${label} contains an invalid JSON string`);
        }
      }
      if (character === "\\") {
        cursor += 1;
        const escape = text[cursor];
        if (escape === "u") {
          if (!/^[a-fA-F0-9]{4}$/u.test(text.slice(cursor + 1, cursor + 5))) {
            fail(ERROR, `${label} contains an invalid JSON Unicode escape`);
          }
          cursor += 5;
          continue;
        }
        if (!escape || !/["\\/bfnrt]/u.test(escape)) {
          fail(ERROR, `${label} contains an invalid JSON escape`);
        }
        cursor += 1;
        continue;
      }
      if (!character || character.charCodeAt(0) < 0x20) {
        fail(ERROR, `${label} contains an invalid JSON string character`);
      }
      cursor += 1;
    }
    fail(ERROR, `${label} contains an unterminated JSON string`);
  }

  function parseValue(depth) {
    countValue(depth);
    skipWhitespace();
    const character = text[cursor];
    if (character === "{") return parseObject(depth + 1);
    if (character === "[") return parseArray(depth + 1);
    if (character === '"') {
      parseString();
      return;
    }
    for (const literal of ["true", "false", "null"]) {
      if (text.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    const number = text.slice(cursor).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u)?.[0];
    if (!number) fail(ERROR, `${label} contains an invalid JSON value`);
    cursor += number.length;
  }

  function parseArray(depth) {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    let length = 0;
    for (;;) {
      length += 1;
      if (length > MAX_COLLECTION_ENTRIES) fail(ERROR, `${label} contains an oversized array`);
      parseValue(depth);
      skipWhitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") fail(ERROR, `${label} contains an invalid JSON array`);
      cursor += 1;
      skipWhitespace();
    }
  }

  function parseObject(depth) {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    const keys = new Set();
    for (;;) {
      const key = parseString();
      if (keys.has(key)) fail(ERROR, `${label} contains a duplicate JSON object key`);
      keys.add(key);
      skipWhitespace();
      if (text[cursor] !== ":") fail(ERROR, `${label} contains an invalid JSON object`);
      cursor += 1;
      parseValue(depth);
      skipWhitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") fail(ERROR, `${label} contains an invalid JSON object`);
      cursor += 1;
      skipWhitespace();
    }
  }

  skipWhitespace();
  parseValue(0);
  skipWhitespace();
  if (cursor !== text.length) fail(ERROR, `${label} contains trailing JSON data`);
}

function parseStrictJson(raw, label) {
  const { body, text } = boundedRaw(raw, label);
  assertNoDuplicateJsonKeys(text, label);
  try {
    return { value: JSON.parse(text), body };
  } catch {
    fail(ERROR, `${label} is not one complete JSON value`);
  }
}

function stable(value) {
  if (Array.isArray(value)) return value.map((entry) => stable(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable(value[key])]),
    );
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(stable(value));
}

function identity(body) {
  return { bytes: body.byteLength, sha256: sha256(body) };
}

function validateIdentity(value, label) {
  const entry = record(value, label);
  exactKeys(entry, ["bytes", "sha256"], label);
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) {
    fail(ERROR, `${label}.bytes must be a positive safe integer`);
  }
  string(entry.sha256, `${label}.sha256`, SHA256);
  return { bytes: entry.bytes, sha256: entry.sha256 };
}

function validateGoDistributionLicenseScope(value) {
  const scope = record(value, "bindings.toolchainLicenseScope");
  exactKeys(
    scope,
    [
      "activationAuthority",
      "artifactSpdxConjunctionClaim",
      "bodiesPublished",
      "builderImage",
      "distributionAuthorized",
      "engineeringClassification",
      "evidencePurpose",
      "goVersion",
      "kind",
      "legalAdvice",
      "legalConclusion",
      "licenseInputBytes",
      "licenseInputCount",
      "licenseInputSetSha256",
      "licenseInputs",
      "rootCompanionInputs",
      "rootLicense",
      "schemaVersion",
      "scope",
      "status",
      "thirdPartyLicenseInputs",
    ],
    "bindings.toolchainLicenseScope",
  );
  const builderImage = record(scope.builderImage, "bindings.toolchainLicenseScope.builderImage");
  exactKeys(
    builderImage,
    [
      "archive",
      "builderImageSubjectSha256",
      "config",
      "digest",
      "imageBindingSha256",
      "platform",
      "reference",
      "registryManifest",
      "rootfs",
    ],
    "bindings.toolchainLicenseScope.builderImage",
  );
  const rootfs = record(builderImage.rootfs, "bindings.toolchainLicenseScope.builderImage.rootfs");
  exactKeys(
    rootfs,
    ["diffIds", "diffIdsSha256", "layerCount", "totalUncompressedBytes"],
    "bindings.toolchainLicenseScope.builderImage.rootfs",
  );
  const input = (entry, label) => {
    const candidate = record(entry, label);
    exactKeys(candidate, ["bytes", "classification", "relativePath", "sha256"], label);
    if (
      typeof candidate.relativePath !== "string" ||
      candidate.relativePath === "" ||
      candidate.relativePath.startsWith("/") ||
      candidate.relativePath
        .split("/")
        .some((part) => part === "" || part === "." || part === "..") ||
      !Number.isSafeInteger(candidate.bytes) ||
      candidate.bytes <= 0
    ) {
      fail(ERROR, `${label} is not one bounded relative license input`);
    }
    string(candidate.sha256, `${label}.sha256`, SHA256);
    string(
      candidate.classification,
      `${label}.classification`,
      /^GO_DISTRIBUTION_(?:ROOT|VENDORED_THIRD_PARTY|EMBEDDED_THIRD_PARTY)_LICENSE_INPUT$/u,
    );
    return {
      relativePath: candidate.relativePath,
      bytes: candidate.bytes,
      sha256: candidate.sha256,
      classification: candidate.classification,
    };
  };
  const licenseInputs = array(scope.licenseInputs, "bindings.toolchainLicenseScope.licenseInputs", {
    nonempty: true,
  }).map((entry, index) => input(entry, `bindings.toolchainLicenseScope.licenseInputs[${index}]`));
  const rootLicense = input(scope.rootLicense, "bindings.toolchainLicenseScope.rootLicense");
  const rootCompanionInputs = array(
    scope.rootCompanionInputs,
    "bindings.toolchainLicenseScope.rootCompanionInputs",
  ).map((entry, index) =>
    input(entry, `bindings.toolchainLicenseScope.rootCompanionInputs[${index}]`),
  );
  const thirdPartyLicenseInputs = array(
    scope.thirdPartyLicenseInputs,
    "bindings.toolchainLicenseScope.thirdPartyLicenseInputs",
  ).map((entry, index) =>
    input(entry, `bindings.toolchainLicenseScope.thirdPartyLicenseInputs[${index}]`),
  );
  const expectedRoot = PINNED_GO_DISTRIBUTION_LICENSE_INPUTS[0];
  const expectedCompanions = PINNED_GO_DISTRIBUTION_LICENSE_INPUTS.filter(
    (entry) =>
      entry.classification === "GO_DISTRIBUTION_ROOT_LICENSE_INPUT" &&
      entry.relativePath !== "LICENSE",
  );
  const expectedThirdParty = PINNED_GO_DISTRIBUTION_LICENSE_INPUTS.filter(
    (entry) => entry.classification !== "GO_DISTRIBUTION_ROOT_LICENSE_INPUT",
  );
  const scopeDefinition = record(scope.scope, "bindings.toolchainLicenseScope.scope");
  exactKeys(
    scopeDefinition,
    ["completeness", "filenameFamily", "filesystemModel", "imageRoot", "licenseInputPathEncoding"],
    "bindings.toolchainLicenseScope.scope",
  );
  const engineering = record(
    scope.engineeringClassification,
    "bindings.toolchainLicenseScope.engineeringClassification",
  );
  exactKeys(
    engineering,
    [
      "commandObservationEligibility",
      "distributionLicenseInputsCompleteForExactFinalImageFilesystem",
      "singleSpdxExpressionAssigned",
      "thirdPartyLicenseInputsCompleteForExactFinalImageFilesystem",
    ],
    "bindings.toolchainLicenseScope.engineeringClassification",
  );
  const diffIds = array(
    rootfs.diffIds,
    "bindings.toolchainLicenseScope.builderImage.rootfs.diffIds",
    {
      nonempty: true,
    },
  ).map((entry, index) =>
    string(
      entry,
      `bindings.toolchainLicenseScope.builderImage.rootfs.diffIds[${index}]`,
      /^sha256:[a-f0-9]{64}$/u,
    ),
  );
  const totalBytes = licenseInputs.reduce((sum, entry) => sum + entry.bytes, 0);
  if (
    scope.schemaVersion !== 1 ||
    scope.kind !== "agng.aen.d1a.builder-image-go-license-input-inventory.v1" ||
    scope.status !== "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" ||
    scope.evidencePurpose !== "ENGINEERING_LICENSE_INPUT_INVENTORY_ONLY" ||
    scope.goVersion !== BUILDER_GO_VERSION ||
    scope.licenseInputCount !== PINNED_GO_DISTRIBUTION_LICENSE_INPUTS.length ||
    scope.licenseInputBytes !== totalBytes ||
    scope.licenseInputSetSha256 !== PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256 ||
    canonicalJson(licenseInputs) !== canonicalJson(PINNED_GO_DISTRIBUTION_LICENSE_INPUTS) ||
    canonicalJson(rootLicense) !== canonicalJson(expectedRoot) ||
    canonicalJson(rootCompanionInputs) !== canonicalJson(expectedCompanions) ||
    canonicalJson(thirdPartyLicenseInputs) !== canonicalJson(expectedThirdParty) ||
    builderImage.reference !== BUILDER_IMAGE_REFERENCE ||
    builderImage.platform !== BUILDER_IMAGE_PLATFORM ||
    builderImage.digest !== BUILDER_IMAGE_REFERENCE.split("@sha256:")[1] ||
    !SHA256.test(builderImage.builderImageSubjectSha256) ||
    !SHA256.test(builderImage.imageBindingSha256) ||
    rootfs.layerCount !== diffIds.length ||
    rootfs.diffIdsSha256 !== sha256(Buffer.from(canonicalJson(diffIds), "utf8")) ||
    !Number.isSafeInteger(rootfs.totalUncompressedBytes) ||
    rootfs.totalUncompressedBytes <= 0 ||
    scopeDefinition.imageRoot !== "/usr/local/go" ||
    scopeDefinition.filenameFamily !==
      "CASE_INSENSITIVE_LICENSE_LICENCE_COPYING_NOTICE_PATENTS_WITH_OPTIONAL_DOT_DASH_UNDERSCORE_SUFFIX" ||
    scopeDefinition.filesystemModel !==
      "ORDERED_OCI_LAYER_FINAL_FILESYSTEM_WITH_REGULAR_WHITEOUTS_V1" ||
    scopeDefinition.completeness !== "EXACT_FINAL_IMAGE_FILESYSTEM_SCOPE_COMPLETE" ||
    scopeDefinition.licenseInputPathEncoding !== "DIRECT_USTAR_ONLY_NO_PAX_OR_GNU_ALIAS" ||
    engineering.commandObservationEligibility !== "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" ||
    engineering.distributionLicenseInputsCompleteForExactFinalImageFilesystem !== true ||
    engineering.thirdPartyLicenseInputsCompleteForExactFinalImageFilesystem !== true ||
    engineering.singleSpdxExpressionAssigned !== false ||
    scope.bodiesPublished !== false ||
    scope.legalAdvice !== false ||
    scope.legalConclusion !== false ||
    scope.distributionAuthorized !== false ||
    scope.artifactSpdxConjunctionClaim !== false ||
    scope.activationAuthority !== "NONE"
  ) {
    fail(
      ERROR,
      "Go distribution license scope differs from the exact engineering-only input inventory",
    );
  }
  const archive = validateIdentity(
    builderImage.archive,
    "bindings.toolchainLicenseScope.builderImage.archive",
  );
  const registryManifest = validateIdentity(
    builderImage.registryManifest,
    "bindings.toolchainLicenseScope.builderImage.registryManifest",
  );
  const config = validateIdentity(
    builderImage.config,
    "bindings.toolchainLicenseScope.builderImage.config",
  );
  return JSON.parse(
    canonicalJson({
      ...scope,
      builderImage: {
        ...builderImage,
        archive,
        registryManifest,
        config,
        rootfs: { ...rootfs, diffIds },
      },
      rootLicense,
      rootCompanionInputs,
      thirdPartyLicenseInputs,
      licenseInputs,
    }),
  );
}

function validateDatabasePolicyAdoption(value) {
  const adoption = record(value, "bindings.databasePolicyAdoption");
  exactKeys(
    adoption,
    [
      "activationAuthority",
      "bytes",
      "candidateReview",
      "eligibleForBoundedD1aSnapshotScan",
      "globalZeroAdvisoryClaim",
      "kind",
      "purpose",
      "sha256",
      "status",
    ],
    "bindings.databasePolicyAdoption",
  );
  const receipt = validateIdentity(
    { bytes: adoption.bytes, sha256: adoption.sha256 },
    "bindings.databasePolicyAdoption receipt",
  );
  const candidateReview = record(
    adoption.candidateReview,
    "bindings.databasePolicyAdoption.candidateReview",
  );
  exactKeys(
    candidateReview,
    ["bytes", "sha256", "status", "trustedProductionPin"],
    "bindings.databasePolicyAdoption.candidateReview",
  );
  const reviewReceipt = validateIdentity(
    { bytes: candidateReview.bytes, sha256: candidateReview.sha256 },
    "bindings.databasePolicyAdoption.candidateReview receipt",
  );
  if (
    adoption.kind !== OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND ||
    adoption.status !== OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS ||
    adoption.purpose !== OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE ||
    adoption.eligibleForBoundedD1aSnapshotScan !== true ||
    adoption.globalZeroAdvisoryClaim !== false ||
    adoption.activationAuthority !== "NONE" ||
    candidateReview.status !== "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING" ||
    candidateReview.trustedProductionPin !== false
  ) {
    fail(ERROR, "Alpine database policy adoption is not the exact bounded D1A receipt");
  }
  if (receipt.sha256 === reviewReceipt.sha256) {
    fail(ERROR, "Alpine database policy adoption collapses into its nonauthorizing review");
  }
  return {
    ...receipt,
    kind: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
    status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
    purpose: OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
    eligibleForBoundedD1aSnapshotScan: true,
    globalZeroAdvisoryClaim: false,
    candidateReview: {
      ...reviewReceipt,
      status: candidateReview.status,
      trustedProductionPin: false,
    },
    activationAuthority: "NONE",
  };
}

function validateLayerBindings(value) {
  const layers = array(value, "bindings.image.layers", { nonempty: true });
  if (layers.length > MAX_IMAGE_LAYERS) {
    fail(ERROR, "bindings.image.layers exceeds the pinned image-layer bound");
  }
  const normalized = layers.map((layerValue, index) => {
    const layer = record(layerValue, `bindings.image.layers[${index}]`);
    exactKeys(
      layer,
      ["compressedBytes", "diffId", "digest", "mediaType", "uncompressedBytes"],
      `bindings.image.layers[${index}]`,
    );
    if (
      layer.mediaType !== "application/vnd.docker.image.rootfs.diff.tar.gzip" ||
      !Number.isSafeInteger(layer.compressedBytes) ||
      layer.compressedBytes <= 0 ||
      layer.compressedBytes > MAX_LAYER_BYTES ||
      !Number.isSafeInteger(layer.uncompressedBytes) ||
      layer.uncompressedBytes < 0 ||
      layer.uncompressedBytes > MAX_LAYER_BYTES
    ) {
      fail(ERROR, `bindings.image.layers[${index}] descriptor is invalid`);
    }
    string(layer.digest, `bindings.image.layers[${index}].digest`, /^sha256:[a-f0-9]{64}$/u);
    string(layer.diffId, `bindings.image.layers[${index}].diffId`, /^sha256:[a-f0-9]{64}$/u);
    return {
      mediaType: layer.mediaType,
      digest: layer.digest,
      compressedBytes: layer.compressedBytes,
      uncompressedBytes: layer.uncompressedBytes,
      diffId: layer.diffId,
    };
  });
  const total = normalized.reduce((sum, entry) => sum + entry.uncompressedBytes, 0);
  if (!Number.isSafeInteger(total) || total > MAX_TOTAL_UNCOMPRESSED_LAYER_BYTES) {
    fail(ERROR, "bindings.image.layers exceeds the aggregate uncompressed-byte bound");
  }
  return normalized;
}

function validateBindings(value) {
  const bindings = record(value, "bindings");
  exactKeys(
    bindings,
    [
      "buildLineageSha256",
      "databases",
      "databasePolicyAdoption",
      "image",
      "invocations",
      "toolchainLicense",
      "toolchainLicenseScope",
      "toolchainLicenseScopeReceipt",
      "tools",
    ],
    "bindings",
  );
  string(bindings.buildLineageSha256, "bindings.buildLineageSha256", SHA256);
  const databasePolicyAdoption = validateDatabasePolicyAdoption(bindings.databasePolicyAdoption);

  const tools = record(bindings.tools, "bindings.tools");
  exactKeys(tools, ["osv", "syft"], "bindings.tools");
  const normalizedTools = {};
  for (const [key, expectedName, expectedVersion] of [
    ["syft", "syft", "1.48.0"],
    ["osv", "osv-scanner", "2.4.0"],
  ]) {
    const tool = record(tools[key], `bindings.tools.${key}`);
    exactKeys(tool, ["bytes", "name", "sha256", "version"], `bindings.tools.${key}`);
    if (tool.name !== expectedName || tool.version !== expectedVersion) {
      fail(ERROR, `${key} tool identity differs from the pinned scanner`);
    }
    const pinned = PINNED_SCANNER_TOOLS[key];
    if (tool.bytes !== pinned.binaryBytes || tool.sha256 !== pinned.binarySha256) {
      fail(ERROR, `${key} tool bytes differ from the committed scanner capsule pin`);
    }
    normalizedTools[key] = {
      name: expectedName,
      version: expectedVersion,
      ...validateIdentity({ bytes: tool.bytes, sha256: tool.sha256 }, `bindings.tools.${key}`),
    };
  }

  const databases = record(bindings.databases, "bindings.databases");
  exactKeys(databases, ["alpine", "go"], "bindings.databases");
  const normalizedDatabases = {};
  for (const [key, ecosystem] of [
    ["alpine", "Alpine"],
    ["go", "Go"],
  ]) {
    const database = record(databases[key], `bindings.databases.${key}`);
    exactKeys(database, ["bytes", "ecosystem", "id", "sha256"], `bindings.databases.${key}`);
    string(database.id, `bindings.databases.${key}.id`, SAFE_ID);
    if (database.ecosystem !== ecosystem) {
      fail(ERROR, `${key} database ecosystem differs from ${ecosystem}`);
    }
    const pinned =
      key === "alpine" ? PINNED_DATABASE_ARCHIVES.osvAlpine : PINNED_DATABASE_ARCHIVES.osvGo;
    const expectedId = key === "alpine" ? "osv-alpine-all" : "osv-go-all";
    if (
      database.id !== expectedId ||
      database.bytes !== pinned.bytes ||
      database.sha256 !== pinned.sha256
    ) {
      fail(ERROR, `${key} database bytes differ from the committed offline archive pin`);
    }
    normalizedDatabases[key] = {
      id: database.id,
      ecosystem,
      ...validateIdentity(
        { bytes: database.bytes, sha256: database.sha256 },
        `bindings.databases.${key}`,
      ),
    };
  }

  const invocations = record(bindings.invocations, "bindings.invocations");
  exactKeys(invocations, ["osv", "syft"], "bindings.invocations");
  const normalizedInvocations = {
    syft: validateIdentity(invocations.syft, "bindings.invocations.syft"),
    osv: validateIdentity(invocations.osv, "bindings.invocations.osv"),
  };

  const toolchainLicense = record(bindings.toolchainLicense, "bindings.toolchainLicense");
  exactKeys(
    toolchainLicense,
    ["bytes", "ecosystem", "sha256", "sourceClassification", "spdxExpression", "version"],
    "bindings.toolchainLicense",
  );
  if (canonicalJson(toolchainLicense) !== canonicalJson(PINNED_BUILDER_TOOLCHAIN_LICENSE)) {
    fail(ERROR, "Go toolchain license differs from the pinned D1a stdlib license capsule");
  }
  const toolchainLicenseScope = validateGoDistributionLicenseScope(bindings.toolchainLicenseScope);
  const toolchainLicenseScopeReceipt = validateIdentity(
    bindings.toolchainLicenseScopeReceipt,
    "bindings.toolchainLicenseScopeReceipt",
  );

  const image = record(bindings.image, "bindings.image");
  exactKeys(
    image,
    [
      "archive",
      "config",
      "layers",
      "provenanceManifest",
      "rootfsDiffIds",
      "scannerSourceManifest",
      "subject",
    ],
    "bindings.image",
  );
  const subject = record(image.subject, "bindings.image.subject");
  exactKeys(
    subject,
    [
      "activationAuthority",
      "digest",
      "digestAlgorithm",
      "kind",
      "lanes",
      "occurrenceCount",
      "platform",
      "provenanceUri",
      "reference",
      "repository",
      "schemaVersion",
      "status",
    ],
    "bindings.image.subject",
  );
  if (
    subject.schemaVersion !== 1 ||
    subject.kind !== "agng.aen.d1a.builder-image-provenance-subject.v1" ||
    subject.status !== "BUILDER_IMAGE_PROVENANCE_BOUND" ||
    subject.repository !== "docker.io/library/golang" ||
    subject.digestAlgorithm !== "sha256" ||
    subject.digest !== BUILDER_IMAGE_REFERENCE.split("@sha256:")[1] ||
    subject.reference !== BUILDER_IMAGE_REFERENCE ||
    subject.platform !== BUILDER_IMAGE_PLATFORM ||
    subject.provenanceUri !== BUILDER_PROVENANCE_URI ||
    subject.occurrenceCount !== 4 ||
    subject.activationAuthority !== "NONE"
  ) {
    fail(ERROR, "builder image subject differs from the exact four BuildKit provenance bindings");
  }
  const subjectLanes = array(subject.lanes, "bindings.image.subject.lanes", { nonempty: true });
  if (subjectLanes.length !== 2) fail(ERROR, "builder image subject must bind two lanes");
  const normalizedSubjectLanes = subjectLanes.map((laneValue, index) => {
    const lane = record(laneValue, `bindings.image.subject.lanes[${index}]`);
    exactKeys(
      lane,
      ["count", "lane", "provenanceMaterialsSha256"],
      `bindings.image.subject.lanes[${index}]`,
    );
    if (lane.lane !== ["A", "B"][index] || lane.count !== 2) {
      fail(ERROR, "builder image subject must bind two ordered occurrences in each lane");
    }
    string(
      lane.provenanceMaterialsSha256,
      `bindings.image.subject.lanes[${index}].provenanceMaterialsSha256`,
      SHA256,
    );
    return {
      lane: lane.lane,
      count: 2,
      provenanceMaterialsSha256: lane.provenanceMaterialsSha256,
    };
  });
  if (
    normalizedSubjectLanes[0].provenanceMaterialsSha256 ===
    normalizedSubjectLanes[1].provenanceMaterialsSha256
  ) {
    fail(ERROR, "builder image subject must bind distinct A/B material-set identities");
  }
  const provenanceManifest = validateIdentity(
    image.provenanceManifest,
    "bindings.image.provenanceManifest",
  );
  if (subject.reference !== `docker.io/library/golang@sha256:${provenanceManifest.sha256}`) {
    fail(ERROR, "builder reference does not bind the raw platform manifest digest");
  }
  const rootfsDiffIds = array(image.rootfsDiffIds, "bindings.image.rootfsDiffIds", {
    nonempty: true,
  }).map((entry, index) =>
    string(entry, `bindings.image.rootfsDiffIds[${index}]`, /^sha256:[a-f0-9]{64}$/u),
  );
  if (new Set(rootfsDiffIds).size !== rootfsDiffIds.length) {
    fail(ERROR, "builder rootfs diff IDs are duplicated");
  }
  const layers = validateLayerBindings(image.layers);
  if (
    layers.length !== rootfsDiffIds.length ||
    canonicalJson(layers.map((entry) => entry.diffId)) !== canonicalJson(rootfsDiffIds)
  ) {
    fail(ERROR, "builder image layer descriptors differ from the ordered rootfs diff IDs");
  }
  if (new Set(layers.map((entry) => entry.digest)).size !== layers.length) {
    fail(ERROR, "builder image layer descriptor digests are duplicated");
  }

  const normalizedSubject = {
    schemaVersion: 1,
    kind: subject.kind,
    status: subject.status,
    repository: subject.repository,
    digestAlgorithm: subject.digestAlgorithm,
    digest: subject.digest,
    reference: subject.reference,
    platform: subject.platform,
    provenanceUri: subject.provenanceUri,
    occurrenceCount: 4,
    lanes: normalizedSubjectLanes,
    activationAuthority: "NONE",
  };
  const archiveIdentity = validateIdentity(image.archive, "bindings.image.archive");
  const scannerSourceManifest = validateIdentity(
    image.scannerSourceManifest,
    "bindings.image.scannerSourceManifest",
  );
  const configIdentity = validateIdentity(image.config, "bindings.image.config");
  const normalizedImage = {
    subject: normalizedSubject,
    archive: archiveIdentity,
    provenanceManifest,
    scannerSourceManifest,
    config: configIdentity,
    layers,
    rootfsDiffIds,
  };
  const scopeImage = toolchainLicenseScope.builderImage;
  if (
    scopeImage.reference !== normalizedSubject.reference ||
    scopeImage.platform !== normalizedSubject.platform ||
    scopeImage.digest !== normalizedSubject.digest ||
    scopeImage.builderImageSubjectSha256 !==
      sha256(Buffer.from(canonicalJson(normalizedSubject), "utf8")) ||
    canonicalJson(scopeImage.archive) !== canonicalJson(archiveIdentity) ||
    canonicalJson(scopeImage.registryManifest) !== canonicalJson(provenanceManifest) ||
    canonicalJson(scopeImage.config) !== canonicalJson(configIdentity) ||
    scopeImage.rootfs.layerCount !== layers.length ||
    canonicalJson(scopeImage.rootfs.diffIds) !== canonicalJson(rootfsDiffIds) ||
    scopeImage.rootfs.totalUncompressedBytes !==
      layers.reduce((sum, entry) => sum + entry.uncompressedBytes, 0)
  ) {
    fail(ERROR, "Go distribution license inventory differs from the exact builder image graph");
  }

  return {
    buildLineageSha256: bindings.buildLineageSha256,
    tools: normalizedTools,
    databases: normalizedDatabases,
    databasePolicyAdoption,
    invocations: normalizedInvocations,
    toolchainLicense: { ...PINNED_BUILDER_TOOLCHAIN_LICENSE },
    toolchainLicenseScope,
    toolchainLicenseScopeReceipt,
    image: normalizedImage,
  };
}

function normalizedGoVersion(value, label) {
  const version = string(value, label, SAFE_VERSION);
  const normalized = version.startsWith("go")
    ? version.slice(2)
    : version.startsWith("v")
      ? version.slice(1)
      : version;
  return string(normalized, `${label} normalized`, SAFE_VERSION);
}

function validatePurl(purl, ecosystem, name, version, label) {
  string(
    purl,
    label,
    /^pkg:[A-Za-z0-9.+-]+\/[A-Za-z0-9%._~+/-]+(?:@[A-Za-z0-9%._~+-]+)?(?:\?[^\s#]+)?$/u,
  );
  const prefix = ecosystem === "Go" ? "pkg:golang/" : "pkg:apk/alpine/";
  if (!purl.startsWith(prefix)) fail(ERROR, `${label} is not a ${ecosystem} purl`);
  const withoutQuery = purl.slice(prefix.length).split("?", 1)[0];
  const separator = withoutQuery.lastIndexOf("@");
  if (separator <= 0) fail(ERROR, `${label} lacks a version`);
  let purlName;
  let purlVersion;
  try {
    purlName = decodeURIComponent(withoutQuery.slice(0, separator));
    purlVersion = decodeURIComponent(withoutQuery.slice(separator + 1));
  } catch {
    fail(ERROR, `${label} has invalid percent encoding`);
  }
  const normalizedPurlVersion =
    ecosystem === "Go" ? normalizedGoVersion(purlVersion, `${label} version`) : purlVersion;
  if (purlName !== name || normalizedPurlVersion !== version) {
    fail(ERROR, `${label} differs from the package name or version`);
  }
}

function canonicalSpdxExpression(value, label) {
  const expression = string(value, label, null, { maximum: 1024 });
  const tokens = expression.match(/\(|\)|AND|OR|WITH|[A-Za-z0-9][A-Za-z0-9.-]*\+?/gu) ?? [];
  if (tokens.join("") !== expression.replaceAll(/\s+/gu, "")) {
    fail(ERROR, `${label} is not a canonical SPDX expression`);
  }
  let cursor = 0;
  const forbidden = /^(?:NONE|NOASSERTION|UNKNOWN|UNLICENSED|LicenseRef-|DocumentRef-)/iu;
  const identifier = /^[A-Za-z0-9][A-Za-z0-9.-]*\+?$/u;

  function primary() {
    if (tokens[cursor] === "(") {
      cursor += 1;
      disjunction();
      if (tokens[cursor] !== ")") fail(ERROR, `${label} has unbalanced parentheses`);
      cursor += 1;
      return;
    }
    const token = tokens[cursor];
    if (!token || !identifier.test(token) || forbidden.test(token)) {
      fail(ERROR, `${label} contains an unknown or invalid SPDX identifier`);
    }
    cursor += 1;
    if (tokens[cursor] === "WITH") {
      cursor += 1;
      const exception = tokens[cursor];
      if (!exception || !identifier.test(exception) || forbidden.test(exception)) {
        fail(ERROR, `${label} contains an invalid SPDX exception`);
      }
      cursor += 1;
    }
  }

  function conjunction() {
    primary();
    while (tokens[cursor] === "AND") {
      cursor += 1;
      primary();
    }
  }

  function disjunction() {
    conjunction();
    while (tokens[cursor] === "OR") {
      cursor += 1;
      conjunction();
    }
  }

  disjunction();
  if (cursor !== tokens.length) fail(ERROR, `${label} is not a complete SPDX expression`);
  const canonical = expression.replaceAll(/\s+/gu, " ").trim();
  if (!BUILDER_LICENSE_ALLOWLIST.has(canonical)) {
    fail(ERROR, `${label} is outside the reviewed pinned-builder SPDX allowlist`);
  }
  return canonical;
}

function privateSetIdentity(values, domain) {
  return sha256(Buffer.from(`${domain}\0${canonicalJson(values)}`, "utf8"));
}

function exactPrimaryGoLocation(value, label, expectedPath = null) {
  const locations = array(value, label, { nonempty: true });
  if (locations.length !== 1) {
    fail(ERROR, `${label} must contain exactly one primary image location`);
  }
  const location = record(locations[0], `${label}[0]`);
  exactKeys(location, ["accessPath", "annotations", "layerID", "path"], `${label}[0]`);
  const path = string(location.path, `${label}[0].path`, /^\/usr\/local\/go\//u, {
    maximum: 4096,
  });
  if (location.accessPath !== path || (expectedPath !== null && path !== expectedPath)) {
    fail(ERROR, `${label}[0] does not bind the exact expected image path`);
  }
  const layerId = string(location.layerID, `${label}[0].layerID`, /^sha256:[a-f0-9]{64}$/u);
  const annotations = record(location.annotations, `${label}[0].annotations`);
  exactKeys(annotations, ["evidence"], `${label}[0].annotations`);
  if (annotations.evidence !== "primary") {
    fail(ERROR, `${label}[0] is not primary scanner evidence`);
  }
  return {
    path,
    layerId,
    key: `${path}\0${layerId}`,
  };
}

function normalizedLicenseSet(value, label) {
  const entries = array(value, label, { nonempty: true });
  const identities = new Set();
  const projections = entries.map((licenseValue, index) => {
    const license = record(licenseValue, `${label}[${index}]`);
    const allowed = new Set(["contents", "locations", "spdxExpression", "type", "urls", "value"]);
    if (
      Object.keys(license).some((key) => !allowed.has(key)) ||
      ["locations", "spdxExpression", "type", "urls", "value"].some(
        (key) => !Object.hasOwn(license, key),
      )
    ) {
      fail(ERROR, `${label}[${index}] has missing or unknown keys`);
    }
    const spdxExpression = canonicalSpdxExpression(
      license.spdxExpression,
      `${label}[${index}].spdxExpression`,
    );
    if (license.value !== spdxExpression) {
      fail(ERROR, `${label}[${index}].value differs from its canonical SPDX expression`);
    }
    const type = string(license.type, `${label}[${index}].type`, null);
    if (type !== "declared" && type !== "concluded") {
      fail(ERROR, `${label}[${index}].type is neither declared nor concluded`);
    }
    const urls = array(license.urls, `${label}[${index}].urls`).map((entry, urlIndex) => {
      const url = string(entry, `${label}[${index}].urls[${urlIndex}]`, null, {
        maximum: 8192,
      });
      if (url.includes("\0")) fail(ERROR, `${label}[${index}] contains an invalid locator`);
      return url;
    });
    if (new Set(urls).size !== urls.length) {
      fail(ERROR, `${label}[${index}] contains a duplicate source locator`);
    }
    urls.sort();
    const locations = array(license.locations, `${label}[${index}].locations`).map(
      (entry, locationIndex) => {
        record(entry, `${label}[${index}].locations[${locationIndex}]`);
        return stable(entry);
      },
    );
    const canonicalLocations = locations.map((entry) => canonicalJson(entry)).sort();
    if (new Set(canonicalLocations).size !== canonicalLocations.length) {
      fail(ERROR, `${label}[${index}] contains a duplicate location`);
    }
    let contentIdentity = null;
    if (license.contents !== undefined) {
      const contents = string(license.contents, `${label}[${index}].contents`, null, {
        maximum: 16 * 1024 * 1024,
      });
      contentIdentity = identity(Buffer.from(contents, "utf8"));
    }
    const projection = {
      spdxExpression,
      type,
      sourceLocatorCount: urls.length,
      sourceLocatorSetSha256: privateSetIdentity(urls, "AGNG:AEN:D1A:BUILDER_LICENSE_LOCATORS:v1"),
      locationCount: canonicalLocations.length,
      locationSetSha256: privateSetIdentity(
        canonicalLocations,
        "AGNG:AEN:D1A:BUILDER_LICENSE_LOCATIONS:v1",
      ),
      contentIdentity,
      evidenceStatus:
        contentIdentity || urls.length > 0 || canonicalLocations.length > 0
          ? "SCANNER_EVIDENCE_BOUND"
          : "UNRESOLVED_UPSTREAM_LICENSE_BINDING_REQUIRED",
    };
    const entryIdentity = canonicalJson(projection);
    if (identities.has(entryIdentity)) fail(ERROR, `${label} contains a duplicate license entry`);
    identities.add(entryIdentity);
    return projection;
  });
  projections.sort((left, right) => canonicalJson(left).localeCompare(canonicalJson(right)));
  return projections;
}

function decodeCanonicalBase64(value, label, maximumBytes) {
  const encoded = string(value, label, null, {
    maximum: Math.ceil((maximumBytes * 4) / 3) + 4,
  });
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)) {
    fail(ERROR, `${label} is not canonical base64`);
  }
  const body = Buffer.from(encoded, "base64");
  if (
    body.byteLength === 0 ||
    body.byteLength > maximumBytes ||
    body.toString("base64") !== encoded
  ) {
    fail(ERROR, `${label} is not one bounded canonical base64 payload`);
  }
  return body;
}

function embeddedDescriptor(value, label, mediaType, maximumBytes) {
  const descriptor = record(value, label);
  exactKeys(descriptor, ["digest", "mediaType", "size"], label);
  if (
    descriptor.mediaType !== mediaType ||
    !Number.isSafeInteger(descriptor.size) ||
    descriptor.size <= 0 ||
    descriptor.size > maximumBytes
  ) {
    fail(ERROR, `${label} is not the expected bounded descriptor`);
  }
  string(descriptor.digest, `${label}.digest`, /^sha256:[a-f0-9]{64}$/u);
  return {
    mediaType: descriptor.mediaType,
    digest: descriptor.digest,
    size: descriptor.size,
  };
}

function validateSyftEmbeddedSource(source, expectedImage) {
  const metadata = record(source.metadata, "Syft source metadata");
  exactKeys(
    metadata,
    [
      "architecture",
      "config",
      "imageID",
      "imageSize",
      "layers",
      "manifest",
      "manifestDigest",
      "mediaType",
      "os",
      "repoDigests",
      "tags",
      "userInput",
    ],
    "Syft source metadata",
  );
  const manifestBody = decodeCanonicalBase64(
    metadata.manifest,
    "Syft source metadata.manifest",
    MAX_EMBEDDED_MANIFEST_BYTES,
  );
  const configBody = decodeCanonicalBase64(
    metadata.config,
    "Syft source metadata.config",
    MAX_EMBEDDED_CONFIG_BYTES,
  );
  const manifestIdentity = identity(manifestBody);
  const configIdentity = identity(configBody);
  if (
    canonicalJson(manifestIdentity) !== canonicalJson(expectedImage.scannerSourceManifest) ||
    canonicalJson(configIdentity) !== canonicalJson(expectedImage.config) ||
    metadata.manifestDigest !== `sha256:${manifestIdentity.sha256}` ||
    metadata.imageID !== `sha256:${configIdentity.sha256}` ||
    source.id !== manifestIdentity.sha256 ||
    source.version !== `sha256:${manifestIdentity.sha256}` ||
    metadata.mediaType !== "application/vnd.docker.distribution.manifest.v2+json"
  ) {
    fail(ERROR, "Syft embedded source bytes differ from the bound manifest/config identities");
  }
  const userInput = string(metadata.userInput, "Syft source metadata.userInput", null, {
    maximum: 8192,
  });
  if (
    source.name !== userInput ||
    metadata.architecture !== "" ||
    metadata.os !== "" ||
    canonicalJson(array(metadata.repoDigests, "Syft source metadata.repoDigests")) !== "[]" ||
    canonicalJson(array(metadata.tags, "Syft source metadata.tags")) !== "[]"
  ) {
    fail(ERROR, "Syft source locator or image-envelope metadata differs");
  }

  const manifest = parseStrictJson(manifestBody, "Syft embedded manifest").value;
  record(manifest, "Syft embedded manifest");
  exactKeys(manifest, ["config", "layers", "mediaType", "schemaVersion"], "Syft embedded manifest");
  if (
    manifest.schemaVersion !== 2 ||
    manifest.mediaType !== "application/vnd.docker.distribution.manifest.v2+json"
  ) {
    fail(ERROR, "Syft embedded manifest is not the exact Docker schema-2 envelope");
  }
  const manifestConfig = embeddedDescriptor(
    manifest.config,
    "Syft embedded manifest.config",
    "application/vnd.docker.container.image.v1+json",
    MAX_EMBEDDED_CONFIG_BYTES,
  );
  if (
    manifestConfig.digest !== `sha256:${configIdentity.sha256}` ||
    manifestConfig.size !== configIdentity.bytes
  ) {
    fail(ERROR, "Syft embedded manifest config descriptor differs from its decoded config bytes");
  }
  const manifestLayers = array(manifest.layers, "Syft embedded manifest.layers", {
    nonempty: true,
  });
  if (manifestLayers.length > MAX_IMAGE_LAYERS) {
    fail(ERROR, "Syft embedded manifest.layers exceeds the pinned layer bound");
  }
  const normalizedManifestLayers = manifestLayers.map((entry, index) =>
    embeddedDescriptor(
      entry,
      `Syft embedded manifest.layers[${index}]`,
      "application/vnd.docker.image.rootfs.diff.tar.gzip",
      MAX_LAYER_BYTES,
    ),
  );
  const rawMetadataLayers = array(metadata.layers, "Syft source metadata.layers", {
    nonempty: true,
  });
  if (rawMetadataLayers.length > MAX_IMAGE_LAYERS) {
    fail(ERROR, "Syft source metadata.layers exceeds the pinned layer bound");
  }
  const metadataLayers = rawMetadataLayers.map((entryValue, index) => {
    const entry = record(entryValue, `Syft source metadata.layers[${index}]`);
    exactKeys(entry, ["digest", "mediaType", "size"], `Syft source metadata.layers[${index}]`);
    if (
      entry.mediaType !== "application/vnd.docker.image.rootfs.diff.tar.gzip" ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      entry.size > MAX_LAYER_BYTES
    ) {
      fail(ERROR, `Syft source metadata.layers[${index}] is invalid`);
    }
    string(entry.digest, `Syft source metadata.layers[${index}].digest`, /^sha256:[a-f0-9]{64}$/u);
    return { mediaType: entry.mediaType, digest: entry.digest, size: entry.size };
  });
  if (
    normalizedManifestLayers.length !== expectedImage.layers.length ||
    metadataLayers.length !== expectedImage.layers.length
  ) {
    fail(ERROR, "Syft embedded and observed layer descriptor cardinalities differ");
  }
  const normalizedLayers = expectedImage.layers.map((expected, index) => {
    const embedded = normalizedManifestLayers[index];
    const observed = metadataLayers[index];
    if (
      embedded.mediaType !== expected.mediaType ||
      embedded.digest !== expected.digest ||
      embedded.size !== expected.compressedBytes ||
      observed.mediaType !== expected.mediaType ||
      observed.digest !== expected.digest
    ) {
      fail(ERROR, `Syft layer ${index} has manifest/archive/observation split-view drift`);
    }
    return {
      mediaType: expected.mediaType,
      digest: expected.digest,
      compressedBytes: embedded.size,
      uncompressedBytes: expected.uncompressedBytes,
      observedBytes: observed.size,
      diffId: expected.diffId,
    };
  });
  const expectedImageSize = normalizedLayers.reduce((sum, entry) => sum + entry.observedBytes, 0);
  if (metadata.imageSize !== expectedImageSize) {
    fail(ERROR, "Syft image size differs from the exact observed layer-size sum");
  }

  const config = parseStrictJson(configBody, "Syft embedded config").value;
  record(config, "Syft embedded config");
  exactKeys(
    config,
    ["architecture", "config", "created", "history", "os", "rootfs", "variant"],
    "Syft embedded config",
  );
  if (
    config.architecture !== "arm64" ||
    config.os !== "linux" ||
    config.variant !== "v8" ||
    !config.config ||
    typeof config.config !== "object" ||
    Array.isArray(config.config) ||
    !Array.isArray(config.history)
  ) {
    fail(ERROR, "Syft embedded config differs from the pinned linux/arm64/v8 envelope");
  }
  string(config.created, "Syft embedded config.created", null);
  const rootfs = record(config.rootfs, "Syft embedded config.rootfs");
  exactKeys(rootfs, ["diff_ids", "type"], "Syft embedded config.rootfs");
  const diffIds = array(rootfs.diff_ids, "Syft embedded config.rootfs.diff_ids", {
    nonempty: true,
  }).map((entry, index) =>
    string(entry, `Syft embedded config.rootfs.diff_ids[${index}]`, /^sha256:[a-f0-9]{64}$/u),
  );
  if (
    rootfs.type !== "layers" ||
    canonicalJson(diffIds) !== canonicalJson(expectedImage.rootfsDiffIds) ||
    canonicalJson(diffIds) !== canonicalJson(normalizedLayers.map((entry) => entry.diffId))
  ) {
    fail(ERROR, "Syft embedded config rootfs differs from the exact archive layer diff IDs");
  }
  return {
    manifest: manifestIdentity,
    config: configIdentity,
    imageSize: expectedImageSize,
    layers: normalizedLayers,
    layerDescriptorSetSha256: privateSetIdentity(
      normalizedLayers,
      "AGNG:AEN:D1A:BUILDER_SYFT_EMBEDDED_LAYER_DESCRIPTORS:v1",
    ),
    rootfsDiffIds: diffIds,
  };
}

function syftProjection(raw, expectedImage, toolchainLicense, toolchainLicenseScope) {
  const parsed = parseStrictJson(raw, "Syft JSON");
  const value = record(parsed.value, "Syft JSON");
  exactKeys(
    value,
    ["artifactRelationships", "artifacts", "descriptor", "distro", "files", "schema", "source"],
    "Syft JSON",
  );
  const descriptor = record(value.descriptor, "Syft descriptor");
  exactKeys(descriptor, ["configuration", "name", "version"], "Syft descriptor");
  if (descriptor.name !== "syft" || descriptor.version !== "1.48.0") {
    fail(ERROR, "Syft self-reported identity differs from 1.48.0");
  }
  record(descriptor.configuration, "Syft configuration");
  const schema = record(value.schema, "Syft schema");
  exactKeys(schema, ["url", "version"], "Syft schema");
  if (schema.version !== "16.1.10") fail(ERROR, "Syft JSON schema differs from 16.1.10");
  string(schema.url, "Syft schema URL", /^https:\/\/raw\.githubusercontent\.com\/anchore\/syft\//u);

  const source = record(value.source, "Syft source");
  exactKeys(source, ["id", "metadata", "name", "type", "version"], "Syft source");
  if (source.type !== "image") fail(ERROR, "Syft source is not an image");
  const embeddedSource = validateSyftEmbeddedSource(source, expectedImage);

  const distro = record(value.distro, "Syft distro");
  const allowedDistroKeys = new Set([
    "prettyName",
    "name",
    "id",
    "idLike",
    "version",
    "versionID",
    "homeURL",
    "bugReportURL",
    "supportEnd",
  ]);
  if (Object.keys(distro).some((key) => !allowedDistroKeys.has(key))) {
    fail(ERROR, "Syft distro has an unknown key");
  }
  if (distro.id !== "alpine") fail(ERROR, "Syft did not independently observe Alpine");
  const alpineVersion = String(distro.versionID ?? distro.version ?? "");
  if (!/^3\.24(?:\.|$)/u.test(alpineVersion)) {
    fail(ERROR, "Syft did not independently observe Alpine 3.24");
  }

  array(value.artifactRelationships, "Syft artifactRelationships");
  array(value.files, "Syft files");
  const ids = new Set();
  const packagesByIdentity = new Map();
  const toolchainObservations = [];
  const commandObservations = new Map();
  const stdlibCoObservations = new Map();
  let binaryObservation = null;
  let goSentinelCount = 0;
  const artifactKeys = [
    "cpes",
    "foundBy",
    "id",
    "language",
    "licenses",
    "locations",
    "metadata",
    "metadataType",
    "name",
    "purl",
    "type",
    "version",
  ];
  for (const [index, artifactValue] of array(value.artifacts, "Syft artifacts", {
    nonempty: true,
  }).entries()) {
    const artifact = record(artifactValue, `Syft artifact[${index}]`);
    exactKeys(artifact, artifactKeys, `Syft artifact[${index}]`);
    const id = string(artifact.id, `Syft artifact[${index}].id`, SAFE_ID);
    if (ids.has(id)) fail(ERROR, `Syft artifact id ${id} is duplicated`);
    ids.add(id);
    array(artifact.locations, `Syft artifact[${index}].locations`, { nonempty: true });
    array(artifact.cpes, `Syft artifact[${index}].cpes`);
    const metadata = record(artifact.metadata, `Syft artifact[${index}].metadata`);

    if (artifact.type === "go-module" && artifact.version === "UNKNOWN") {
      const name = string(
        artifact.name,
        `Syft artifact[${index}].name`,
        /^cmd\/[a-z0-9][a-z0-9._-]{0,127}$/u,
      );
      const expectedPath = GO_TOOLCHAIN_COMMAND_PATHS.get(name);
      if (!expectedPath || commandObservations.has(name)) {
        fail(ERROR, `Syft artifact[${index}] is not one unique pinned Go toolchain command`);
      }
      const location = exactPrimaryGoLocation(
        artifact.locations,
        `Syft artifact[${index}].locations`,
        expectedPath,
      );
      if (!expectedImage.rootfsDiffIds.includes(location.layerId)) {
        fail(ERROR, `Syft artifact[${index}] command location is outside the bound rootfs`);
      }
      if (
        artifact.foundBy !== "go-module-binary-cataloger" ||
        artifact.metadataType !== "go-module-buildinfo-entry" ||
        artifact.language !== "go" ||
        artifact.purl !== `pkg:golang/${name}` ||
        metadata.goCompiledVersion !== `go${BUILDER_GO_VERSION}` ||
        metadata.architecture !== "arm64" ||
        metadata.mainModule !== name ||
        array(artifact.licenses, `Syft artifact[${index}].licenses`).length !== 0
      ) {
        fail(ERROR, `Syft artifact[${index}] is not an exact Go toolchain command observation`);
      }
      goSentinelCount += 1;
      commandObservations.set(name, {
        kind: "GO_TOOLCHAIN_COMMAND",
        name,
        observedVersion: "UNKNOWN",
        observedGoVersion: BUILDER_GO_VERSION,
        artifactType: "go-module",
        artifactIdSha256: privateSetIdentity([id], "AGNG:AEN:D1A:BUILDER_TOOLCHAIN_ARTIFACT_ID:v1"),
        locationKey: location.key,
      });
      continue;
    }

    if (artifact.type === "binary") {
      const matches = array(metadata.matches, `Syft artifact[${index}].metadata.matches`, {
        nonempty: true,
      });
      const location = exactPrimaryGoLocation(
        artifact.locations,
        `Syft artifact[${index}].locations`,
        GO_TOOLCHAIN_COMMAND_PATHS.get("cmd/go"),
      );
      if (!expectedImage.rootfsDiffIds.includes(location.layerId)) {
        fail(ERROR, `Syft artifact[${index}] binary location is outside the bound rootfs`);
      }
      const binaryMatch = matches.length === 1 ? record(matches[0], "Syft Go binary match") : null;
      if (
        binaryObservation !== null ||
        artifact.name !== "go" ||
        artifact.version !== BUILDER_GO_VERSION ||
        artifact.foundBy !== "binary-classifier-cataloger" ||
        artifact.metadataType !== "binary-signature" ||
        artifact.language !== "" ||
        artifact.purl !== `pkg:generic/go@${BUILDER_GO_VERSION}` ||
        array(artifact.licenses, `Syft artifact[${index}].licenses`).length !== 0 ||
        !binaryMatch
      ) {
        fail(ERROR, `Syft artifact[${index}] is not the exact Go toolchain binary observation`);
      }
      exactKeys(binaryMatch, ["classifier", "location"], "Syft Go binary match");
      if (
        binaryMatch.classifier !== "go-binary" ||
        canonicalJson(binaryMatch.location) !== canonicalJson(artifact.locations[0])
      ) {
        fail(ERROR, `Syft artifact[${index}] Go binary match differs from its primary location`);
      }
      goSentinelCount += 1;
      binaryObservation = {
        kind: "GO_TOOLCHAIN_BINARY",
        name: "go",
        observedVersion: BUILDER_GO_VERSION,
        observedGoVersion: BUILDER_GO_VERSION,
        artifactType: "binary",
        artifactIdSha256: privateSetIdentity([id], "AGNG:AEN:D1A:BUILDER_TOOLCHAIN_ARTIFACT_ID:v1"),
        locationKey: location.key,
      };
      continue;
    }

    let licenses = normalizedLicenseSet(artifact.licenses, `Syft artifact[${index}].licenses`);
    let ecosystem;
    let name;
    let version;
    let advisoryName;
    let sourceCommit;
    if (artifact.type === "apk") {
      ecosystem = "Alpine:v3.24";
      name = string(artifact.name, `Syft artifact[${index}].name`, ALPINE_NAME);
      version = string(artifact.version, `Syft artifact[${index}].version`, SAFE_VERSION);
      advisoryName = string(
        metadata.originPackage,
        `Syft artifact[${index}].metadata.originPackage`,
        ALPINE_NAME,
      );
      sourceCommit = string(
        metadata.gitCommitOfApkPort,
        `Syft artifact[${index}].metadata.gitCommitOfApkPort`,
        /^[a-f0-9]{40}$/u,
      );
      if (
        artifact.language !== "" ||
        artifact.foundBy !== "apk-db-cataloger" ||
        artifact.metadataType !== "apk-db-entry" ||
        metadata.package !== name ||
        metadata.version !== version
      ) {
        fail(ERROR, "Syft APK package metadata does not bind its installed identity");
      }
    } else if (artifact.type === "go-module") {
      ecosystem = "Go";
      name = string(artifact.name, `Syft artifact[${index}].name`, GO_NAME);
      version = normalizedGoVersion(artifact.version, `Syft artifact[${index}].version`);
      advisoryName = name;
      sourceCommit = null;
      if (artifact.language !== "go") fail(ERROR, "Syft Go package language differs from go");
      if (metadata.goCompiledVersion !== `go${BUILDER_GO_VERSION}`) {
        fail(ERROR, "Syft Go package does not bind the pinned toolchain version");
      }
      if (name === "stdlib") {
        if (
          artifact.version !== `go${BUILDER_GO_VERSION}` ||
          artifact.purl !== `pkg:golang/stdlib@${BUILDER_GO_VERSION}` ||
          licenses.length !== 1 ||
          licenses[0].spdxExpression !== "BSD-3-Clause" ||
          licenses[0].type !== "declared"
        ) {
          fail(ERROR, "Syft stdlib co-observation differs from the pinned Go toolchain license");
        }
        licenses = licenses.map((license) => ({
          ...license,
          capsuleContentIdentity: {
            bytes: toolchainLicense.bytes,
            sha256: toolchainLicense.sha256,
          },
          sourceClassification: toolchainLicense.sourceClassification,
          evidenceStatus: "PINNED_D1A_LICENSE_CAPSULE_BOUND",
        }));
        const location = exactPrimaryGoLocation(
          artifact.locations,
          `Syft artifact[${index}].locations`,
        );
        if (!expectedImage.rootfsDiffIds.includes(location.layerId)) {
          fail(ERROR, `Syft artifact[${index}] stdlib location is outside the bound rootfs`);
        }
        if (stdlibCoObservations.has(location.key)) {
          fail(ERROR, "Syft stdlib license has an ambiguous duplicate path/layer observation");
        }
        stdlibCoObservations.set(location.key, {
          artifactIdSha256: privateSetIdentity([id], "AGNG:AEN:D1A:BUILDER_STDLIB_ARTIFACT_ID:v1"),
          licenseSetSha256: privateSetIdentity(
            licenses,
            "AGNG:AEN:D1A:BUILDER_PACKAGE_LICENSE_SET:v1",
          ),
        });
      }
      goSentinelCount += 1;
    } else {
      fail(ERROR, `Syft artifact type ${String(artifact.type)} is outside Alpine/Go policy`);
    }
    validatePurl(
      artifact.purl,
      ecosystem === "Go" ? "Go" : "Alpine",
      name,
      version,
      `Syft artifact[${index}].purl`,
    );
    const packageIdentity = `${ecosystem}\0${name}\0${version}`;
    const packageProjection = {
      ecosystem,
      name,
      version,
      advisoryName,
      sourceCommit,
      licenses,
      licenseSetSha256: privateSetIdentity(licenses, "AGNG:AEN:D1A:BUILDER_PACKAGE_LICENSE_SET:v1"),
    };
    const existing = packagesByIdentity.get(packageIdentity);
    if (existing) {
      if (canonicalJson(existing.package) !== canonicalJson(packageProjection)) {
        fail(ERROR, `Syft package ${ecosystem}:${name}@${version} has conflicting observations`);
      }
      existing.observationCount += 1;
      existing.artifactIds.push(id);
    } else {
      packagesByIdentity.set(packageIdentity, {
        package: packageProjection,
        observationCount: 1,
        artifactIds: [id],
      });
    }
  }
  if (goSentinelCount === 0) {
    fail(ERROR, "Syft did not independently observe Go 1.25.12");
  }
  if (
    commandObservations.size !== GO_TOOLCHAIN_COMMAND_PATHS.size ||
    stdlibCoObservations.size !== GO_TOOLCHAIN_COMMAND_PATHS.size
  ) {
    fail(ERROR, "Syft did not emit the exact pinned command/stdlib co-observation set");
  }
  if (
    new Set([...commandObservations.values()].map((entry) => entry.locationKey.split("\0")[1]))
      .size !== 1
  ) {
    fail(ERROR, "Syft Go toolchain commands do not share one exact bound image layer");
  }
  for (const name of [...GO_TOOLCHAIN_COMMAND_PATHS.keys()].sort()) {
    const command = commandObservations.get(name);
    const stdlib = stdlibCoObservations.get(command.locationKey);
    if (!stdlib) {
      fail(ERROR, `Syft ${name} lacks one exact path/layer stdlib license co-observation`);
    }
    stdlibCoObservations.delete(command.locationKey);
    toolchainObservations.push({
      kind: command.kind,
      name: command.name,
      observedVersion: command.observedVersion,
      observedGoVersion: command.observedGoVersion,
      artifactType: command.artifactType,
      artifactIdSha256: command.artifactIdSha256,
      licenseStatus: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND_NO_PER_BINARY_SPDX_INFERENCE",
      derivedLicense: null,
      scopeEvidence: {
        artifactClass: "GO_TOOLCHAIN_COMMAND",
        inventoryStatus: toolchainLicenseScope.status,
        licenseInputCount: toolchainLicenseScope.licenseInputCount,
        licenseInputSetSha256: toolchainLicenseScope.licenseInputSetSha256,
        coObservationSha256: privateSetIdentity(
          [command.locationKey, command.artifactIdSha256, stdlib.artifactIdSha256],
          "AGNG:AEN:D1A:BUILDER_TOOLCHAIN_LICENSE_CO_OBSERVATION:v1",
        ),
        stdlibLicenseSetSha256: stdlib.licenseSetSha256,
      },
    });
  }
  if (stdlibCoObservations.size !== 0) {
    fail(ERROR, "Syft stdlib license observations are not in exact command bijection");
  }
  const goCommand = commandObservations.get("cmd/go");
  if (!binaryObservation || binaryObservation.locationKey !== goCommand.locationKey) {
    fail(ERROR, "Syft Go binary is not co-observed with the exact cmd/go and stdlib location");
  }
  toolchainObservations.push({
    kind: binaryObservation.kind,
    name: binaryObservation.name,
    observedVersion: binaryObservation.observedVersion,
    observedGoVersion: binaryObservation.observedGoVersion,
    artifactType: binaryObservation.artifactType,
    artifactIdSha256: binaryObservation.artifactIdSha256,
    licenseStatus: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND_NO_PER_BINARY_SPDX_INFERENCE",
    derivedLicense: null,
    scopeEvidence: {
      artifactClass: "GO_TOOLCHAIN_BINARY",
      inventoryStatus: toolchainLicenseScope.status,
      licenseInputCount: toolchainLicenseScope.licenseInputCount,
      licenseInputSetSha256: toolchainLicenseScope.licenseInputSetSha256,
      coObservationSha256: privateSetIdentity(
        [
          binaryObservation.locationKey,
          binaryObservation.artifactIdSha256,
          goCommand.artifactIdSha256,
        ],
        "AGNG:AEN:D1A:BUILDER_GO_BINARY_LICENSE_CO_OBSERVATION:v1",
      ),
    },
  });
  const packages = [...packagesByIdentity.values()]
    .map(({ package: packageProjection, observationCount, artifactIds }) => ({
      ...packageProjection,
      observationCount,
      artifactIdSetSha256: privateSetIdentity(
        artifactIds.sort(),
        "AGNG:AEN:D1A:BUILDER_PACKAGE_ARTIFACT_IDS:v1",
      ),
    }))
    .sort(comparePackages);
  toolchainObservations.sort((left, right) =>
    `${left.kind}\0${left.name}`.localeCompare(`${right.kind}\0${right.name}`),
  );
  const unresolvedPackageLicenseObservationCount = packages.reduce(
    (sum, entry) =>
      sum +
      entry.observationCount *
        entry.licenses.filter(
          (license) => license.evidenceStatus === "UNRESOLVED_UPSTREAM_LICENSE_BINDING_REQUIRED",
        ).length,
    0,
  );
  return {
    rawIdentity: identity(parsed.body),
    projection: {
      scanner: "syft",
      scannerVersion: "1.48.0",
      format: "syft-json@16.1.10",
      packageCount: packages.length,
      packageObservationCount: packages.reduce((sum, entry) => sum + entry.observationCount, 0),
      packages,
      toolchain: {
        observationCount: toolchainObservations.length,
        derivedCoObservedLicenseCount: 0,
        derivedDuplicateBinaryLicenseCount: 0,
        unresolvedLicenseObservationCount: 0,
        licenseCoverageStatus: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
        distributionLicenseInputInventory: toolchainLicenseScope,
        observations: toolchainObservations,
      },
      licenseCoverage: {
        unresolvedPackageLicenseObservationCount,
        unresolvedToolchainObservationCount: 0,
        status:
          unresolvedPackageLicenseObservationCount === 0
            ? "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND"
            : "UNRESOLVED_PACKAGE_LICENSE_EVIDENCE_REMAINS",
      },
      embeddedSource,
      observedPlatformSentinels: {
        alpineRelease: BUILDER_ALPINE_RELEASE,
        goVersion: BUILDER_GO_VERSION,
      },
    },
  };
}

function comparePackages(left, right) {
  return `${left.ecosystem}\0${left.name}\0${left.version}`.localeCompare(
    `${right.ecosystem}\0${right.name}\0${right.version}`,
  );
}

function packageIdentity(value) {
  return `${value.ecosystem}\0${value.name}\0${value.version}`;
}

function cvssV3Score(vector) {
  const match = vector.match(/^CVSS:3\.[01]\/(.+)$/u);
  if (!match) return null;
  const metrics = new Map();
  for (const component of match[1].split("/")) {
    const [key, value, ...extra] = component.split(":");
    if (!key || !value || extra.length > 0 || metrics.has(key)) return null;
    metrics.set(key, value);
  }
  if (["AV", "AC", "PR", "UI", "S", "C", "I", "A"].some((key) => !metrics.has(key))) {
    return null;
  }
  const scope = metrics.get("S");
  if (scope !== "U" && scope !== "C") return null;
  const lookup = (key, table) => table[metrics.get(key)] ?? null;
  const av = lookup("AV", { N: 0.85, A: 0.62, L: 0.55, P: 0.2 });
  const ac = lookup("AC", { L: 0.77, H: 0.44 });
  const pr = lookup(
    "PR",
    scope === "U" ? { N: 0.85, L: 0.62, H: 0.27 } : { N: 0.85, L: 0.68, H: 0.5 },
  );
  const ui = lookup("UI", { N: 0.85, R: 0.62 });
  const confidentiality = lookup("C", { H: 0.56, L: 0.22, N: 0 });
  const integrity = lookup("I", { H: 0.56, L: 0.22, N: 0 });
  const availability = lookup("A", { H: 0.56, L: 0.22, N: 0 });
  if ([av, ac, pr, ui, confidentiality, integrity, availability].some((value) => value === null)) {
    return null;
  }
  const impactBase = 1 - (1 - confidentiality) * (1 - integrity) * (1 - availability);
  const impact =
    scope === "U"
      ? 6.42 * impactBase
      : 7.52 * (impactBase - 0.029) - 3.25 * (impactBase - 0.02) ** 15;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * pr * ui;
  const unrounded =
    scope === "U"
      ? Math.min(impact + exploitability, 10)
      : Math.min(1.08 * (impact + exploitability), 10);
  return Math.ceil((unrounded - Number.EPSILON) * 10) / 10;
}

function categoryFromNumber(score) {
  if (!Number.isFinite(score) || score < 0 || score > 10) return null;
  if (score === 0) return "NONE";
  if (score < 4) return "LOW";
  if (score < 7) return "MODERATE";
  if (score < 9) return "HIGH";
  return "CRITICAL";
}

function severityAssessment(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 256) return null;
  const normalized = value.trim().toUpperCase();
  const labels = {
    NONE: "NONE",
    NEGLIGIBLE: "NONE",
    LOW: "LOW",
    MEDIUM: "MODERATE",
    MODERATE: "MODERATE",
    HIGH: "HIGH",
    CRITICAL: "CRITICAL",
  };
  if (labels[normalized]) return labels[normalized];
  if (/^(?:0|[1-9]|10)(?:\.\d+)?$/u.test(normalized)) {
    return categoryFromNumber(Number(normalized));
  }
  const cvss = cvssV3Score(value);
  return cvss === null ? null : categoryFromNumber(cvss);
}

function pushSeverity(values, candidate) {
  if (candidate === undefined) return;
  if (Array.isArray(candidate)) {
    for (const [index, entryValue] of candidate.entries()) {
      const entry = record(entryValue, `OSV severity[${index}]`);
      exactKeys(entry, ["score", "type"], `OSV severity[${index}]`);
      const type = string(entry.type, `OSV severity[${index}].type`, SAFE_ID);
      const category = ["CVSS_V3", "CVSS_V3.0", "CVSS_V3.1"].includes(type)
        ? severityAssessment(entry.score)
        : null;
      values.push(category ?? "UNKNOWN");
    }
    return;
  }
  values.push(severityAssessment(candidate) ?? "UNKNOWN");
}

function hasUnhandledSeverityField(value, depth = 0) {
  if (!value || typeof value !== "object") return false;
  // The duplicate-key parser already bounds accepted JSON to MAX_JSON_DEPTH. Do not use a
  // shallower traversal limit here: returning "not found" at that boundary would let a scanner
  // record hide an unhandled severity/CVSS field below it. Any programmatic value beyond the
  // accepted JSON bound is likewise treated as unhandled and therefore UNKNOWN/fail-closed.
  if (depth > MAX_JSON_DEPTH) return true;
  if (Array.isArray(value)) {
    return value.some((entry) => hasUnhandledSeverityField(entry, depth + 1));
  }
  for (const [key, child] of Object.entries(value)) {
    if (/(?:severity|cvss)/iu.test(key)) return true;
    if (hasUnhandledSeverityField(child, depth + 1)) return true;
  }
  return false;
}

function pushStructuredSeverity(values, detail) {
  if (Object.hasOwn(detail, "severity")) pushSeverity(values, detail.severity);
  const remainder = Object.fromEntries(
    Object.entries(detail).filter(([key]) => key !== "severity"),
  );
  if (hasUnhandledSeverityField(remainder)) values.push("UNKNOWN");
}

function normalizeSeverity(vulnerability, matchingAffected, group) {
  const assessments = [];
  pushSeverity(assessments, vulnerability.severity);
  if (vulnerability.database_specific !== undefined) {
    const database = record(vulnerability.database_specific, "OSV database_specific");
    pushStructuredSeverity(assessments, database);
  }
  for (const affected of matchingAffected) {
    for (const field of ["ecosystem_specific", "database_specific"]) {
      if (affected[field] === undefined) continue;
      const detail = record(affected[field], `OSV affected.${field}`);
      pushStructuredSeverity(assessments, detail);
    }
  }
  if (group.max_severity !== "") pushSeverity(assessments, group.max_severity);
  const distinct = new Set(assessments);
  if (distinct.size !== 1 || distinct.has("UNKNOWN")) return "UNKNOWN";
  return [...distinct][0];
}

function validateOsvPackageDescriptor(value, label, sourceType) {
  const descriptor = record(value, label);
  if (sourceType === "os") {
    exactKeys(
      descriptor,
      ["commit", "ecosystem", "image_origin_details", "name", "os_package_name", "version"],
      label,
    );
  } else {
    exactKeys(descriptor, ["ecosystem", "image_origin_details", "name", "version"], label);
  }
  const ecosystem = string(descriptor.ecosystem, `${label}.ecosystem`, null);
  if (
    (sourceType === "os" && ecosystem !== "Alpine:v3.24") ||
    (sourceType === "artifact" && ecosystem !== "Go")
  ) {
    fail(ERROR, `${label}.ecosystem is outside the pinned Alpine/Go databases`);
  }
  const origin = record(descriptor.image_origin_details, `${label}.image_origin_details`);
  exactKeys(origin, ["index"], `${label}.image_origin_details`);
  if (
    !Number.isSafeInteger(origin.index) ||
    (sourceType === "os" ? ![0, 2].includes(origin.index) : origin.index !== 7)
  ) {
    fail(ERROR, `${label}.image_origin_details does not bind the expected image layer`);
  }
  let name;
  let advisoryName;
  let sourceCommit;
  if (sourceType === "os") {
    name = string(descriptor.os_package_name, `${label}.os_package_name`, ALPINE_NAME);
    advisoryName = string(descriptor.name, `${label}.name`, ALPINE_NAME);
    sourceCommit = string(descriptor.commit, `${label}.commit`, /^[a-f0-9]{40}$/u);
  } else {
    name = string(descriptor.name, `${label}.name`, GO_NAME);
    if (name !== "stdlib") fail(ERROR, `${label}.name is not the pinned Go stdlib observation`);
    advisoryName = name;
    sourceCommit = null;
  }
  const version =
    ecosystem === "Go"
      ? normalizedGoVersion(descriptor.version, `${label}.version`)
      : string(descriptor.version, `${label}.version`, SAFE_VERSION);
  return {
    ecosystem,
    name,
    version,
    advisoryName,
    sourceCommit,
    originLayerIndex: origin.index,
  };
}

function validateStringSet(value, label, { nonempty = false } = {}) {
  const seen = new Set();
  const result = array(value, label, { nonempty }).map((entry, index) => {
    const normalized = string(entry, `${label}[${index}]`, VULNERABILITY_ID);
    if (seen.has(normalized)) fail(ERROR, `${label} contains a duplicate id`);
    seen.add(normalized);
    return normalized;
  });
  return result.sort();
}

function osvProjection(raw, expectedPackages, expectedImage) {
  const parsed = parseStrictJson(raw, "OSV Scanner JSON");
  const value = record(parsed.value, "OSV Scanner JSON");
  exactKeys(value, ["experimental_config", "image_metadata", "results"], "OSV Scanner JSON");
  const experimental = record(value.experimental_config, "OSV experimental_config");
  exactKeys(experimental, ["licenses"], "OSV experimental_config");
  const licenses = record(experimental.licenses, "OSV license config");
  exactKeys(licenses, ["allowlist", "summary"], "OSV license config");
  if (licenses.allowlist !== null || licenses.summary !== false) {
    fail(ERROR, "OSV experimental configuration differs from the pinned invocation");
  }

  const imageMetadata = record(value.image_metadata, "OSV image_metadata");
  exactKeys(imageMetadata, ["base_images", "layer_metadata", "os"], "OSV image_metadata");
  if (
    imageMetadata.os !== "Alpine Linux v3.24" ||
    canonicalJson(imageMetadata.base_images) !== "[[]]"
  ) {
    fail(ERROR, "OSV image metadata does not bind the pinned Alpine image");
  }
  const normalizedLayers = [];
  const observedDiffIds = [];
  for (const [index, layerValue] of array(
    imageMetadata.layer_metadata,
    "OSV image layer metadata",
    { nonempty: true },
  ).entries()) {
    const layer = record(layerValue, `OSV image layer metadata[${index}]`);
    exactKeys(
      layer,
      ["base_image_index", "command", "diff_id", "is_empty"],
      `OSV image layer metadata[${index}]`,
    );
    string(layer.command, `OSV image layer metadata[${index}].command`, null);
    if (layer.base_image_index !== 0 || typeof layer.is_empty !== "boolean") {
      fail(ERROR, "OSV image layer metadata has an invalid base-image or empty-layer marker");
    }
    if (layer.is_empty) {
      if (layer.diff_id !== "") fail(ERROR, "OSV empty history layer unexpectedly has a diff ID");
    } else {
      observedDiffIds.push(
        string(
          layer.diff_id,
          `OSV image layer metadata[${index}].diff_id`,
          /^sha256:[a-f0-9]{64}$/u,
        ),
      );
    }
    normalizedLayers.push({
      baseImageIndex: 0,
      empty: layer.is_empty,
      diffId: layer.diff_id,
      commandSha256: sha256(Buffer.from(layer.command, "utf8")),
    });
  }
  if (canonicalJson(observedDiffIds) !== canonicalJson(expectedImage.rootfsDiffIds)) {
    fail(ERROR, "OSV image layer diff IDs differ from the archive/config rootfs binding");
  }

  const results = array(value.results, "OSV results", { nonempty: true });
  const expectedSources = [
    { type: "os", path: "/lib/apk/db/installed" },
    { type: "artifact", path: "/usr/local/go/bin/go" },
    { type: "artifact", path: "/usr/local/go/bin/gofmt" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/asm" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/cgo" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/compile" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/cover" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/link" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/preprofile" },
    { type: "artifact", path: "/usr/local/go/pkg/tool/linux_arm64/vet" },
  ];
  if (results.length !== expectedSources.length) {
    fail(ERROR, "OSV output does not contain the exact pinned OS/toolchain result set");
  }

  const packagesByIdentity = new Map();
  const findingsByIdentity = new Map();
  const vulnerabilityAllowedKeys = new Set([
    "schema_version",
    "id",
    "modified",
    "published",
    "withdrawn",
    "aliases",
    "related",
    "upstream",
    "summary",
    "details",
    "affected",
    "references",
    "severity",
    "credits",
    "database_specific",
  ]);
  for (const [resultIndex, resultValue] of results.entries()) {
    const result = record(resultValue, `OSV result[${resultIndex}]`);
    exactKeys(result, ["packages", "source"], `OSV result[${resultIndex}]`);
    const source = record(result.source, `OSV result[${resultIndex}].source`);
    exactKeys(source, ["path", "type"], `OSV result[${resultIndex}].source`);
    if (
      source.type !== expectedSources[resultIndex].type ||
      source.path !== expectedSources[resultIndex].path
    ) {
      fail(ERROR, `OSV result[${resultIndex}] differs from the pinned source class and identity`);
    }
    const resultPackages = array(result.packages, `OSV result[${resultIndex}].packages`, {
      nonempty: true,
    });
    if (source.type === "artifact" && resultPackages.length !== 1) {
      fail(ERROR, `OSV result[${resultIndex}] must contain one Go stdlib observation`);
    }
    for (const [packageIndex, packageValue] of resultPackages.entries()) {
      const packageResult = record(
        packageValue,
        `OSV result[${resultIndex}].package[${packageIndex}]`,
      );
      const keys = Object.keys(packageResult).sort();
      const clean = JSON.stringify(keys) === JSON.stringify(["package"]);
      const vulnerable =
        JSON.stringify(keys) === JSON.stringify(["groups", "package", "vulnerabilities"]);
      if (!clean && !vulnerable) fail(ERROR, "OSV package result keys are not exact");
      const pkg = validateOsvPackageDescriptor(
        packageResult.package,
        `OSV result[${resultIndex}].package[${packageIndex}].package`,
        source.type,
      );
      const pkgIdentity = packageIdentity(pkg);
      const existingPackage = packagesByIdentity.get(pkgIdentity);
      if (existingPackage) {
        if (
          existingPackage.sourceType !== source.type ||
          canonicalJson(existingPackage.package) !== canonicalJson(pkg)
        ) {
          fail(ERROR, `OSV package ${pkg.name} has conflicting repeated observations`);
        }
        existingPackage.observationCount += 1;
      } else {
        packagesByIdentity.set(pkgIdentity, {
          package: pkg,
          sourceType: source.type,
          observationCount: 1,
        });
      }
      if (clean) continue;

      const groups = array(packageResult.groups, `OSV package[${packageIndex}].groups`, {
        nonempty: true,
      });
      const groupById = new Map();
      for (const [groupIndex, groupValue] of groups.entries()) {
        const group = record(groupValue, `OSV group[${groupIndex}]`);
        exactKeys(group, ["aliases", "ids", "max_severity"], `OSV group[${groupIndex}]`);
        const ids = validateStringSet(group.ids, `OSV group[${groupIndex}].ids`, {
          nonempty: true,
        });
        const aliases = validateStringSet(group.aliases, `OSV group[${groupIndex}].aliases`);
        string(group.max_severity, `OSV group[${groupIndex}].max_severity`, null, {
          allowEmpty: true,
          maximum: 256,
        });
        for (const id of ids) {
          if (groupById.has(id)) fail(ERROR, `OSV group id ${id} is duplicated`);
          groupById.set(id, { ids, aliases, max_severity: group.max_severity });
        }
      }

      const vulnerabilityIds = new Set();
      for (const [vulnerabilityIndex, vulnerabilityValue] of array(
        packageResult.vulnerabilities,
        `OSV package[${packageIndex}].vulnerabilities`,
        { nonempty: true },
      ).entries()) {
        const vulnerability = record(
          vulnerabilityValue,
          `OSV vulnerability[${vulnerabilityIndex}]`,
        );
        if (
          Object.keys(vulnerability).some((key) => !vulnerabilityAllowedKeys.has(key)) ||
          !Object.hasOwn(vulnerability, "id") ||
          !Object.hasOwn(vulnerability, "affected")
        ) {
          fail(ERROR, "OSV vulnerability has missing or unknown keys");
        }
        const id = string(vulnerability.id, "OSV vulnerability id", VULNERABILITY_ID);
        if (vulnerabilityIds.has(id)) fail(ERROR, `OSV vulnerability id ${id} is duplicated`);
        vulnerabilityIds.add(id);
        const aliases = validateStringSet(vulnerability.aliases ?? [], `${id}.aliases`);
        const affected = array(vulnerability.affected, `${id}.affected`, { nonempty: true });
        const matchingAffected = [];
        for (const [affectedIndex, affectedValue] of affected.entries()) {
          const entry = record(affectedValue, `${id}.affected[${affectedIndex}]`);
          const descriptor = record(entry.package, `${id}.affected[${affectedIndex}].package`);
          if (descriptor.ecosystem === pkg.ecosystem && descriptor.name === pkg.advisoryName) {
            matchingAffected.push(entry);
          }
        }
        if (matchingAffected.length === 0) {
          fail(ERROR, `${id} has no affected entry matching ${pkg.ecosystem}:${pkg.advisoryName}`);
        }
        const group = groupById.get(id);
        if (!group) fail(ERROR, `${id} is not represented exactly by an OSV group id`);
        const finding = {
          id,
          package: pkg,
          aliases,
          severity: normalizeSeverity(vulnerability, matchingAffected, group),
          resolution: "UNRESOLVED_INSTALLED_VERSION",
        };
        const findingIdentity = `${pkgIdentity}\0${id}`;
        const existingFinding = findingsByIdentity.get(findingIdentity);
        if (existingFinding) {
          if (canonicalJson(existingFinding.finding) !== canonicalJson(finding)) {
            fail(ERROR, `OSV finding ${id} has conflicting repeated observations`);
          }
          existingFinding.observationCount += 1;
        } else {
          findingsByIdentity.set(findingIdentity, { finding, observationCount: 1 });
        }
      }
      if (groupById.size !== vulnerabilityIds.size) {
        fail(ERROR, "OSV groups and vulnerabilities do not form an exact id bijection");
      }
    }
  }

  const packages = [...packagesByIdentity.values()]
    .map(({ package: pkg, sourceType, observationCount }) => ({
      ...pkg,
      sourceType,
      observationCount,
    }))
    .sort(comparePackages);
  const expectedOsvPackages = expectedPackages.map(
    ({ ecosystem, name, version, advisoryName, sourceCommit, observationCount }) => ({
      ecosystem,
      name,
      version,
      advisoryName,
      sourceCommit,
      sourceType: ecosystem === "Go" ? "artifact" : "os",
      observationCount,
    }),
  );
  const observedInventory = packages.map(
    ({ ecosystem, name, version, advisoryName, sourceCommit, sourceType, observationCount }) => ({
      ecosystem,
      name,
      version,
      advisoryName,
      sourceCommit,
      sourceType,
      observationCount,
    }),
  );
  if (canonicalJson(observedInventory) !== canonicalJson(expectedOsvPackages)) {
    fail(ERROR, "OSV package inventory differs from the raw Syft package inventory");
  }
  const findings = [...findingsByIdentity.values()]
    .map(({ finding, observationCount }) => ({ ...finding, observationCount }))
    .sort((left, right) =>
      `${packageIdentity(left.package)}\0${left.id}`.localeCompare(
        `${packageIdentity(right.package)}\0${right.id}`,
      ),
    );
  return {
    rawIdentity: identity(parsed.body),
    projection: {
      scanner: "osv-scanner",
      scannerVersion: "2.4.0",
      format: "osv-scanner-json@2",
      packageCount: packages.length,
      packageObservationCount: packages.reduce((sum, entry) => sum + entry.observationCount, 0),
      packages,
      findingCount: findings.length,
      findingObservationCount: findings.reduce((sum, entry) => sum + entry.observationCount, 0),
      findings,
      imageMetadata: {
        os: "Alpine Linux v3.24",
        historyRecordCount: normalizedLayers.length,
        rootfsDiffIds: observedDiffIds,
        normalizedLayerMetadataSha256: privateSetIdentity(
          normalizedLayers,
          "AGNG:AEN:D1A:BUILDER_OSV_LAYER_METADATA:v1",
        ),
      },
    },
  };
}

function assertNoLocalPathLeak(value) {
  const serialized = canonicalJson(value);
  for (const marker of [
    "/Users/",
    "/private/",
    "/tmp/",
    "file://",
    "docker-archive:",
    "oci-archive:",
  ]) {
    if (serialized.includes(marker)) fail(ERROR, "public projection contains a local locator");
  }
}

function derive(context) {
  const input = record(context, "builder image projection context");
  exactKeys(input, ["bindings", "rawOsv", "rawSyft"], "builder image projection context");
  const bindings = validateBindings(input.bindings);
  const syft = syftProjection(
    input.rawSyft,
    bindings.image,
    bindings.toolchainLicense,
    bindings.toolchainLicenseScope,
  );
  const osv = osvProjection(input.rawOsv, syft.projection.packages, bindings.image);
  const blocked = osv.projection.findings.filter((finding) =>
    ["CRITICAL", "HIGH", "UNKNOWN"].includes(finding.severity),
  );
  if (blocked.length > 0) {
    fail(
      CLOSURE_ERROR,
      `builder image has ${blocked.length} unresolved CRITICAL/HIGH/UNKNOWN finding(s)`,
    );
  }
  const projections = {
    syft: syft.projection,
    osv: osv.projection,
  };
  if (
    projections.syft.licenseCoverage.status !== "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" ||
    projections.syft.licenseCoverage.unresolvedPackageLicenseObservationCount !== 0 ||
    projections.syft.licenseCoverage.unresolvedToolchainObservationCount !== 0
  ) {
    fail(CLOSURE_ERROR, "builder image has unresolved package or toolchain license inputs");
  }
  const projectionIdentities = {
    syft: identity(Buffer.from(`${canonicalJson(projections.syft)}\n`, "utf8")),
    osv: identity(Buffer.from(`${canonicalJson(projections.osv)}\n`, "utf8")),
  };
  const hashInput = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-closure-input.v1",
    buildLineageSha256: bindings.buildLineageSha256,
    tools: bindings.tools,
    databases: bindings.databases,
    databasePolicyAdoption: bindings.databasePolicyAdoption,
    toolchainLicense: bindings.toolchainLicense,
    toolchainLicenseScope: bindings.toolchainLicenseScope,
    toolchainLicenseScopeReceipt: bindings.toolchainLicenseScopeReceipt,
    image: bindings.image,
    invocations: bindings.invocations,
    raw: { syft: syft.rawIdentity, osv: osv.rawIdentity },
    projections: projectionIdentities,
    packageCount: projections.syft.packageCount,
    findingCount: projections.osv.findingCount,
    observedPlatformSentinels: projections.syft.observedPlatformSentinels,
    licenseCoverage: projections.syft.licenseCoverage,
  };
  const builderImageClosureSha256 = sha256(
    Buffer.from(`AGNG:AEN:D1A:BUILDER_IMAGE_CLOSURE:v1\0${canonicalJson(hashInput)}`, "utf8"),
  );
  const evidence = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-evidence.v1",
    status:
      projections.osv.findingCount === 0
        ? CLOSED_BUILDER_IMAGE_ZERO_FINDINGS_STATUS
        : CLOSED_BUILDER_IMAGE_BOUNDED_FINDINGS_STATUS,
    ...hashInput,
    projectionDocuments: projections,
    builderImageClosureSha256,
    globalZeroAdvisoryClaim: false,
    licenseClosureAuthority:
      "ENGINEERING_LICENSE_INPUT_SET_BOUND_NO_LEGAL_OR_DISTRIBUTION_AUTHORITY",
    runtimeAuthority: "NONE",
    networkAuthority: "NONE",
    activationAuthority: "NONE",
  };
  assertNoLocalPathLeak(evidence);
  return Object.freeze(evidence);
}

export function deriveBuilderImageProjections(context) {
  return derive(context);
}

export function verifyBuilderImageProjections(candidate, context) {
  record(candidate, "builder image evidence candidate");
  assertNoLocalPathLeak(candidate);
  const expected = derive(context);
  if (canonicalJson(candidate) !== canonicalJson(expected)) {
    fail(ERROR, "builder image evidence differs from the exact raw-derived projection");
  }
  return expected;
}
