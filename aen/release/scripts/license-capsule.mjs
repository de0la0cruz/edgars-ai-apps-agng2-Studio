import { Buffer } from "node:buffer";
import {
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  SHA256_PATTERN,
  assertExactKeys,
  assertPositiveInteger,
  assertString,
  fail,
  parseJsonFile,
  readStableRegularFile,
  sha256,
  validateRelativePath,
} from "./lib.mjs";

const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const CONTRACT_SCHEMA = "https://agng.local/schemas/aen/d1a-license-inputs.v1.json";
const CONTRACT_KIND = "agng.aen.d1a.license-inputs.v1";
const CONTRACT_STATUS = "REVIEWED_OWNER_LOCAL_ENGINEERING_INPUTS";
const LICENSE_INPUTS_DIRECTORY = "license-inputs";
const GO_MODULE_CACHE_DIRECTORY = "license-inputs/go-mod-cache";
const STDLIB_DIRECTORY = "license-inputs/stdlib/go1.25.12";
const H1_PATTERN = /^h1:[A-Za-z0-9+/]{43}=$/u;
const MODULE_PATH_PATTERN = /^[A-Za-z0-9._~/-]+$/u;
const VERSION_PATTERN = /^(?:v[0-9][A-Za-z0-9.+-]*|go[0-9]+\.[0-9]+\.[0-9]+|UNKNOWN)$/u;
const SPDX_EXPRESSIONS = new Set([
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-2-Clause-Views",
  "BSD-3-Clause",
  "ISC",
  "MIT",
  "MPL-2.0",
]);

export const D1A_LICENSE_INPUT_PINS = Object.freeze({
  identityCount: 56,
  dependencyCount: 54,
  fileCount: 84,
  dependencyFileCount: 82,
  stdlibFileCount: 2,
  totalBytes: 327_196,
  identitySetSha256: "632a3b3234b14978dbdbe09f07e1b0f5178713f9de758de2c40411f2805a6a3b",
  fileSetSha256: "e277e4feaf7cba4ff99495a8ff9207fefc477e4a86a670f0722791cba659155d",
  semanticSha256: "65c2266e99636072a715a198b32826950f0f236146094eac9807c2f1353c6571",
});

export const D1A_LICENSE_INPUT_CONTRACT_BODY = Object.freeze({
  bytes: 42_783,
  sha256: "ef2360c221a2ffc0ce184f15a8fd860c95a13506545ef6512efd6db6cff67e69",
});

const EXPECTED_NON_SPDX_NOTICES = Object.freeze([
  Object.freeze({
    modulePath: "github.com/prometheus/client_golang",
    version: "v1.23.2",
    relativePath: "NOTICE",
    bytes: 631,
    sha256: "8548bfb2bc1913396df38c548a6ec60b8dbcac3b0800485a40569c8bdd184471",
    syftLicenseRef: "sha256:8548bfb2bc1913396df38c548a6ec60b8dbcac3b0800485a40569c8bdd184471",
  }),
  Object.freeze({
    modulePath: "github.com/prometheus/client_model",
    version: "v0.6.2",
    relativePath: "NOTICE",
    bytes: 167,
    sha256: "6c79faa15168885fb88a316ae0df18f486deafddefdc16826cdc56dfbd421e24",
    syftLicenseRef: "sha256:6c79faa15168885fb88a316ae0df18f486deafddefdc16826cdc56dfbd421e24",
  }),
  Object.freeze({
    modulePath: "github.com/prometheus/common",
    version: "v0.67.5",
    relativePath: "NOTICE",
    bytes: 178,
    sha256: "600244c8052c8c1d307043fafacbc83b429c171dd8e08f5a537c0a54014585ee",
    syftLicenseRef: "sha256:600244c8052c8c1d307043fafacbc83b429c171dd8e08f5a537c0a54014585ee",
  }),
]);

const EXPECTED_FALSE_POSITIVE_EXCLUSIONS = Object.freeze([
  Object.freeze({
    modulePath: "github.com/lib/pq",
    version: "v1.12.0",
    relativePath: "notice.go",
    bytes: 2_528,
    sha256: "7365d64fb8b4f0acae94463317cb42cc63b99978be9b571df9b741e943c0cb66",
    syftLicenseRef: "sha256:7365d64fb8b4f0acae94463317cb42cc63b99978be9b571df9b741e943c0cb66",
  }),
  Object.freeze({
    modulePath: "github.com/lib/pq",
    version: "v1.12.0",
    relativePath: "notice_test.go",
    bytes: 1_415,
    sha256: "761f0ac8ade3bbf26ada42e3ebdc1b871c6f8060a2f1413c92d97b7832f759da",
    syftLicenseRef: "sha256:761f0ac8ade3bbf26ada42e3ebdc1b871c6f8060a2f1413c92d97b7832f759da",
  }),
]);

const VERIFIED_CONTRACTS = new WeakMap();

function compareBytes(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_LICENSE_OWNER_INVALID", "license capsules require a POSIX owner identity");
  }
  return BigInt(process.getuid());
}

function assertLiteral(actual, expected, label) {
  if (actual !== expected) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} must equal ${JSON.stringify(expected)}`);
  }
}

function assertExactJson(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} is not exact`);
  }
}

function assertPlainJson(value, label = "license contract") {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    Number.isSafeInteger(value)
  ) {
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) assertPlainJson(entry, label);
    return;
  }
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} must contain only plain JSON values`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if (["__proto__", "prototype", "constructor"].includes(key)) {
      fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} contains an unsafe key`);
    }
    assertPlainJson(entry, label);
  }
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort(compareBytes)
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const entry of Object.values(value)) deepFreeze(entry);
  return Object.freeze(value);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertModulePath(value, label) {
  assertString(value, MODULE_PATH_PATTERN, label);
  validateRelativePath(value, "", label);
}

function assertVersion(value, label) {
  assertString(value, VERSION_PATTERN, label);
}

