import { Buffer } from "node:buffer";
import { URL } from "node:url";

import { SHA256_PATTERN, fail, sha256 } from "./lib.mjs";
import {
  deriveGitleaksProjection,
  deriveGovulncheckProjection,
  deriveOsvScannerProjection,
} from "./scanner-projections.mjs";

const ERROR = "AEN_D1A_SCANNER_SECURITY_EVIDENCE_INVALID";
const ADVISORY_ID = "GO-2026-5932";
const X_CRYPTO_MODULE = "golang.org/x/crypto";
const GO_MOD_X_CRYPTO_VERSION = "0.53.0";
const BINARY_X_CRYPTO_VERSION = "v0.53.0";
const AEND_ROOT = "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend";
const AEND_MODULE = "github.com/de0la0cruz/agng-corpus-architect/aen/node";
const EVIDENCE_GO_MOD_PATH = "subjects/aen/node/go.mod";
const EVIDENCE_GOVULN_DATABASE_PATH = "databases/govuln/db";
const MAX_COLLECTION_ENTRIES = 100_000;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._~+/@-]{0,1023}$/u;

export const OPENPGP_AFFECTED_PACKAGE_PATHS = Object.freeze(
  [
    "golang.org/x/crypto/openpgp",
    "golang.org/x/crypto/openpgp/armor",
    "golang.org/x/crypto/openpgp/clearsign",
    "golang.org/x/crypto/openpgp/elgamal",
    "golang.org/x/crypto/openpgp/errors",
    "golang.org/x/crypto/openpgp/packet",
    "golang.org/x/crypto/openpgp/s2k",
  ].sort(),
);

const PINNED_STATUSES = Object.freeze({ osv: 1, govuln: 0, gitleaks: 0 });

const PINNED_TOOLS = Object.freeze({
  osv: Object.freeze({
    id: "osv-scanner",
    distributionVersion: "2.4.0",
    selfReportedVersion: "2.4.0",
    binary: Object.freeze({
      bytes: 52_915_506,
      sha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
    }),
  }),
  govuln: Object.freeze({
    id: "govulncheck",
    distributionVersion: "1.6.0",
    selfReportedVersion: "v0.0.0",
    binary: Object.freeze({
      bytes: 9_816_178,
      sha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
    }),
  }),
  gitleaks: Object.freeze({
    id: "gitleaks",
    distributionVersion: "8.30.1",
    selfReportedVersion: "8.30.1",
    binary: Object.freeze({
      bytes: 15_301_234,
      sha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
    }),
  }),
});

const PINNED_OSV_DATABASE = Object.freeze({
  id: "osv-go-all",
  archive: Object.freeze({
    bytes: 10_940_978,
    sha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
  }),
});

const PINNED_GOVULN_DATABASE = Object.freeze({
  id: "go-vulndb",
  archive: Object.freeze({
    bytes: 3_059_372,
    sha256: "3c14c85faa7dfec98bb68abb14e6916aa11e941a9ced92269d330b5cb1fc8c8c",
  }),
  tree: Object.freeze({
    fileCount: 4_137,
    totalBytes: 6_155_130,
    sourceSetSha256: "d55c6bca3d10f2bac737d30d23cec3d0a5cd301cfcc5a299c621964e7d1a1138",
  }),
  modified: "2026-07-27T20:14:16Z",
});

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
  plainRecord(value, label);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(ERROR, `${label} keys must be exactly ${expected.join(", ")}`);
  }
}

function nonemptyString(value, label, pattern = null) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > 4096 ||
    (pattern && !pattern.test(value))
  ) {
    fail(ERROR, `${label} is invalid`);
  }
  return value;
}

function normalizeJson(value, label = "value") {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 16_384) fail(ERROR, `${label} contains an oversized string`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) fail(ERROR, `${label} contains a non-safe integer`);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > MAX_COLLECTION_ENTRIES) {
      fail(ERROR, `${label} contains too many entries`);
    }
    return value.map((entry, index) => normalizeJson(entry, `${label}[${index}]`));
  }
  plainRecord(value, label);
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, normalizeJson(value[key], `${label}.${key}`)]),
  );
}

function canonicalJson(value, label) {
  return JSON.stringify(normalizeJson(value, label));
}

function assertExactJson(value, expected, label) {
  if (canonicalJson(value, label) !== canonicalJson(expected, `${label} expected contract`)) {
    fail(ERROR, `${label} differs from the exact pinned contract`);
  }
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) deepFreeze(entry);
  }
  return value;
}

