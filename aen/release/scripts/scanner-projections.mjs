import { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";

import { assertExactKeys, assertString, fail, sha256 } from "./lib.mjs";

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:+/@-]{0,511}$/u;
const SPDX_IDENTIFIER = /^SPDXRef-[A-Za-z0-9.-]+$/u;
const OSV_MAX_BYTES = 64 * 1024 * 1024;
const GOVULNCHECK_MAX_BYTES = 64 * 1024 * 1024;
const GITLEAKS_MAX_BYTES = 16 * 1024 * 1024;
const SYFT_SPDX_MAX_BYTES = 128 * 1024 * 1024;
const MAX_COLLECTION_ENTRIES = 100_000;

export const CANONICAL_SYFT_CREATED = "1970-01-01T00:00:00Z";
export const CANONICAL_SYFT_DOCUMENT_NAMESPACE =
  "https://agng.local/aen/d1a/syft-spdx/canonical-v1";

function rawText(raw, maximumBytes, code, label) {
  const body = Buffer.isBuffer(raw)
    ? raw
    : typeof raw === "string"
      ? Buffer.from(raw, "utf8")
      : null;
  if (!body || body.byteLength === 0 || body.byteLength > maximumBytes) {
    fail(code, `${label} must contain 1..${maximumBytes} bytes`);
  }
  try {
    return UTF8.decode(body);
  } catch {
    fail(code, `${label} is not canonical UTF-8`);
  }
}

function record(value, code, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(code, `${label} must be an object`);
  }
  return value;
}

function array(value, code, label, { nonempty = false } = {}) {
  if (
    !Array.isArray(value) ||
    value.length > MAX_COLLECTION_ENTRIES ||
    (nonempty && value.length === 0)
  ) {
    fail(code, `${label} must be a bounded${nonempty ? " nonempty" : ""} array`);
  }
  return value;
}

function nonemptyString(value, code, label, pattern = null) {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096) {
    fail(code, `${label} must be a bounded nonempty string`);
  }
  if (pattern && !pattern.test(value)) fail(code, `${label} has an invalid value`);
  return value;
}

function optionalString(value, code, label, maxLength = 256 * 1024) {
  // Advisory "details" and similar fields can exceed 4 KiB; keep a hard upper bound.
  if (value !== undefined && (typeof value !== "string" || value.length > maxLength)) {
    fail(code, `${label} must be a bounded string when present`);
  }
}

function exactKeys(value, keys, code, label) {
  try {
    assertExactKeys(value, keys, label);
  } catch {
    fail(code, `${label} keys are not exact`);
  }
}

function allowedKeys(value, allowed, required, code, label) {
  record(value, code, label);
  const actual = Object.keys(value);
  if (
    actual.some((key) => !allowed.includes(key)) ||
    required.some((key) => !Object.hasOwn(value, key))
  ) {
    fail(code, `${label} has missing or unknown keys`);
  }
}

function parseJsonDocument(raw, maximumBytes, code, label) {
  const text = rawText(raw, maximumBytes, code, label);
  try {
    return JSON.parse(text);
  } catch {
    fail(code, `${label} is not one complete JSON value`);
  }
}

function compareIdentity(left, right) {
  return left.identity < right.identity ? -1 : left.identity > right.identity ? 1 : 0;
}

function stripInternalIdentity(entry) {
  return Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "identity"));
}

function verifyClaims(actual, claimed, allowed, code, label) {
  if (claimed === undefined) return;
  record(claimed, code, `${label} claims`);
  for (const [key, value] of Object.entries(claimed)) {
    if (!allowed.includes(key) || !Number.isSafeInteger(value) || value < 0) {
      fail(code, `${label} claim ${key} is invalid`);
    }
    if (actual[key] !== value) {
      fail(code, `${label} claim ${key} differs from raw scanner output`);
    }
  }
}

function validateOsvEntry(value, code, label) {
  const allowed = [
    "schema_version",
    "id",
    "modified",
    "published",
    "withdrawn",
    "aliases",
    "related",
    "summary",
    "details",
    "affected",
    "references",
    "severity",
    "credits",
    "database_specific",
  ];
  allowedKeys(value, allowed, ["id"], code, label);
  nonemptyString(value.id, code, `${label}.id`, IDENTIFIER);
  for (const field of ["aliases", "related", "affected", "references", "severity", "credits"]) {
    if (value[field] !== undefined) array(value[field], code, `${label}.${field}`);
  }
  for (const field of [
    "schema_version",
    "modified",
    "published",
    "withdrawn",
    "summary",
    "details",
  ]) {
    optionalString(value[field], code, `${label}.${field}`);
  }
  if (value.database_specific !== undefined) {
    record(value.database_specific, code, `${label}.database_specific`);
  }
  return value.id;
}

