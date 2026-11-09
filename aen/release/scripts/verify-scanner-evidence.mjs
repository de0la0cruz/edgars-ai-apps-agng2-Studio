import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";

import { SHA256_PATTERN, assertExactKeys, fail, sha256, sourceSetDigest } from "./lib.mjs";
import { deriveLicenseClosureEvidence, verifyLicenseClosureEvidence } from "./license-capsule.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
  verifyOsvAlpineCommittedPolicyAdoption,
} from "./scanner-database-capsule.mjs";
import { canonicalReceipt, PINNED_DATABASE_ARCHIVES, SCANNER_ORDER } from "./scanner-capsule.mjs";
import { canonicalizeSyftSpdx } from "./scanner-projections.mjs";
import {
  deriveScannerSecurityEvidence,
  verifyScannerSecurityEvidence,
} from "./scanner-security-evidence.mjs";
import {
  RESOLVED_SCANNER_POLICY_CONTRACT,
  RESOLVED_SCANNER_POLICY_SHA256,
} from "./verify-scanner-policy.mjs";
import { RELEASE_BINARY_NAMES } from "./release-binaries.mjs";

const ERROR = "AEN_D1A_CLOSED_SCANNER_EVIDENCE_INVALID";
const UTF8 = new TextDecoder("utf-8", { fatal: true });
const MAX_RECEIPT_BYTES = 16 * 1024 * 1024;
const MAX_RAW_BYTES = 160 * 1024 * 1024;
const ROOT_PACKAGE = "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend";
const MAIN_MODULE = "github.com/de0la0cruz/agng-corpus-architect/aen/node";

const RECEIPT_CONTRACTS = Object.freeze({
  osvAlpinePolicyAdoption: Object.freeze({
    kind: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
    status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
    keys: [
      "activationAuthority",
      "archive",
      "candidateReview",
      "eligibleForBoundedD1aSnapshotScan",
      "globalZeroAdvisoryClaim",
      "kind",
      "networkAuthority",
      "purpose",
      "runtimeAuthority",
      "scannerPolicySha256",
      "schemaVersion",
      "scopeBoundary",
      "sourceCommit",
      "sourceSetSha256",
      "sourceTree",
      "status",
    ],
  }),
  osvAlpineReview: Object.freeze({
    kind: "agng.aen.d1a.osv-ecosystem-archive-review.v1",
    status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
    keys: [
      "acquisitionClass",
      "activationAuthority",
      "advisoryIdPathBijection",
      "advisoryIdSetSha256",
      "affectedRecordCount",
      "archive",
      "ecosystem",
      "jsonPolicy",
      "kind",
      "networkAuthority",
      "requiredAffectedEcosystem",
      "requiredAffectedRecordPresent",
      "schemaVersion",
      "status",
      "tree",
      "trustedProductionPin",
      "uniqueAdvisoryIds",
    ],
  }),
  scannerCapsule: Object.freeze({
    kind: "agng.aen.d1a.scanner-capsule.v1",
    status: "PINNED_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN",
    keys: [
      "activationAuthority",
      "adoptedDatabaseSnapshots",
      "databases",
      "expandedDatabases",
      "kind",
      "license",
      "reviewedDatabaseCandidates",
      "sealedFiles",
      "schemaVersion",
      "status",
      "subjects",
      "tools",
    ],
  }),
  databaseCapsule: Object.freeze({
    kind: "agng.aen.d1a.scanner-database-capsule.v1",
    status: "PINNED_OFFLINE_DATABASE_PREPARED",
    keys: [
      "activationAuthority",
      "archive",
      "extractionImplementation",
      "kind",
      "networkAuthority",
      "schemaVersion",
      "status",
      "tree",
    ],
  }),
  sourceBundle: Object.freeze({
    kind: "agng.aen.d1a.scanner-source-bundle.v1",
    status: "CLEAN_COMMITTED_AEN_TEXT_BUNDLED",
    keys: [
      "activationAuthority",
      "bundle",
      "excludedFiles",
      "files",
      "kind",
      "schemaVersion",
      "sourceCommit",
      "sourceSetSha256",
      "sourceTree",
      "status",
    ],
  }),
  licenseCapsule: Object.freeze({
    kind: "agng.aen.d1a.sparse-license-cache.v1",
    status: "MATERIALIZED_EXACT_OWNER_LOCAL_INPUTS",
    keys: [
      "activationAuthority",
      "contract",
      "distributionAuthorized",
      "entries",
      "evidenceAuthority",
      "kind",
      "legalConclusion",
      "networkAuthority",
      "publicReleaseAllowed",
      "schemaVersion",
      "status",
      "summary",
    ],
  }),
});

const STATUS_BY_SCANNER = Object.freeze({ syft: 0, osv: 1, govuln: 0, gitleaks: 0 });

function plainRecord(value, label) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype
  ) {
    fail(ERROR, `${label} must be a plain object`);
  }
  return value;
}

function exactKeys(value, keys, label) {
  try {
    assertExactKeys(value, keys, label);
  } catch {
    fail(ERROR, `${label} keys are not exact`);
  }
}

function literal(actual, expected, label) {
  if (actual !== expected) fail(ERROR, `${label} must equal ${JSON.stringify(expected)}`);
}

function positiveInteger(value, label) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    fail(ERROR, `${label} must be a positive safe integer`);
  }
  return value;
}

function digest(value, label) {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    fail(ERROR, `${label} must be a lowercase SHA-256`);
  }
  return value;
}

function gitObject(value, label) {
  if (typeof value !== "string" || !/^[a-f0-9]{40}$/u.test(value)) {
    fail(ERROR, `${label} must be a lowercase Git object identity`);
  }
  return value;
}

