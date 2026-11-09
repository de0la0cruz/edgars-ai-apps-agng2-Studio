import { Buffer } from "node:buffer";
import path from "node:path";
import { URL, fileURLToPath, pathToFileURL } from "node:url";

import { assertExactKeys, fail, sha256 } from "./lib.mjs";
import { canonicalizeSyftSpdx, deriveGovulncheckProjection } from "./scanner-projections.mjs";
import { RELEASE_HELPER_BINARIES } from "./release-binaries.mjs";
import { verifyExactHelperInvocationReceipt } from "./verify-scanner-evidence.mjs";

const ERROR = "AEN_D1A_HELPER_SCANNER_EVIDENCE_INVALID";
const GOVULN_SCANNER_VERSION = "v0.0.0";
const GOVULN_DATABASE_MODIFIED = "2026-07-27T20:14:16Z";
const GOVULN_DATABASE_LOCATOR = "file://${CAPSULE}/databases/govuln/db";
const GOVULN_DATABASE_SUFFIX = "/databases/govuln/db";
const GOVULN_MAX_BYTES = 64 * 1024 * 1024;

function exactBuffer(value, label, { empty = false } = {}) {
  if (!Buffer.isBuffer(value) || (!empty && value.byteLength === 0)) {
    fail(ERROR, `${label} must be a${empty ? "" : " nonempty"} Buffer`);
  }
  return Buffer.from(value);
}

function result(value, name, allowedStatuses, scannerCapsuleReceipt, binaryIdentity) {
  assertExactKeys(value, ["status", "stdout", "stderr", "invocationReceipt"], `${name} result`);
  if (!allowedStatuses.includes(value.status)) {
    fail(ERROR, `${name} status is outside the exact allowlist`);
  }
  const stdout = exactBuffer(value.stdout, `${name} stdout`);
  const stderr = exactBuffer(value.stderr, `${name} stderr`, { empty: true });
  const invocationReceipt = exactBuffer(value.invocationReceipt, `${name} invocation receipt`);
  if (stderr.byteLength !== 0) fail(ERROR, `${name} emitted non-evidence stderr`);
  const parsed = verifyExactHelperInvocationReceipt({
    name,
    invocationReceipt,
    scannerCapsuleReceipt,
  });
  const subjectPath = `subjects/${binaryIdentity.name}`;
  const subjects = parsed.value.trackedFiles.filter((entry) => entry.relativePath === subjectPath);
  if (
    subjects.length !== 1 ||
    subjects[0].bytes !== binaryIdentity.bytes ||
    subjects[0].sha256 !== binaryIdentity.sha256 ||
    subjects[0].destinationMode !== 0o700
  ) {
    fail(ERROR, `${name} invocation does not bind the exact helper binary bytes`);
  }
  return { status: value.status, stdout, invocationReceipt };
}

function observedGovulnDatabaseUri(raw) {
  if (!Buffer.isBuffer(raw) || raw.byteLength === 0 || raw.byteLength > GOVULN_MAX_BYTES) {
    fail(ERROR, "govuln database execution output is not a bounded nonempty Buffer");
  }
  const text = raw.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(raw) || text.includes("\0") || text.includes("\r")) {
    fail(ERROR, "govuln database execution output is not canonical UTF-8");
  }
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  let end = -1;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (start === -1) {
      if (/\s/u.test(character)) continue;
      if (character !== "{") {
        fail(ERROR, "govuln database execution config is not the first JSON object");
      }
      start = index;
      depth = 1;
      continue;
    }
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === "{") depth += 1;
    else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }
  if (start === -1 || end === -1 || quoted || depth !== 0) {
    fail(ERROR, "govuln database execution config is incomplete");
  }
  let first;
  try {
    first = JSON.parse(text.slice(start, end));
  } catch {
    fail(ERROR, "govuln database execution config is malformed");
  }
  if (
    first === null ||
    typeof first !== "object" ||
    Array.isArray(first) ||
    JSON.stringify(Object.keys(first)) !== JSON.stringify(["config"]) ||
    first.config === null ||
    typeof first.config !== "object" ||
    Array.isArray(first.config) ||
    typeof first.config.db !== "string"
  ) {
    fail(ERROR, "govuln database execution config is not schema-exact");
  }
  const value = first.config.db;
  let parsed;
  let filesystemPath;
  try {
    parsed = new URL(value);
    filesystemPath = fileURLToPath(parsed);
  } catch {
    fail(ERROR, "govuln database execution URI is invalid");
  }
  if (
    parsed.protocol !== "file:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.hostname !== "" ||
    parsed.port !== "" ||
    parsed.search !== "" ||
    parsed.hash !== "" ||
    !path.isAbsolute(filesystemPath) ||
    path.normalize(filesystemPath) !== filesystemPath ||
    !filesystemPath.endsWith(GOVULN_DATABASE_SUFFIX) ||
    pathToFileURL(filesystemPath).href !== value
  ) {
    fail(ERROR, "govuln database execution URI is not a canonical local capsule locator");
  }
  return value;
}

function govulnDatabaseExecution(raw, invocationReceipt, scannerCapsuleReceipt, expectedUri) {
  const observedUri = observedGovulnDatabaseUri(raw);
  if (expectedUri !== undefined && observedUri !== expectedUri) {
    fail(ERROR, "govuln output did not use the authoritative execution database URI");
  }
  // Finalization relocates the capsule, so retain only an opaque execution-time binding. The
  // original URI remains in owner-private raw scanner output and is never copied into evidence.
  const executionIdentitySha256 = sha256(
    Buffer.from(
      JSON.stringify({
        locator: GOVULN_DATABASE_LOCATOR,
        executionUriSha256: sha256(Buffer.from(observedUri, "utf8")),
        invocationReceiptSha256: sha256(invocationReceipt),
        scannerCapsuleReceiptSha256: sha256(scannerCapsuleReceipt),
      }),
      "utf8",
    ),
  );
  return Object.freeze({
    observedUri,
    evidence: Object.freeze({
      locator: GOVULN_DATABASE_LOCATOR,
      executionIdentitySha256,
    }),
  });
}