function projectGoOsvDetail(value, packageName, packageVersion, code) {
  const affectedImports = new Set();
  for (const [index, affectedValue] of array(value.affected, code, `${value.id} affected`, {
    nonempty: true,
  }).entries()) {
    const affected = record(affectedValue, code, `${value.id} affected[${index}]`);
    const descriptor = record(affected.package, code, `${value.id} affected package`);
    if (descriptor.ecosystem !== "Go" || descriptor.name !== packageName) {
      fail(code, `${value.id} affected package differs from ${packageName}`);
    }
    // Some OSV Go advisories (especially GHSA aliases) omit ecosystem_specific entirely and only
    // ship ranges + database_specific. Accept missing/empty ecosystem data; imports when present
    // must still be exact objects with path.
    if (affected.ecosystem_specific !== undefined && affected.ecosystem_specific !== null) {
      const ecosystemSpecific = record(
        affected.ecosystem_specific,
        code,
        `${value.id} Go ecosystem data`,
      );
      if (ecosystemSpecific.imports !== undefined) {
        for (const [importIndex, importValue] of array(
          ecosystemSpecific.imports,
          code,
          `${value.id} affected imports`,
        ).entries()) {
          const imported = record(importValue, code, `${value.id} import[${importIndex}]`);
          allowedKeys(
            imported,
            ["path", "symbols", "goos", "goarch"],
            ["path"],
            code,
            `${value.id} import[${importIndex}]`,
          );
          const importPath = nonemptyString(
            imported.path,
            code,
            `${value.id} affected import path`,
          );
          if (imported.symbols !== undefined) array(imported.symbols, code, `${value.id} symbols`);
          if (imported.goos !== undefined) array(imported.goos, code, `${value.id} goos`);
          if (imported.goarch !== undefined) array(imported.goarch, code, `${value.id} goarch`);
          affectedImports.add(importPath);
        }
      }
    }
  }
  const severities = array(value.severity ?? [], code, `${value.id} severities`).map(
    (severityValue, index) => {
      const severity = record(severityValue, code, `${value.id} severity[${index}]`);
      exactKeys(severity, ["type", "score"], code, `${value.id} severity[${index}]`);
      return {
        type: nonemptyString(severity.type, code, `${value.id} severity type`),
        score: nonemptyString(severity.score, code, `${value.id} severity score`),
      };
    },
  );
  return {
    id: value.id,
    package: { ecosystem: "Go", name: packageName, version: packageVersion },
    affectedImports: [...affectedImports].sort(),
    severities,
  };
}

function expectedGoInventory(expectedGoPackages, code) {
  const entries = array(expectedGoPackages, code, "expected Go packages", { nonempty: true });
  const seen = new Set();
  return entries
    .map((entry, index) => {
      record(entry, code, `expected Go packages[${index}]`);
      const keys = Object.keys(entry).sort();
      if (
        JSON.stringify(keys) !== JSON.stringify(["name", "version"]) &&
        JSON.stringify(keys) !== JSON.stringify(["ecosystem", "name", "version"])
      ) {
        fail(code, `expected Go packages[${index}] keys are not exact`);
      }
      const ecosystem = entry.ecosystem ?? "Go";
      if (ecosystem !== "Go") fail(code, `expected Go packages[${index}] is not Go`);
      const name = nonemptyString(entry.name, code, `expected Go packages[${index}].name`);
      const version = nonemptyString(entry.version, code, `expected Go packages[${index}].version`);
      const identity = `${ecosystem}\0${name}\0${version}`;
      if (seen.has(identity)) fail(code, `expected Go package ${name}@${version} is duplicated`);
      seen.add(identity);
      return { identity, ecosystem, name, version };
    })
    .sort(compareIdentity);
}