function buffer(value, label, { allowEmpty = false, maximum = MAX_RAW_BYTES } = {}) {
  if (
    !Buffer.isBuffer(value) ||
    value.byteLength > maximum ||
    (!allowEmpty && value.byteLength === 0)
  ) {
    fail(ERROR, `${label} must be a bounded${allowEmpty ? "" : " nonempty"} Buffer`);
  }
  return Buffer.from(value);
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableJson(value[key])]),
    );
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(stableJson(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  for (const entry of Object.values(value)) deepFreeze(entry);
  return Object.freeze(value);
}

function assertNoLocalPathLeak(value, label = "scanner evidence") {
  if (typeof value === "string") {
    if (value === "/usr/bin:/bin") return;
    if (
      value.includes("\0") ||
      value.startsWith("/") ||
      /^file:\/\/\/(?:Users|private|tmp|var)\//u.test(value) ||
      /^[A-Za-z]:[\\/]/u.test(value) ||
      /(?:^|[\s"'])\/(?:Users|private|tmp|var\/folders)\//u.test(value)
    ) {
      fail(ERROR, `${label} contains a local absolute path`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertNoLocalPathLeak(entry, `${label}[${index}]`));
    return;
  }
  if (value && typeof value === "object") {
    plainRecord(value, label);
    for (const [key, entry] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) {
        fail(ERROR, `${label} contains an unsafe key`);
      }
      assertNoLocalPathLeak(entry, `${label}.${key}`);
    }
  }
}

function jsonDocument(body, label) {
  let text;
  try {
    text = UTF8.decode(body);
  } catch {
    fail(ERROR, `${label} is not canonical UTF-8`);
  }
  try {
    return JSON.parse(text);
  } catch {
    fail(ERROR, `${label} is not one complete JSON document`);
  }
}

function identity(body) {
  return Object.freeze({ bytes: body.byteLength, sha256: sha256(body) });
}

function trackedFile(value, label) {
  plainRecord(value, label);
  exactKeys(value, ["bytes", "destinationMode", "relativePath", "sha256"], label);
  positiveInteger(value.bytes, `${label}.bytes`);
  if (![0o600, 0o700].includes(value.destinationMode)) {
    fail(ERROR, `${label}.destinationMode is not owner-private`);
  }
  digest(value.sha256, `${label}.sha256`);
  if (
    typeof value.relativePath !== "string" ||
    value.relativePath.length === 0 ||
    value.relativePath.startsWith("/") ||
    value.relativePath.includes("\\") ||
    value.relativePath.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    fail(ERROR, `${label}.relativePath is not canonical`);
  }
  return value;
}

function parseReceipt(bodyValue, name) {
  const body = buffer(bodyValue, `${name} receipt`, { maximum: MAX_RECEIPT_BYTES });
  const value = jsonDocument(body, `${name} receipt`);
  const expected = RECEIPT_CONTRACTS[name];
  exactKeys(value, expected.keys, `${name} receipt`);
  literal(value.schemaVersion, 1, `${name} receipt schemaVersion`);
  literal(value.kind, expected.kind, `${name} receipt kind`);
  literal(value.status, expected.status, `${name} receipt status`);
  literal(value.activationAuthority, "NONE", `${name} receipt activationAuthority`);
  const canonical = canonicalReceipt(value);
  if (!canonical.body.equals(body)) {
    fail(ERROR, `${name} receipt is not its exact canonical byte representation`);
  }
  assertNoLocalPathLeak(value, `${name} receipt`);
  return Object.freeze({ value: deepFreeze(value), ...identity(body) });
}

function invocationScannerKind(name) {
  if (SCANNER_ORDER.includes(name)) return name;
  for (const kind of ["syft", "govuln"]) {
    const binaryName = name.startsWith(`${kind}-`) ? name.slice(kind.length + 1) : null;
    if (binaryName && RELEASE_BINARY_NAMES.includes(binaryName) && binaryName !== "aend") {
      return kind;
    }
  }
  fail(ERROR, `${name} is not a canonical scanner invocation name`);
}

function parseInvocationReceipt(bodyValue, expectedName) {
  const body = buffer(bodyValue, `${expectedName} invocation receipt`, {
    maximum: MAX_RECEIPT_BYTES,
  });
  const value = jsonDocument(body, `${expectedName} invocation receipt`);
  exactKeys(
    value,
    [
      "argv",
      "capsuleReceipt",
      "cwd",
      "environment",
      "input",
      "kind",
      "name",
      "schemaVersion",
      "scratchRoot",
      "trackedFiles",
    ],
    `${expectedName} invocation receipt`,
  );
  literal(value.schemaVersion, 1, `${expectedName} invocation schemaVersion`);
  literal(value.kind, "agng.aen.d1a.scanner-invocation.v1", `${expectedName} invocation kind`);
  literal(value.name, expectedName, `${expectedName} invocation name`);
  literal(value.cwd, "${CAPSULE}", `${expectedName} invocation cwd`);
  literal(value.scratchRoot, "${SCRATCH}", `${expectedName} invocation scratchRoot`);
  const kind = invocationScannerKind(expectedName);
  const expectedTool = {
    syft: "${CAPSULE}/tools/syft",
    osv: "${CAPSULE}/tools/osv-scanner",
    govuln: "${CAPSULE}/tools/govulncheck",
    gitleaks: "${CAPSULE}/tools/gitleaks",
  }[kind];
  if (
    !Array.isArray(value.argv) ||
    value.argv.length === 0 ||
    value.argv[0] !== expectedTool ||
    value.argv.some((entry) => typeof entry !== "string" || entry.includes("\0"))
  ) {
    fail(ERROR, `${expectedName} invocation argv is not capsule-relative and exact`);
  }
  plainRecord(value.environment, `${expectedName} invocation environment`);
  if (
    !Array.isArray(value.trackedFiles) ||
    value.trackedFiles.length === 0 ||
    (expectedName === "gitleaks" ? value.input === null : value.input !== null)
  ) {
    fail(ERROR, `${expectedName} invocation tracked/input shape is invalid`);
  }
  value.trackedFiles.forEach((entry, index) =>
    trackedFile(entry, `${expectedName} invocation trackedFiles[${index}]`),
  );
  trackedFile(value.capsuleReceipt, `${expectedName} invocation capsuleReceipt`);
  if (
    value.trackedFiles.filter(
      (entry) => canonicalJson(entry) === canonicalJson(value.capsuleReceipt),
    ).length !== 1 ||
    value.capsuleReceipt.relativePath !== "evidence/scanner-capsule.v1.json"
  ) {
    fail(ERROR, `${expectedName} invocation does not track its capsule receipt exactly once`);
  }
  if (value.input !== null) trackedFile(value.input, `${expectedName} invocation input`);
  const canonical = canonicalReceipt(value);
  if (!canonical.body.equals(body)) {
    fail(ERROR, `${expectedName} invocation receipt is not canonical`);
  }
  assertNoLocalPathLeak(value, `${expectedName} invocation receipt`);
  return Object.freeze({ value: deepFreeze(value), body, ...identity(body) });
}

const POLICY_INVOCATION_BY_SCANNER = Object.freeze({
  syft: "binarySbom",
  osv: "advisoryScan",
  govuln: "compiledReachability",
  gitleaks: "secretScan",
});

function substitutePolicyValue(value, replacements, label) {
  let result = value;
  for (const [placeholder, replacement] of Object.entries(replacements)) {
    result = result.split(placeholder).join(replacement);
  }
  if (/\{[A-Z0-9_]+\}/u.test(result.split("${CAPSULE}").join("").split("${SCRATCH}").join(""))) {
    fail(ERROR, `${label} contains an unresolved scanner-policy placeholder`);
  }
  return result;
}

function exactInvocationReceipt(name, receipts) {
  const capsule = receipts.scannerCapsule.value;
  const kind = invocationScannerKind(name);
  const policyName = POLICY_INVOCATION_BY_SCANNER[kind];
  const policy = RESOLVED_SCANNER_POLICY_CONTRACT.invocations[policyName];
  if (
    !policy ||
    canonicalJson(RESOLVED_SCANNER_POLICY_CONTRACT.execution.order) !== canonicalJson(SCANNER_ORDER)
  ) {
    fail(ERROR, "resolved scanner policy does not contain the exact scanner execution order");
  }
  const sealedByPath = new Map(capsule.sealedFiles.map((entry) => [entry.relativePath, entry]));
  const sealed = (relativePath) => {
    const entry = sealedByPath.get(relativePath);
    if (!entry) fail(ERROR, `${name} invocation input ${relativePath} is not sealed`);
    return entry;
  };
  const capsuleReceipt = {
    bytes: receipts.scannerCapsule.bytes,
    destinationMode: 0o600,
    relativePath: "evidence/scanner-capsule.v1.json",
    sha256: receipts.scannerCapsule.sha256,
  };
  const toolName = capsule.tools[kind].name;
  if (policy.toolId !== toolName) {
    fail(ERROR, `${name} invocation tool differs from the resolved scanner policy`);
  }
  const binaryName = name === kind ? "aend" : name.slice(kind.length + 1);
  const argumentReplacements = {
    "{AEND_BINARY}": `subjects/${binaryName}`,
    "{AEN_GO_MOD_LOCKFILE}": "subjects/aen/node/go.mod",
    "{GO_VULN_DB_ROOT}": "${CAPSULE}/databases/govuln/db",
  };
  const environmentReplacements = {
    "{SCANNER_PRIVATE_HOME}": `\${SCRATCH}/home/${name}`,
    "{SCANNER_PRIVATE_TMP}": `\${SCRATCH}/tmp/${name}`,
    "{LICENSE_CAPSULE_GO_MODULE_CACHE}": "${CAPSULE}/license-inputs/go-mod-cache",
    "{OSV_OFFLINE_CACHE_ROOT}": "${CAPSULE}/databases/osv-root",
  };
  const argv = [
    `\${CAPSULE}/tools/${toolName}`,
    ...policy.argv.map((entry, index) =>
      substitutePolicyValue(entry, argumentReplacements, `${name} scanner-policy argv[${index}]`),
    ),
  ];
  const environment = Object.fromEntries(
    Object.entries(policy.environment).map(([key, value]) => [
      key,
      substitutePolicyValue(value, environmentReplacements, `${name} scanner-policy ${key}`),
    ]),
  );
  const common = [
    sealed(`tools/${toolName}`),
    sealed(`tools/receipts/${toolName}.INSTALL_RECEIPT.json`),
  ];
  let trackedFiles;
  let input = null;
  if (kind === "syft") {
    trackedFiles = [
      ...common,
      sealed(`subjects/${binaryName}`),
      ...capsule.sealedFiles.filter((entry) => entry.relativePath.startsWith("license-inputs/")),
      sealed("contracts/d1a-license-inputs.v1.json"),
      sealed("evidence/license-capsule.v1.json"),
      capsuleReceipt,
    ];
  } else if (kind === "osv") {
    trackedFiles = [
      ...common,
      sealed("subjects/aen/node/go.mod"),
      sealed("databases/osv-root/osv-scanner/Go/all.zip"),
      capsuleReceipt,
    ];
  } else if (kind === "govuln") {
    trackedFiles = [
      ...common,
      sealed(`subjects/${binaryName}`),
      sealed("databases/govuln/vulndb.zip"),
      sealed("evidence/scanner-database-capsule.v1.json"),
      ...capsule.sealedFiles.filter((entry) =>
        entry.relativePath.startsWith("databases/govuln/db/"),
      ),
      capsuleReceipt,
    ];
  } else {
    input = sealed("subjects/canonical-source-text-bundle.tar");
    trackedFiles = [...common, input, capsuleReceipt];
  }
  const expectedStandardInput = kind === "gitleaks" ? "CANONICAL_SOURCE_TEXT_BUNDLE" : "NONE";
  if (
    policy.inheritProcessEnvironment !== false ||
    policy.networkPolicy !== "NETWORK_DENIED_BY_EXECUTOR" ||
    policy.standardInput !== expectedStandardInput
  ) {
    fail(ERROR, `${name} scanner-policy execution boundary is not exact`);
  }
  return canonicalReceipt({
    argv,
    capsuleReceipt,
    cwd: "${CAPSULE}",
    environment,
    input,
    kind: "agng.aen.d1a.scanner-invocation.v1",
    name,
    schemaVersion: 1,
    scratchRoot: "${SCRATCH}",
    trackedFiles,
  });
}

export function verifyExactHelperInvocationReceipt({
  name,
  invocationReceipt,
  scannerCapsuleReceipt,
}) {
  const kind = invocationScannerKind(name);
  if (!["syft", "govuln"].includes(kind) || name === kind) {
    fail(ERROR, `${name} is not a helper-binary scanner invocation`);
  }
  const receipts = {
    scannerCapsule: parseReceipt(scannerCapsuleReceipt, "scannerCapsule"),
  };
  const parsed = parseInvocationReceipt(invocationReceipt, name);
  const expected = exactInvocationReceipt(name, receipts);
  if (!parsed.body.equals(expected.body)) {
    let differingField = Object.keys(expected.value).find(
      (field) => canonicalJson(parsed.value[field]) !== canonicalJson(expected.value[field]),
    );
    if (differingField === "trackedFiles") {
      const index = expected.value.trackedFiles.findIndex(
        (entry, position) =>
          canonicalJson(parsed.value.trackedFiles[position]) !== canonicalJson(entry),
      );
      differingField = `trackedFiles[${index}]`;
    }
    fail(
      ERROR,
      `${name} invocation receipt ${differingField ?? "bytes"} differs from the full canonical scanner-policy/capsule reconstruction`,
    );
  }
  return parsed;
}

function verifyExactInvocationReceipts(results, receipts) {
  for (const name of SCANNER_ORDER) {
    const expected = exactInvocationReceipt(name, receipts);
    if (!results[name].invocation.body.equals(expected.body)) {
      fail(
        ERROR,
        `${name} invocation receipt is not the full canonical scanner-policy/capsule reconstruction`,
      );
    }
  }
}

function verifyBuildMetadata(value, expectedId) {
  exactKeys(
    value,
    [
      "buildId",
      "binaryBytes",
      "binarySha256",
      "goModulesSha256",
      "goPackagesSha256",
      "goVersionMSha256",
      "sourceCommit",
      "sourceTree",
      "sourceSetSha256",
      "binaryGraph",
      "activationAuthority",
    ],
    `build ${expectedId} scanner metadata`,
  );
  literal(value.buildId, expectedId, `build ${expectedId} buildId`);
  literal(value.activationAuthority, "NONE", `build ${expectedId} activationAuthority`);
  exactKeys(
    value.binaryGraph,
    ["goVersion", "modules", "roots", "packages"],
    `build ${expectedId} binaryGraph`,
  );
  literal(value.binaryGraph.goVersion, "go1.25.12", `build ${expectedId} Go version`);
  if (
    !Array.isArray(value.binaryGraph.modules) ||
    !Array.isArray(value.binaryGraph.roots) ||
    !Array.isArray(value.binaryGraph.packages) ||
    value.binaryGraph.modules.length === 0 ||
    value.binaryGraph.roots.length !== 1 ||
    value.binaryGraph.roots[0] !== ROOT_PACKAGE ||
    !value.binaryGraph.packages.includes(ROOT_PACKAGE)
  ) {
    fail(ERROR, `build ${expectedId} binary graph is not the exact aend graph shape`);
  }
  const modules = value.binaryGraph.modules
    .map((entry, index) => {
      exactKeys(entry, ["path", "version"], `build ${expectedId} module[${index}]`);
      if (
        typeof entry.path !== "string" ||
        entry.path.length === 0 ||
        typeof entry.version !== "string" ||
        entry.version.length === 0
      ) {
        fail(ERROR, `build ${expectedId} module[${index}] is invalid`);
      }
      return { path: entry.path, version: entry.version };
    })
    .sort((left, right) =>
      `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
    );
  const moduleKeys = modules.map((entry) => `${entry.path}\0${entry.version}`);
  if (
    new Set(moduleKeys).size !== moduleKeys.length ||
    modules.filter((entry) => entry.path === MAIN_MODULE).length !== 1
  ) {
    fail(ERROR, `build ${expectedId} module graph is duplicated or lacks the main module`);
  }
  for (const [label, entries] of [
    ["roots", value.binaryGraph.roots],
    ["packages", value.binaryGraph.packages],
  ]) {
    if (
      entries.some((entry) => typeof entry !== "string" || entry.length === 0) ||
      new Set(entries).size !== entries.length
    ) {
      fail(ERROR, `build ${expectedId} ${label} inventory is invalid`);
    }
  }
  return deepFreeze({
    buildId: expectedId,
    binaryBytes: positiveInteger(value.binaryBytes, `build ${expectedId} binaryBytes`),
    binarySha256: digest(value.binarySha256, `build ${expectedId} binarySha256`),
    goModulesSha256: digest(value.goModulesSha256, `build ${expectedId} goModulesSha256`),
    goPackagesSha256: digest(value.goPackagesSha256, `build ${expectedId} goPackagesSha256`),
    goVersionMSha256: digest(value.goVersionMSha256, `build ${expectedId} goVersionMSha256`),
    sourceCommit: gitObject(value.sourceCommit, `build ${expectedId} sourceCommit`),
    sourceTree: gitObject(value.sourceTree, `build ${expectedId} sourceTree`),
    sourceSetSha256: digest(value.sourceSetSha256, `build ${expectedId} sourceSetSha256`),
    binaryGraph: {
      goVersion: value.binaryGraph.goVersion,
      modules,
      roots: [...value.binaryGraph.roots].sort(),
      packages: [...value.binaryGraph.packages].sort(),
    },
    activationAuthority: "NONE",
  });
}

function verifyTwoBuilds(value) {
  exactKeys(value, ["A", "B"], "two-build scanner metadata");
  const A = verifyBuildMetadata(value.A, "A");
  const B = verifyBuildMetadata(value.B, "B");
  const comparableA = { ...A, buildId: null };
  const comparableB = { ...B, buildId: null };
  if (canonicalJson(comparableA) !== canonicalJson(comparableB)) {
    fail(ERROR, "the two verified builds do not have exact scanner subject equality");
  }
  return deepFreeze({ A, B });
}

function parseJsonObjectStream(body, label) {
  let text;
  try {
    text = UTF8.decode(body);
  } catch {
    fail(ERROR, `${label} is not canonical UTF-8`);
  }
  const values = [];
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth < 0) fail(ERROR, `${label} has an unmatched object terminator`);
      if (depth === 0) {
        try {
          values.push(JSON.parse(text.slice(start, index + 1)));
        } catch {
          fail(ERROR, `${label} contains invalid JSON`);
        }
      }
    } else if (depth === 0 && !/\s/u.test(character)) {
      fail(ERROR, `${label} contains non-object input`);
    }
  }
  if (quoted || depth !== 0 || values.length === 0 || values.length > 100_000) {
    fail(ERROR, `${label} is empty, incomplete, or oversized`);
  }
  return values;
}

function selectedModulesFromRaw(goModulesBody) {
  const packages = parseJsonObjectStream(goModulesBody, "selected Go module graph")
    .filter((entry) => entry?.Main !== true)
    .map((entry, index) => {
      if (
        typeof entry?.Path !== "string" ||
        entry.Path.length === 0 ||
        typeof entry?.Version !== "string" ||
        !entry.Version.startsWith("v")
      ) {
        fail(ERROR, `selected Go module graph entry ${index} lacks Path or Version`);
      }
      return { name: entry.Path, version: entry.Version.slice(1) };
    })
    .sort((left, right) =>
      `${left.name}\0${left.version}`.localeCompare(`${right.name}\0${right.version}`),
    );
  if (
    packages.length === 0 ||
    new Set(packages.map((entry) => `${entry.name}\0${entry.version}`)).size !== packages.length
  ) {
    fail(ERROR, "selected Go module graph is empty or duplicated");
  }
  return packages;
}

function compiledModulesFromGoVersionM(goVersionMBody) {
  let text;
  try {
    text = UTF8.decode(goVersionMBody);
  } catch {
    fail(ERROR, "go version -m output is not canonical UTF-8");
  }
  if (text.includes("\0") || text.includes("\r") || !text.endsWith("\n")) {
    fail(ERROR, "go version -m output encoding is not canonical");
  }
  const lines = text.trimEnd().split("\n");
  const header = /(?:^|\/)aend: (go[0-9]+\.[0-9]+\.[0-9]+)$/u.exec(lines[0]);
  if (!header || header[1] !== "go1.25.12") {
    fail(ERROR, "go version -m output does not bind aend to Go 1.25.12");
  }
  const modules = [];
  let rootPathCount = 0;
  let mainModuleCount = 0;
  for (const [index, line] of lines.slice(1).entries()) {
    const fields = line.trimStart().split("\t");
    if (fields[0] === "path") {
      if (fields.length !== 2 || fields[1] !== ROOT_PACKAGE) {
        fail(ERROR, `go version -m row ${index + 1} has an unexpected root path`);
      }
      rootPathCount += 1;
    } else if (fields[0] === "mod") {
      if (fields.length < 3 || fields[1] !== MAIN_MODULE || fields[2] !== "(devel)") {
        fail(ERROR, `go version -m row ${index + 1} has an unexpected main module`);
      }
      modules.push({ path: fields[1], version: fields[2] });
      mainModuleCount += 1;
    } else if (fields[0] === "dep") {
      if (
        fields.length < 3 ||
        typeof fields[1] !== "string" ||
        fields[1].length === 0 ||
        !/^v[0-9]/u.test(fields[2])
      ) {
        fail(ERROR, `go version -m row ${index + 1} has an invalid dependency`);
      }
      modules.push({ path: fields[1], version: fields[2] });
    } else if (fields[0] === "=>") {
      fail(ERROR, "go version -m output contains a replacement dependency");
    }
  }
  modules.sort((left, right) =>
    `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
  );
  if (
    rootPathCount !== 1 ||
    mainModuleCount !== 1 ||
    new Set(modules.map((entry) => `${entry.path}\0${entry.version}`)).size !== modules.length
  ) {
    fail(ERROR, "go version -m module inventory is missing, duplicated, or ambiguous");
  }
  return { goVersion: header[1], modules };
}

function binaryGraphFromRaw(goVersionMBody, goPackagesBody) {
  const compiled = compiledModulesFromGoVersionM(goVersionMBody);
  const packages = parseJsonObjectStream(goPackagesBody, "Go package graph")
    .map((entry, index) => {
      if (typeof entry?.ImportPath !== "string" || entry.ImportPath.length === 0) {
        fail(ERROR, `Go package graph entry ${index} lacks ImportPath`);
      }
      return entry.ImportPath;
    })
    .sort();
  if (new Set(packages).size !== packages.length || !packages.includes(ROOT_PACKAGE)) {
    fail(ERROR, "compiled Go package graph is duplicated or lacks the aend root");
  }
  return {
    goVersion: compiled.goVersion,
    modules: compiled.modules,
    roots: [ROOT_PACKAGE],
    packages,
  };
}

function packagesFromGoMod(body) {
  let text;
  try {
    text = UTF8.decode(body);
  } catch {
    fail(ERROR, "go.mod is not canonical UTF-8");
  }
  if (text.includes("\0") || text.includes("\r")) fail(ERROR, "go.mod encoding is not canonical");
  const packages = [];
  let inRequire = false;
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\/\/.*$/u, "").trim();
    if (line === "require (") {
      inRequire = true;
      continue;
    }
    if (inRequire && line === ")") {
      inRequire = false;
      continue;
    }
    let fields = null;
    if (inRequire && line !== "") fields = line.split(/\s+/u);
    else if (line.startsWith("require "))
      fields = line.slice("require ".length).trim().split(/\s+/u);
    if (!fields) continue;
    if (fields.length !== 2 || !fields[1].startsWith("v")) {
      fail(ERROR, "go.mod contains an unrecognized require directive");
    }
    packages.push({ name: fields[0], version: fields[1].slice(1) });
  }
  packages.sort((left, right) =>
    `${left.name}\0${left.version}`.localeCompare(`${right.name}\0${right.version}`),
  );
  if (
    packages.length === 0 ||
    new Set(packages.map((entry) => `${entry.name}\0${entry.version}`)).size !== packages.length
  ) {
    fail(ERROR, "go.mod dependency inventory is empty or duplicated");
  }
  return packages;
}

function rawResult(value, name) {
  exactKeys(value, ["status", "stdout", "stderr", "invocationReceipt"], `${name} raw result`);
  literal(value.status, STATUS_BY_SCANNER[name], `${name} exit status`);
  const stderr = buffer(value.stderr, `${name} stderr`, {
    allowEmpty: true,
    maximum: 8 * 1024 * 1024,
  });
  if (stderr.byteLength !== 0) {
    fail(ERROR, `${name} emitted private diagnostic bytes that are not positive release evidence`);
  }
  return Object.freeze({
    status: value.status,
    stdout: buffer(value.stdout, `${name} stdout`),
    stderr,
    invocation: parseInvocationReceipt(value.invocationReceipt, name),
  });
}

function verifyReceiptBindings(receipts, subjects, licenseContractIdentity, build) {
  const capsule = receipts.scannerCapsule.value;
  exactKeys(capsule.databases, ["osvGo", "osvAlpine", "goVulndb"], "scanner capsule databases");
  exactKeys(capsule.expandedDatabases, ["goVulndb"], "scanner capsule expanded databases");
  exactKeys(
    capsule.expandedDatabases.goVulndb,
    ["receipt", "tree"],
    "scanner capsule expanded goVulndb",
  );
  exactKeys(capsule.tools, SCANNER_ORDER, "scanner capsule tools");
  const expectedToolIdentities = {
    syft: {
      name: "syft",
      version: "1.48.0",
      binary: {
        bytes: 80_879_890,
        mode: 0o555,
        sha256: "8aa2a637690b66781f5a238f98871cfb1115c62a46ea9b8d8428d7a1801dd018",
        sourceIdentity: "homebrew:syft@1.48.0:binary",
      },
      receipt: {
        bytes: 932,
        mode: 0o644,
        sha256: "f43f7402e07b4bc3e0dc73c3a1d45f5fd4a880a9ba1a0815afec0b4a2a81dbd4",
        sourceIdentity: "homebrew:syft@1.48.0:install-receipt",
      },
      bottleSha256: "f01a2d53b0a130cd8b949e196b075f416a75562dca2417a1f56b960fa23f3496",
    },
    osv: {
      name: "osv-scanner",
      version: "2.4.0",
      binary: {
        bytes: 52_915_506,
        mode: 0o555,
        sha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
        sourceIdentity: "homebrew:osv-scanner@2.4.0:binary",
      },
      receipt: {
        bytes: 930,
        mode: 0o644,
        sha256: "503e8f0d08ca5e91da9bb0ae14869ffc60f134bdddf0cfeda384d9afa67e24ac",
        sourceIdentity: "homebrew:osv-scanner@2.4.0:install-receipt",
      },
      bottleSha256: "b75b90725c65fe1349481753e799e337f261ee6258db26d8fe1ea31f17970654",
    },
    govuln: {
      name: "govulncheck",
      version: "1.6.0",
      binary: {
        bytes: 9_816_178,
        mode: 0o555,
        sha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
        sourceIdentity: "homebrew:govulncheck@1.6.0:binary",
      },
      receipt: {
        bytes: 930,
        mode: 0o644,
        sha256: "27c7210d5da0037b76aee26836f9c62acd1212c5fa98eb29c029cef283c37428",
        sourceIdentity: "homebrew:govulncheck@1.6.0:install-receipt",
      },
      bottleSha256: "3ce3ef2c7ee9471bf980f13386092cb8654dc18a92ef496a4b09f56f276f152f",
    },
    gitleaks: {
      name: "gitleaks",
      version: "8.30.1",
      binary: {
        bytes: 15_301_234,
        mode: 0o555,
        sha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
        sourceIdentity: "homebrew:gitleaks@8.30.1:binary",
      },
      receipt: {
        bytes: 936,
        mode: 0o644,
        sha256: "0d879e7d4aeb6eac5ac671ef1f16da8d220adf19e68669706868408682bb25cf",
        sourceIdentity: "homebrew:gitleaks@8.30.1:install-receipt",
      },
      bottleSha256: "ea543daa28d39acc7af3aab4491ef53d62c0402b540d087008ff4dce7e2484b3",
    },
  };
  if (canonicalJson(capsule.tools) !== canonicalJson(expectedToolIdentities)) {
    fail(ERROR, "scanner capsule tool identities differ from the exact pinned allowlist");
  }
  const expectedDatabases = {
    osvGo: {
      bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.osvGo.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
      source: PINNED_DATABASE_ARCHIVES.osvGo.url,
    },
    osvAlpine: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
      source: PINNED_DATABASE_ARCHIVES.osvAlpine.url,
    },
    goVulndb: {
      bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
      source: PINNED_DATABASE_ARCHIVES.goVulndb.url,
    },
  };
  if (canonicalJson(capsule.databases) !== canonicalJson(expectedDatabases)) {
    fail(ERROR, "scanner capsule database archives differ from the exact pinned allowlist");
  }
  exactKeys(
    capsule.reviewedDatabaseCandidates,
    ["osvAlpine"],
    "scanner capsule reviewed database candidates",
  );
  exactKeys(
    capsule.reviewedDatabaseCandidates.osvAlpine,
    ["receipt", "status", "trustedProductionPin"],
    "scanner capsule Alpine database review",
  );
  const alpineReview = capsule.reviewedDatabaseCandidates.osvAlpine;
  exactKeys(
    alpineReview.receipt,
    ["bytes", "relativePath", "sha256"],
    "scanner capsule Alpine database review receipt",
  );
  if (
    alpineReview.receipt.relativePath !== "evidence/osv-alpine-archive-review.v1.json" ||
    !Number.isSafeInteger(alpineReview.receipt.bytes) ||
    alpineReview.receipt.bytes <= 0 ||
    !SHA256_PATTERN.test(alpineReview.receipt.sha256) ||
    alpineReview.status !== "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING" ||
    alpineReview.trustedProductionPin !== false
  ) {
    fail(ERROR, "scanner capsule Alpine database review is not the exact nonauthorizing record");
  }
  if (
    alpineReview.receipt.bytes !== receipts.osvAlpineReview.bytes ||
    alpineReview.receipt.sha256 !== receipts.osvAlpineReview.sha256
  ) {
    fail(ERROR, "scanner capsule Alpine database review identity differs from its exact receipt");
  }
  const expectedAlpineReview = {
    activationAuthority: "NONE",
    acquisitionClass: "NONAUTHORIZING_CANDIDATE_REVIEW",
    advisoryIdPathBijection: true,
    advisoryIdSetSha256: "abaed49c5b1ca74d193735497742b6e7d7cd79960b72774d61a0bb6844727f97",
    affectedRecordCount: 43_297,
    archive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    jsonPolicy: "FATAL_UTF8_DUPLICATE_KEY_REJECTING_V1",
    kind: "agng.aen.d1a.osv-ecosystem-archive-review.v1",
    networkAuthority: "NONE",
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
    requiredAffectedRecordPresent: true,
    schemaVersion: 1,
    status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
    tree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    trustedProductionPin: false,
    uniqueAdvisoryIds: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree.fileCount,
  };
  if (canonicalJson(receipts.osvAlpineReview.value) !== canonicalJson(expectedAlpineReview)) {
    fail(ERROR, "Alpine database review receipt differs from the exact audited projection");
  }
  exactKeys(
    capsule.adoptedDatabaseSnapshots,
    ["osvAlpine"],
    "scanner capsule adopted database snapshots",
  );
  const alpineAdoptionBinding = capsule.adoptedDatabaseSnapshots.osvAlpine;
  exactKeys(
    alpineAdoptionBinding,
    [
      "activationAuthority",
      "eligibleForBoundedD1aSnapshotScan",
      "globalZeroAdvisoryClaim",
      "purpose",
      "receipt",
      "status",
    ],
    "scanner capsule Alpine committed-policy adoption",
  );
  exactKeys(
    alpineAdoptionBinding.receipt,
    ["bytes", "relativePath", "sha256"],
    "scanner capsule Alpine committed-policy adoption receipt",
  );
  if (
    alpineAdoptionBinding.receipt.relativePath !==
      OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH ||
    alpineAdoptionBinding.receipt.bytes !== receipts.osvAlpinePolicyAdoption.bytes ||
    alpineAdoptionBinding.receipt.sha256 !== receipts.osvAlpinePolicyAdoption.sha256 ||
    alpineAdoptionBinding.status !== OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS ||
    alpineAdoptionBinding.purpose !== OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE ||
    alpineAdoptionBinding.eligibleForBoundedD1aSnapshotScan !== true ||
    alpineAdoptionBinding.globalZeroAdvisoryClaim !== false ||
    alpineAdoptionBinding.activationAuthority !== "NONE"
  ) {
    fail(ERROR, "scanner capsule does not bind the exact Alpine committed-policy adoption");
  }
  verifyOsvAlpineCommittedPolicyAdoption({
    adoption: receipts.osvAlpinePolicyAdoption.value,
    candidateReview: receipts.osvAlpineReview.value,
    candidateReviewReceipt: {
      bytes: receipts.osvAlpineReview.bytes,
      sha256: receipts.osvAlpineReview.sha256,
    },
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    scannerPolicySha256: RESOLVED_SCANNER_POLICY_SHA256,
    sourceCommit: build.sourceCommit,
    sourceTree: build.sourceTree,
    sourceSetSha256: build.sourceSetSha256,
  });
  exactKeys(
    capsule.license,
    [
      "contract",
      "distributionAuthorized",
      "inputs",
      "legalConclusion",
      "publicReleaseAllowed",
      "receipt",
    ],
    "scanner capsule license binding",
  );
  exactKeys(
    capsule.license.contract,
    ["bytes", "relativePath", "sha256"],
    "scanner capsule license contract",
  );
  exactKeys(
    capsule.license.receipt,
    ["bytes", "relativePath", "sha256"],
    "scanner capsule license receipt",
  );
  exactKeys(
    capsule.license.inputs,
    ["capsuleFileSetSha256", "fileCount", "fileSetSha256", "totalBytes"],
    "scanner capsule license inputs",
  );
  if (
    capsule.license.contract?.bytes !== licenseContractIdentity.bytes ||
    capsule.license.contract?.sha256 !== licenseContractIdentity.sha256 ||
    capsule.license.contract?.relativePath !== "contracts/d1a-license-inputs.v1.json" ||
    capsule.license.receipt?.bytes !== receipts.licenseCapsule.bytes ||
    capsule.license.receipt?.sha256 !== receipts.licenseCapsule.sha256 ||
    capsule.license.receipt?.relativePath !== "evidence/license-capsule.v1.json" ||
    capsule.license.inputs?.fileCount !== 84 ||
    capsule.license.inputs?.totalBytes !== 327_196 ||
    capsule.license.legalConclusion !== false ||
    capsule.license.distributionAuthorized !== false ||
    capsule.license.publicReleaseAllowed !== false
  ) {
    fail(ERROR, "scanner capsule does not seal the exact path-neutral license inputs and receipt");
  }
  if (!Array.isArray(capsule.subjects) || ![3, 5].includes(capsule.subjects.length)) {
    fail(ERROR, "scanner capsule must bind the primary or exact three-binary subject set");
  }
  const expectedSubjects = [
    { relativePath: "subjects/aend", ...subjects.binary },
    { relativePath: "subjects/aen/node/go.mod", ...subjects.goMod },
    { relativePath: "subjects/canonical-source-text-bundle.tar", ...subjects.sourceBundle },
  ].sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  const actualSubjects = capsule.subjects
    .map((entry, index) => {
      exactKeys(entry, ["relativePath", "bytes", "sha256"], `scanner capsule subject[${index}]`);
      return {
        relativePath: entry.relativePath,
        bytes: positiveInteger(entry.bytes, `scanner capsule subject[${index}].bytes`),
        sha256: digest(entry.sha256, `scanner capsule subject[${index}].sha256`),
      };
    })
    .sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  const primarySubjects = actualSubjects.filter(
    (entry) =>
      !["subjects/aen-process-probe", "subjects/aen-provision"].includes(entry.relativePath),
  );
  const helperPaths = actualSubjects
    .filter((entry) =>
      ["subjects/aen-process-probe", "subjects/aen-provision"].includes(entry.relativePath),
    )
    .map((entry) => entry.relativePath);
  const expectedHelperPaths =
    capsule.subjects.length === 5 ? ["subjects/aen-process-probe", "subjects/aen-provision"] : [];
  if (
    canonicalJson(primarySubjects) !== canonicalJson(expectedSubjects) ||
    canonicalJson(helperPaths) !== canonicalJson(expectedHelperPaths)
  ) {
    fail(ERROR, "scanner capsule subjects differ from the exact scanner subjects");
  }

  const database = receipts.databaseCapsule.value;
  exactKeys(database.archive, ["bytes", "sha256"], "database receipt archive");
  exactKeys(database.tree, ["fileCount", "sourceSetSha256", "totalBytes"], "database receipt tree");
  if (
    database.archive?.bytes !== PINNED_DATABASE_ARCHIVES.goVulndb.bytes ||
    database.archive?.sha256 !== PINNED_DATABASE_ARCHIVES.goVulndb.sha256 ||
    database.tree?.fileCount !== PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree.fileCount ||
    database.tree?.totalBytes !== PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree.totalBytes ||
    database.tree?.sourceSetSha256 !==
      PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree.sourceSetSha256
  ) {
    fail(ERROR, "scanner database receipt differs from the pinned expanded database identity");
  }
  literal(
    database.extractionImplementation,
    "NODE_ZLIB_BOUNDED_ZIP_V1",
    "database extraction implementation",
  );
  literal(database.networkAuthority, "NONE", "database networkAuthority");
  const expandedReceipt = capsule.expandedDatabases.goVulndb?.receipt;
  if (
    expandedReceipt?.relativePath !== "evidence/scanner-database-capsule.v1.json" ||
    expandedReceipt?.bytes !== receipts.databaseCapsule.bytes ||
    expandedReceipt?.sha256 !== receipts.databaseCapsule.sha256 ||
    canonicalJson(capsule.expandedDatabases.goVulndb?.tree) !== canonicalJson(database.tree)
  ) {
    fail(ERROR, "scanner capsule does not bind the exact expanded database receipt and tree");
  }

  const source = receipts.sourceBundle.value;
  exactKeys(source.bundle, ["bytes", "sha256"], "source-bundle identity");
  if (
    source.bundle?.bytes !== subjects.sourceBundle.bytes ||
    source.bundle?.sha256 !== subjects.sourceBundle.sha256 ||
    source.sourceCommit !== subjects.sourceCommit ||
    source.sourceTree !== subjects.sourceTree
  ) {
    fail(ERROR, "source-bundle receipt differs from the exact committed source subject");
  }
  if (
    !Array.isArray(source.files) ||
    source.files.length === 0 ||
    !Array.isArray(source.excludedFiles) ||
    source.files.some((entry) => {
      try {
        exactKeys(entry, ["path", "bytes", "sha256"], "source-bundle file");
        return (
          typeof entry.path !== "string" ||
          !entry.path.startsWith("aen/") ||
          !Number.isSafeInteger(entry.bytes) ||
          entry.bytes <= 0 ||
          !SHA256_PATTERN.test(entry.sha256)
        );
      } catch {
        return true;
      }
    })
  ) {
    fail(ERROR, "source-bundle receipt does not contain its closed AEN file inventory");
  }
  for (const [index, entry] of source.excludedFiles.entries()) {
    exactKeys(entry, ["path", "bytes", "sha256", "reason"], `source excludedFiles[${index}]`);
    if (
      typeof entry.path !== "string" ||
      !entry.path.startsWith("aen/") ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes <= 0 ||
      !SHA256_PATTERN.test(entry.sha256) ||
      entry.reason !== "VERSIONED_COMPRESSED_EVIDENCE_NOT_SOURCE_TEXT"
    ) {
      fail(ERROR, `source excludedFiles[${index}] is invalid`);
    }
  }
  const excludedSourcePaths = source.excludedFiles.map((entry) => entry.path);
  if (
    new Set(excludedSourcePaths).size !== excludedSourcePaths.length ||
    canonicalJson(excludedSourcePaths) !== canonicalJson([...excludedSourcePaths].sort()) ||
    excludedSourcePaths.some((entry) => source.files.some((file) => file.path === entry))
  ) {
    fail(ERROR, "source-bundle excluded inventory is not sorted, unique, and disjoint");
  }
  const sourcePaths = source.files.map((entry) => entry.path);
  if (
    new Set(sourcePaths).size !== sourcePaths.length ||
    canonicalJson(sourcePaths) !== canonicalJson([...sourcePaths].sort()) ||
    source.sourceSetSha256 !== sourceSetDigest(source.files)
  ) {
    fail(ERROR, "source-bundle file inventory is not sorted, unique, and digest-bound");
  }

  const license = receipts.licenseCapsule.value;
  exactKeys(
    license.contract,
    ["bodyBytes", "bodySha256", "fileSetSha256", "identitySetSha256", "semanticSha256"],
    "license-capsule contract",
  );
  exactKeys(
    license.summary,
    ["capsuleFileSetSha256", "fileCount", "fileSetSha256", "totalBytes"],
    "license-capsule summary",
  );
  if (
    license.contract?.bodyBytes !== licenseContractIdentity.bytes ||
    license.contract?.bodySha256 !== licenseContractIdentity.sha256 ||
    license.summary?.fileCount !== 84 ||
    license.summary?.totalBytes !== 327_196 ||
    license.distributionAuthorized !== false ||
    license.publicReleaseAllowed !== false ||
    license.legalConclusion !== false ||
    license.networkAuthority !== "NONE"
  ) {
    fail(ERROR, "license-capsule receipt differs from the reviewed owner-local contract");
  }
  literal(
    license.evidenceAuthority,
    "AUDITED_D1A_LICENSE_INPUT_CONTRACT",
    "license evidenceAuthority",
  );
  if (!Array.isArray(license.entries) || license.entries.length !== 84) {
    fail(ERROR, "license-capsule receipt must contain exactly 84 audited entries");
  }
  const licensePaths = license.entries.map((entry, index) => {
    exactKeys(
      entry,
      ["relativePath", "modulePath", "version", "sourceKind", "category", "bytes", "sha256"],
      `license entry[${index}]`,
    );
    if (
      typeof entry.relativePath !== "string" ||
      !entry.relativePath.startsWith("license-inputs/") ||
      !["GO_MODULE_CACHE", "GO_TOOLCHAIN"].includes(entry.sourceKind) ||
      !["LICENSE", "NOTICE", "PATENTS"].includes(entry.category) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes <= 0 ||
      !SHA256_PATTERN.test(entry.sha256)
    ) {
      fail(ERROR, `license entry[${index}] is invalid`);
    }
    return entry.relativePath;
  });
  if (
    new Set(licensePaths).size !== licensePaths.length ||
    canonicalJson(licensePaths) !== canonicalJson([...licensePaths].sort())
  ) {
    fail(ERROR, "license-capsule entry inventory is not sorted and unique");
  }

  // 5-subject capsule: tools+subjects+DBs+license+evidence receipts excluding self-receipt.
  // go-vulndb expanded fileCount (PINNED) dominates the count; pin-adoption 20260803 = 4137.
  const expectedSealedFileCount = capsule.subjects.length === 5 ? 4_242 : 4_240;
  if (
    !Array.isArray(capsule.sealedFiles) ||
    capsule.sealedFiles.length !== expectedSealedFileCount
  ) {
    fail(ERROR, "scanner capsule must contain its complete non-self-referential file inventory");
  }
  const sealedFiles = capsule.sealedFiles.map((entry, index) =>
    trackedFile(entry, `scanner capsule sealedFiles[${index}]`),
  );
  const sealedPaths = sealedFiles.map((entry) => entry.relativePath);
  if (
    new Set(sealedPaths).size !== sealedPaths.length ||
    canonicalJson(sealedPaths) !== canonicalJson([...sealedPaths].sort())
  ) {
    fail(ERROR, "scanner capsule file inventory is not sorted and unique");
  }
  const databasePrefix = "databases/govuln/db/";
  const databaseFiles = sealedFiles.filter((entry) =>
    entry.relativePath.startsWith(databasePrefix),
  );
  const databaseTree = databaseFiles.map((entry) => ({
    path: entry.relativePath.slice(databasePrefix.length),
    bytes: entry.bytes,
    sha256: entry.sha256,
  }));
  if (
    databaseFiles.length !== database.tree.fileCount ||
    databaseFiles.some((entry) => entry.destinationMode !== 0o600) ||
    databaseFiles.reduce((total, entry) => total + entry.bytes, 0) !== database.tree.totalBytes ||
    sourceSetDigest(databaseTree) !== database.tree.sourceSetSha256
  ) {
    fail(ERROR, "scanner capsule expanded database inventory differs from its exact receipt");
  }
  const sealed = (relativePath, value, destinationMode = 0o600) => ({
    bytes: value.bytes,
    destinationMode,
    relativePath,
    sha256: value.sha256,
  });
  const expectedSealedFiles = [];
  for (const role of SCANNER_ORDER) {
    const tool = capsule.tools[role];
    expectedSealedFiles.push(
      sealed(`tools/${tool.name}`, tool.binary, 0o700),
      sealed(`tools/receipts/${tool.name}.INSTALL_RECEIPT.json`, tool.receipt),
    );
  }
  expectedSealedFiles.push(
    ...Object.values(capsule.databases).map((entry) => sealed(entry.relativePath, entry)),
    ...databaseFiles,
    sealed("evidence/scanner-database-capsule.v1.json", receipts.databaseCapsule),
    sealed(alpineReview.receipt.relativePath, alpineReview.receipt),
    sealed(OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH, receipts.osvAlpinePolicyAdoption),
    ...actualSubjects.map((entry) =>
      sealed(
        entry.relativePath,
        entry,
        ["subjects/aend", "subjects/aen-process-probe", "subjects/aen-provision"].includes(
          entry.relativePath,
        )
          ? 0o700
          : 0o600,
      ),
    ),
    sealed("contracts/d1a-license-inputs.v1.json", licenseContractIdentity),
    ...license.entries.map((entry) => sealed(entry.relativePath, entry)),
    sealed("evidence/license-capsule.v1.json", receipts.licenseCapsule),
  );
  expectedSealedFiles.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  if (canonicalJson(sealedFiles) !== canonicalJson(expectedSealedFiles)) {
    fail(ERROR, "scanner capsule file inventory is not the exact receipt-derived input set");
  }
}