function assertSortedUnique(values, label) {
  const sorted = [...values].sort(compareBytes);
  if (JSON.stringify(values) !== JSON.stringify(sorted) || new Set(values).size !== values.length) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} must be byte-sorted and unique`);
  }
}

function assertExpressions(value, label, { allowEmpty = false } = {}) {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} must be a nonempty array`);
  }
  for (const expression of value) {
    if (!SPDX_EXPRESSIONS.has(expression)) {
      fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} contains an unreviewed SPDX expression`);
    }
  }
  assertSortedUnique(value, label);
}

function inferCategory(relativePath) {
  const basename = path.posix.basename(relativePath).toUpperCase();
  if (
    basename.startsWith("LICENSE") ||
    basename.startsWith("LICENCE") ||
    basename.startsWith("COPYING") ||
    basename.startsWith("UNLICENSE")
  ) {
    return "LICENSE";
  }
  if (basename.startsWith("NOTICE")) return "NOTICE";
  if (basename.startsWith("PATENTS")) return "PATENTS";
  return null;
}

function fileKey(file) {
  return `${file.modulePath}\0${file.version}\0${file.relativePath}`;
}

function dependencyKey(dependency) {
  return `${dependency.modulePath}\0${dependency.version}`;
}

function validateDependency(dependency, index) {
  const label = `binaryGraph.dependencies[${index}]`;
  assertExactKeys(
    dependency,
    ["modulePath", "version", "h1Digest", "expectedObservedSpdxExpressions"],
    label,
  );
  assertModulePath(dependency.modulePath, `${label}.modulePath`);
  assertVersion(dependency.version, `${label}.version`);
  if (dependency.version === "UNKNOWN" || dependency.version.startsWith("go")) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_INVALID",
      `${label}.version must be a third-party module version`,
    );
  }
  assertString(dependency.h1Digest, H1_PATTERN, `${label}.h1Digest`);
  assertExpressions(
    dependency.expectedObservedSpdxExpressions,
    `${label}.expectedObservedSpdxExpressions`,
  );
}

function validateFile(file, index, dependencyKeys) {
  const label = `files[${index}]`;
  assertExactKeys(
    file,
    ["modulePath", "version", "relativePath", "sourceKind", "category", "bytes", "sha256"],
    label,
  );
  assertModulePath(file.modulePath, `${label}.modulePath`);
  assertVersion(file.version, `${label}.version`);
  validateRelativePath(file.relativePath, "", `${label}.relativePath`);
  assertPositiveInteger(file.bytes, `${label}.bytes`);
  assertString(file.sha256, SHA256_PATTERN, `${label}.sha256`);
  if (!["GO_MODULE_CACHE", "GO_TOOLCHAIN"].includes(file.sourceKind)) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label}.sourceKind is invalid`);
  }
  const inferred = inferCategory(file.relativePath);
  if (inferred === null || file.category !== inferred) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label}.category is not filename-backed`);
  }
  if (file.sourceKind === "GO_TOOLCHAIN") {
    if (
      file.modulePath !== "stdlib" ||
      file.version !== "go1.25.12" ||
      !["LICENSE", "PATENTS"].includes(file.relativePath)
    ) {
      fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} is not an exact Go toolchain text`);
    }
  } else if (!dependencyKeys.has(dependencyKey(file))) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} is not bound to a dependency identity`);
  }
}

function identityProjection(contract) {
  return [
    {
      modulePath: contract.binaryGraph.mainModule.modulePath,
      version: contract.binaryGraph.mainModule.version,
      h1Digest: null,
    },
    ...contract.binaryGraph.dependencies.map((dependency) => ({
      modulePath: dependency.modulePath,
      version: dependency.version,
      h1Digest: dependency.h1Digest,
    })),
    {
      modulePath: contract.binaryGraph.stdlib.modulePath,
      version: contract.binaryGraph.stdlib.version,
      h1Digest: null,
    },
  ].sort((left, right) => compareBytes(dependencyKey(left), dependencyKey(right)));
}

function fileProjection(contract) {
  return contract.files.map(({ modulePath, version, relativePath, bytes, sha256: digest }) => ({
    modulePath,
    version,
    relativePath,
    bytes,
    sha256: digest,
  }));
}

function semanticDigest(contract) {
  const semantic = Object.fromEntries(
    Object.entries(contract).filter(([key]) => key !== "summary"),
  );
  return sha256(Buffer.from(stableJson(semantic), "utf8"));
}

function validateReviewedNotices(contract, filesByKey) {
  if (contract.reviewedNonSpdxNotices.length !== EXPECTED_NON_SPDX_NOTICES.length) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_INVALID",
      "exactly three reviewed non-SPDX notices are required",
    );
  }
  for (const [index, notice] of contract.reviewedNonSpdxNotices.entries()) {
    const label = `reviewedNonSpdxNotices[${index}]`;
    assertExactKeys(
      notice,
      [
        "modulePath",
        "version",
        "relativePath",
        "sourceKind",
        "category",
        "bytes",
        "sha256",
        "syftLicenseRef",
        "classification",
      ],
      label,
    );
    const expected = EXPECTED_NON_SPDX_NOTICES[index];
    for (const key of [
      "modulePath",
      "version",
      "relativePath",
      "bytes",
      "sha256",
      "syftLicenseRef",
    ]) {
      assertLiteral(notice[key], expected[key], `${label}.${key}`);
    }
    assertLiteral(notice.sourceKind, "GO_MODULE_CACHE", `${label}.sourceKind`);
    assertLiteral(notice.category, "NOTICE", `${label}.category`);
    assertLiteral(
      notice.classification,
      "ATTRIBUTION_NOTICE_NOT_LICENSE_EXPRESSION",
      `${label}.classification`,
    );
    assertLiteral(notice.syftLicenseRef, `sha256:${notice.sha256}`, `${label}.syftLicenseRef`);
    const tracked = filesByKey.get(fileKey(notice));
    if (
      !tracked ||
      tracked.bytes !== notice.bytes ||
      tracked.sha256 !== notice.sha256 ||
      tracked.category !== "NOTICE"
    ) {
      fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} is not bound to its exact tracked file`);
    }
  }
}

function validateFalsePositiveExclusions(contract, filesByKey) {
  if (contract.scannerFalsePositiveExclusions.length !== 2) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_INVALID",
      "exactly two scanner false-positive exclusions are required",
    );
  }
  for (const [index, exclusion] of contract.scannerFalsePositiveExclusions.entries()) {
    const label = `scannerFalsePositiveExclusions[${index}]`;
    assertExactKeys(
      exclusion,
      [
        "modulePath",
        "version",
        "relativePath",
        "bytes",
        "sha256",
        "syftLicenseRef",
        "classification",
        "reason",
      ],
      label,
    );
    const expected = EXPECTED_FALSE_POSITIVE_EXCLUSIONS[index];
    for (const key of [
      "modulePath",
      "version",
      "relativePath",
      "bytes",
      "sha256",
      "syftLicenseRef",
    ]) {
      assertLiteral(exclusion[key], expected[key], `${label}.${key}`);
    }
    assertLiteral(
      exclusion.classification,
      "SCANNER_FILENAME_FALSE_POSITIVE_SOURCE_CODE",
      `${label}.classification`,
    );
    assertLiteral(
      exclusion.reason,
      "POSTGRES_NOTICE_HANDLER_SOURCE_IS_NOT_A_LICENSING_NOTICE",
      `${label}.reason`,
    );
    assertLiteral(
      exclusion.syftLicenseRef,
      `sha256:${exclusion.sha256}`,
      `${label}.syftLicenseRef`,
    );
    if (filesByKey.has(fileKey(exclusion))) {
      fail("AEN_D1A_LICENSE_CONTRACT_INVALID", `${label} must not enter the license-text cache`);
    }
  }
}