export function deriveOsvScannerProjection(
  raw,
  { expectedGoPackages, expectedSourcePath, claimedCounts } = {},
) {
  const code = "AEN_D1A_OSV_RAW_INVALID";
  const value = record(
    parseJsonDocument(raw, OSV_MAX_BYTES, code, "OSV Scanner JSON"),
    code,
    "OSV Scanner JSON",
  );
  exactKeys(value, ["results", "experimental_config"], code, "OSV Scanner JSON");
  const experimental = record(value.experimental_config, code, "OSV experimental_config");
  exactKeys(experimental, ["licenses"], code, "OSV experimental_config");
  const licenses = record(experimental.licenses, code, "OSV license configuration");
  exactKeys(licenses, ["summary", "allowlist"], code, "OSV license configuration");
  if (licenses.summary !== false || licenses.allowlist !== null) {
    fail(code, "OSV experimental license behavior differs from the pinned invocation");
  }

  const expected = expectedGoInventory(expectedGoPackages, code);
  nonemptyString(expectedSourcePath, code, "expected OSV lockfile path");
  const packages = [];
  const packageIdentities = new Set();
  const vulnerabilityRecords = new Map();
  const vulnerabilityDetails = new Map();
  const vulnerablePackages = [];
  let vulnerablePackageCount = 0;
  let groupCount = 0;
  const results = array(value.results, code, "OSV results", { nonempty: true });
  if (results.length !== 1) {
    fail(code, "OSV output must contain exactly the bound Go lockfile result");
  }
  for (const [resultIndex, resultValue] of results.entries()) {
    const result = record(resultValue, code, `OSV results[${resultIndex}]`);
    exactKeys(result, ["source", "packages"], code, `OSV results[${resultIndex}]`);
    const source = record(result.source, code, `OSV results[${resultIndex}].source`);
    exactKeys(source, ["path", "type"], code, `OSV results[${resultIndex}].source`);
    // osv-scanner 2.x resolves -L to an absolute path in JSON output. Accept the bound
    // capsule-relative lockfile either exactly or as the absolute path suffix.
    const boundLockfile =
      source.path === expectedSourcePath ||
      (typeof source.path === "string" && source.path.endsWith(`/${expectedSourcePath}`));
    if (!boundLockfile || source.type !== "lockfile") {
      fail(code, "OSV source must be the exact bound Go lockfile");
    }

    for (const [packageIndex, packageValue] of array(
      result.packages,
      code,
      `OSV results[${resultIndex}].packages`,
      { nonempty: true },
    ).entries()) {
      const packageResult = record(
        packageValue,
        code,
        `OSV results[${resultIndex}].packages[${packageIndex}]`,
      );
      const packageKeys = Object.keys(packageResult).sort();
      const cleanKeys = ["package"];
      const vulnerableKeys = ["groups", "package", "vulnerabilities"];
      if (
        JSON.stringify(packageKeys) !== JSON.stringify(cleanKeys) &&
        JSON.stringify(packageKeys) !== JSON.stringify(vulnerableKeys)
      ) {
        fail(code, "OSV package result has missing or unknown keys");
      }
      const descriptor = record(packageResult.package, code, "OSV package descriptor");
      exactKeys(descriptor, ["name", "version", "ecosystem"], code, "OSV package descriptor");
      if (descriptor.ecosystem !== "Go") fail(code, "OSV package ecosystem must be Go");
      const name = nonemptyString(descriptor.name, code, "OSV package name");
      const version = nonemptyString(descriptor.version, code, "OSV package version");
      const identity = `Go\0${name}\0${version}`;
      if (packageIdentities.has(identity))
        fail(code, `OSV package ${name}@${version} is duplicated`);
      packageIdentities.add(identity);
      packages.push({ identity, ecosystem: "Go", name, version });

      if (packageKeys.length === 1) continue;
      vulnerablePackageCount += 1;
      const packageVulnerabilities = new Set();
      const packageDetails = [];
      for (const [vulnerabilityIndex, vulnerability] of array(
        packageResult.vulnerabilities,
        code,
        `OSV vulnerabilities for ${name}`,
        { nonempty: true },
      ).entries()) {
        const id = validateOsvEntry(
          vulnerability,
          code,
          `OSV vulnerability ${name}[${vulnerabilityIndex}]`,
        );
        const serialized = JSON.stringify(vulnerability);
        const existing = vulnerabilityRecords.get(id);
        if ((existing !== undefined && existing !== serialized) || packageVulnerabilities.has(id)) {
          fail(code, `OSV vulnerability ${id} is duplicated or conflicting`);
        }
        vulnerabilityRecords.set(id, serialized);
        const detail = projectGoOsvDetail(vulnerability, name, version, code);
        const existingDetail = vulnerabilityDetails.get(id);
        if (
          existingDetail !== undefined &&
          JSON.stringify(existingDetail) !== JSON.stringify(detail)
        ) {
          fail(code, `OSV vulnerability ${id} has conflicting package detail`);
        }
        vulnerabilityDetails.set(id, detail);
        packageDetails.push(detail);
        packageVulnerabilities.add(id);
      }
      const groupedIds = new Set();
      const projectedGroups = [];
      for (const [groupIndex, groupValue] of array(
        packageResult.groups,
        code,
        `OSV groups for ${name}`,
        { nonempty: true },
      ).entries()) {
        const group = record(groupValue, code, `OSV groups for ${name}[${groupIndex}]`);
        exactKeys(group, ["ids", "aliases", "max_severity"], code, "OSV group");
        groupCount += 1;
        for (const id of array(group.ids, code, "OSV group ids", { nonempty: true })) {
          nonemptyString(id, code, "OSV group id", IDENTIFIER);
          if (!packageVulnerabilities.has(id) || groupedIds.has(id)) {
            fail(code, `OSV group id ${id} is missing or duplicated`);
          }
          groupedIds.add(id);
        }
        const aliases = new Set();
        for (const alias of array(group.aliases, code, "OSV group aliases", { nonempty: true })) {
          nonemptyString(alias, code, "OSV group alias", IDENTIFIER);
          if (aliases.has(alias)) fail(code, `OSV group alias ${alias} is duplicated`);
          aliases.add(alias);
        }
        if (typeof group.max_severity !== "string" || group.max_severity.length > 64) {
          fail(code, "OSV group max_severity is invalid");
        }
        projectedGroups.push({
          ids: [...group.ids],
          aliases: [...group.aliases],
          maxSeverity: group.max_severity,
        });
      }
      if (groupedIds.size !== packageVulnerabilities.size) {
        fail(code, `OSV groups do not reconcile vulnerability IDs for ${name}`);
      }
      vulnerablePackages.push({
        ecosystem: "Go",
        name,
        version,
        vulnerabilityIds: [...packageVulnerabilities].sort(),
        groups: projectedGroups,
        affectedImports: [
          ...new Set(packageDetails.flatMap((entry) => entry.affectedImports)),
        ].sort(),
      });
    }
  }

  packages.sort(compareIdentity);
  if (JSON.stringify(packages) !== JSON.stringify(expected)) {
    fail(code, "OSV Go package inventory differs from the exact selected go.mod inventory");
  }
  const counts = {
    resultCount: results.length,
    packageCount: packages.length,
    vulnerablePackageCount,
    vulnerabilityCount: vulnerabilityRecords.size,
    groupCount,
  };
  verifyClaims(counts, claimedCounts, Object.keys(counts), code, "OSV Scanner");
  return {
    scanner: "osv-scanner",
    format: "json-v2.4",
    ...counts,
    packages: packages.map(({ ecosystem, name, version }) => ({ ecosystem, name, version })),
    vulnerabilityIds: [...vulnerabilityRecords.keys()].sort(),
    vulnerabilities: [...vulnerabilityDetails.values()].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
    vulnerablePackages: vulnerablePackages.sort((left, right) =>
      `${left.name}\0${left.version}`.localeCompare(`${right.name}\0${right.version}`),
    ),
  };
}

function parseJsonObjectStream(raw) {
  const code = "AEN_D1A_GOVULNCHECK_RAW_INVALID";
  const text = rawText(raw, GOVULNCHECK_MAX_BYTES, code, "govulncheck JSON stream");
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
      if (depth === 0) {
        fail(code, "govulncheck JSON stream contains trailing or non-object input");
      }
      quoted = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth < 0) fail(code, "govulncheck JSON stream has an unmatched closing brace");
      if (depth === 0) {
        try {
          values.push(JSON.parse(text.slice(start, index + 1)));
        } catch {
          fail(code, "govulncheck JSON stream contains malformed JSON");
        }
        if (values.length > MAX_COLLECTION_ENTRIES) {
          fail(code, "govulncheck JSON stream contains too many messages");
        }
      }
    } else if (depth === 0 && !/\s/u.test(character)) {
      fail(code, "govulncheck JSON stream contains trailing or non-object input");
    }
  }
  if (quoted || depth !== 0 || values.length === 0) {
    fail(code, "govulncheck JSON stream is empty or incomplete");
  }
  return values;
}