function normalizedGovulnProjection(raw, graph, databaseExecution) {
  const projection = deriveGovulncheckProjection(raw, {
    expectedScannerVersion: GOVULN_SCANNER_VERSION,
    expectedDatabase: databaseExecution.observedUri,
    expectedDatabaseModified: GOVULN_DATABASE_MODIFIED,
    expectedGoVersion: graph.goVersion,
    expectedModules: graph.modules,
  });
  return Object.freeze({ ...projection, database: "PINNED_OFFLINE_GO_VULNDB" });
}

export function deriveHelperBinaryScannerEvidence({
  helpers,
  executionDatabaseUri,
  scannerCapsuleReceipt,
}) {
  if (
    !Array.isArray(helpers) ||
    helpers.length !== RELEASE_HELPER_BINARIES.length ||
    (executionDatabaseUri !== undefined && typeof executionDatabaseUri !== "string") ||
    !Buffer.isBuffer(scannerCapsuleReceipt)
  ) {
    fail(ERROR, "helper scanner context is incomplete");
  }
  const entries = helpers.map((helper, index) => {
    const descriptor = RELEASE_HELPER_BINARIES[index];
    assertExactKeys(helper, ["name", "binary", "graph", "syft", "govuln"], `helper[${index}]`);
    if (helper.name !== descriptor.name || !Buffer.isBuffer(helper.binary)) {
      fail(ERROR, `helper[${index}] identity is not canonical`);
    }
    assertExactKeys(
      helper.graph,
      ["goVersion", "modules", "roots", "packages"],
      `${helper.name} graph`,
    );
    if (
      helper.graph.goVersion !== "go1.25.12" ||
      JSON.stringify(helper.graph.roots) !== JSON.stringify([descriptor.root]) ||
      !Array.isArray(helper.graph.modules) ||
      helper.graph.modules.length === 0 ||
      !Array.isArray(helper.graph.packages) ||
      !helper.graph.packages.includes(descriptor.root)
    ) {
      fail(ERROR, `${helper.name} compiled graph is invalid`);
    }
    const binaryIdentity = Object.freeze({
      name: helper.name,
      bytes: helper.binary.byteLength,
      sha256: sha256(helper.binary),
    });
    const syft = result(
      helper.syft,
      `syft-${helper.name}`,
      [0],
      scannerCapsuleReceipt,
      binaryIdentity,
    );
    const govuln = result(
      helper.govuln,
      `govuln-${helper.name}`,
      [0, 3],
      scannerCapsuleReceipt,
      binaryIdentity,
    );
    const databaseExecution = govulnDatabaseExecution(
      govuln.stdout,
      govuln.invocationReceipt,
      scannerCapsuleReceipt,
      executionDatabaseUri,
    );
    const binarySha256 = binaryIdentity.sha256;
    const sbom = canonicalizeSyftSpdx(syft.stdout, {
      expectedDocumentName: helper.name,
      expectedBinarySha256: binarySha256,
    });
    const advisory = normalizedGovulnProjection(govuln.stdout, helper.graph, databaseExecution);
    return Object.freeze({
      name: helper.name,
      package: descriptor.package,
      binary: Object.freeze({ bytes: helper.binary.byteLength, sha256: binarySha256 }),
      graph: helper.graph,
      sbom: Object.freeze({
        raw: Object.freeze({ bytes: syft.stdout.byteLength, sha256: sha256(syft.stdout) }),
        invocationReceiptSha256: sha256(syft.invocationReceipt),
        canonical: sbom.canonicalDocument,
        canonicalSha256: sha256(Buffer.from(sbom.canonicalJson, "utf8")),
      }),
      advisory: Object.freeze({
        status: govuln.status,
        raw: Object.freeze({ bytes: govuln.stdout.byteLength, sha256: sha256(govuln.stdout) }),
        invocationReceiptSha256: sha256(govuln.invocationReceipt),
        databaseExecution: databaseExecution.evidence,
        projection: advisory,
      }),
    });
  });
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.helper-binary-scanner-evidence.v1",
    status: "HELPER_BINARIES_SCANNED_AND_BYTE_BOUND_NON_ACTIVATING",
    helpers: Object.freeze(entries),
    rawScannerOutputCommitted: false,
    activationAuthority: "NONE",
  });
}

export function verifyHelperBinaryScannerEvidence(candidate, context) {
  const expected = deriveHelperBinaryScannerEvidence(context);
  if (JSON.stringify(candidate) !== JSON.stringify(expected)) {
    fail(ERROR, "helper scanner evidence differs from exact private raw inputs");
  }
  return expected;
}

export function deriveGovulnDatabaseExecutionIdentityForTestOnly({
  raw,
  invocationReceipt,
  scannerCapsuleReceipt,
  expectedUri,
}) {
  return govulnDatabaseExecution(
    exactBuffer(raw, "test govuln output"),
    exactBuffer(invocationReceipt, "test invocation receipt"),
    exactBuffer(scannerCapsuleReceipt, "test scanner capsule receipt"),
    expectedUri,
  ).evidence;
}