function validateSummary(contract) {
  assertExactKeys(
    contract.summary,
    [
      "identityCount",
      "dependencyCount",
      "fileCount",
      "dependencyFileCount",
      "stdlibFileCount",
      "licenseFileCount",
      "noticeFileCount",
      "patentsFileCount",
      "totalBytes",
      "uniqueContentSha256Count",
      "identitySetSha256",
      "fileSetSha256",
      "semanticSha256",
    ],
    "summary",
  );
  const counts = contract.files.reduce(
    (out, file) => {
      out[file.category] += 1;
      out[file.sourceKind] += 1;
      out.totalBytes += file.bytes;
      return out;
    },
    {
      LICENSE: 0,
      NOTICE: 0,
      PATENTS: 0,
      GO_MODULE_CACHE: 0,
      GO_TOOLCHAIN: 0,
      totalBytes: 0,
    },
  );
  const computed = {
    identityCount: identityProjection(contract).length,
    dependencyCount: contract.binaryGraph.dependencies.length,
    fileCount: contract.files.length,
    dependencyFileCount: counts.GO_MODULE_CACHE,
    stdlibFileCount: counts.GO_TOOLCHAIN,
    licenseFileCount: counts.LICENSE,
    noticeFileCount: counts.NOTICE,
    patentsFileCount: counts.PATENTS,
    totalBytes: counts.totalBytes,
    uniqueContentSha256Count: new Set(contract.files.map((file) => file.sha256)).size,
    identitySetSha256: sha256(Buffer.from(JSON.stringify(identityProjection(contract)), "utf8")),
    fileSetSha256: sha256(Buffer.from(JSON.stringify(fileProjection(contract)), "utf8")),
    semanticSha256: semanticDigest(contract),
  };
  assertExactJson(contract.summary, computed, "summary");
  assertExactJson(
    Object.fromEntries(
      Object.keys(D1A_LICENSE_INPUT_PINS).map((key) => [key, contract.summary[key]]),
    ),
    D1A_LICENSE_INPUT_PINS,
    "audited D1A license pins",
  );
}