function validateGovulnSbom(value, code) {
  allowedKeys(
    value,
    ["go_version", "modules", "roots"],
    ["go_version", "modules", "roots"],
    code,
    "govulncheck SBOM",
  );
  nonemptyString(value.go_version, code, "govulncheck SBOM go_version");
  const moduleIdentities = new Set();
  const modules = array(value.modules, code, "govulncheck SBOM modules", { nonempty: true }).map(
    (moduleValue, index) => {
      const module = record(moduleValue, code, `govulncheck SBOM modules[${index}]`);
      allowedKeys(module, ["path", "version"], ["path"], code, "govulncheck SBOM module");
      const modulePath = nonemptyString(module.path, code, "govulncheck SBOM module path");
      optionalString(module.version, code, "govulncheck SBOM module version");
      const version = module.version ?? "";
      const identity = `${modulePath}\0${version}`;
      if (moduleIdentities.has(identity))
        fail(code, `govulncheck SBOM repeats ${modulePath}@${version}`);
      moduleIdentities.add(identity);
      return { identity, path: modulePath, version };
    },
  );
  const roots = new Set();
  for (const root of array(value.roots, code, "govulncheck SBOM roots", { nonempty: true })) {
    nonemptyString(root, code, "govulncheck SBOM root");
    if (roots.has(root)) fail(code, `govulncheck SBOM root ${root} is duplicated`);
    roots.add(root);
  }
  return { modules: modules.sort(compareIdentity), roots: [...roots].sort() };
}

function expectedGovulnInventory(expectedModules, expectedGoVersion, code) {
  const modules = array(expectedModules, code, "expected govulncheck modules", {
    nonempty: true,
  }).map((entry, index) => {
    record(entry, code, `expected govulncheck modules[${index}]`);
    exactKeys(entry, ["path", "version"], code, `expected govulncheck modules[${index}]`);
    const modulePath = nonemptyString(
      entry.path,
      code,
      `expected govulncheck modules[${index}].path`,
    );
    const version = nonemptyString(
      entry.version,
      code,
      `expected govulncheck modules[${index}].version`,
    );
    return { identity: `${modulePath}\0${version}`, path: modulePath, version };
  });
  if (new Set(modules.map((entry) => entry.identity)).size !== modules.length) {
    fail(code, "expected govulncheck module inventory contains a duplicate");
  }
  const mainModules = modules.filter((entry) => entry.version === "(devel)");
  if (mainModules.length !== 1) {
    fail(code, "expected binary module inventory must contain exactly one (devel) main module");
  }
  if (modules.some((entry) => entry.path === "stdlib")) {
    fail(code, "expected binary module inventory must not contain the govulncheck stdlib entry");
  }
  const stdlib = {
    identity: `stdlib\0${expectedGoVersion}`,
    path: "stdlib",
    version: expectedGoVersion,
  };
  return {
    // Binary-mode govulncheck models the standard library explicitly and roots the SBOM at the
    // main module, while go version -m roots the compiled package and omits stdlib.
    modules: [...modules, stdlib].sort(compareIdentity),
    roots: [mainModules[0].path],
  };
}

function validateGovulnFrame(value, code, label) {
  const frame = record(value, code, label);
  allowedKeys(
    frame,
    ["module", "version", "package", "function", "receiver", "position"],
    ["module"],
    code,
    label,
  );
  const module = nonemptyString(frame.module, code, `${label}.module`);
  for (const field of ["version", "package", "function", "receiver"]) {
    optionalString(frame[field], code, `${label}.${field}`);
  }
  if (frame.position !== undefined) {
    fail(code, "binary-mode govulncheck findings must not contain source positions");
  }
  const packagePath = frame.package ?? "";
  const functionName = frame.function ?? "";
  const receiver = frame.receiver ?? "";
  if ((functionName || receiver) && (!packagePath || !functionName)) {
    fail(code, "govulncheck symbol finding lacks package/function identity");
  }
  const level = functionName ? "symbol" : packagePath ? "package" : "module";
  return {
    module,
    version: frame.version ?? "",
    package: packagePath,
    function: functionName,
    receiver,
    level,
  };
}