function receiptProjection(receipt) {
  return { bytes: receipt.bytes, sha256: receipt.sha256 };
}

function buildProjection(build) {
  return {
    buildId: build.buildId,
    binaryBytes: build.binaryBytes,
    binarySha256: build.binarySha256,
    goModulesSha256: build.goModulesSha256,
    goPackagesSha256: build.goPackagesSha256,
    goVersionMSha256: build.goVersionMSha256,
    sourceCommit: build.sourceCommit,
    sourceTree: build.sourceTree,
    sourceSetSha256: build.sourceSetSha256,
    activationAuthority: "NONE",
  };
}

function derive(context) {
  exactKeys(
    context,
    [
      "builds",
      "subjects",
      "receipts",
      "rawResults",
      "verifiedLicenseContract",
      "securityExpectations",
    ],
    "scanner evidence context",
  );
  const builds = verifyTwoBuilds(context.builds);
  exactKeys(
    context.subjects,
    ["binary", "goMod", "goModules", "goPackages", "goVersionM", "sourceBundle", "licenseContract"],
    "scanner subjects",
  );
  const binaryBody = buffer(context.subjects.binary, "binary subject");
  const goModBody = buffer(context.subjects.goMod, "go.mod subject");
  const goModulesBody = buffer(context.subjects.goModules, "Go modules subject");
  const goPackagesBody = buffer(context.subjects.goPackages, "Go packages subject");
  const goVersionMBody = buffer(context.subjects.goVersionM, "Go version metadata subject");
  const sourceBundleBody = buffer(context.subjects.sourceBundle, "source bundle subject");
  const licenseContractBody = buffer(context.subjects.licenseContract, "license contract subject");
  const subjectIdentities = {
    binary: identity(binaryBody),
    goMod: identity(goModBody),
    goModules: identity(goModulesBody),
    goPackages: identity(goPackagesBody),
    goVersionM: identity(goVersionMBody),
    sourceBundle: identity(sourceBundleBody),
    licenseContract: identity(licenseContractBody),
    sourceCommit: builds.A.sourceCommit,
    sourceTree: builds.A.sourceTree,
  };
  for (const [field, expected] of [
    ["binary", { bytes: builds.A.binaryBytes, sha256: builds.A.binarySha256 }],
    ["goModules", { sha256: builds.A.goModulesSha256 }],
    ["goPackages", { sha256: builds.A.goPackagesSha256 }],
    ["goVersionM", { sha256: builds.A.goVersionMSha256 }],
  ]) {
    if (
      subjectIdentities[field].sha256 !== expected.sha256 ||
      (expected.bytes !== undefined && subjectIdentities[field].bytes !== expected.bytes)
    ) {
      fail(ERROR, `${field} subject differs from the exact two-build metadata`);
    }
  }
  const derivedGraph = binaryGraphFromRaw(goVersionMBody, goPackagesBody);
  if (canonicalJson(derivedGraph) !== canonicalJson(builds.A.binaryGraph)) {
    fail(ERROR, "raw Go module/package graph differs from exact two-build metadata");
  }

  let parsedContract;
  try {
    parsedContract = JSON.parse(UTF8.decode(licenseContractBody));
  } catch {
    fail(ERROR, "license contract body is not one UTF-8 JSON document");
  }
  if (canonicalJson(parsedContract) !== canonicalJson(context.verifiedLicenseContract)) {
    fail(ERROR, "license contract body differs from its production-verified contract");
  }

  exactKeys(context.receipts, Object.keys(RECEIPT_CONTRACTS), "scanner receipts");
  const receipts = Object.fromEntries(
    Object.keys(RECEIPT_CONTRACTS).map((name) => [
      name,
      parseReceipt(context.receipts[name], name),
    ]),
  );
  verifyReceiptBindings(receipts, subjectIdentities, subjectIdentities.licenseContract, builds.A);

  exactKeys(context.rawResults, SCANNER_ORDER, "scanner raw results");
  const results = Object.fromEntries(
    SCANNER_ORDER.map((name) => [name, rawResult(context.rawResults[name], name)]),
  );
  verifyExactInvocationReceipts(results, receipts);
  for (const name of SCANNER_ORDER) {
    const receiptIdentity = results[name].invocation.value.capsuleReceipt;
    if (
      receiptIdentity?.bytes !== receipts.scannerCapsule.bytes ||
      receiptIdentity?.sha256 !== receipts.scannerCapsule.sha256
    ) {
      fail(ERROR, `${name} invocation is not bound to the exact scanner capsule receipt`);
    }
  }

  const selectedPackages = selectedModulesFromRaw(goModulesBody);
  const goModPackages = packagesFromGoMod(goModBody);
  // Lazy-module go.mod lists direct + retained indirect requires only. go list -m all is the full
  // selected graph. Require every go.mod requirement to appear at the exact selected version.
  const selectedIndex = new Map(
    selectedPackages.map((entry) => [`${entry.name}\0${entry.version}`, true]),
  );
  if (
    goModPackages.length === 0 ||
    goModPackages.some((entry) => !selectedIndex.has(`${entry.name}\0${entry.version}`))
  ) {
    fail(ERROR, "selected go-modules.json graph differs from committed go.mod requirements");
  }
  const securityExpectations = context.securityExpectations;
  const normalizedSecurityGoModPackages = Array.isArray(securityExpectations?.goMod?.packages)
    ? securityExpectations.goMod.packages
        .map((entry) => ({ name: entry?.name, version: entry?.version }))
        .sort((left, right) =>
          `${left.name}\0${left.version}`.localeCompare(`${right.name}\0${right.version}`),
        )
    : null;
  const normalizedSecurityBinary = securityExpectations?.binary
    ? {
        goVersion: securityExpectations.binary.goVersion,
        modules: Array.isArray(securityExpectations.binary.modules)
          ? securityExpectations.binary.modules
              .map((entry) => ({ path: entry?.path, version: entry?.version }))
              .sort((left, right) =>
                `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
              )
          : null,
        roots: Array.isArray(securityExpectations.binary.roots)
          ? [...securityExpectations.binary.roots].sort()
          : null,
        packages: Array.isArray(securityExpectations.binary.packages)
          ? [...securityExpectations.binary.packages].sort()
          : null,
      }
    : null;
  if (
    // goMod.packages is the committed go.mod require inventory (OSV lockfile set), not go list -m all.
    canonicalJson(normalizedSecurityGoModPackages) !== canonicalJson(goModPackages) ||
    canonicalJson(normalizedSecurityBinary) !== canonicalJson(builds.A.binaryGraph) ||
    securityExpectations?.subjects?.binary?.sha256 !== subjectIdentities.binary.sha256 ||
    securityExpectations?.subjects?.goMod?.sha256 !== subjectIdentities.goMod.sha256 ||
    securityExpectations?.subjects?.sourceBundle?.sha256 !== subjectIdentities.sourceBundle.sha256
  ) {
    fail(ERROR, "security expectations are not derived from the exact scanner subjects");
  }

  const syft = canonicalizeSyftSpdx(results.syft.stdout, {
    expectedDocumentName: "aend",
    expectedBinarySha256: subjectIdentities.binary.sha256,
  });
  const licenseClosure = deriveLicenseClosureEvidence({
    verifiedContract: context.verifiedLicenseContract,
    syftProjection: syft.projection,
    expectedBinarySha256: subjectIdentities.binary.sha256,
    goModulesSha256: subjectIdentities.goModules.sha256,
  });
  const security = deriveScannerSecurityEvidence({
    rawOsv: results.osv.stdout,
    rawGovuln: results.govuln.stdout,
    rawGitleaks: results.gitleaks.stdout,
    expectations: securityExpectations,
  });

  const evidence = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.closed-scanner-evidence.v1",
    status: "CLOSED_PINNED_SCANNER_EVIDENCE_VERIFIED_NON_ACTIVATING",
    builds: { A: buildProjection(builds.A), B: buildProjection(builds.B) },
    subjects: {
      binary: subjectIdentities.binary,
      goMod: subjectIdentities.goMod,
      goModules: subjectIdentities.goModules,
      goPackages: subjectIdentities.goPackages,
      goVersionM: subjectIdentities.goVersionM,
      sourceBundle: subjectIdentities.sourceBundle,
      licenseContract: subjectIdentities.licenseContract,
    },
    receipts: Object.fromEntries(
      Object.entries(receipts).map(([name, receipt]) => [name, receiptProjection(receipt)]),
    ),
    execution: {
      status: "PRODUCTION_OFFLINE_EXECUTION_CAPTURE_SEMANTICALLY_CLOSED",
      executionMode: "PRODUCTION_SANDBOX_EXEC",
      order: [...SCANNER_ORDER],
      invocations: SCANNER_ORDER.map((name) => ({
        name,
        status: results[name].status,
        invocationReceipt: receiptProjection(results[name].invocation),
        stdout: identity(results[name].stdout),
        stderr: identity(results[name].stderr),
      })),
      runnerAuthority: "EXECUTION_CAPTURE_ONLY_SEMANTIC_AUTHORITY_DERIVED_HERE",
      networkAuthority: "NONE",
      runtimeAuthority: "NONE",
      activationAuthority: "NONE",
    },
    license: {
      rawSyft: identity(results.syft.stdout),
      canonicalSpdx: identity(Buffer.from(syft.canonicalJson, "utf8")),
      closure: licenseClosure,
    },
    security,
    claimBoundary: {
      ownerLocalOnly: true,
      legalConclusion: false,
      distributionAuthorized: false,
      publicReleaseAllowed: false,
      globalZeroAdvisoryClaim: false,
      runtimeAuthority: "NONE",
      networkAuthority: "NONE",
      activationAuthority: "NONE",
    },
    activationAuthority: "NONE",
  };
  assertNoLocalPathLeak(evidence);
  return deepFreeze(evidence);
}

export function deriveClosedScannerEvidence(context) {
  return derive(context);
}

export function verifyClosedScannerEvidence(candidate, context) {
  plainRecord(candidate, "closed scanner evidence");
  assertNoLocalPathLeak(candidate);
  const expected = derive(context);
  verifyLicenseClosureEvidence(candidate.license?.closure, {
    verifiedContract: context.verifiedLicenseContract,
    syftProjection: canonicalizeSyftSpdx(context.rawResults.syft.stdout, {
      expectedDocumentName: "aend",
      expectedBinarySha256: expected.subjects.binary.sha256,
    }).projection,
    expectedBinarySha256: expected.subjects.binary.sha256,
    goModulesSha256: expected.subjects.goModules.sha256,
  });
  verifyScannerSecurityEvidence(candidate.security, {
    rawOsv: context.rawResults.osv.stdout,
    rawGovuln: context.rawResults.govuln.stdout,
    rawGitleaks: context.rawResults.gitleaks.stdout,
    expectations: context.securityExpectations,
  });
  if (canonicalJson(candidate) !== canonicalJson(expected)) {
    fail(ERROR, "closed scanner evidence differs from the exact raw-derived projection");
  }
  return expected;
}