export function verifyLicenseInputContract(value) {
  assertPlainJson(value);
  assertExactKeys(
    value,
    [
      "$schema",
      "schemaVersion",
      "kind",
      "status",
      "scope",
      "binaryGraph",
      "files",
      "reviewedNonSpdxNotices",
      "scannerFalsePositiveExclusions",
      "firstPartyNoAssertion",
      "activationAuthority",
      "summary",
    ],
    "license contract",
  );
  assertLiteral(value.$schema, CONTRACT_SCHEMA, "$schema");
  assertLiteral(value.schemaVersion, 1, "schemaVersion");
  assertLiteral(value.kind, CONTRACT_KIND, "kind");
  assertLiteral(value.status, CONTRACT_STATUS, "status");
  assertLiteral(value.activationAuthority, "NONE", "activationAuthority");

  assertExactKeys(
    value.scope,
    [
      "evidenceClassification",
      "ownerLocalOnly",
      "legalAdvice",
      "legalConclusion",
      "distributionAuthorized",
      "publicReleaseAllowed",
      "thirdPartyNoAssertionAllowed",
      "unknownThirdPartyLicenseAllowed",
    ],
    "scope",
  );
  assertLiteral(
    value.scope.evidenceClassification,
    "ENGINEERING_LICENSE_TEXT_AND_SCANNER_OBSERVATION_INVENTORY",
    "scope.evidenceClassification",
  );
  for (const key of [
    "legalAdvice",
    "legalConclusion",
    "distributionAuthorized",
    "publicReleaseAllowed",
    "thirdPartyNoAssertionAllowed",
    "unknownThirdPartyLicenseAllowed",
  ]) {
    assertLiteral(value.scope[key], false, `scope.${key}`);
  }
  assertLiteral(value.scope.ownerLocalOnly, true, "scope.ownerLocalOnly");

  assertExactKeys(
    value.binaryGraph,
    ["identityCount", "goVersion", "mainModule", "stdlib", "dependencies", "rootBinaryArtifact"],
    "binaryGraph",
  );
  assertLiteral(value.binaryGraph.identityCount, 56, "binaryGraph.identityCount");
  assertLiteral(value.binaryGraph.goVersion, "go1.25.12", "binaryGraph.goVersion");
  assertExactKeys(
    value.binaryGraph.mainModule,
    ["modulePath", "version", "expectedObservedSpdxExpressions", "licenseDisposition"],
    "binaryGraph.mainModule",
  );
  assertLiteral(
    value.binaryGraph.mainModule.modulePath,
    "github.com/de0la0cruz/agng-corpus-architect/aen/node",
    "binaryGraph.mainModule.modulePath",
  );
  assertLiteral(value.binaryGraph.mainModule.version, "UNKNOWN", "binaryGraph.mainModule.version");
  assertExpressions(
    value.binaryGraph.mainModule.expectedObservedSpdxExpressions,
    "binaryGraph.mainModule.expectedObservedSpdxExpressions",
    { allowEmpty: true },
  );
  assertLiteral(
    value.binaryGraph.mainModule.licenseDisposition,
    "EXACT_OWNER_LOCAL_FIRST_PARTY_NO_ASSERTION_EXCEPTION",
    "binaryGraph.mainModule.licenseDisposition",
  );
  assertExactKeys(
    value.binaryGraph.stdlib,
    [
      "modulePath",
      "version",
      "expectedDeclaredSpdxExpressions",
      "expectedConcludedSpdxExpressions",
      "licenseDisposition",
    ],
    "binaryGraph.stdlib",
  );
  assertLiteral(value.binaryGraph.stdlib.modulePath, "stdlib", "binaryGraph.stdlib.modulePath");
  assertLiteral(value.binaryGraph.stdlib.version, "go1.25.12", "binaryGraph.stdlib.version");
  assertExactJson(
    value.binaryGraph.stdlib.expectedDeclaredSpdxExpressions,
    ["BSD-3-Clause"],
    "binaryGraph.stdlib.expectedDeclaredSpdxExpressions",
  );
  assertExactJson(
    value.binaryGraph.stdlib.expectedConcludedSpdxExpressions,
    ["NOASSERTION"],
    "binaryGraph.stdlib.expectedConcludedSpdxExpressions",
  );
  assertLiteral(
    value.binaryGraph.stdlib.licenseDisposition,
    "BOUND_BY_EXACT_GO_TOOLCHAIN_TEXTS",
    "binaryGraph.stdlib.licenseDisposition",
  );
  assertExactKeys(
    value.binaryGraph.rootBinaryArtifact,
    ["name", "versionBinding", "expectedConcludedSpdxExpressions", "licenseDisposition"],
    "binaryGraph.rootBinaryArtifact",
  );
  assertLiteral(value.binaryGraph.rootBinaryArtifact.name, "aend", "rootBinaryArtifact.name");
  assertLiteral(
    value.binaryGraph.rootBinaryArtifact.versionBinding,
    "SHA256_OF_EXACT_BINARY",
    "rootBinaryArtifact.versionBinding",
  );
  assertExactJson(
    value.binaryGraph.rootBinaryArtifact.expectedConcludedSpdxExpressions,
    ["NOASSERTION"],
    "rootBinaryArtifact.expectedConcludedSpdxExpressions",
  );
  assertLiteral(
    value.binaryGraph.rootBinaryArtifact.licenseDisposition,
    "SAME_FIRST_PARTY_OWNER_LOCAL_EXCEPTION",
    "rootBinaryArtifact.licenseDisposition",
  );

  if (
    !Array.isArray(value.binaryGraph.dependencies) ||
    value.binaryGraph.dependencies.length !== 54
  ) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", "binaryGraph.dependencies must contain 54 identities");
  }
  value.binaryGraph.dependencies.forEach(validateDependency);
  assertSortedUnique(value.binaryGraph.dependencies.map(dependencyKey), "dependency identities");

  if (!Array.isArray(value.files) || value.files.length !== 84) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", "files must contain 84 exact inputs");
  }
  const dependencyKeys = new Set(value.binaryGraph.dependencies.map(dependencyKey));
  value.files.forEach((file, index) => validateFile(file, index, dependencyKeys));
  assertSortedUnique(value.files.map(fileKey), "license file identities");
  const filesByKey = new Map(value.files.map((file) => [fileKey(file), file]));
  for (const dependency of value.binaryGraph.dependencies) {
    const hasLicense = value.files.some(
      (file) =>
        dependencyKey(file) === dependencyKey(dependency) &&
        file.sourceKind === "GO_MODULE_CACHE" &&
        file.category === "LICENSE",
    );
    if (!hasLicense) {
      fail(
        "AEN_D1A_LICENSE_CONTRACT_INVALID",
        `${dependencyKey(dependency)} lacks a recognized exact license file`,
      );
    }
  }

  if (!Array.isArray(value.reviewedNonSpdxNotices)) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", "reviewedNonSpdxNotices must be an array");
  }
  validateReviewedNotices(value, filesByKey);
  if (!Array.isArray(value.scannerFalsePositiveExclusions)) {
    fail("AEN_D1A_LICENSE_CONTRACT_INVALID", "scannerFalsePositiveExclusions must be an array");
  }
  validateFalsePositiveExclusions(value, filesByKey);

  assertExactKeys(
    value.firstPartyNoAssertion,
    [
      "modulePath",
      "version",
      "reason",
      "scope",
      "covers",
      "distributionAuthorized",
      "publicReleaseAllowed",
    ],
    "firstPartyNoAssertion",
  );
  assertLiteral(
    value.firstPartyNoAssertion.modulePath,
    value.binaryGraph.mainModule.modulePath,
    "firstPartyNoAssertion.modulePath",
  );
  assertLiteral(value.firstPartyNoAssertion.version, "UNKNOWN", "firstPartyNoAssertion.version");
  assertLiteral(
    value.firstPartyNoAssertion.reason,
    "REPOSITORY_HAS_NO_LICENSE",
    "firstPartyNoAssertion.reason",
  );
  assertLiteral(
    value.firstPartyNoAssertion.scope,
    "OWNER_LOCAL_D1A_ONLY",
    "firstPartyNoAssertion.scope",
  );
  assertExactJson(
    value.firstPartyNoAssertion.covers,
    ["MAIN_GO_MODULE", "ROOT_BINARY_ARTIFACT"],
    "firstPartyNoAssertion.covers",
  );
  assertLiteral(
    value.firstPartyNoAssertion.distributionAuthorized,
    false,
    "firstPartyNoAssertion.distributionAuthorized",
  );
  assertLiteral(
    value.firstPartyNoAssertion.publicReleaseAllowed,
    false,
    "firstPartyNoAssertion.publicReleaseAllowed",
  );
  validateSummary(value);

  const verified = deepFreeze(cloneJson(value));
  VERIFIED_CONTRACTS.set(verified, Object.freeze({ production: true, files: verified.files }));
  return verified;
}

export function loadLicenseInputContract(contractPath) {
  const { value, body } = parseJsonFile(contractPath, "AEN_D1A_LICENSE_CONTRACT_INVALID");
  if (
    body.byteLength !== D1A_LICENSE_INPUT_CONTRACT_BODY.bytes ||
    sha256(body) !== D1A_LICENSE_INPUT_CONTRACT_BODY.sha256
  ) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_INVALID",
      "the D1A license input contract body differs from its exact reviewed identity",
    );
  }
  return verifyLicenseInputContract(value);
}

function assertProjectionRecord(value, expectedKeys, label) {
  try {
    assertExactKeys(value, expectedKeys, label);
  } catch {
    fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} keys are not exact`);
  }
}

function assertProjectionArray(value, label, expectedLength) {
  if (!Array.isArray(value) || value.length !== expectedLength) {
    fail(
      "AEN_D1A_LICENSE_CLOSURE_INVALID",
      `${label} must contain exactly ${expectedLength} entries`,
    );
  }
}

function assertProjectionLiteral(actual, expected, label) {
  if (actual !== expected) {
    fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} is not exact`);
  }
}

function expectedSyftLiteralConcludedField(dependency, noticeByIdentity) {
  const expressions = [...dependency.expectedObservedSpdxExpressions];
  const notice = noticeByIdentity.get(dependencyKey(dependency));
  if (notice) expressions.push(`LicenseRef-${notice.sha256}`);
  return expressions.join(" AND ");
}