export function deriveGovulncheckProjection(
  raw,
  {
    expectedScannerVersion,
    expectedDatabase,
    expectedDatabaseModified,
    expectedGoVersion,
    expectedModules,
    claimedCounts,
  } = {},
) {
  const code = "AEN_D1A_GOVULNCHECK_RAW_INVALID";
  nonemptyString(expectedScannerVersion, code, "expected govulncheck scanner version");
  nonemptyString(expectedDatabase, code, "expected govulncheck database");
  nonemptyString(expectedDatabaseModified, code, "expected govulncheck database timestamp");
  nonemptyString(expectedGoVersion, code, "expected govulncheck Go version");
  const expectedInventory = expectedGovulnInventory(expectedModules, expectedGoVersion, code);
  const messages = parseJsonObjectStream(raw);
  let config = null;
  let sbom = null;
  let progressCount = 0;
  const osvRecords = new Map();
  const findings = [];
  const findingIdentities = new Set();

  for (const [index, messageValue] of messages.entries()) {
    const message = record(messageValue, code, `govulncheck message[${index}]`);
    const keys = Object.keys(message);
    if (keys.length !== 1 || !["config", "progress", "SBOM", "osv", "finding"].includes(keys[0])) {
      fail(code, `govulncheck message[${index}] has an unknown or ambiguous type`);
    }
    const kind = keys[0];
    if (index === 0 && kind !== "config") fail(code, "govulncheck config must be first");
    if (index > 0 && kind === "config") fail(code, "govulncheck config may occur only once");
    if (kind === "config") {
      const value = record(message.config, code, "govulncheck config");
      allowedKeys(
        value,
        [
          "protocol_version",
          "scanner_name",
          "scanner_version",
          "db",
          "db_last_modified",
          "go_version",
          "scan_level",
          "scan_mode",
        ],
        ["protocol_version", "scanner_name", "scanner_version", "db", "scan_level", "scan_mode"],
        code,
        "govulncheck config",
      );
      if (
        value.protocol_version !== "v1.0.0" ||
        value.scanner_name !== "govulncheck" ||
        value.scanner_version !== expectedScannerVersion ||
        value.db !== expectedDatabase ||
        value.db_last_modified !== expectedDatabaseModified ||
        value.scan_level !== "symbol" ||
        value.scan_mode !== "binary"
      ) {
        fail(code, "govulncheck config is not the pinned binary symbol scan");
      }
      nonemptyString(value.scanner_version, code, "govulncheck scanner version");
      nonemptyString(value.db, code, "govulncheck database");
      nonemptyString(value.db_last_modified, code, "govulncheck database timestamp");
      optionalString(value.go_version, code, "govulncheck Go version");
      config = value;
    } else if (kind === "progress") {
      const value = record(message.progress, code, `govulncheck progress[${progressCount}]`);
      allowedKeys(value, ["time", "message"], ["message"], code, "govulncheck progress");
      nonemptyString(value.message, code, "govulncheck progress message");
      optionalString(value.time, code, "govulncheck progress timestamp");
      progressCount += 1;
    } else if (kind === "SBOM") {
      if (sbom) fail(code, "govulncheck SBOM may occur only once");
      sbom = validateGovulnSbom(message.SBOM, code);
    } else if (kind === "osv") {
      const id = validateOsvEntry(message.osv, code, `govulncheck OSV[${osvRecords.size}]`);
      const serialized = JSON.stringify(message.osv);
      const existing = osvRecords.get(id);
      if (existing !== undefined && existing !== serialized) {
        fail(code, `govulncheck OSV ${id} has conflicting duplicate records`);
      }
      osvRecords.set(id, serialized);
    } else {
      const value = record(message.finding, code, `govulncheck finding[${findings.length}]`);
      allowedKeys(
        value,
        ["osv", "fixed_version", "trace"],
        ["osv", "trace"],
        code,
        "govulncheck finding",
      );
      const osv = nonemptyString(value.osv, code, "govulncheck finding OSV", IDENTIFIER);
      optionalString(value.fixed_version, code, "govulncheck fixed version");
      const trace = array(value.trace, code, "govulncheck finding trace", { nonempty: true });
      if (trace.length !== 1) fail(code, "binary govulncheck finding must contain one frame");
      const frame = validateGovulnFrame(trace[0], code, "govulncheck finding frame");
      const finding = { osv, fixedVersion: value.fixed_version ?? "", ...frame };
      const identity = JSON.stringify(finding);
      if (findingIdentities.has(identity)) fail(code, `govulncheck finding ${osv} is duplicated`);
      findingIdentities.add(identity);
      findings.push(finding);
    }
  }
  if (!config || !sbom || progressCount === 0) {
    fail(code, "govulncheck stream requires config, SBOM, and progress evidence");
  }
  if (
    sbom.modules.length !== expectedInventory.modules.length ||
    JSON.stringify(sbom.modules) !== JSON.stringify(expectedInventory.modules) ||
    JSON.stringify(sbom.roots) !== JSON.stringify(expectedInventory.roots)
  ) {
    fail(code, "govulncheck SBOM differs from the exact expected binary module inventory");
  }
  const observedGoVersion = messages.find((message) => Object.hasOwn(message, "SBOM"))?.SBOM
    ?.go_version;
  if (observedGoVersion !== expectedGoVersion) {
    fail(code, "govulncheck SBOM Go version differs from the built binary");
  }
  const moduleVersions = new Map(sbom.modules.map((entry) => [entry.path, entry.version]));
  for (const finding of findings) {
    if (!osvRecords.has(finding.osv)) {
      fail(code, `govulncheck finding ${finding.osv} has no matching OSV record`);
    }
    const selectedVersion = moduleVersions.get(finding.module);
    if (selectedVersion === undefined || (finding.version && finding.version !== selectedVersion)) {
      fail(code, `govulncheck finding ${finding.osv} is outside the binary SBOM`);
    }
  }
  const counts = {
    messageCount: messages.length,
    progressCount,
    moduleCount: sbom.modules.length,
    osvEntryCount: osvRecords.size,
    findingCount: findings.length,
    moduleFindingCount: findings.filter((entry) => entry.level === "module").length,
    packageFindingCount: findings.filter((entry) => entry.level === "package").length,
    symbolFindingCount: findings.filter((entry) => entry.level === "symbol").length,
  };
  verifyClaims(counts, claimedCounts, Object.keys(counts), code, "govulncheck");
  return {
    scanner: "govulncheck",
    protocolVersion: config.protocol_version,
    scannerVersion: config.scanner_version,
    database: config.db,
    databaseModified: config.db_last_modified,
    goVersion: observedGoVersion,
    scanLevel: config.scan_level,
    scanMode: config.scan_mode,
    ...counts,
    roots: sbom.roots,
    modules: sbom.modules.map(({ path: modulePath, version }) => ({ path: modulePath, version })),
    osvIds: [...osvRecords.keys()].sort(),
    findings: findings.sort((left, right) =>
      JSON.stringify(left).localeCompare(JSON.stringify(right)),
    ),
  };
}