function rawIdentity(raw, label, status) {
  if (!Buffer.isBuffer(raw) || raw.byteLength === 0) {
    fail(ERROR, `${label} raw output must be a nonempty Buffer`);
  }
  return { status, bytes: raw.byteLength, sha256: sha256(raw) };
}

function validateSubjectIdentity(value, label) {
  exactKeys(value, ["sha256"], label);
  nonemptyString(value.sha256, `${label}.sha256`, SHA256_PATTERN);
  return { sha256: value.sha256 };
}

function validateSubjects(value) {
  exactKeys(value, ["binary", "goMod", "sourceBundle"], "subjects");
  const subjects = {
    binary: validateSubjectIdentity(value.binary, "subjects.binary"),
    goMod: validateSubjectIdentity(value.goMod, "subjects.goMod"),
    sourceBundle: validateSubjectIdentity(value.sourceBundle, "subjects.sourceBundle"),
  };
  if (new Set(Object.values(subjects).map((entry) => entry.sha256)).size !== 3) {
    fail(ERROR, "binary, go.mod, and source-bundle SHA-256 identities must be distinct");
  }
  return subjects;
}

function validateDatabaseUri(value) {
  nonemptyString(value, "databases.govuln.uri");
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    fail(ERROR, "databases.govuln.uri must be a canonical file URL");
  }
  if (
    parsed.protocol !== "file:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.host !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.includes("\0") ||
    parsed.href !== value
  ) {
    fail(ERROR, "databases.govuln.uri must be a credential-free canonical local file URL");
  }
  return value;
}

function validateDatabases(value) {
  exactKeys(value, ["osv", "govuln"], "databases");
  assertExactJson(value.osv, PINNED_OSV_DATABASE, "databases.osv");
  exactKeys(value.govuln, ["id", "archive", "tree", "modified", "uri"], "databases.govuln");
  const withoutUri = {
    id: value.govuln.id,
    archive: value.govuln.archive,
    tree: value.govuln.tree,
    modified: value.govuln.modified,
  };
  assertExactJson(withoutUri, PINNED_GOVULN_DATABASE, "databases.govuln identity");
  return {
    osv: normalizeJson(value.osv, "databases.osv"),
    govuln: {
      ...normalizeJson(withoutUri, "databases.govuln identity"),
      uri: validateDatabaseUri(value.govuln.uri),
    },
  };
}

function validateGoPackages(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COLLECTION_ENTRIES) {
    fail(ERROR, "goMod.packages must be a bounded nonempty array");
  }
  const packages = value.map((entry, index) => {
    exactKeys(entry, ["name", "version"], `goMod.packages[${index}]`);
    return {
      name: nonemptyString(entry.name, `goMod.packages[${index}].name`, IDENTIFIER),
      version: nonemptyString(entry.version, `goMod.packages[${index}].version`),
    };
  });
  packages.sort((left, right) =>
    `${left.name}\0${left.version}`.localeCompare(`${right.name}\0${right.version}`),
  );
  if (
    new Set(packages.map((entry) => `${entry.name}\0${entry.version}`)).size !== packages.length
  ) {
    fail(ERROR, "goMod.packages contains a duplicate package identity");
  }
  const xCrypto = packages.filter((entry) => entry.name === X_CRYPTO_MODULE);
  if (xCrypto.length !== 1 || xCrypto[0].version !== GO_MOD_X_CRYPTO_VERSION) {
    fail(ERROR, `goMod.packages must select exactly ${X_CRYPTO_MODULE}@${GO_MOD_X_CRYPTO_VERSION}`);
  }
  return packages;
}

function validateGoMod(value) {
  exactKeys(value, ["sourcePath", "packages"], "goMod");
  const sourcePath = nonemptyString(value.sourcePath, "goMod.sourcePath");
  if (sourcePath !== EVIDENCE_GO_MOD_PATH) {
    fail(ERROR, `goMod.sourcePath must be the exact capsule-relative ${EVIDENCE_GO_MOD_PATH}`);
  }
  return { sourcePath, packages: validateGoPackages(value.packages) };
}