function validateCanonicalSyftProjection(contract, projection, expectedBinarySha256) {
  assertPlainJson(projection, "canonical Syft projection");
  assertProjectionRecord(
    projection,
    [
      "scanner",
      "format",
      "packageCount",
      "moduleCount",
      "packages",
      "modules",
      "extractedLicenses",
    ],
    "canonical Syft projection",
  );
  assertProjectionLiteral(projection.scanner, "syft", "canonical Syft scanner");
  assertProjectionLiteral(projection.format, "spdx-json@2.3", "canonical Syft format");
  assertProjectionLiteral(projection.packageCount, 57, "canonical Syft packageCount");
  assertProjectionLiteral(projection.moduleCount, 55, "canonical Syft moduleCount");
  assertProjectionArray(projection.packages, "canonical Syft packages", 57);
  assertProjectionArray(projection.modules, "canonical Syft modules", 55);
  assertProjectionArray(projection.extractedLicenses, "canonical Syft extracted licenses", 3);

  const noticeByIdentity = new Map(
    contract.reviewedNonSpdxNotices.map((notice) => [dependencyKey(notice), notice]),
  );
  const expectedPackages = new Map();
  for (const dependency of contract.binaryGraph.dependencies) {
    expectedPackages.set(dependencyKey(dependency), {
      name: dependency.modulePath,
      version: dependency.version,
      // This is a literal scanner-field check only. The token sequence is never
      // projected as a legal conjunction or a licensing conclusion.
      licenseConcluded: expectedSyftLiteralConcludedField(dependency, noticeByIdentity),
      licenseDeclared: "NOASSERTION",
      licenseInfoFromFiles: [],
      module: true,
    });
  }
  expectedPackages.set(dependencyKey(contract.binaryGraph.mainModule), {
    name: contract.binaryGraph.mainModule.modulePath,
    version: contract.binaryGraph.mainModule.version,
    licenseConcluded: "NOASSERTION",
    licenseDeclared: "NOASSERTION",
    licenseInfoFromFiles: [],
    module: false,
  });
  expectedPackages.set(dependencyKey(contract.binaryGraph.stdlib), {
    name: contract.binaryGraph.stdlib.modulePath,
    version: contract.binaryGraph.stdlib.version,
    licenseConcluded: "NOASSERTION",
    licenseDeclared: "BSD-3-Clause",
    licenseInfoFromFiles: [],
    module: true,
  });
  const expectedRootKey = `aend\0sha256:${expectedBinarySha256}`;
  expectedPackages.set(expectedRootKey, {
    name: "aend",
    version: `sha256:${expectedBinarySha256}`,
    licenseConcluded: "NOASSERTION",
    licenseDeclared: "NOASSERTION",
    licenseInfoFromFiles: [],
    module: false,
  });

  const packagesByIdentity = new Map();
  const packageIds = new Set();
  let previousPackageId = null;
  for (const [index, pkg] of projection.packages.entries()) {
    const label = `canonical Syft packages[${index}]`;
    assertProjectionRecord(
      pkg,
      ["spdxId", "name", "version", "licenseConcluded", "licenseDeclared", "licenseInfoFromFiles"],
      label,
    );
    if (
      typeof pkg.spdxId !== "string" ||
      !/^SPDXRef-[A-Za-z0-9.-]+$/u.test(pkg.spdxId) ||
      packageIds.has(pkg.spdxId) ||
      (previousPackageId !== null && compareBytes(previousPackageId, pkg.spdxId) >= 0)
    ) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label}.spdxId is not sorted and unique`);
    }
    previousPackageId = pkg.spdxId;
    packageIds.add(pkg.spdxId);
    const identity = `${pkg.name}\0${pkg.version}`;
    if (packagesByIdentity.has(identity)) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} duplicates an identity`);
    }
    const expected = expectedPackages.get(identity);
    if (!expected) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} is not in the audited binary graph`);
    }
    for (const key of ["name", "version", "licenseConcluded", "licenseDeclared"]) {
      assertProjectionLiteral(pkg[key], expected[key], `${label}.${key}`);
    }
    if (JSON.stringify(pkg.licenseInfoFromFiles) !== "[]") {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label}.licenseInfoFromFiles must be empty`);
    }
    packagesByIdentity.set(identity, pkg);
  }
  if (packagesByIdentity.size !== expectedPackages.size) {
    fail("AEN_D1A_LICENSE_CLOSURE_INVALID", "canonical Syft packages omit an audited identity");
  }

  const expectedModules = new Map(
    [...expectedPackages]
      .filter(([, expected]) => expected.module)
      .map(([identity, expected]) => [identity, expected]),
  );
  const modulesByIdentity = new Map();
  let previousModuleIdentity = null;
  for (const [index, module] of projection.modules.entries()) {
    const label = `canonical Syft modules[${index}]`;
    assertProjectionRecord(
      module,
      ["name", "version", "spdxId", "licenseConcluded", "licenseDeclared", "licenseInfoFromFiles"],
      label,
    );
    const identity = `${module.name}\0${module.version}`;
    if (
      modulesByIdentity.has(identity) ||
      (previousModuleIdentity !== null && compareBytes(previousModuleIdentity, identity) >= 0)
    ) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} is not sorted and unique`);
    }
    previousModuleIdentity = identity;
    const expected = expectedModules.get(identity);
    const pkg = packagesByIdentity.get(identity);
    if (!expected || !pkg) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} is not an expected purl module`);
    }
    for (const key of [
      "name",
      "version",
      "licenseConcluded",
      "licenseDeclared",
      "licenseInfoFromFiles",
      "spdxId",
    ]) {
      const wanted = key === "spdxId" ? pkg.spdxId : pkg[key];
      if (JSON.stringify(module[key]) !== JSON.stringify(wanted)) {
        fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label}.${key} differs from its package`);
      }
    }
    modulesByIdentity.set(identity, module);
  }
  if (modulesByIdentity.size !== expectedModules.size) {
    fail("AEN_D1A_LICENSE_CLOSURE_INVALID", "canonical Syft modules omit an audited identity");
  }

  const expectedExtracted = [...contract.reviewedNonSpdxNotices]
    .map((notice) => ({
      licenseId: `LicenseRef-${notice.sha256}`,
      textBytes: notice.bytes,
      textSha256: notice.sha256,
      seeAlsos: [
        `file://$GOPATH/pkg/mod/${notice.modulePath}@${notice.version}/${notice.relativePath}`,
      ],
    }))
    .sort((left, right) => compareBytes(left.licenseId, right.licenseId));
  for (const [index, extracted] of projection.extractedLicenses.entries()) {
    const label = `canonical Syft extractedLicenses[${index}]`;
    assertProjectionRecord(extracted, ["licenseId", "textBytes", "textSha256", "seeAlsos"], label);
    if (JSON.stringify(extracted) !== JSON.stringify(expectedExtracted[index])) {
      fail("AEN_D1A_LICENSE_CLOSURE_INVALID", `${label} is not an exact reviewed notice`);
    }
  }
}