const GITLEAKS_FINDING_KEYS = [
  "RuleID",
  "Description",
  "StartLine",
  "EndLine",
  "StartColumn",
  "EndColumn",
  "Match",
  "Secret",
  "File",
  "SymlinkFile",
  "Commit",
  "Entropy",
  "Author",
  "Email",
  "Date",
  "Message",
  "Tags",
  "Fingerprint",
];

export function deriveGitleaksProjection(raw, { requireClean = true, claimedFindingCount } = {}) {
  const code = "AEN_D1A_GITLEAKS_RAW_INVALID";
  const value = parseJsonDocument(raw, GITLEAKS_MAX_BYTES, code, "Gitleaks JSON");
  const findings = array(value, code, "Gitleaks JSON");
  const fingerprints = new Set();
  for (const [index, findingValue] of findings.entries()) {
    const finding = record(findingValue, code, `Gitleaks finding[${index}]`);
    exactKeys(finding, GITLEAKS_FINDING_KEYS, code, `Gitleaks finding[${index}]`);
    for (const field of ["RuleID", "Description", "File", "Fingerprint"]) {
      nonemptyString(finding[field], code, `Gitleaks finding[${index}].${field}`);
    }
    for (const field of ["SymlinkFile", "Commit", "Author", "Email", "Date", "Message"]) {
      optionalString(finding[field], code, `Gitleaks finding[${index}].${field}`);
    }
    for (const field of ["StartLine", "EndLine", "StartColumn", "EndColumn"]) {
      if (!Number.isSafeInteger(finding[field]) || finding[field] < 0) {
        fail(code, `Gitleaks finding[${index}].${field} is invalid`);
      }
    }
    if (!Number.isFinite(finding.Entropy) || finding.Entropy < 0) {
      fail(code, `Gitleaks finding[${index}].Entropy is invalid`);
    }
    if (finding.Secret !== "REDACTED" || !finding.Match.includes("REDACTED")) {
      fail(code, "Gitleaks finding output is not fully redacted");
    }
    for (const tag of array(finding.Tags, code, `Gitleaks finding[${index}].Tags`)) {
      nonemptyString(tag, code, `Gitleaks finding[${index}] tag`);
    }
    if (fingerprints.has(finding.Fingerprint)) {
      fail(code, `Gitleaks fingerprint ${finding.Fingerprint} is duplicated`);
    }
    fingerprints.add(finding.Fingerprint);
  }
  const projection = {
    scanner: "gitleaks",
    findingCount: findings.length,
    fingerprints: [...fingerprints].sort(),
  };
  if (claimedFindingCount !== undefined) {
    verifyClaims(
      projection,
      { findingCount: claimedFindingCount },
      ["findingCount"],
      code,
      "Gitleaks",
    );
  }
  if (requireClean && findings.length !== 0) {
    fail("AEN_D1A_SECRET_FINDINGS", `Gitleaks reported ${findings.length} finding(s)`);
  }
  return projection;
}

function validateSpdxChecksum(value, code, label) {
  const checksum = record(value, code, label);
  exactKeys(checksum, ["algorithm", "checksumValue"], code, label);
  nonemptyString(checksum.algorithm, code, `${label}.algorithm`);
  nonemptyString(checksum.checksumValue, code, `${label}.checksumValue`, /^[a-fA-F0-9]{32,128}$/u);
}

function goPurl(reference, code, label) {
  const match = /^pkg:golang\/([^?#]+)@([^?#]+)(?:[?#].*)?$/u.exec(reference);
  if (!match) return null;
  try {
    return { name: decodeURIComponent(match[1]), version: decodeURIComponent(match[2]) };
  } catch {
    fail(code, `${label} contains invalid percent encoding`);
  }
}

function differencePaths(left, right, prefix = "") {
  if (Object.is(left, right)) return [];
  if (
    !left ||
    !right ||
    typeof left !== "object" ||
    typeof right !== "object" ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return [prefix];
  }
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].flatMap((key) =>
    differencePaths(left[key], right[key], prefix ? `${prefix}.${key}` : key),
  );
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map((entry) => stableJson(entry));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableJson(value[key])]),
    );
  }
  return value;
}