function validateBinaryModules(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COLLECTION_ENTRIES) {
    fail(ERROR, "binary.modules must be a bounded nonempty array");
  }
  const modules = value.map((entry, index) => {
    exactKeys(entry, ["path", "version"], `binary.modules[${index}]`);
    return {
      path: nonemptyString(entry.path, `binary.modules[${index}].path`, IDENTIFIER),
      version: nonemptyString(entry.version, `binary.modules[${index}].version`),
    };
  });
  modules.sort((left, right) =>
    `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
  );
  if (new Set(modules.map((entry) => `${entry.path}\0${entry.version}`)).size !== modules.length) {
    fail(ERROR, "binary.modules contains a duplicate module identity");
  }
  const main = modules.filter((entry) => entry.path === AEND_MODULE);
  if (main.length !== 1 || main[0].version !== "(devel)") {
    fail(ERROR, `binary.modules must bind exactly ${AEND_MODULE}@(devel)`);
  }
  const xCrypto = modules.filter((entry) => entry.path === X_CRYPTO_MODULE);
  if (xCrypto.length !== 1 || xCrypto[0].version !== BINARY_X_CRYPTO_VERSION) {
    fail(ERROR, `binary.modules must bind exactly ${X_CRYPTO_MODULE}@${BINARY_X_CRYPTO_VERSION}`);
  }
  return modules;
}

function validateStringInventory(value, label) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_COLLECTION_ENTRIES) {
    fail(ERROR, `${label} must be a bounded nonempty array`);
  }
  const entries = value.map((entry, index) =>
    nonemptyString(entry, `${label}[${index}]`, IDENTIFIER),
  );
  entries.sort();
  if (new Set(entries).size !== entries.length) {
    fail(ERROR, `${label} contains a duplicate`);
  }
  return entries;
}

function validateBinary(value, goPackages) {
  exactKeys(value, ["goVersion", "modules", "roots", "packages"], "binary");
  const goVersion = nonemptyString(value.goVersion, "binary.goVersion");
  if (goVersion !== "go1.25.12") {
    fail(ERROR, "binary.goVersion differs from the pinned D1A builder Go version");
  }
  const modules = validateBinaryModules(value.modules);
  const roots = validateStringInventory(value.roots, "binary.roots");
  const packages = validateStringInventory(value.packages, "binary.packages");
  if (roots.length !== 1 || roots[0] !== AEND_ROOT || !packages.includes(AEND_ROOT)) {
    fail(ERROR, `binary roots and package graph must bind exactly ${AEND_ROOT}`);
  }
  const compiled = new Set(packages);
  const presentAffected = OPENPGP_AFFECTED_PACKAGE_PATHS.filter((entry) => compiled.has(entry));
  if (presentAffected.length > 0) {
    fail(ERROR, `compiled package graph contains affected OpenPGP package ${presentAffected[0]}`);
  }
  const selected = new Map(goPackages.map((entry) => [entry.name, entry.version]));
  for (const module of modules) {
    if (module.path === AEND_MODULE) continue;
    const selectedVersion = selected.get(module.path);
    if (selectedVersion === undefined || module.version.replace(/^v/u, "") !== selectedVersion) {
      fail(ERROR, `compiled module ${module.path}@${module.version} differs from go.mod selection`);
    }
  }
  return { goVersion, modules, roots, packages };
}

function inventorySha256(value) {
  return sha256(Buffer.from(`${JSON.stringify(value)}\n`, "utf8"));
}

function projectedDatabases(databases) {
  return {
    osv: databases.osv,
    govuln: {
      id: databases.govuln.id,
      archive: databases.govuln.archive,
      tree: databases.govuln.tree,
      modified: databases.govuln.modified,
      expandedRootRelativePath: EVIDENCE_GOVULN_DATABASE_PATH,
    },
  };
}

function projectedGovulncheck(projection) {
  return {
    ...projection,
    database: EVIDENCE_GOVULN_DATABASE_PATH,
  };
}

function containsSeverityData(value) {
  if (Array.isArray(value)) return value.some((entry) => containsSeverityData(entry));
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(
    ([key, entry]) => /(?:^|_)severit(?:y|ies)$/iu.test(key) || containsSeverityData(entry),
  );
}

function targetAffectedImports(value, label) {
  if (!Array.isArray(value.affected) || value.affected.length === 0) {
    fail(ERROR, `${label} must contain affected-package data`);
  }
  const imports = [];
  for (const [index, affected] of value.affected.entries()) {
    plainRecord(affected, `${label}.affected[${index}]`);
    const descriptor = plainRecord(affected.package, `${label}.affected[${index}].package`);
    if (descriptor.ecosystem !== "Go" || descriptor.name !== X_CRYPTO_MODULE) {
      fail(ERROR, `${label} affected package differs from ${X_CRYPTO_MODULE}`);
    }
    const ecosystem = plainRecord(
      affected.ecosystem_specific,
      `${label}.affected[${index}].ecosystem_specific`,
    );
    if (!Array.isArray(ecosystem.imports) || ecosystem.imports.length === 0) {
      fail(ERROR, `${label} must contain affected imports`);
    }
    for (const [importIndex, imported] of ecosystem.imports.entries()) {
      plainRecord(imported, `${label}.imports[${importIndex}]`);
      imports.push(
        nonemptyString(imported.path, `${label}.imports[${importIndex}].path`, IDENTIFIER),
      );
    }
  }
  const unique = [...new Set(imports)].sort();
  if (JSON.stringify(unique) !== JSON.stringify(OPENPGP_AFFECTED_PACKAGE_PATHS)) {
    fail(ERROR, `${label} affected OpenPGP package inventory drifted`);
  }
}

function assertOsvRawTarget(raw) {
  const document = JSON.parse(raw.toString("utf8"));
  const targetRecords = [];
  for (const result of document.results) {
    for (const packageResult of result.packages) {
      for (const vulnerability of packageResult.vulnerabilities ?? []) {
        if (vulnerability.id === ADVISORY_ID) targetRecords.push(vulnerability);
      }
    }
  }
  if (targetRecords.length !== 1) {
    fail(ERROR, `OSV raw output must contain exactly one ${ADVISORY_ID} record`);
  }
  const target = targetRecords[0];
  if (containsSeverityData(target)) {
    fail(ERROR, `${ADVISORY_ID} OSV record contains unexpected severity data`);
  }
  targetAffectedImports(target, `OSV ${ADVISORY_ID}`);
}

function parseGovulnObjectStream(raw) {
  const text = raw.toString("utf8");
  const messages = [];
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
      if (depth === 0) fail(ERROR, "govuln raw output contains non-object input");
      quoted = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth < 0) fail(ERROR, "govuln raw output contains an unmatched brace");
      if (depth === 0) {
        messages.push(JSON.parse(text.slice(start, index + 1)));
        if (messages.length > MAX_COLLECTION_ENTRIES) {
          fail(ERROR, "govuln raw output contains too many messages");
        }
      }
    } else if (depth === 0 && !/\s/u.test(character)) {
      fail(ERROR, "govuln raw output contains trailing non-object input");
    }
  }
  if (quoted || depth !== 0 || messages.length === 0) {
    fail(ERROR, "govuln raw output is empty or incomplete");
  }
  return messages;
}

function assertGovulnRawTarget(raw) {
  const targetRecords = parseGovulnObjectStream(raw)
    .filter((message) => message?.osv?.id === ADVISORY_ID)
    .map((message) => message.osv);
  if (targetRecords.length !== 1) {
    fail(ERROR, `govuln raw output must contain exactly one ${ADVISORY_ID} OSV record`);
  }
  const target = targetRecords[0];
  if (containsSeverityData(target)) {
    fail(ERROR, `${ADVISORY_ID} govuln record contains unexpected severity data`);
  }
  targetAffectedImports(target, `govuln ${ADVISORY_ID}`);
}

function assertOsvDisposition(projection) {
  // Selected-advisory disposition only. Pinned OSV snapshots can report additional go.mod package
  // hits; those stay in the full projection inventory. Fail-closed requires exactly one selected
  // GO-2026-5932 record on golang.org/x/crypto@0.53.0 for compiled-reachability handoff.
  const selectedVulnerabilities = projection.vulnerabilities.filter(
    (entry) => entry.id === ADVISORY_ID,
  );
  if (selectedVulnerabilities.length !== 1) {
    fail(
      ERROR,
      `OSV findings must contain exactly one selected ${ADVISORY_ID} advisory for disposition`,
    );
  }
  const vulnerability = selectedVulnerabilities[0];
  const expectedVulnerability = {
    id: ADVISORY_ID,
    package: {
      ecosystem: "Go",
      name: X_CRYPTO_MODULE,
      version: GO_MOD_X_CRYPTO_VERSION,
    },
    affectedImports: [...OPENPGP_AFFECTED_PACKAGE_PATHS],
    severities: [],
  };
  assertExactJson(vulnerability, expectedVulnerability, "OSV selected advisory projection");
  const selectedPackages = projection.vulnerablePackages.filter(
    (entry) =>
      entry.ecosystem === "Go" &&
      entry.name === X_CRYPTO_MODULE &&
      entry.version === GO_MOD_X_CRYPTO_VERSION,
  );
  if (selectedPackages.length !== 1) {
    fail(
      ERROR,
      `OSV must select exactly ${X_CRYPTO_MODULE}@${GO_MOD_X_CRYPTO_VERSION} for ${ADVISORY_ID}`,
    );
  }
  const vulnerablePackage = selectedPackages[0];
  if (
    !Array.isArray(vulnerablePackage.vulnerabilityIds) ||
    !vulnerablePackage.vulnerabilityIds.includes(ADVISORY_ID)
  ) {
    fail(ERROR, `OSV selected package must include ${ADVISORY_ID}`);
  }
  // The selected package may only carry the selected advisory for this D1a disposition.
  const expectedPackage = {
    ecosystem: "Go",
    name: X_CRYPTO_MODULE,
    version: GO_MOD_X_CRYPTO_VERSION,
    vulnerabilityIds: [ADVISORY_ID],
    groups: [{ ids: [ADVISORY_ID], aliases: [ADVISORY_ID], maxSeverity: "" }],
    affectedImports: [...OPENPGP_AFFECTED_PACKAGE_PATHS],
  };
  assertExactJson(vulnerablePackage, expectedPackage, "OSV selected package projection");
}

function assertGovulnDisposition(projection) {
  // Selected-advisory disposition only. Binary-mode govulncheck can emit many findings across the
  // compiled graph; disposition requires exactly one module-level GO-2026-5932 finding and no
  // package/symbol reachability for that advisory (OpenPGP packages remain absent from the graph).
  if (!Array.isArray(projection.findings) || !Array.isArray(projection.osvIds)) {
    fail(ERROR, "govuln projection findings inventory is incomplete");
  }
  if (!projection.osvIds.includes(ADVISORY_ID)) {
    fail(ERROR, `govuln findings must include selected ${ADVISORY_ID}`);
  }
  const selectedFindings = projection.findings.filter((entry) => entry.osv === ADVISORY_ID);
  if (selectedFindings.length !== 1) {
    fail(
      ERROR,
      `govuln findings must contain exactly one selected ${ADVISORY_ID} finding for disposition`,
    );
  }
  const finding = selectedFindings[0];
  if (
    finding.level !== "module" ||
    finding.package !== "" ||
    finding.function !== "" ||
    finding.receiver !== ""
  ) {
    fail(ERROR, `govuln findings must contain one module-only ${ADVISORY_ID} disposition`);
  }
  assertExactJson(
    selectedFindings,
    [
      {
        osv: ADVISORY_ID,
        fixedVersion: "",
        module: X_CRYPTO_MODULE,
        version: BINARY_X_CRYPTO_VERSION,
        package: "",
        function: "",
        receiver: "",
        level: "module",
      },
    ],
    "govuln selected findings",
  );
}

function validateExpectations(value) {
  exactKeys(
    value,
    ["statuses", "tools", "databases", "subjects", "goMod", "binary"],
    "expectations",
  );
  assertExactJson(value.statuses, PINNED_STATUSES, "statuses");
  assertExactJson(value.tools, PINNED_TOOLS, "tools");
  const databases = validateDatabases(value.databases);
  const subjects = validateSubjects(value.subjects);
  const goMod = validateGoMod(value.goMod);
  const binary = validateBinary(value.binary, goMod.packages);
  return {
    statuses: normalizeJson(value.statuses, "statuses"),
    tools: normalizeJson(value.tools, "tools"),
    databases,
    subjects,
    goMod,
    binary,
  };
}

export function deriveScannerSecurityEvidence({ rawOsv, rawGovuln, rawGitleaks, expectations }) {
  const trusted = validateExpectations(expectations);
  const raw = {
    osv: rawIdentity(rawOsv, "OSV", trusted.statuses.osv),
    govuln: rawIdentity(rawGovuln, "govuln", trusted.statuses.govuln),
    gitleaks: rawIdentity(rawGitleaks, "Gitleaks", trusted.statuses.gitleaks),
  };
  const osvProjection = deriveOsvScannerProjection(rawOsv, {
    expectedGoPackages: trusted.goMod.packages,
    expectedSourcePath: trusted.goMod.sourcePath,
  });
  const govulnProjection = deriveGovulncheckProjection(rawGovuln, {
    expectedScannerVersion: trusted.tools.govuln.selfReportedVersion,
    expectedDatabase: trusted.databases.govuln.uri,
    expectedDatabaseModified: trusted.databases.govuln.modified,
    expectedGoVersion: trusted.binary.goVersion,
    expectedModules: trusted.binary.modules,
  });
  const gitleaksProjection = deriveGitleaksProjection(rawGitleaks, { requireClean: true });

  assertOsvDisposition(osvProjection);
  assertGovulnDisposition(govulnProjection);
  assertOsvRawTarget(rawOsv);
  assertGovulnRawTarget(rawGovuln);
  if (gitleaksProjection.findingCount !== 0 || gitleaksProjection.fingerprints.length !== 0) {
    fail(ERROR, "Gitleaks findings must be exactly empty");
  }
  const safeGovulnProjection = projectedGovulncheck(govulnProjection);

  const evidence = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-security-evidence.v1",
    status: "PINNED_OWNER_LOCAL_SECURITY_DISPOSITION_VERIFIED_NON_ACTIVATING",
    scope: "OWNER_LOCAL_D1A_ONLY",
    raw,
    subjects: trusted.subjects,
    tools: trusted.tools,
    databases: projectedDatabases(trusted.databases),
    advisory: {
      status: "ONE_SELECTED_MODULE_ADVISORY_REQUIRES_COMPILED_REACHABILITY",
      advisoryId: ADVISORY_ID,
      selectedModule: X_CRYPTO_MODULE,
      selectedVersion: GO_MOD_X_CRYPTO_VERSION,
      sourcePath: EVIDENCE_GO_MOD_PATH,
      packageInventorySha256: inventorySha256(trusted.goMod.packages),
      severityDisposition: "NO_SEVERITY_DATA_IN_PINNED_ADVISORY_RECORD",
      projection: osvProjection,
    },
    compiledReachability: {
      status: "MODULE_LEVEL_ONLY_OPENPGP_PACKAGES_ABSENT_FROM_EXACT_BINARY_GRAPH",
      advisoryId: ADVISORY_ID,
      module: X_CRYPTO_MODULE,
      moduleVersion: BINARY_X_CRYPTO_VERSION,
      goVersion: trusted.binary.goVersion,
      moduleCount: trusted.binary.modules.length,
      rootCount: trusted.binary.roots.length,
      packageCount: trusted.binary.packages.length,
      moduleInventorySha256: inventorySha256(trusted.binary.modules),
      rootInventorySha256: inventorySha256(trusted.binary.roots),
      packageInventorySha256: inventorySha256(trusted.binary.packages),
      absentAffectedPackages: [...OPENPGP_AFFECTED_PACKAGE_PATHS],
      modules: trusted.binary.modules,
      roots: trusted.binary.roots,
      packages: trusted.binary.packages,
      projection: safeGovulnProjection,
    },
    secretScan: {
      status: "ZERO_FINDINGS_IN_EXACT_PINNED_SOURCE_BUNDLE_SCAN",
      sourceBundleSha256: trusted.subjects.sourceBundle.sha256,
      projection: gitleaksProjection,
    },
    claimBoundary: {
      advisoryScope: "PINNED_OWNER_LOCAL_DATABASE_SNAPSHOTS_AND_SUBJECTS_ONLY",
      globalZeroAdvisoryClaim: false,
      callerCountClaimsAccepted: false,
      scannerExecutionAuthority: "NONE",
      networkAuthority: "NONE",
      runtimeAuthority: "NONE",
      activationAuthority: "NONE",
      legalDispositionAuthority: "NONE",
      distributionAuthority: "NONE",
    },
    activationAuthority: "NONE",
  };
  return deepFreeze(evidence);
}

export function verifyScannerSecurityEvidence(
  candidate,
  { rawOsv, rawGovuln, rawGitleaks, expectations },
) {
  const derived = deriveScannerSecurityEvidence({
    rawOsv,
    rawGovuln,
    rawGitleaks,
    expectations,
  });
  if (canonicalJson(candidate, "scanner security evidence") !== canonicalJson(derived, "derived")) {
    fail(ERROR, "scanner security evidence differs from the raw-derived exact projection");
  }
  return derived;
}