function closureEvidence({ expectedBinarySha256, goModulesSha256 }) {
  return deepFreeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.license-closure.v1",
    status: "COMPLETE_ENGINEERING_INVENTORY_NO_UNKNOWN_THIRD_PARTY_OBSERVATIONS",
    evidenceClassification: "ENGINEERING_LICENSE_TEXT_AND_SCANNER_OBSERVATION_INVENTORY",
    legalAdvice: false,
    legalConclusion: false,
    legalConjunctionInferred: false,
    distributionAuthorized: false,
    publicReleaseAllowed: false,
    observedThirdPartySpdxExpressions: [
      "Apache-2.0",
      "BSD-2-Clause",
      "BSD-2-Clause-Views",
      "BSD-3-Clause",
      "ISC",
      "MIT",
      "MPL-2.0",
    ],
    reviewedNonSpdxNoticeCount: 3,
    firstPartyNoAssertionCount: 1,
    moduleCount: 56,
    unresolvedCount: 0,
    unknownThirdPartyObservationCount: 0,
    binarySha256: expectedBinarySha256,
    goModulesSha256,
    activationAuthority: "NONE",
  });
}

export function deriveLicenseClosureEvidence({
  verifiedContract,
  syftProjection,
  expectedBinarySha256,
  goModulesSha256,
}) {
  const record = VERIFIED_CONTRACTS.get(verifiedContract);
  if (!record?.production) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_UNVERIFIED",
      "license closure requires a production contract returned by verifyLicenseInputContract",
    );
  }
  assertString(expectedBinarySha256, SHA256_PATTERN, "expected binary SHA-256");
  assertString(goModulesSha256, SHA256_PATTERN, "Go modules SHA-256");
  validateCanonicalSyftProjection(verifiedContract, syftProjection, expectedBinarySha256);
  return closureEvidence({ expectedBinarySha256, goModulesSha256 });
}

export function verifyLicenseClosureEvidence(
  value,
  { verifiedContract, syftProjection, expectedBinarySha256, goModulesSha256 },
) {
  assertPlainJson(value, "license closure evidence");
  const expected = deriveLicenseClosureEvidence({
    verifiedContract,
    syftProjection,
    expectedBinarySha256,
    goModulesSha256,
  });
  if (JSON.stringify(value) !== JSON.stringify(expected)) {
    fail("AEN_D1A_LICENSE_CLOSURE_INVALID", "license closure evidence is not exact");
  }
  return expected;
}

function assertAbsolutePath(value, label) {
  if (typeof value !== "string" || value.includes("\0") || !path.isAbsolute(value)) {
    fail("AEN_D1A_LICENSE_PATH_INVALID", `${label} must be an absolute path`);
  }
}