export function canonicalizeSyftSpdx(raw, { expectedDocumentName, expectedBinarySha256 } = {}) {
  const code = "AEN_D1A_SYFT_SPDX_INVALID";
  const value = record(
    parseJsonDocument(raw, SYFT_SPDX_MAX_BYTES, code, "Syft SPDX JSON"),
    code,
    "Syft SPDX JSON",
  );
  // Syft 1.48.0 omits hasExtractedLicensingInfos when the document has no LicenseRefs
  // (observed on minimal binaries such as aen-process-probe). Treat the field as optional and
  // normalize absence to an empty extracted-license inventory without weakening present-shape checks.
  allowedKeys(
    value,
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
    [
      "SPDXID",
      "spdxVersion",
      "name",
      "dataLicense",
      "documentNamespace",
      "creationInfo",
      "packages",
      "files",
      "relationships",
    ],
    code,
    "Syft SPDX JSON",
  );
  if (
    value.SPDXID !== "SPDXRef-DOCUMENT" ||
    value.spdxVersion !== "SPDX-2.3" ||
    value.dataLicense !== "CC0-1.0"
  ) {
    fail(code, "Syft output is not the pinned SPDX 2.3 document shape");
  }
  nonemptyString(expectedDocumentName, code, "expected Syft document name");
  assertString(expectedBinarySha256, /^[a-f0-9]{64}$/u, "expected Syft binary SHA-256");
  if (value.name !== expectedDocumentName) {
    fail(code, "Syft document name differs from the bound binary subject");
  }
  nonemptyString(value.documentNamespace, code, "Syft SPDX documentNamespace");
  if (
    value.documentNamespace !== CANONICAL_SYFT_DOCUMENT_NAMESPACE &&
    !/^https:\/\/anchore\.com\/syft\/file\/[A-Za-z0-9._-]+-[0-9a-f-]{36}$/u.test(
      value.documentNamespace,
    )
  ) {
    fail(code, "Syft document namespace is neither pinned raw Syft output nor canonical output");
  }

  const creationInfo = record(value.creationInfo, code, "Syft SPDX creationInfo");
  exactKeys(
    creationInfo,
    ["licenseListVersion", "creators", "created"],
    code,
    "Syft SPDX creationInfo",
  );
  if (creationInfo.licenseListVersion !== "3.28") {
    fail(code, "Syft SPDX license-list version differs from the pinned scanner output");
  }
  assertString(creationInfo.created, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u, "Syft created");
  if (
    JSON.stringify(creationInfo.creators) !==
    JSON.stringify(["Organization: Anchore, Inc", "Tool: syft-1.48.0"])
  ) {
    fail(code, "Syft SPDX creator identity differs from the pinned scanner");
  }

  const packageInventory = [];
  const moduleInventory = [];
  const packageIds = new Set();
  const moduleIds = new Set();
  const packageAllowedKeys = [
    "SPDXID",
    "annotations",
    "attributionTexts",
    "builtDate",
    "checksums",
    "copyrightText",
    "description",
    "downloadLocation",
    "externalRefs",
    "filesAnalyzed",
    "hasFiles",
    "homepage",
    "licenseComments",
    "licenseConcluded",
    "licenseDeclared",
    "licenseInfoFromFiles",
    "name",
    "originator",
    "packageFileName",
    "packageVerificationCode",
    "primaryPackagePurpose",
    "releaseDate",
    "sourceInfo",
    "summary",
    "supplier",
    "validUntilDate",
    "versionInfo",
  ];
  for (const [index, packageValue] of array(value.packages, code, "Syft SPDX packages", {
    nonempty: true,
  }).entries()) {
    const pkg = record(packageValue, code, `Syft SPDX package[${index}]`);
    allowedKeys(
      pkg,
      packageAllowedKeys,
      ["SPDXID", "name", "versionInfo", "licenseConcluded", "licenseDeclared"],
      code,
      `Syft SPDX package[${index}]`,
    );
    const spdxId = nonemptyString(
      pkg.SPDXID,
      code,
      `Syft SPDX package[${index}].SPDXID`,
      SPDX_IDENTIFIER,
    );
    const name = nonemptyString(pkg.name, code, `Syft SPDX package[${index}].name`);
    const version = nonemptyString(
      pkg.versionInfo,
      code,
      `Syft SPDX package[${index}].versionInfo`,
    );
    const licenseConcluded = nonemptyString(
      pkg.licenseConcluded,
      code,
      `Syft SPDX package[${index}].licenseConcluded`,
    );
    const licenseDeclared = nonemptyString(
      pkg.licenseDeclared,
      code,
      `Syft SPDX package[${index}].licenseDeclared`,
    );
    const licenseInfoFromFiles = array(
      pkg.licenseInfoFromFiles ?? [],
      code,
      `Syft SPDX package[${index}].licenseInfoFromFiles`,
    ).map((entry, licenseIndex) =>
      nonemptyString(
        entry,
        code,
        `Syft SPDX package[${index}].licenseInfoFromFiles[${licenseIndex}]`,
      ),
    );
    if (packageIds.has(spdxId)) fail(code, `Syft SPDX package ${spdxId} is duplicated`);
    packageIds.add(spdxId);
    if (pkg.checksums !== undefined) {
      for (const [checksumIndex, checksum] of array(
        pkg.checksums,
        code,
        `Syft SPDX package[${index}].checksums`,
      ).entries()) {
        validateSpdxChecksum(
          checksum,
          code,
          `Syft SPDX package[${index}].checksums[${checksumIndex}]`,
        );
      }
    }
    packageInventory.push({
      identity: spdxId,
      spdxId,
      name,
      version,
      licenseConcluded,
      licenseDeclared,
      licenseInfoFromFiles,
    });

    for (const [referenceIndex, referenceValue] of array(
      pkg.externalRefs ?? [],
      code,
      `Syft SPDX package[${index}].externalRefs`,
    ).entries()) {
      const reference = record(referenceValue, code, `Syft SPDX externalRef[${referenceIndex}]`);
      exactKeys(
        reference,
        ["referenceCategory", "referenceType", "referenceLocator"],
        code,
        `Syft SPDX externalRef[${referenceIndex}]`,
      );
      for (const field of ["referenceCategory", "referenceType", "referenceLocator"]) {
        nonemptyString(reference[field], code, `Syft SPDX externalRef[${referenceIndex}].${field}`);
      }
      if (reference.referenceType !== "purl") continue;
      const parsed = goPurl(reference.referenceLocator, code, "Syft SPDX purl");
      if (!parsed) continue;
      const purlMatchesPackage =
        parsed.name === name &&
        (parsed.version === version || (name === "stdlib" && version === `go${parsed.version}`));
      if (!purlMatchesPackage) {
        fail(code, `Syft Go purl differs from package ${name}@${version}`);
      }
      const identity = `${name}\0${version}`;
      if (moduleIds.has(identity)) fail(code, `Syft Go module ${name}@${version} is duplicated`);
      moduleIds.add(identity);
      moduleInventory.push({
        identity,
        name,
        version,
        spdxId,
        licenseConcluded,
        licenseDeclared,
        licenseInfoFromFiles,
      });
    }
  }
  if (moduleInventory.length === 0) fail(code, "Syft SPDX contains no Go module inventory");
  const fileIds = new Set();
  let exactBinaryChecksumCount = 0;
  for (const [index, fileValue] of array(value.files, code, "Syft SPDX files", {
    nonempty: true,
  }).entries()) {
    const file = record(fileValue, code, `Syft SPDX file[${index}]`);
    allowedKeys(
      file,
      [
        "fileName",
        "SPDXID",
        "fileTypes",
        "checksums",
        "licenseConcluded",
        "licenseInfoInFiles",
        "copyrightText",
        "noticeText",
        "fileContributors",
        "attributionTexts",
      ],
      ["fileName", "SPDXID", "checksums"],
      code,
      `Syft SPDX file[${index}]`,
    );
    const fileName = nonemptyString(file.fileName, code, `Syft SPDX file[${index}].fileName`);
    const fileId = nonemptyString(
      file.SPDXID,
      code,
      `Syft SPDX file[${index}].SPDXID`,
      SPDX_IDENTIFIER,
    );
    if (fileIds.has(fileId)) fail(code, `Syft SPDX file ${fileId} is duplicated`);
    fileIds.add(fileId);
    for (const [checksumIndex, checksum] of array(
      file.checksums,
      code,
      `Syft SPDX file[${index}].checksums`,
      { nonempty: true },
    ).entries()) {
      validateSpdxChecksum(checksum, code, `Syft SPDX file[${index}].checksums[${checksumIndex}]`);
      if (
        fileName === expectedDocumentName &&
        checksum.algorithm === "SHA256" &&
        checksum.checksumValue.toLowerCase() === expectedBinarySha256
      ) {
        exactBinaryChecksumCount += 1;
      }
    }
  }
  if (exactBinaryChecksumCount !== 1) {
    fail(code, "Syft SPDX does not bind exactly one file to the binary SHA-256");
  }
  const extractedLicenses = [];
  const extractedById = new Map();
  const extractedInfos =
    value.hasExtractedLicensingInfos === undefined ? [] : value.hasExtractedLicensingInfos;
  for (const [index, extractedValue] of array(
    extractedInfos,
    code,
    "Syft SPDX extracted licenses",
  ).entries()) {
    const extracted = record(extractedValue, code, `Syft SPDX extracted license[${index}]`);
    exactKeys(
      extracted,
      ["licenseId", "extractedText", "name", "seeAlsos"],
      code,
      `Syft SPDX extracted license[${index}]`,
    );
    const licenseId = nonemptyString(
      extracted.licenseId,
      code,
      `Syft SPDX extracted license[${index}].licenseId`,
      /^LicenseRef-[a-f0-9]{64}$/u,
    );
    const extractedText = nonemptyString(
      extracted.extractedText,
      code,
      `Syft SPDX extracted license[${index}].extractedText`,
    );
    const digest = sha256(Buffer.from(extractedText, "utf8"));
    if (
      licenseId !== `LicenseRef-${digest}` ||
      extracted.name !== `sha256:${digest}` ||
      extractedById.has(licenseId)
    ) {
      fail(code, `Syft extracted license ${licenseId} is not content-addressed and unique`);
    }
    const seeAlsos = array(
      extracted.seeAlsos,
      code,
      `Syft SPDX extracted license[${index}].seeAlsos`,
      { nonempty: true },
    ).map((entry, seeAlsoIndex) => {
      const value = nonemptyString(
        entry,
        code,
        `Syft SPDX extracted license[${index}].seeAlsos[${seeAlsoIndex}]`,
      );
      if (!value.startsWith("file://$GOPATH/pkg/mod/") || value.includes("..")) {
        fail(code, `Syft extracted license ${licenseId} has a noncanonical source locator`);
      }
      return value;
    });
    const projection = {
      licenseId,
      textBytes: Buffer.byteLength(extractedText, "utf8"),
      textSha256: digest,
      seeAlsos,
    };
    extractedById.set(licenseId, projection);
    extractedLicenses.push(projection);
  }
  const usedLicenseRefs = new Set();
  for (const pkg of packageInventory) {
    for (const value of [pkg.licenseConcluded, pkg.licenseDeclared, ...pkg.licenseInfoFromFiles]) {
      for (const match of value.matchAll(/LicenseRef-[a-f0-9]{64}/gu)) {
        usedLicenseRefs.add(match[0]);
      }
    }
  }
  if (
    [...usedLicenseRefs].some((licenseId) => !extractedById.has(licenseId)) ||
    [...extractedById].some(([licenseId]) => !usedLicenseRefs.has(licenseId))
  ) {
    fail(code, "Syft LicenseRef expressions and extracted license texts do not reconcile");
  }
  array(value.relationships, code, "Syft SPDX relationships");

  const canonical = JSON.parse(JSON.stringify(value));
  canonical.creationInfo.created = CANONICAL_SYFT_CREATED;
  canonical.documentNamespace = CANONICAL_SYFT_DOCUMENT_NAMESPACE;
  const differences = differencePaths(value, canonical).sort();
  const allowedDifferences = new Set(["creationInfo.created", "documentNamespace"]);
  if (differences.some((entry) => !allowedDifferences.has(entry))) {
    fail(code, "Syft canonicalization changed a field outside timestamp and namespace");
  }
  const stableCanonical = stableJson(canonical);
  packageInventory.sort(compareIdentity);
  moduleInventory.sort(compareIdentity);
  return {
    canonicalDocument: stableCanonical,
    canonicalJson: `${JSON.stringify(stableCanonical)}\n`,
    projection: {
      scanner: "syft",
      format: "spdx-json@2.3",
      packageCount: packageInventory.length,
      moduleCount: moduleInventory.length,
      packages: packageInventory.map(stripInternalIdentity),
      modules: moduleInventory.map(stripInternalIdentity),
      extractedLicenses: extractedLicenses.sort((left, right) =>
        left.licenseId.localeCompare(right.licenseId),
      ),
    },
  };
}