function assertOwnerDirectory(directory, expectedMode = null) {
  assertAbsolutePath(directory, "license directory");
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_LICENSE_DIRECTORY_INVALID",
      `${directory} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    (expectedMode !== null && modeOf(stat) !== expectedMode)
  ) {
    fail(
      "AEN_D1A_LICENSE_DIRECTORY_INVALID",
      expectedMode === null
        ? `${directory} must be an owner-owned non-symlink directory`
        : `${directory} must be an owner-owned non-symlink ${expectedMode.toString(8)} directory`,
    );
  }
  if (expectedMode === null && (modeOf(stat) & 0o022) !== 0) {
    fail("AEN_D1A_LICENSE_DIRECTORY_INVALID", `${directory} must not be group/other writable`);
  }
  return stat;
}

function ensureContained(root, candidate, label) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    fail("AEN_D1A_LICENSE_PATH_INVALID", `${label} must be beneath ${resolvedRoot}`);
  }
  return resolved;
}

function assertSourceDirectoryChain(root, filePath) {
  assertOwnerDirectory(root);
  const resolvedFile = ensureContained(root, filePath, "license source file");
  const relativeDirectory = path.relative(root, path.dirname(resolvedFile));
  let current = root;
  if (relativeDirectory !== "") {
    for (const part of relativeDirectory.split(path.sep)) {
      current = path.join(current, part);
      assertOwnerDirectory(current);
    }
  }
}

function assertDestinationDirectoryChain(capsuleRoot, directory) {
  assertOwnerDirectory(capsuleRoot, OWNER_DIRECTORY_MODE);
  const resolvedRoot = path.resolve(capsuleRoot);
  const resolved = path.resolve(directory);
  if (resolved === resolvedRoot) return;
  ensureContained(capsuleRoot, resolved, "license destination directory");
  const relative = path.relative(capsuleRoot, resolved);
  let current = capsuleRoot;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    assertOwnerDirectory(current, OWNER_DIRECTORY_MODE);
  }
}

function mkdirOwnerExclusive(directory, parentRoot) {
  assertDestinationDirectoryChain(parentRoot, path.dirname(directory));
  try {
    mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
    chmodSync(directory, OWNER_DIRECTORY_MODE);
  } catch (error) {
    fail(
      "AEN_D1A_LICENSE_CAPSULE_EXISTS",
      `${directory} could not be exclusively created (${error.code ?? "unknown error"})`,
    );
  }
  assertOwnerDirectory(directory, OWNER_DIRECTORY_MODE);
}

function createDestinationDirectoryChain(capsuleRoot, relativeDirectory) {
  validateRelativePath(relativeDirectory, "", "license capsule directory");
  let current = capsuleRoot;
  for (const part of relativeDirectory.split("/")) {
    current = ensureContained(capsuleRoot, path.join(current, part), "license capsule directory");
    try {
      assertOwnerDirectory(current, OWNER_DIRECTORY_MODE);
    } catch (error) {
      if (error?.code !== "AEN_D1A_LICENSE_DIRECTORY_INVALID") throw error;
      mkdirOwnerExclusive(current, capsuleRoot);
    }
  }
  return current;
}

function statProjection(stat) {
  return {
    dev: stat.dev.toString(),
    ino: stat.ino.toString(),
    mode: stat.mode.toString(),
    nlink: stat.nlink.toString(),
    size: stat.size.toString(),
    mtimeNs: stat.mtimeNs.toString(),
    ctimeNs: stat.ctimeNs.toString(),
  };
}

function exactSourceSnapshot(sourceRoot, sourcePath, expected) {
  assertSourceDirectoryChain(sourceRoot, sourcePath);
  const { body, stat } = readStableRegularFile(sourcePath, "AEN_D1A_LICENSE_SOURCE_INVALID");
  if (
    stat.uid !== currentUid() ||
    (modeOf(stat) & 0o022) !== 0 ||
    body.byteLength !== expected.bytes ||
    sha256(body) !== expected.sha256
  ) {
    fail(
      "AEN_D1A_LICENSE_SOURCE_INVALID",
      `${sourcePath} differs from its owner, mode, bytes, or SHA-256 identity`,
    );
  }
  return { body, stat, mode: modeOf(stat) };
}

function writeExclusive(filePath, body) {
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      PRIVATE_FILE_MODE,
    );
    fchmodSync(descriptor, PRIVATE_FILE_MODE);
    let offset = 0;
    while (offset < body.byteLength) {
      offset += writeSync(descriptor, body, offset, body.byteLength - offset);
    }
    fsyncSync(descriptor);
    const stat = fstatSync(descriptor, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.uid !== currentUid() ||
      stat.size !== BigInt(body.byteLength) ||
      modeOf(stat) !== PRIVATE_FILE_MODE
    ) {
      fail("AEN_D1A_LICENSE_COPY_INVALID", `${filePath} was not written with its exact identity`);
    }
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_LICENSE_CAPSULE_EXISTS", `${filePath} already exists`);
    }
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function destinationRelativePath(file) {
  if (file.sourceKind === "GO_TOOLCHAIN") {
    return `${STDLIB_DIRECTORY}/${file.relativePath}`;
  }
  return `${GO_MODULE_CACHE_DIRECTORY}/${file.modulePath}@${file.version}/${file.relativePath}`;
}

function sourceIdentity(file, sources) {
  if (file.sourceKind === "GO_TOOLCHAIN") {
    const sourcePath =
      file.relativePath === "LICENSE" ? sources.stdlibLicensePath : sources.stdlibPatentsPath;
    return { root: path.dirname(sourcePath), path: sourcePath };
  }
  return {
    root: sources.moduleCacheRoot,
    path: path.join(
      sources.moduleCacheRoot,
      `${file.modulePath}@${file.version}`,
      file.relativePath,
    ),
  };
}

function verifyTrackedFile(capsuleRoot, identity) {
  const expectedPath = ensureContained(
    capsuleRoot,
    path.join(capsuleRoot, identity.relativePath),
    "tracked license file",
  );
  if (identity.absolutePath !== expectedPath) {
    fail("AEN_D1A_LICENSE_COPY_INVALID", "tracked license file path is not canonical");
  }
  assertDestinationDirectoryChain(capsuleRoot, path.dirname(expectedPath));
  const { body, stat } = readStableRegularFile(expectedPath, "AEN_D1A_LICENSE_COPY_INVALID");
  if (
    stat.uid !== currentUid() ||
    modeOf(stat) !== PRIVATE_FILE_MODE ||
    body.byteLength !== identity.bytes ||
    sha256(body) !== identity.sha256
  ) {
    fail("AEN_D1A_LICENSE_COPY_INVALID", `${expectedPath} differs from its exact identity`);
  }
  return body;
}

function createReceipt(capsuleRoot, files, entries, production) {
  const sanitizedEntries = entries
    .map(({ relativePath, modulePath, version, sourceKind, category, bytes, sha256: digest }) => ({
      relativePath,
      modulePath,
      version,
      sourceKind,
      category,
      bytes,
      sha256: digest,
    }))
    .sort((left, right) => compareBytes(left.relativePath, right.relativePath));
  const evidence = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.sparse-license-cache.v1",
    status: production
      ? "MATERIALIZED_EXACT_OWNER_LOCAL_INPUTS"
      : "TEST_ONLY_MATERIALIZED_NO_EVIDENCE_AUTHORITY",
    evidenceAuthority: production ? "AUDITED_D1A_LICENSE_INPUT_CONTRACT" : "NONE_TEST_ONLY",
    contract: production
      ? {
          bodyBytes: D1A_LICENSE_INPUT_CONTRACT_BODY.bytes,
          bodySha256: D1A_LICENSE_INPUT_CONTRACT_BODY.sha256,
          semanticSha256: D1A_LICENSE_INPUT_PINS.semanticSha256,
          identitySetSha256: D1A_LICENSE_INPUT_PINS.identitySetSha256,
          fileSetSha256: D1A_LICENSE_INPUT_PINS.fileSetSha256,
        }
      : {
          bodyBytes: 0,
          bodySha256: "NONE_TEST_ONLY",
          semanticSha256: "NONE_TEST_ONLY",
          identitySetSha256: "NONE_TEST_ONLY",
          fileSetSha256: "NONE_TEST_ONLY",
        },
    entries: sanitizedEntries,
    summary: {
      fileCount: files.length,
      totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
      fileSetSha256: sha256(Buffer.from(JSON.stringify(fileProjection({ files })), "utf8")),
      capsuleFileSetSha256: sha256(
        Buffer.from(
          JSON.stringify(
            sanitizedEntries.map(({ relativePath, bytes, sha256: digest }) => ({
              relativePath,
              bytes,
              sha256: digest,
            })),
          ),
          "utf8",
        ),
      ),
    },
    activationAuthority: "NONE",
    networkAuthority: "NONE",
    distributionAuthorized: false,
    publicReleaseAllowed: false,
    legalConclusion: false,
  };
  return deepFreeze({
    runtime: {
      root: path.join(capsuleRoot, LICENSE_INPUTS_DIRECTORY),
      moduleCacheRoot: path.join(capsuleRoot, GO_MODULE_CACHE_DIRECTORY),
      stdlibEvidenceRoot: path.join(capsuleRoot, STDLIB_DIRECTORY),
      entries,
    },
    evidence,
  });
}

function materialize({
  capsuleRoot,
  moduleCacheRoot,
  stdlibLicensePath,
  stdlibPatentsPath,
  verifiedContract,
  production,
}) {
  const record = VERIFIED_CONTRACTS.get(verifiedContract);
  if (!record || record.production !== production) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_UNVERIFIED",
      production
        ? "materialization requires a production contract returned by verifyLicenseInputContract"
        : "test materialization requires an explicit test-only verified contract",
    );
  }
  assertOwnerDirectory(capsuleRoot, OWNER_DIRECTORY_MODE);
  assertAbsolutePath(moduleCacheRoot, "Go module cache root");
  assertAbsolutePath(stdlibLicensePath, "Go stdlib LICENSE path");
  assertAbsolutePath(stdlibPatentsPath, "Go stdlib PATENTS path");
  assertOwnerDirectory(moduleCacheRoot);
  mkdirOwnerExclusive(path.join(capsuleRoot, LICENSE_INPUTS_DIRECTORY), capsuleRoot);
  createDestinationDirectoryChain(capsuleRoot, GO_MODULE_CACHE_DIRECTORY);
  createDestinationDirectoryChain(capsuleRoot, STDLIB_DIRECTORY);

  const entries = [];
  for (const file of record.files) {
    const source = sourceIdentity(file, {
      moduleCacheRoot,
      stdlibLicensePath,
      stdlibPatentsPath,
    });
    const before = exactSourceSnapshot(source.root, source.path, file);
    const relativePath = destinationRelativePath(file);
    createDestinationDirectoryChain(capsuleRoot, path.posix.dirname(relativePath));
    const absolutePath = ensureContained(
      capsuleRoot,
      path.join(capsuleRoot, relativePath),
      "license destination file",
    );
    writeExclusive(absolutePath, before.body);
    const after = exactSourceSnapshot(source.root, source.path, file);
    if (
      JSON.stringify(statProjection(before.stat)) !== JSON.stringify(statProjection(after.stat))
    ) {
      fail("AEN_D1A_LICENSE_SOURCE_DRIFT", `${source.path} changed while it was copied`);
    }
    const identity = deepFreeze({
      absolutePath,
      relativePath,
      modulePath: file.modulePath,
      version: file.version,
      sourceKind: file.sourceKind,
      category: file.category,
      bytes: file.bytes,
      sha256: file.sha256,
      sourceMode: before.mode,
      destinationMode: PRIVATE_FILE_MODE,
    });
    verifyTrackedFile(capsuleRoot, identity);
    entries.push(identity);
  }
  return createReceipt(capsuleRoot, record.files, entries, production);
}

function inventoryLicenseTree(capsuleRoot) {
  const root = path.join(capsuleRoot, LICENSE_INPUTS_DIRECTORY);
  assertOwnerDirectory(root, OWNER_DIRECTORY_MODE);
  const files = [];
  function visit(directory, prefix) {
    assertOwnerDirectory(directory, OWNER_DIRECTORY_MODE);
    for (const name of readdirSync(directory).sort(compareBytes)) {
      const absolute = path.join(directory, name);
      const relativePath = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(absolute, { bigint: true });
      if (stat.isSymbolicLink()) {
        fail("AEN_D1A_LICENSE_COPY_INVALID", `${relativePath} must not be a symlink`);
      }
      if (stat.isDirectory()) {
        visit(absolute, relativePath);
      } else if (stat.isFile()) {
        if (stat.uid !== currentUid() || stat.nlink !== 1n || modeOf(stat) !== PRIVATE_FILE_MODE) {
          fail(
            "AEN_D1A_LICENSE_COPY_INVALID",
            `${relativePath} must be an owner-owned one-link 600 file`,
          );
        }
        const { body } = readStableRegularFile(absolute, "AEN_D1A_LICENSE_COPY_INVALID");
        files.push({
          absolutePath: absolute,
          relativePath: `${LICENSE_INPUTS_DIRECTORY}/${relativePath}`,
          bytes: body.byteLength,
          sha256: sha256(body),
        });
      } else {
        fail("AEN_D1A_LICENSE_COPY_INVALID", `${relativePath} must be a regular file`);
      }
    }
  }
  visit(root, "");
  return files.sort((left, right) => compareBytes(left.relativePath, right.relativePath));
}

function verifyMaterialized(capsuleRoot, verifiedContract, production) {
  const record = VERIFIED_CONTRACTS.get(verifiedContract);
  if (!record || record.production !== production) {
    fail(
      "AEN_D1A_LICENSE_CONTRACT_UNVERIFIED",
      "license verification requires its verified contract",
    );
  }
  assertOwnerDirectory(capsuleRoot, OWNER_DIRECTORY_MODE);
  const inventory = inventoryLicenseTree(capsuleRoot);
  const expected = record.files
    .map((file) => ({
      file,
      relativePath: destinationRelativePath(file),
    }))
    .sort((left, right) => compareBytes(left.relativePath, right.relativePath));
  if (inventory.length !== expected.length) {
    fail("AEN_D1A_LICENSE_COPY_INVALID", "license capsule contains missing or extra files");
  }
  const entries = [];
  for (let index = 0; index < expected.length; index += 1) {
    const wanted = expected[index];
    const observed = inventory[index];
    if (
      observed.relativePath !== wanted.relativePath ||
      observed.bytes !== wanted.file.bytes ||
      observed.sha256 !== wanted.file.sha256
    ) {
      fail(
        "AEN_D1A_LICENSE_COPY_INVALID",
        `${observed.relativePath} does not match the exact license contract`,
      );
    }
    entries.push(
      deepFreeze({
        absolutePath: observed.absolutePath,
        relativePath: observed.relativePath,
        modulePath: wanted.file.modulePath,
        version: wanted.file.version,
        sourceKind: wanted.file.sourceKind,
        category: wanted.file.category,
        bytes: wanted.file.bytes,
        sha256: wanted.file.sha256,
        sourceMode: null,
        destinationMode: PRIVATE_FILE_MODE,
      }),
    );
  }
  return createReceipt(capsuleRoot, record.files, entries, production);
}

export function materializeLicenseCapsule(options) {
  return materialize({ ...options, production: true });
}

export function verifyLicenseCapsule({ capsuleRoot, verifiedContract }) {
  return verifyMaterialized(capsuleRoot, verifiedContract, true);
}

export function createTestOnlyVerifiedLicenseContract(files) {
  if (!Array.isArray(files) || files.length === 0) {
    fail("AEN_D1A_LICENSE_TEST_INPUT_INVALID", "test-only files must be a nonempty array");
  }
  const cloned = cloneJson(files);
  const dependencies = new Set(
    cloned.filter((file) => file.sourceKind === "GO_MODULE_CACHE").map(dependencyKey),
  );
  cloned.forEach((file, index) => validateFile(file, index, dependencies));
  assertSortedUnique(cloned.map(fileKey), "test-only license file identities");
  const verified = deepFreeze({ testOnly: true, files: cloned });
  VERIFIED_CONTRACTS.set(verified, Object.freeze({ production: false, files: verified.files }));
  return verified;
}

export function materializeLicenseCapsuleForTestOnly(options) {
  return materialize({ ...options, production: false });
}

export function verifyLicenseCapsuleForTestOnly({ capsuleRoot, verifiedContract }) {
  return verifyMaterialized(capsuleRoot, verifiedContract, false);
}
