#!/usr/bin/env node

import { Buffer } from "node:buffer";
import { fileURLToPath, pathToFileURL } from "node:url";
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  GIT_OBJECT_PATTERN,
  SHA256_PATTERN,
  assertExactKeys,
  assertPositiveInteger,
  assertString,
  canonicalContextArchive,
  fail,
  inventoryRegularFiles,
  inventoryRegularFilesWithBodies,
  parseJsonFile,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
  validateRelativePath,
} from "./lib.mjs";
import {
  deriveBuildLineageSha256,
  verifyBuilderNodeInspect,
  verifyBuildkitMetadata,
  verifyBuildxProjection,
  verifyIndependentBuildLineage,
} from "./execute-builds.mjs";
import { assertBuildPlanCurrent } from "./plan-builds.mjs";
import { verifySourceLock } from "./verify-source-lock.mjs";
import { verifyStaticContract } from "./verify-static.mjs";
import { runVerifiedGo, verifyHostToolchain } from "./verify-host-toolchain.mjs";
import {
  PINNED_DATABASE_ARCHIVES,
  PINNED_SCANNER_TOOLS,
  SCANNER_EXECUTION_ORDER,
  SCANNER_ORDER,
} from "./scanner-capsule.mjs";
import { loadLicenseInputContract } from "./license-capsule.mjs";
import { canonicalizeSyftSpdx } from "./scanner-projections.mjs";
import { verifyClosedScannerEvidence } from "./verify-scanner-evidence.mjs";
import { verifyResolvedScannerPolicy } from "./verify-scanner-policy.mjs";
import { verifyCompletedScannerState } from "./finalize-scanner-state.mjs";
import {
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES,
  BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
  BUILDER_IMAGE_PUBLIC_RESULT_FILES,
} from "./builder-image-public-result-files.mjs";
import { verifyCompletedBuilderImageState } from "./finalize-builder-image-state.mjs";
import { BUILDER_IMAGE_PUBLIC_IN_IMAGE_LOCATORS } from "./builder-image-projections.mjs";
import {
  deriveReleaseSecurityClosureFromComponents,
  verifyReleaseSecurityClosure,
} from "./release-security-closure.mjs";
import { RELEASE_BINARIES, RELEASE_HELPER_BINARIES, releaseBinary } from "./release-binaries.mjs";
import { verifyHelperBinaryScannerEvidence } from "./helper-binary-evidence.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const MANIFEST_NAME = "evidence-manifest.v1.json";
const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const CONTEXT_RELEASE_FILES = [
  "aen/release/Dockerfile.d1a",
  "aen/release/Dockerfile.d1a.dockerignore",
  "aen/release/cmd/source-verify/main.go",
  "aen/release/contracts/d1a-release-contract.v1.json",
  "aen/release/contracts/scanner-policy.v1.json",
];
const DOCKERFILE_BINDING_COPY = "aen/release/contracts/Dockerfile.d1a.bound";
const SCANNER_RESULTS_DIRECTORY = "scanner-results";
const SCANNER_CAPSULE_DIRECTORY = "capsule";
const ORIGINAL_GOVULN_EXECUTION_CAPSULE_ROOT_ENV = "AEN_D1A_ORIGINAL_GOVULN_EXECUTION_CAPSULE_ROOT";
const PRIVATE_SCANNER_RAW_FILES = Object.freeze({
  syft: "raw-syft-spdx.json",
  "syft-aen-process-probe": "raw-syft-aen-process-probe-spdx.json",
  "syft-aen-provision": "raw-syft-aen-provision-spdx.json",
  osv: "raw-osv.json",
  govuln: "raw-govuln.json",
  "govuln-aen-process-probe": "raw-govuln-aen-process-probe.json",
  "govuln-aen-provision": "raw-govuln-aen-provision.json",
  gitleaks: "raw-gitleaks.json",
});
const COMMITTED_SCANNER_FILES = Object.freeze([
  "binary.sbom.spdx.json",
  "closed-scanner-evidence.v1.json",
  "helper-binary-scanner-evidence.v1.json",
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
const PRIVATE_SCANNER_RESULT_FILES = Object.freeze(
  [...COMMITTED_SCANNER_FILES, ...Object.values(PRIVATE_SCANNER_RAW_FILES)].sort(),
);
const BUILDER_IMAGE_PUBLIC_RESULT_SET = new Set(BUILDER_IMAGE_PUBLIC_RESULT_FILES);
const BUILDER_IMAGE_COMPLETION_MARKER = "completed-builder-image-state.v1.json";
const FORBIDDEN_MODULES = [
  "github.com/cosmos/cosmos-sdk",
  "github.com/cosmos/evm",
  "github.com/cosmos/go-ethereum",
  "github.com/ethereum/go-ethereum",
  "github.com/cosmos/ibc-go",
  "github.com/libp2p/go-libp2p",
  "github.com/pion",
  "github.com/quic-go",
];
const REQUIRED_DIRECT_MODULES = new Map([
  ["github.com/cometbft/cometbft", "v1.0.1"],
  ["github.com/cometbft/cometbft/api", "v1.0.0"],
  ["golang.org/x/sys", "v0.46.0"],
]);
const REQUIRED_REMEDIATION_MODULES = new Map([
  ["golang.org/x/crypto", "v0.53.0"],
  ["golang.org/x/net", "v0.55.0"],
  ["google.golang.org/grpc", "v1.79.3"],
]);
const REQUIRED_SELECTED_MODULES = new Map([
  ...REQUIRED_DIRECT_MODULES,
  ...REQUIRED_REMEDIATION_MODULES,
]);

export function assertNoEvidencePublicationState(evidenceDirectory, stage = "evidence acceptance") {
  const root = path.resolve(evidenceDirectory);
  const basename = path.basename(root);
  if (/^\..+\.pending$/u.test(basename)) {
    fail("AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE", `pending evidence blocks ${stage}`);
  }
  const parent = path.dirname(root);
  const claimPath = path.join(parent, `.${basename}.claim.v1.json`);
  const pendingPath = path.join(parent, `.${basename}.pending`);
  const present = (value) => {
    try {
      lstatSync(value);
      return true;
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
  };
  if (present(claimPath) || present(pendingPath)) {
    fail("AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE", `active evidence publication blocks ${stage}`);
  }
}

function forbiddenModulePath(value) {
  return (
    typeof value === "string" &&
    FORBIDDEN_MODULES.some((module) => value === module || value.startsWith(`${module}/`))
  );
}

function parseCapturedJson(captured, name) {
  const entry = captured.get(name);
  if (!entry) fail("AEN_D1A_EVIDENCE_INVALID", `${name} is missing`);
  try {
    return JSON.parse(entry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_EVIDENCE_INVALID", `${name} is not valid JSON`);
  }
}

function assertNonnegativeInteger(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail("AEN_RELEASE_SCHEMA_INVALID", `${label} must be a nonnegative safe integer`);
  }
}

function verifySourceBinding(value, manifest) {
  assertExactKeys(
    value,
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
    "source binding",
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.source-binding.v1" ||
    value.status !== "CLEAN_COMMITTED_SOURCE_BOUND" ||
    value.builderPlatform !== "linux/arm64/v8" ||
    value.runtimePlatform !== "darwin/arm64" ||
    value.cgoEnabled !== false ||
    value.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", "source binding state is not release eligible");
  }
  for (const field of ["sourceCommit", "sourceTree"]) {
    assertString(value[field], GIT_OBJECT_PATTERN, `source binding ${field}`);
    if (value[field] !== manifest[field]) {
      fail("AEN_D1A_EVIDENCE_INVALID", `${field} differs between source binding and manifest`);
    }
  }
  for (const field of [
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
    assertString(value[field], SHA256_PATTERN, `source binding ${field}`);
  }
  if (value.sourceSetSha256 !== manifest.sourceSetSha256) {
    fail("AEN_D1A_EVIDENCE_INVALID", "source set differs between source binding and manifest");
  }
}

function compareSourceBinding(actual, expected) {
  for (const field of [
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
  ]) {
    if (actual[field] !== expected[field]) {
      fail(
        "AEN_D1A_SOURCE_BINDING_MISMATCH",
        `evidence ${field} differs from the release checkout`,
      );
    }
  }
}

function expectedBuildContext(repository, sourceBinding) {
  const node = inventoryRegularFilesWithBodies(path.join(repository, "aen/node"));
  const nodeSource = node
    .filter((entry) => entry.path !== "source-lock.v1.json")
    .map(({ path: filePath, bytes, sha256: digest }) => ({
      path: filePath,
      bytes,
      sha256: digest,
    }));
  if (
    sourceSetDigest(nodeSource) !== sourceBinding.sourceSetSha256 ||
    node.find((entry) => entry.path === "source-lock.v1.json")?.sha256 !==
      sourceBinding.sourceLockSha256
  ) {
    fail("AEN_D1A_SOURCE_BINDING_MISMATCH", "checkout changed while deriving build contexts");
  }
  const captured = node.map((entry) => ({
    path: `aen/node/${entry.path}`,
    body: entry.body,
  }));
  const releaseDigests = new Map([
    ["aen/release/Dockerfile.d1a", sourceBinding.dockerfileSha256],
    ["aen/release/contracts/d1a-release-contract.v1.json", sourceBinding.releaseContractSha256],
    ["aen/release/cmd/source-verify/main.go", sourceBinding.releaseVerifierSha256],
    ["aen/release/contracts/scanner-policy.v1.json", sourceBinding.scannerPolicySha256],
  ]);
  for (const relative of CONTEXT_RELEASE_FILES) {
    const { body } = readStableRegularFile(path.join(repository, relative));
    const digest = sha256(body);
    if (releaseDigests.has(relative) && releaseDigests.get(relative) !== digest) {
      fail("AEN_D1A_SOURCE_BINDING_MISMATCH", `${relative} changed while deriving contexts`);
    }
    captured.push({ path: relative, body });
  }
  const dockerfile = captured.find((entry) => entry.path === "aen/release/Dockerfile.d1a");
  if (!dockerfile) fail("AEN_D1A_BUILD_CONTEXT_INVALID", "Dockerfile context input is missing");
  captured.push({ ...dockerfile, path: DOCKERFILE_BINDING_COPY });
  captured.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const files = captured.map((entry) => ({
    path: entry.path,
    bytes: entry.body.byteLength,
    sha256: sha256(entry.body),
  }));
  const archive = canonicalContextArchive(captured);
  if (sha256(archive) !== sourceBinding.contextArchiveSha256) {
    fail("AEN_D1A_SOURCE_BINDING_MISMATCH", "canonical context archive differs from source");
  }
  return {
    files,
    contextSetSha256: sourceSetDigest(files),
    archiveBytes: archive.byteLength,
    archiveSha256: sha256(archive),
  };
}

function verifyBuildContexts(value, sourceBinding, expected, planSha256) {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "kind",
      "status",
      "sourceCommit",
      "sourceTree",
      "sourceSetSha256",
      "planSha256",
      "contexts",
      "activationAuthority",
    ],
    "build contexts",
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.build-contexts.v1" ||
    value.status !== "TWO_CLOSED_CONTEXTS_MATERIALIZED_NOT_BUILT" ||
    value.activationAuthority !== "NONE" ||
    value.planSha256 !== planSha256 ||
    !Array.isArray(value.contexts) ||
    value.contexts.length !== 2
  ) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", "build-context receipt identity is invalid");
  }
  for (const field of ["sourceCommit", "sourceTree", "sourceSetSha256"]) {
    if (value[field] !== sourceBinding[field]) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `build-context ${field} differs from source`);
    }
  }
  const contextSets = new Map();
  for (const [index, context] of value.contexts.entries()) {
    const lane = index === 0 ? "A" : "B";
    assertExactKeys(
      context,
      ["lane", "path", "contextSetSha256", "archivePath", "archiveBytes", "archiveSha256", "files"],
      `build context ${lane}`,
    );
    if (
      context.lane !== lane ||
      context.path !== `context-${lane.toLowerCase()}` ||
      context.contextSetSha256 !== expected.contextSetSha256 ||
      context.archivePath !== `context-${lane.toLowerCase()}.tar` ||
      context.archiveBytes !== expected.archiveBytes ||
      context.archiveSha256 !== expected.archiveSha256 ||
      !Array.isArray(context.files)
    ) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `build context ${lane} identity is invalid`);
    }
    const projected = context.files.map((entry, fileIndex) => {
      assertExactKeys(entry, ["path", "bytes", "sha256"], `context ${lane} files[${fileIndex}]`);
      validateRelativePath(entry.path, "", `context ${lane} files[${fileIndex}].path`);
      assertNonnegativeInteger(entry.bytes, `context ${lane} files[${fileIndex}].bytes`);
      assertString(entry.sha256, SHA256_PATTERN, `context ${lane} files[${fileIndex}].sha256`);
      return entry;
    });
    if (JSON.stringify(projected) !== JSON.stringify(expected.files)) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `build context ${lane} is not the exact checkout`);
    }
    if (sourceSetDigest(projected) !== context.contextSetSha256) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `build context ${lane} digest is invalid`);
    }
    contextSets.set(lane, {
      contextSetSha256: context.contextSetSha256,
      archiveSha256: context.archiveSha256,
    });
  }
  return contextSets;
}

export function verifyMachO(binary, stat, label) {
  if (binary.byteLength < 1024 * 1024) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} is implausibly short for the AEN node`);
  }
  if (
    binary.readUInt32LE(0) !== 0xfeedfacf ||
    binary.readUInt32LE(4) !== 0x0100000c ||
    binary.readUInt32LE(12) !== 2
  ) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} is not a Darwin arm64 Mach-O executable`);
  }
  if ((stat.mode & 0o111n) === 0n) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} is not executable`);
  }
  const commandCount = binary.readUInt32LE(16);
  const commandBytes = binary.readUInt32LE(20);
  if (
    commandCount === 0 ||
    commandCount > 4096 ||
    commandBytes < 8 ||
    32 + commandBytes > binary.length
  ) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has an invalid Mach-O command table`);
  }
  let offset = 32;
  let segmentCount = 0;
  for (let index = 0; index < commandCount; index += 1) {
    if (offset + 8 > 32 + commandBytes) {
      fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has a truncated Mach-O command`);
    }
    const command = binary.readUInt32LE(offset);
    const size = binary.readUInt32LE(offset + 4);
    if (size < 8 || size % 4 !== 0 || offset + size > 32 + commandBytes) {
      fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has an invalid Mach-O command size`);
    }
    if (command === 0x19) segmentCount += 1;
    offset += size;
  }
  if (offset !== 32 + commandBytes || segmentCount === 0) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} lacks a closed Mach-O segment table`);
  }
}

function machoName(binary, offset) {
  const end = binary.indexOf(0, offset);
  const limit = offset + 16;
  return binary.subarray(offset, end >= offset && end < limit ? end : limit).toString("ascii");
}

export function readGoBuildIdFromMachO(binary, label = "aend") {
  const commandCount = binary.readUInt32LE(16);
  const commandBytes = binary.readUInt32LE(20);
  const commandsEnd = 32 + commandBytes;
  let commandOffset = 32;
  let text = null;
  for (let commandIndex = 0; commandIndex < commandCount; commandIndex += 1) {
    const command = binary.readUInt32LE(commandOffset);
    const commandSize = binary.readUInt32LE(commandOffset + 4);
    if (command === 0x19) {
      if (commandSize < 72) {
        fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has a truncated segment command`);
      }
      const sectionCount = binary.readUInt32LE(commandOffset + 64);
      if (72 + sectionCount * 80 > commandSize) {
        fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has a truncated section table`);
      }
      for (let sectionIndex = 0; sectionIndex < sectionCount; sectionIndex += 1) {
        const sectionOffset = commandOffset + 72 + sectionIndex * 80;
        if (machoName(binary, sectionOffset) !== "__text") continue;
        const size = binary.readBigUInt64LE(sectionOffset + 40);
        const fileOffset = binary.readUInt32LE(sectionOffset + 48);
        if (size > BigInt(Number.MAX_SAFE_INTEGER)) {
          fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} __text size is unsafe`);
        }
        const end = fileOffset + Number(size);
        if (end < fileOffset || end > binary.byteLength) {
          fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} __text lies outside the binary`);
        }
        text = binary.subarray(fileOffset, Math.min(end, fileOffset + 32 * 1024));
      }
    }
    commandOffset += commandSize;
  }
  if (commandOffset !== commandsEnd || text === null) {
    fail("AEN_D1A_BINARY_FORMAT_INVALID", `${label} has no canonical __text section`);
  }
  const prefix = Buffer.from('\xff Go build ID: "', "latin1");
  const suffix = Buffer.from('"\n \xff', "latin1");
  const start = text.indexOf(prefix);
  if (start < 0) return "";
  const valueStart = start + prefix.byteLength;
  const end = text.indexOf(suffix, valueStart);
  if (end < 0) {
    fail("AEN_D1A_BINARY_METADATA_INVALID", `${label} contains a malformed Go build ID`);
  }
  const value = text.subarray(valueStart, end);
  const decoded = value.toString("utf8");
  if (!Buffer.from(decoded, "utf8").equals(value)) {
    fail("AEN_D1A_BINARY_METADATA_INVALID", `${label} Go build ID is not canonical UTF-8`);
  }
  return decoded;
}

function normalizeGoVersionM(value) {
  const lines = value.replaceAll("\r\n", "\n").trimEnd().split("\n");
  if (lines.length === 0 || !lines[0].includes(":")) {
    fail("AEN_D1A_BINARY_METADATA_INVALID", "go version -m output has no binary header");
  }
  lines[0] = `binary:${lines[0].slice(lines[0].indexOf(":") + 1)}`;
  return `${lines.join("\n")}\n`;
}

function inspectCapturedBinaryWithTrustedGo(binary) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "agng-aen-binary-inspect-"));
  const binaryPath = path.join(directory, "aend");
  try {
    writeFileSync(binaryPath, binary, { flag: "wx", mode: 0o700 });
    const output = runVerifiedGo(["version", "-m", binaryPath]).output;
    return normalizeGoVersionM(output);
  } catch {
    fail("AEN_D1A_BINARY_METADATA_INVALID", "trusted Go rejected the manifest-bound binary bytes");
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

function capturedEntry(captured, filePath) {
  const entry = captured.get(filePath);
  if (!entry) fail("AEN_D1A_EVIDENCE_INVALID", `${filePath} is missing from captured evidence`);
  return entry;
}

function parseJsonStream(body, label) {
  const text = body.toString("utf8");
  const values = [];
  let start = -1;
  let depth = 0;
  let string = false;
  let escape = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (string) {
      if (escape) escape = false;
      else if (character === "\\") escape = true;
      else if (character === '"') string = false;
      continue;
    }
    if (character === '"') {
      string = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth < 0) fail("AEN_D1A_EVIDENCE_INVALID", `${label} has unbalanced JSON`);
      if (depth === 0) {
        try {
          values.push(JSON.parse(text.slice(start, index + 1)));
        } catch {
          fail("AEN_D1A_EVIDENCE_INVALID", `${label} contains invalid JSON`);
        }
      }
    } else if (depth === 0 && !/\s/u.test(character)) {
      fail("AEN_D1A_EVIDENCE_INVALID", `${label} contains data outside JSON objects`);
    }
  }
  if (depth !== 0 || string || values.length === 0) {
    fail("AEN_D1A_EVIDENCE_INVALID", `${label} is incomplete`);
  }
  return values;
}

function verifyCompileBinding(binding, sourceBinding) {
  assertExactKeys(
    binding,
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
      "goToolchain",
      "builderPlatform",
      "runtimePlatform",
      "cgoEnabled",
      "activationAuthority",
    ],
    "compile binding",
  );
  if (
    binding.schemaVersion !== 1 ||
    binding.kind !== "agng.aen.d1a.compile-binding.v1" ||
    binding.status !== "COPIED_CONTEXT_VERIFIED_BEFORE_COMPILE" ||
    binding.goToolchain !== "go1.25.12" ||
    binding.builderPlatform !== "linux/arm64/v8" ||
    binding.runtimePlatform !== "darwin/arm64" ||
    binding.cgoEnabled !== false ||
    binding.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", "compile binding identity is invalid");
  }
  const mapping = {
    sourceCommit: "sourceCommit",
    sourceTree: "sourceTree",
    sourceSetSha256: "sourceSetSha256",
    sourceLockSha256: "sourceLockSha256",
    contextArchiveSha256: "contextArchiveSha256",
    dockerfileSha256: "dockerfileSha256",
    releaseContractSha256: "releaseContractSha256",
    releaseVerifierSha256: "releaseVerifierSha256",
    scannerPolicySha256: "scannerPolicySha256",
    goModSha256: "goModSha256",
    goSumSha256: "goSumSha256",
  };
  for (const [bindingField, sourceField] of Object.entries(mapping)) {
    if (binding[bindingField] !== sourceBinding[sourceField]) {
      fail("AEN_D1A_EVIDENCE_INVALID", `compile binding ${bindingField} differs from source`);
    }
  }
}

function verifyGoModuleEdit(value) {
  if (
    !value ||
    value.Module?.Path !== "github.com/de0la0cruz/agng-corpus-architect/aen/node" ||
    value.Go !== "1.25.0" ||
    value.Toolchain !== "go1.25.12" ||
    (Array.isArray(value.Replace) ? value.Replace.length !== 0 : value.Replace != null) ||
    (Array.isArray(value.Exclude) ? value.Exclude.length !== 0 : value.Exclude != null) ||
    (Array.isArray(value.Retract) ? value.Retract.length !== 0 : value.Retract != null) ||
    (Array.isArray(value.Tool) ? value.Tool.length !== 0 : value.Tool != null) ||
    (Array.isArray(value.Ignore) ? value.Ignore.length !== 0 : value.Ignore != null) ||
    !Array.isArray(value.Require)
  ) {
    fail("AEN_D1A_GO_MODULE_INVALID", "go mod edit output violates the native module contract");
  }
  const direct = value.Require.filter((requirement) => requirement?.Indirect !== true);
  const allVersions = new Map();
  for (const requirement of value.Require) {
    if (
      typeof requirement?.Path !== "string" ||
      typeof requirement?.Version !== "string" ||
      allVersions.has(requirement.Path)
    ) {
      fail("AEN_D1A_GO_MODULE_INVALID", "go.mod contains an invalid or duplicate requirement");
    }
    allVersions.set(requirement.Path, requirement.Version);
  }
  const directVersions = new Map(
    direct.map((requirement) => [requirement?.Path, requirement?.Version]),
  );
  if (
    direct.length !== REQUIRED_DIRECT_MODULES.size ||
    directVersions.size !== REQUIRED_DIRECT_MODULES.size ||
    [...REQUIRED_DIRECT_MODULES].some(
      ([modulePath, version]) => directVersions.get(modulePath) !== version,
    ) ||
    [...REQUIRED_REMEDIATION_MODULES].some(
      ([modulePath, version]) =>
        allVersions.get(modulePath) !== version ||
        value.Require.find((requirement) => requirement.Path === modulePath)?.Indirect !== true,
    )
  ) {
    fail(
      "AEN_D1A_GO_MODULE_INVALID",
      "the exact CometBFT v1 direct boundary and reviewed remediation floors are required",
    );
  }
  for (const requirement of value.Require) {
    if (forbiddenModulePath(requirement?.Path)) {
      fail("AEN_D1A_GO_MODULE_INVALID", `forbidden module ${requirement.Path} is present`);
    }
  }
}

function verifyTrustedBinaryCompiledGraph(metadata, descriptor) {
  const lines = metadata.trimEnd().split("\n");
  if (lines[0] !== "binary: go1.25.12") {
    fail("AEN_D1A_BINARY_METADATA_INVALID", "actual binary does not identify Go 1.25.12");
  }
  const dependencies = new Map();
  const settings = new Map();
  let binaryRoot = null;
  let replaced = false;
  for (const line of lines.slice(1)) {
    const fields = line.trimStart().split("\t");
    if (fields[0] === "path") {
      if (fields.length !== 2 || binaryRoot !== null) {
        fail("AEN_D1A_BINARY_METADATA_INVALID", "actual binary root metadata is ambiguous");
      }
      binaryRoot = fields[1];
    }
    if (fields[0] === "dep" && fields.length >= 3) {
      if (dependencies.has(fields[1])) {
        fail("AEN_D1A_BINARY_METADATA_INVALID", `actual binary repeats dependency ${fields[1]}`);
      }
      dependencies.set(fields[1], fields[2]);
    }
    if (fields[0] === "build" && fields.length === 2) {
      const separator = fields[1].indexOf("=");
      const key = separator < 0 ? fields[1] : fields[1].slice(0, separator);
      if (settings.has(key)) {
        fail("AEN_D1A_BINARY_METADATA_INVALID", `actual binary repeats build setting ${key}`);
      }
      settings.set(key, fields[1]);
    }
    if (fields[0] === "=>") replaced = true;
  }
  const profile = descriptor?.compiledDependencyProfile;
  const expectedDependencies = new Set(profile);
  if (
    typeof descriptor?.root !== "string" ||
    !Array.isArray(profile) ||
    profile.length === 0 ||
    expectedDependencies.size !== profile.length ||
    [...expectedDependencies].some((dependency) => !REQUIRED_SELECTED_MODULES.has(dependency))
  ) {
    fail("AEN_D1A_RELEASE_CONTRACT_INVALID", "release binary dependency profile is invalid");
  }
  if (
    binaryRoot !== descriptor.root ||
    [...REQUIRED_SELECTED_MODULES].some(([dependency, version]) =>
      expectedDependencies.has(dependency)
        ? dependencies.get(dependency) !== version
        : dependencies.has(dependency),
    ) ||
    replaced
  ) {
    fail(
      "AEN_D1A_BINARY_METADATA_INVALID",
      `actual ${descriptor.name} binary dependency lineage is invalid`,
    );
  }
  for (const dependency of dependencies.keys()) {
    if (forbiddenModulePath(dependency)) {
      fail("AEN_D1A_BINARY_METADATA_INVALID", `actual binary includes forbidden ${dependency}`);
    }
  }
  return settings;
}

function verifyTrustedBinaryMetadata(metadata, descriptor) {
  const settings = verifyTrustedBinaryCompiledGraph(metadata, descriptor);
  const expectedSettings = [
    "-buildmode=exe",
    "-compiler=gc",
    "-trimpath=true",
    "CGO_ENABLED=0",
    "GOARCH=arm64",
    "GOOS=darwin",
    "GOARM64=v8.0",
  ].sort();
  const actualSettings = [...settings.values()].sort();
  if (JSON.stringify(actualSettings) !== JSON.stringify(expectedSettings)) {
    fail(
      "AEN_D1A_BINARY_METADATA_INVALID",
      "actual binary compiler, platform, or experiment settings are outside the reviewed allowlist",
    );
  }
  for (const forbidden of ["vcs", "vcs.revision", "vcs.time", "vcs.modified"]) {
    if (settings.has(forbidden)) {
      fail("AEN_D1A_BINARY_METADATA_INVALID", `actual binary unexpectedly embeds ${forbidden}`);
    }
  }
}

export function verifyTrustedBinaryCompiledGraphForTestOnly(metadata, binaryName) {
  verifyTrustedBinaryCompiledGraph(metadata, releaseBinary(binaryName));
}

function verifyBuild(
  value,
  expectedId,
  expectedContext,
  sourceBinding,
  captured,
  actualFiles,
  planBuild,
  planSha256,
  dockerfileBody,
) {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "kind",
      "status",
      "buildId",
      "builderIsolationId",
      "buildkitImage",
      "sourceCommit",
      "sourceTree",
      "sourceSetSha256",
      "planSha256",
      "contextSetSha256",
      "contextArchiveSha256",
      "builderPlatform",
      "runtimePlatform",
      "artifactKind",
      "cgoEnabled",
      "dependencyNetwork",
      "compileNetwork",
      "sharedCache",
      "binarySha256",
      "binaryBytes",
      "binaries",
      "binarySetSha256",
      "aendSha256FileSha256",
      "goBuildIdSha256",
      "compileBindingSha256",
      "goModEditSha256",
      "goModulesSha256",
      "goPackagesSha256",
      "goVersionMSha256",
      "buildkitMetadataSha256",
      "buildkitProvenanceSha256",
      "provenanceSidecarSha256",
      "provenanceMaterialsSha256",
      "provenanceSubjectsSha256",
      "buildkitRef",
      "createArgvSha256",
      "bootstrapArgvSha256",
      "inventoryArgvSha256",
      "nodeInspectArgvSha256",
      "buildArgvSha256",
      "removeArgvSha256",
      "buildxInspectSha256",
      "builderNodeSha256",
      "outputSetSha256",
      "outputSubjectSha256",
      "activationAuthority",
    ],
    `build ${expectedId}`,
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.build-record.v1" ||
    value.status !== "BUILD_COMPLETED_EVIDENCE_ONLY" ||
    value.buildId !== expectedId ||
    value.buildkitImage !==
      "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783" ||
    value.builderPlatform !== "linux/arm64/v8" ||
    value.runtimePlatform !== "darwin/arm64" ||
    value.artifactKind !== "NATIVE_MACH_O_BINARY" ||
    value.cgoEnabled !== false ||
    value.dependencyNetwork !== "default" ||
    value.compileNetwork !== "none" ||
    value.sharedCache !== false ||
    value.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} violates the build contract`);
  }
  assertString(
    value.builderIsolationId,
    /^[A-Za-z0-9._-]{8,128}$/u,
    `build ${expectedId} isolation`,
  );
  const expectedIsolation = planBuild.builder;
  if (value.builderIsolationId !== expectedIsolation) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} isolation identity is not canonical`);
  }
  assertPositiveInteger(value.binaryBytes, `build ${expectedId} binaryBytes`);
  if (!Array.isArray(value.binaries) || value.binaries.length !== RELEASE_BINARIES.length) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} binary inventory is incomplete`);
  }
  const binaries = value.binaries.map((binary, index) => {
    const descriptor = RELEASE_BINARIES[index];
    assertExactKeys(
      binary,
      [
        "name",
        "package",
        "bytes",
        "sha256",
        "sha256FileSha256",
        "goBuildIdSha256",
        "goPackagesSha256",
        "goVersionMSha256",
      ],
      `build ${expectedId} binaries[${index}]`,
    );
    if (binary.name !== descriptor.name || binary.package !== descriptor.package) {
      fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} binary order is not canonical`);
    }
    assertPositiveInteger(binary.bytes, `build ${expectedId} ${binary.name} bytes`);
    for (const field of [
      "sha256",
      "sha256FileSha256",
      "goBuildIdSha256",
      "goPackagesSha256",
      "goVersionMSha256",
    ]) {
      assertString(binary[field], SHA256_PATTERN, `build ${expectedId} ${binary.name} ${field}`);
    }
    if (binary.goBuildIdSha256 !== EMPTY_SHA256) {
      fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} ${binary.name} has a Go build ID`);
    }
    return binary;
  });
  if (
    value.binarySetSha256 !== sha256(Buffer.from(JSON.stringify(binaries), "utf8")) ||
    value.binarySha256 !== binaries[0].sha256 ||
    value.binaryBytes !== binaries[0].bytes
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} binary-set binding is invalid`);
  }
  for (const field of ["sourceCommit", "sourceTree", "sourceSetSha256"]) {
    if (value[field] !== sourceBinding[field]) {
      fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} ${field} is not source-bound`);
    }
  }
  if (
    value.planSha256 !== planSha256 ||
    value.contextSetSha256 !== expectedContext.contextSetSha256 ||
    value.contextArchiveSha256 !== expectedContext.archiveSha256
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} is not context-bound`);
  }
  for (const field of [
    "binarySha256",
    "binarySetSha256",
    "aendSha256FileSha256",
    "goBuildIdSha256",
    "compileBindingSha256",
    "goModEditSha256",
    "goModulesSha256",
    "goPackagesSha256",
    "goVersionMSha256",
    "buildkitMetadataSha256",
    "buildkitProvenanceSha256",
    "provenanceSidecarSha256",
    "provenanceMaterialsSha256",
    "provenanceSubjectsSha256",
    "createArgvSha256",
    "bootstrapArgvSha256",
    "inventoryArgvSha256",
    "nodeInspectArgvSha256",
    "buildArgvSha256",
    "removeArgvSha256",
    "buildxInspectSha256",
    "builderNodeSha256",
    "outputSetSha256",
    "outputSubjectSha256",
  ]) {
    assertString(value[field], SHA256_PATTERN, `build ${expectedId} ${field}`);
  }
  if (value.goBuildIdSha256 !== EMPTY_SHA256) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} contains a nonempty Go build ID`);
  }

  const lane = `build-${expectedId.toLowerCase()}`;
  const expectedArtifacts = [
    [`${lane}/aend`, value.binaryBytes, value.binarySha256],
    [`${lane}/aend.sha256`, null, value.aendSha256FileSha256],
    [`${lane}/compile-binding.v1.json`, null, value.compileBindingSha256],
    [`${lane}/go-build-id.txt`, 0, value.goBuildIdSha256],
    [`${lane}/go-mod-edit.json`, null, value.goModEditSha256],
    [`${lane}/go-modules.json`, null, value.goModulesSha256],
    [`${lane}/go-packages.json`, null, value.goPackagesSha256],
    [`${lane}/go-version-m.txt`, null, value.goVersionMSha256],
    [`${lane}/provenance.json`, null, value.provenanceSidecarSha256],
    [`${lane}.buildkit-metadata.json`, null, value.buildkitMetadataSha256],
  ];
  for (const [index, descriptor] of RELEASE_BINARIES.entries()) {
    const binary = binaries[index];
    expectedArtifacts.push(
      [`${lane}/${descriptor.name}`, binary.bytes, binary.sha256],
      [`${lane}/${descriptor.name}.sha256`, null, binary.sha256FileSha256],
      [`${lane}/${descriptor.buildIdFile}`, 0, binary.goBuildIdSha256],
      [`${lane}/${descriptor.packagesFile}`, null, binary.goPackagesSha256],
      [`${lane}/${descriptor.versionFile}`, null, binary.goVersionMSha256],
    );
  }
  for (const [filePath, bytes, digest] of expectedArtifacts) {
    const actual = actualFiles.find((entry) => entry.path === filePath);
    if (!actual || actual.sha256 !== digest || (bytes !== null && actual.bytes !== bytes)) {
      fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} artifact ${filePath} is not bound`);
    }
  }

  const hashOutput = capturedEntry(captured, `${lane}/aend.sha256`).body.toString("utf8");
  if (hashOutput !== `${value.binarySha256}  /out/aend\n`) {
    fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} sha256sum output is invalid`);
  }

  const binaryResult = capturedEntry(captured, `${lane}/aend`);
  verifyMachO(binaryResult.body, { mode: binaryResult.mode }, `${lane}/aend`);
  if (
    capturedEntry(captured, `${lane}/go-build-id.txt`).body.byteLength !== 0 ||
    readGoBuildIdFromMachO(binaryResult.body, `${lane}/aend`) !== ""
  ) {
    fail("AEN_D1A_BINARY_METADATA_INVALID", `build ${expectedId} embeds a Go build ID`);
  }
  verifyCompileBinding(
    parseCapturedJson(captured, `${lane}/compile-binding.v1.json`),
    sourceBinding,
  );
  verifyGoModuleEdit(parseCapturedJson(captured, `${lane}/go-mod-edit.json`));

  const modules = parseJsonStream(
    capturedEntry(captured, `${lane}/go-modules.json`).body,
    `${lane}/go-modules.json`,
  );
  const packages = parseJsonStream(
    capturedEntry(captured, `${lane}/go-packages.json`).body,
    `${lane}/go-packages.json`,
  );
  const moduleVersions = new Map();
  for (const module of modules) {
    if (typeof module?.Path !== "string" || moduleVersions.has(module.Path)) {
      fail("AEN_D1A_EVIDENCE_INVALID", `build ${expectedId} has an invalid module graph`);
    }
    moduleVersions.set(module.Path, module.Version);
  }
  if (
    [...REQUIRED_SELECTED_MODULES].some(
      ([modulePath, version]) => moduleVersions.get(modulePath) !== version,
    )
  ) {
    fail(
      "AEN_D1A_EVIDENCE_INVALID",
      `build ${expectedId} does not prove the exact CometBFT v1 and remediation selections`,
    );
  }
  const forbiddenModule = modules.find((module) => forbiddenModulePath(module?.Path))?.Path;
  const forbiddenPackage = packages.find((pkg) => forbiddenModulePath(pkg?.ImportPath))?.ImportPath;
  if (forbiddenModule || forbiddenPackage) {
    fail(
      "AEN_D1A_EVIDENCE_INVALID",
      `build ${expectedId} includes forbidden ${forbiddenModule ?? forbiddenPackage}`,
    );
  }

  const exportedMetadata = normalizeGoVersionM(
    capturedEntry(captured, `${lane}/go-version-m.txt`).body.toString("utf8"),
  );
  const trustedMetadata = inspectCapturedBinaryWithTrustedGo(binaryResult.body);
  if (exportedMetadata !== trustedMetadata) {
    fail("AEN_D1A_BINARY_METADATA_INVALID", `build ${expectedId} metadata is not binary-derived`);
  }
  verifyTrustedBinaryMetadata(trustedMetadata, RELEASE_BINARIES[0]);

  for (const [index, descriptor] of RELEASE_BINARIES.entries()) {
    const binary = binaries[index];
    const binaryPath = `${lane}/${descriptor.name}`;
    const binaryEntry = capturedEntry(captured, binaryPath);
    verifyMachO(binaryEntry.body, { mode: binaryEntry.mode }, binaryPath);
    if (
      capturedEntry(captured, `${lane}/${descriptor.buildIdFile}`).body.byteLength !== 0 ||
      readGoBuildIdFromMachO(binaryEntry.body, binaryPath) !== ""
    ) {
      fail(
        "AEN_D1A_BINARY_METADATA_INVALID",
        `build ${expectedId} ${descriptor.name} embeds a Go build ID`,
      );
    }
    const hashOutput = capturedEntry(captured, `${lane}/${descriptor.name}.sha256`).body.toString(
      "utf8",
    );
    if (hashOutput !== `${binary.sha256}  /out/${descriptor.name}\n`) {
      fail(
        "AEN_D1A_EVIDENCE_INVALID",
        `build ${expectedId} ${descriptor.name} sha256sum output is invalid`,
      );
    }
    const helperPackages = parseJsonStream(
      capturedEntry(captured, `${lane}/${descriptor.packagesFile}`).body,
      `${lane}/${descriptor.packagesFile}`,
    );
    if (
      !helperPackages.some((entry) => entry?.ImportPath === descriptor.root) ||
      helperPackages.some((entry) => forbiddenModulePath(entry?.ImportPath))
    ) {
      fail(
        "AEN_D1A_EVIDENCE_INVALID",
        `build ${expectedId} ${descriptor.name} package graph is invalid`,
      );
    }
    const exported = normalizeGoVersionM(
      capturedEntry(captured, `${lane}/${descriptor.versionFile}`).body.toString("utf8"),
    );
    const trusted = inspectCapturedBinaryWithTrustedGo(binaryEntry.body);
    if (exported !== trusted || !exported.includes(`\n\tpath\t${descriptor.root}\n`)) {
      fail(
        "AEN_D1A_BINARY_METADATA_INVALID",
        `build ${expectedId} ${descriptor.name} metadata is not binary-derived`,
      );
    }
    verifyTrustedBinaryMetadata(trusted, descriptor);
  }

  const buildkitBody = capturedEntry(captured, `${lane}.buildkit-metadata.json`).body;
  const provenanceBody = capturedEntry(captured, `${lane}/provenance.json`).body;
  const laneFiles = actualFiles
    .filter((entry) => entry.path.startsWith(`${lane}/`))
    .map((entry) => ({ ...entry, path: entry.path.slice(lane.length + 1) }));
  const subjectFiles = laneFiles.filter((entry) => entry.path !== "provenance.json");
  const lineage = verifyBuildkitMetadata(
    buildkitBody,
    provenanceBody,
    planBuild,
    sourceBinding,
    dockerfileBody,
    subjectFiles,
  );
  const expectedBindings = {
    builderIsolationId: planBuild.builder,
    buildkitMetadataSha256: lineage.metadataSha256,
    buildkitProvenanceSha256: lineage.provenanceSha256,
    provenanceSidecarSha256: lineage.provenanceSidecarSha256,
    provenanceMaterialsSha256: lineage.provenanceMaterialsSha256,
    provenanceSubjectsSha256: lineage.provenanceSubjectsSha256,
    buildkitRef: lineage.buildRef,
    createArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.createArgv), "utf8")),
    bootstrapArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.bootstrapArgv), "utf8")),
    inventoryArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.inventoryArgv), "utf8")),
    nodeInspectArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.nodeInspectArgv), "utf8")),
    buildArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.buildArgv), "utf8")),
    removeArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.removeArgv), "utf8")),
    outputSetSha256: sourceSetDigest(subjectFiles),
    outputSubjectSha256: sha256(
      Buffer.from(
        JSON.stringify({
          kind: "agng.aen.d1a.local-output-subject.v1",
          name: lane,
          sha256: sourceSetDigest(subjectFiles),
          files: subjectFiles,
        }),
        "utf8",
      ),
    ),
  };
  for (const [field, expectedValue] of Object.entries(expectedBindings)) {
    if (value[field] !== expectedValue) {
      fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${expectedId} ${field} is not plan-bound`);
    }
  }
  const buildkit = JSON.parse(buildkitBody.toString("utf8"));
  if (
    typeof buildkit["buildx.build.ref"] !== "string" ||
    !Object.hasOwn(buildkit, "buildx.build.provenance") ||
    value.buildkitRef !== buildkit["buildx.build.ref"]
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${expectedId} metadata is not isolated/bound`);
  }
}

function verifyComparison(value, buildA, buildB) {
  const fields = [
    "planSha256",
    "binarySha256",
    "binaryBytes",
    "binarySetSha256",
    "aendSha256FileSha256",
    "contextSetSha256",
    "contextArchiveSha256",
    "outputSetSha256",
    "goBuildIdSha256",
    "compileBindingSha256",
    "goModEditSha256",
    "goModulesSha256",
    "goPackagesSha256",
    "goVersionMSha256",
  ];
  assertExactKeys(
    value,
    ["schemaVersion", "kind", "status", "buildAId", "buildBId", ...fields, "activationAuthority"],
    "binary comparison",
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.binary-comparison.v1" ||
    value.status !== "BYTE_IDENTICAL" ||
    value.buildAId !== "A" ||
    value.buildBId !== "B" ||
    value.activationAuthority !== "NONE"
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", "binary comparison does not report exact equality");
  }
  for (const field of fields) {
    if (value[field] !== buildA[field] || value[field] !== buildB[field]) {
      fail("AEN_D1A_EVIDENCE_INVALID", `binary comparison ${field} differs across builds`);
    }
  }
}

function verifyExecutionReceipt(
  value,
  sourceBinding,
  hostToolchain,
  actualFiles,
  plan,
  planSha256,
  contextSets,
  buildRecords,
) {
  assertExactKeys(
    value,
    [
      "schemaVersion",
      "kind",
      "status",
      "sourceCommit",
      "sourceTree",
      "sourceSetSha256",
      "planSha256",
      "toolchain",
      "lanes",
      "activationAuthority",
    ],
    "two-build execution",
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.two-build-execution.v1" ||
    value.status !== "TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED" ||
    value.activationAuthority !== "NONE" ||
    value.planSha256 !== planSha256 ||
    JSON.stringify(value.toolchain) !== JSON.stringify(hostToolchain) ||
    !Array.isArray(value.lanes) ||
    value.lanes.length !== 2
  ) {
    fail("AEN_D1A_BUILD_EXECUTION_INVALID", "two-build execution receipt identity is invalid");
  }
  for (const field of ["sourceCommit", "sourceTree", "sourceSetSha256"]) {
    if (value[field] !== sourceBinding[field]) {
      fail("AEN_D1A_BUILD_EXECUTION_INVALID", `execution ${field} differs from source`);
    }
  }
  for (const [index, lane] of value.lanes.entries()) {
    const expectedLane = index === 0 ? "A" : "B";
    assertExactKeys(
      lane,
      [
        "lane",
        "builder",
        "createArgvSha256",
        "bootstrapArgvSha256",
        "inventoryArgvSha256",
        "nodeInspectArgvSha256",
        "buildArgvSha256",
        "removeArgvSha256",
        "contextArchiveSha256",
        "buildxInspect",
        "buildxInspectSha256",
        "builderNode",
        "builderNodeSha256",
        "files",
        "outputSetSha256",
        "outputSubject",
        "outputSubjectSha256",
        "buildRef",
        "metadataSha256",
        "provenanceSha256",
        "provenanceSidecarSha256",
        "provenanceMaterials",
        "provenanceMaterialsSha256",
        "provenanceSubjects",
        "provenanceSubjectsSha256",
      ],
      `execution lane ${expectedLane}`,
    );
    if (lane.lane !== expectedLane || !Array.isArray(lane.files)) {
      fail("AEN_D1A_BUILD_EXECUTION_INVALID", `execution lane ${expectedLane} is invalid`);
    }
    const planBuild = plan.builds[index];
    const record = buildRecords.get(expectedLane);
    const context = contextSets.get(expectedLane);
    const expectedBindings = {
      builder: planBuild.builder,
      createArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.createArgv), "utf8")),
      bootstrapArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.bootstrapArgv), "utf8")),
      inventoryArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.inventoryArgv), "utf8")),
      nodeInspectArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.nodeInspectArgv), "utf8")),
      buildArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.buildArgv), "utf8")),
      removeArgvSha256: sha256(Buffer.from(JSON.stringify(planBuild.removeArgv), "utf8")),
      contextArchiveSha256: context.archiveSha256,
      outputSetSha256: record.outputSetSha256,
      outputSubjectSha256: record.outputSubjectSha256,
      buildRef: record.buildkitRef,
      metadataSha256: record.buildkitMetadataSha256,
      provenanceSha256: record.buildkitProvenanceSha256,
      provenanceSidecarSha256: record.provenanceSidecarSha256,
      provenanceMaterialsSha256: record.provenanceMaterialsSha256,
      provenanceSubjectsSha256: record.provenanceSubjectsSha256,
      buildxInspectSha256: record.buildxInspectSha256,
      builderNodeSha256: record.builderNodeSha256,
    };
    for (const [field, expectedValue] of Object.entries(expectedBindings)) {
      if (lane[field] !== expectedValue) {
        fail(
          "AEN_D1A_BUILD_EXECUTION_INVALID",
          `execution lane ${expectedLane} ${field} is not plan/output-bound`,
        );
      }
    }
    const prefix = `build-${expectedLane.toLowerCase()}/`;
    const expectedFiles = actualFiles
      .filter((entry) => entry.path.startsWith(prefix))
      .map((entry) => ({ ...entry, path: entry.path.slice(prefix.length) }));
    if (JSON.stringify(lane.files) !== JSON.stringify(expectedFiles)) {
      fail(
        "AEN_D1A_BUILD_EXECUTION_INVALID",
        `execution lane ${expectedLane} differs from exported bytes`,
      );
    }
    const subjectFiles = lane.files.filter((entry) => entry.path !== "provenance.json");
    if (sourceSetDigest(subjectFiles) !== lane.outputSetSha256) {
      fail(
        "AEN_D1A_BUILD_EXECUTION_INVALID",
        `execution lane ${expectedLane} output-set digest is invalid`,
      );
    }
    if (
      sha256(Buffer.from(JSON.stringify(lane.outputSubject), "utf8")) !==
        lane.outputSubjectSha256 ||
      sha256(Buffer.from(JSON.stringify(lane.provenanceMaterials), "utf8")) !==
        lane.provenanceMaterialsSha256 ||
      sha256(Buffer.from(JSON.stringify(lane.provenanceSubjects), "utf8")) !==
        lane.provenanceSubjectsSha256 ||
      sha256(Buffer.from(JSON.stringify(lane.buildxInspect), "utf8")) !==
        lane.buildxInspectSha256 ||
      sha256(Buffer.from(JSON.stringify(lane.builderNode), "utf8")) !== lane.builderNodeSha256 ||
      lane.builderNode?.configuredImage !== record.buildkitImage
    ) {
      fail(
        "AEN_D1A_BUILD_EXECUTION_INVALID",
        `execution lane ${expectedLane} projections are not digest-bound`,
      );
    }
    verifyBuildxProjection(lane.buildxInspect, planBuild);
    verifyBuilderNodeInspect(Buffer.from(JSON.stringify(lane.builderNode), "utf8"), planBuild);
  }
  verifyIndependentBuildLineage(value.lanes);
}

function scannerJson(body, label) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0) {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", `${label} must be a nonempty JSON Buffer`);
  }
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", `${label} is not one JSON document`);
  }
}

function assertCommittedPathNeutral(value, label, allowedAbsoluteStrings = new Set()) {
  if (typeof value === "string") {
    if (["/dev/null", "/usr/bin:/bin"].includes(value) || allowedAbsoluteStrings.has(value)) {
      return;
    }
    if (
      value.includes("\0") ||
      value.startsWith("/") ||
      /^file:\/\/\/(?:Users|private|tmp|var)\//u.test(value) ||
      /(?:^|[\s"'])\/(?:Users|private|tmp|var\/folders)\//u.test(value) ||
      /^[A-Za-z]:[\\/]/u.test(value)
    ) {
      fail(
        "AEN_D1A_COMMITTED_SCANNER_PATH_LEAK",
        `${label} contains an owner-private absolute path`,
      );
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      assertCommittedPathNeutral(entry, `${label}[${index}]`, allowedAbsoluteStrings),
    );
    return;
  }
  if (value && typeof value === "object") {
    if (Object.getPrototypeOf(value) !== Object.prototype) {
      fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", `${label} must contain plain JSON values`);
    }
    for (const [key, entry] of Object.entries(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key)) {
        fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", `${label} contains an unsafe key`);
      }
      assertCommittedPathNeutral(entry, `${label}.${key}`, allowedAbsoluteStrings);
    }
  }
}

function assertNoCommittedRawScannerPaths(paths) {
  for (const filePath of paths) {
    if (
      typeof filePath !== "string" ||
      filePath.startsWith("raw/") ||
      path.posix.basename(filePath).startsWith("raw-") ||
      /(?:^|\/)scanner-(?:private|state)(?:\/|$)/u.test(filePath) ||
      /(?:^|\/)builder-scanner-(?:private|results|state)(?:\/|$)/u.test(filePath) ||
      ["builder-image.tar", "registry-manifest.json", BUILDER_IMAGE_COMPLETION_MARKER].includes(
        path.posix.basename(filePath),
      )
    ) {
      fail(
        "AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN",
        "raw scanner output and private scanner state must not enter committed evidence",
      );
    }
  }
}

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function ownerPrivateDirectory(directory, label) {
  if (
    typeof directory !== "string" ||
    !path.isAbsolute(directory) ||
    path.resolve(directory) !== directory ||
    realpathSync(directory) !== directory
  ) {
    fail("AEN_D1A_PRIVATE_SCANNER_STATE_INVALID", `${label} must be a canonical absolute path`);
  }
  const stat = lstatSync(directory, { bigint: true });
  const uid = typeof process.getuid === "function" ? BigInt(process.getuid()) : null;
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    uid === null ||
    stat.uid !== uid ||
    modeOf(stat) !== 0o700
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      `${label} must be an owner-owned non-symlink 700 directory`,
    );
  }
  return directory;
}

/**
 * Reconciles the exportable scanner projections with the exact owner-private coordinator result.
 * Raw scanner bytes never become members of `captured`; only their identities cross this boundary.
 */
export function verifyCommittedScannerProjectionCopies(captured, privateResultDirectory) {
  if (!(captured instanceof Map)) {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "captured committed evidence must be a Map");
  }
  assertNoCommittedRawScannerPaths([...captured.keys()]);
  ownerPrivateDirectory(privateResultDirectory, "private scanner result directory");
  const privateEntries = inventoryRegularFilesWithBodies(privateResultDirectory);
  if (
    JSON.stringify(privateEntries.map((entry) => entry.path)) !==
    JSON.stringify(PRIVATE_SCANNER_RESULT_FILES)
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      "private scanner result inventory is missing, extra, or not the exact coordinator result",
    );
  }
  const privateByPath = new Map(privateEntries.map((entry) => [entry.path, entry]));
  const committed = new Map();
  for (const filePath of COMMITTED_SCANNER_FILES) {
    const publicEntry = captured.get(filePath);
    const privateEntry = privateByPath.get(filePath);
    if (
      !publicEntry ||
      !privateEntry ||
      publicEntry.bytes !== privateEntry.bytes ||
      publicEntry.sha256 !== privateEntry.sha256 ||
      !publicEntry.body.equals(privateEntry.body)
    ) {
      fail(
        "AEN_D1A_COMMITTED_SCANNER_PROJECTION_DRIFT",
        `${filePath} differs from the exact owner-private scanner projection`,
      );
    }
    const value = scannerJson(publicEntry.body, filePath);
    assertCommittedPathNeutral(value, filePath);
    committed.set(
      filePath,
      Object.freeze({
        body: Buffer.from(publicEntry.body),
        bytes: publicEntry.bytes,
        sha256: publicEntry.sha256,
        value,
      }),
    );
  }
  return Object.freeze({ committed, privateByPath });
}

/**
 * Reconciles the nine exportable builder-image projections with a freshly rederived completed
 * builder state. The completion marker and raw Syft/OSV bytes remain owner-private.
 */
export function verifyCommittedBuilderImageProjectionCopies(captured, builderVerification) {
  if (!(captured instanceof Map)) {
    fail("AEN_D1A_BUILDER_EVIDENCE_INVALID", "captured committed evidence must be a Map");
  }
  assertNoCommittedRawScannerPaths([...captured.keys()]);
  for (const filePath of captured.keys()) {
    if (
      (filePath.startsWith("builder-image") || filePath.startsWith("invocation-builder-image")) &&
      !BUILDER_IMAGE_PUBLIC_RESULT_SET.has(filePath)
    ) {
      fail(
        "AEN_D1A_COMMITTED_BUILDER_PROJECTION_EXTRA",
        `${filePath} is not an exportable builder-image projection`,
      );
    }
  }
  if (
    !builderVerification ||
    typeof builderVerification !== "object" ||
    !BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES.includes(builderVerification.status) ||
    builderVerification.completedStatus !== BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS ||
    builderVerification.evidence?.status !== builderVerification.status ||
    builderVerification.activationAuthority !== "NONE" ||
    !builderVerification.publicByPath ||
    typeof builderVerification.publicByPath !== "object"
  ) {
    fail(
      "AEN_D1A_PRIVATE_BUILDER_STATE_INVALID",
      "completed builder verification is absent, pending, or not exactly nonauthoritative",
    );
  }
  const publicPaths = Object.keys(builderVerification.publicByPath).sort();
  const expectedPublicPaths = [
    ...BUILDER_IMAGE_PUBLIC_RESULT_FILES,
    BUILDER_IMAGE_COMPLETION_MARKER,
  ].sort();
  if (JSON.stringify(publicPaths) !== JSON.stringify(expectedPublicPaths)) {
    fail(
      "AEN_D1A_PRIVATE_BUILDER_STATE_INVALID",
      "completed builder verification does not expose the exact private/public boundary",
    );
  }
  const committed = new Map();
  const allowedInImageLocators = new Set(BUILDER_IMAGE_PUBLIC_IN_IMAGE_LOCATORS);
  for (const filePath of BUILDER_IMAGE_PUBLIC_RESULT_FILES) {
    const publicEntry = captured.get(filePath);
    const privateEntry = builderVerification.publicByPath[filePath];
    if (
      !publicEntry ||
      !privateEntry ||
      !Buffer.isBuffer(publicEntry.body) ||
      !Buffer.isBuffer(privateEntry.body) ||
      publicEntry.bytes !== publicEntry.body.byteLength ||
      publicEntry.sha256 !== sha256(publicEntry.body) ||
      privateEntry.bytes !== privateEntry.body.byteLength ||
      privateEntry.sha256 !== sha256(privateEntry.body) ||
      publicEntry.bytes !== privateEntry.bytes ||
      publicEntry.sha256 !== privateEntry.sha256 ||
      !publicEntry.body.equals(privateEntry.body)
    ) {
      fail(
        "AEN_D1A_COMMITTED_BUILDER_PROJECTION_DRIFT",
        `${filePath} differs from the exact owner-private builder projection`,
      );
    }
    const value = scannerJson(publicEntry.body, filePath);
    assertCommittedPathNeutral(value, filePath, allowedInImageLocators);
    committed.set(
      filePath,
      Object.freeze({
        body: Buffer.from(publicEntry.body),
        bytes: publicEntry.bytes,
        sha256: publicEntry.sha256,
        value,
      }),
    );
  }
  return committed;
}

export function verifyDurableScannerBuildLineage(value, expected) {
  if (
    !SHA256_PATTERN.test(value ?? "") ||
    !SHA256_PATTERN.test(expected ?? "") ||
    value !== expected
  ) {
    fail(
      "AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID",
      "scanner execution receipt does not bind the current complete build lineage",
    );
  }
  return value;
}

function verifyScannerExecutionReceipt(value, privateByPath, committed, binding) {
  assertExactKeys(
    value,
    [
      "activationAuthority",
      "binarySha256",
      "buildLineageSha256",
      "buildPlanSha256",
      "capsuleReceiptSha256",
      "invocations",
      "kind",
      "outputs",
      "schemaVersion",
      "sourceBindingSha256",
      "sourceBundleSha256",
      "status",
    ],
    "scanner execution receipt",
  );
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.scanner-execution.v1" ||
    value.status !== "SCANNERS_EXECUTED_SEMANTICALLY_CLOSED_NON_ACTIVATING" ||
    value.activationAuthority !== "NONE" ||
    value.binarySha256 !== binding.binarySha256 ||
    verifyDurableScannerBuildLineage(value.buildLineageSha256, binding.buildLineageSha256) !==
      binding.buildLineageSha256 ||
    value.buildPlanSha256 !== binding.buildPlanSha256 ||
    value.sourceBindingSha256 !== binding.sourceBindingSha256 ||
    value.sourceBundleSha256 !== binding.sourceBundleSha256 ||
    value.capsuleReceiptSha256 !== committed.get("scanner-capsule.v1.json").sha256
  ) {
    fail("AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID", "scanner execution binding is invalid");
  }
  const expectedOutputs = [...privateByPath.values()]
    .filter((entry) => entry.path !== "scanner-execution.v1.json")
    .map((entry) => ({ basename: entry.path, bytes: entry.bytes, sha256: entry.sha256 }))
    .sort((left, right) => left.basename.localeCompare(right.basename));
  if (JSON.stringify(value.outputs) !== JSON.stringify(expectedOutputs)) {
    fail(
      "AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID",
      "scanner execution output identities do not bind the exact private result inventory",
    );
  }
  if (
    !Array.isArray(value.invocations) ||
    JSON.stringify(value.invocations.map((entry) => entry?.name)) !==
      JSON.stringify(SCANNER_EXECUTION_ORDER)
  ) {
    fail("AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID", "scanner invocation order is not exact");
  }
  const emptyDigest = sha256(Buffer.alloc(0));
  for (const invocation of value.invocations) {
    assertExactKeys(invocation, ["name", "invocationSha256", "result"], "scanner invocation");
    assertExactKeys(
      invocation.result,
      ["status", "stderrBytes", "stderrSha256", "stdoutBytes", "stdoutSha256"],
      `${invocation.name} result identity`,
    );
    const receipt = committed.get(`invocation-${invocation.name}.v1.json`);
    const raw = privateByPath.get(PRIVATE_SCANNER_RAW_FILES[invocation.name]);
    if (
      !receipt ||
      !raw ||
      invocation.invocationSha256 !== sha256(receipt.body) ||
      invocation.result.stdoutBytes !== raw.bytes ||
      invocation.result.stdoutSha256 !== raw.sha256 ||
      invocation.result.stderrBytes !== 0 ||
      invocation.result.stderrSha256 !== emptyDigest
    ) {
      fail(
        "AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID",
        `${invocation.name} result identity is not bound to private raw bytes`,
      );
    }
  }
}

function scannerGoModRequirements(body) {
  const text = body.toString("utf8");
  if (text.includes("\0") || text.includes("\r")) {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "go.mod encoding is not canonical");
  }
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
      fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "go.mod contains an unrecognized require");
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
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "go.mod dependency inventory is empty");
  }
  return packages;
}

function scannerBinaryGraph(goVersionMBody, goPackagesBody, descriptor = RELEASE_BINARIES[0]) {
  const lines = normalizeGoVersionM(goVersionMBody.toString("utf8")).trimEnd().split("\n");
  if (lines.shift() !== "binary: go1.25.12") {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "scanner binary graph has the wrong Go version");
  }
  let root = null;
  let mainCount = 0;
  const modules = [];
  for (const line of lines) {
    const fields = line.trimStart().split("\t");
    if (fields[0] === "path") {
      if (fields.length !== 2 || root !== null) {
        fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "binary root metadata is ambiguous");
      }
      root = fields[1];
    } else if (fields[0] === "mod") {
      if (fields.length < 3 || mainCount !== 0) {
        fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "binary main module metadata is ambiguous");
      }
      mainCount += 1;
      modules.push({ path: fields[1], version: fields[2] });
    } else if (fields[0] === "dep") {
      if (fields.length < 3) {
        fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "binary dependency metadata is invalid");
      }
      modules.push({ path: fields[1], version: fields[2] });
    } else if (fields[0] === "=>") {
      fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "binary graph contains a replacement");
    }
  }
  const packages = parseJsonStream(goPackagesBody, "go-packages.json")
    .map((entry) => entry?.ImportPath)
    .filter((entry) => typeof entry === "string")
    .sort();
  modules.sort((left, right) =>
    `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
  );
  if (
    root !== descriptor.root ||
    mainCount !== 1 ||
    modules.length === 0 ||
    packages.length === 0 ||
    new Set(modules.map((entry) => `${entry.path}\0${entry.version}`)).size !== modules.length ||
    new Set(packages).size !== packages.length
  ) {
    fail("AEN_D1A_SCANNER_EVIDENCE_INVALID", "binary graph is missing, duplicated, or ambiguous");
  }
  return { goVersion: "go1.25.12", modules, roots: [root], packages };
}

function scannerToolExpectations() {
  const selfReported = { syft: "1.48.0", osv: "2.4.0", govuln: "v0.0.0", gitleaks: "8.30.1" };
  const result = {};
  for (const name of ["osv", "govuln", "gitleaks"]) {
    const tool = PINNED_SCANNER_TOOLS[name];
    result[name] = {
      id: tool.name,
      distributionVersion: tool.version,
      selfReportedVersion: selfReported[name],
      binary: { bytes: tool.binaryBytes, sha256: tool.binarySha256 },
    };
  }
  return result;
}

function verifyPositiveScannerClosure({
  captured,
  repository,
  scannerStateRoot,
  originalGovulnExecutionCapsuleRoot,
  sourceBinding,
  buildPlanSha256,
  buildLineageSha256,
  buildA,
  buildB,
}) {
  if (!scannerStateRoot) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_REQUIRED",
      "owner-private scanner state is required to rederive committed scanner projections",
    );
  }
  if (!originalGovulnExecutionCapsuleRoot) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_REQUIRED",
      `owner-private original govuln execution capsule is required to rebind the pinned database locator; set ${ORIGINAL_GOVULN_EXECUTION_CAPSULE_ROOT_ENV} to its canonical absolute path`,
    );
  }
  if (
    typeof originalGovulnExecutionCapsuleRoot !== "string" ||
    originalGovulnExecutionCapsuleRoot.includes("\0") ||
    !path.isAbsolute(originalGovulnExecutionCapsuleRoot) ||
    path.resolve(originalGovulnExecutionCapsuleRoot) !== originalGovulnExecutionCapsuleRoot
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      `${ORIGINAL_GOVULN_EXECUTION_CAPSULE_ROOT_ENV} must be a canonical absolute path`,
    );
  }
  const stateRoot = ownerPrivateDirectory(
    path.resolve(scannerStateRoot),
    "private scanner state root",
  );
  const resultRoot = ownerPrivateDirectory(
    path.join(stateRoot, SCANNER_RESULTS_DIRECTORY),
    "private scanner result directory",
  );
  const capsuleRoot = ownerPrivateDirectory(
    path.join(stateRoot, SCANNER_CAPSULE_DIRECTORY),
    "private scanner capsule directory",
  );
  const originalExecutionCapsuleRoot = ownerPrivateDirectory(
    path.resolve(originalGovulnExecutionCapsuleRoot),
    "original govuln execution capsule directory",
  );
  if (
    sourceSetDigest(inventoryRegularFiles(originalExecutionCapsuleRoot)) !==
    sourceSetDigest(inventoryRegularFiles(capsuleRoot))
  ) {
    fail(
      "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      "original govuln execution capsule differs from the completed private capsule",
    );
  }
  const { committed, privateByPath } = verifyCommittedScannerProjectionCopies(captured, resultRoot);
  const sourceBundleBody = readStableRegularFile(
    path.join(capsuleRoot, "subjects/canonical-source-text-bundle.tar"),
    "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
  ).body;
  const scannerExecution = committed.get("scanner-execution.v1.json").value;
  const govulnInvocation = committed.get("invocation-govuln.v1.json").value;
  if (
    !Array.isArray(govulnInvocation.argv) ||
    govulnInvocation.argv[1] !== "-db=file://${CAPSULE}/databases/govuln/db"
  ) {
    fail(
      "AEN_D1A_SCANNER_EVIDENCE_INVALID",
      "govuln invocation receipt does not bind the canonical capsule database locator",
    );
  }
  const sourceBindingSha256 = sha256(Buffer.from(JSON.stringify(sourceBinding), "utf8"));
  verifyScannerExecutionReceipt(scannerExecution, privateByPath, committed, {
    binarySha256: buildA.binarySha256,
    buildLineageSha256,
    buildPlanSha256,
    sourceBindingSha256,
    sourceBundleSha256: sha256(sourceBundleBody),
  });

  const binaryBody = capturedEntry(captured, "build-a/aend").body;
  const goModBody = readStableRegularFile(
    path.join(repository, "aen/node/go.mod"),
    "AEN_D1A_SCANNER_EVIDENCE_INVALID",
  ).body;
  const goModulesBody = capturedEntry(captured, "build-a/go-modules.json").body;
  const goPackagesBody = capturedEntry(captured, "build-a/go-packages.json").body;
  const goVersionMBody = capturedEntry(captured, "build-a/go-version-m.txt").body;
  const licenseContractBody = readStableRegularFile(
    path.join(repository, "aen/release/contracts/d1a-license-inputs.v1.json"),
    "AEN_D1A_SCANNER_EVIDENCE_INVALID",
  ).body;
  const verifiedLicenseContract = loadLicenseInputContract(
    path.join(repository, "aen/release/contracts/d1a-license-inputs.v1.json"),
  );
  const binaryGraph = scannerBinaryGraph(goVersionMBody, goPackagesBody);
  const invocationByName = Object.fromEntries(
    scannerExecution.invocations.map((entry) => [entry.name, entry]),
  );
  const subjects = {
    binary: { sha256: sha256(binaryBody) },
    goMod: { sha256: sha256(goModBody) },
    sourceBundle: { sha256: sha256(sourceBundleBody) },
  };
  const securityExpectations = {
    statuses: {
      osv: invocationByName.osv.result.status,
      govuln: invocationByName.govuln.result.status,
      gitleaks: invocationByName.gitleaks.result.status,
    },
    tools: scannerToolExpectations(),
    databases: {
      osv: {
        id: "osv-go-all",
        archive: {
          bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
          sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
        },
      },
      govuln: {
        id: "go-vulndb",
        archive: {
          bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
          sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
        },
        tree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
        modified: "2026-07-27T20:14:16Z",
        uri: pathToFileURL(path.join(originalExecutionCapsuleRoot, "databases/govuln/db")).href,
      },
    },
    subjects,
    goMod: {
      sourcePath: "subjects/aen/node/go.mod",
      packages: scannerGoModRequirements(goModBody),
    },
    binary: binaryGraph,
  };
  const build = (record) => ({
    buildId: record.buildId,
    binaryBytes: record.binaryBytes,
    binarySha256: record.binarySha256,
    goModulesSha256: record.goModulesSha256,
    goPackagesSha256: record.goPackagesSha256,
    goVersionMSha256: record.goVersionMSha256,
    sourceCommit: record.sourceCommit,
    sourceTree: record.sourceTree,
    sourceSetSha256: record.sourceSetSha256,
    binaryGraph,
    activationAuthority: "NONE",
  });
  const rawResult = (name) => ({
    status: invocationByName[name].result.status,
    stdout: Buffer.from(privateByPath.get(PRIVATE_SCANNER_RAW_FILES[name]).body),
    stderr: Buffer.alloc(0),
    invocationReceipt: Buffer.from(committed.get(`invocation-${name}.v1.json`).body),
  });
  const context = {
    builds: { A: build(buildA), B: build(buildB) },
    subjects: {
      binary: Buffer.from(binaryBody),
      goMod: Buffer.from(goModBody),
      goModules: Buffer.from(goModulesBody),
      goPackages: Buffer.from(goPackagesBody),
      goVersionM: Buffer.from(goVersionMBody),
      sourceBundle: Buffer.from(sourceBundleBody),
      licenseContract: Buffer.from(licenseContractBody),
    },
    receipts: {
      osvAlpinePolicyAdoption: readStableRegularFile(
        path.join(capsuleRoot, "evidence/osv-alpine-committed-policy-adoption.v1.json"),
        "AEN_D1A_PRIVATE_SCANNER_STATE_INVALID",
      ).body,
      osvAlpineReview: Buffer.from(committed.get("osv-alpine-archive-review.v1.json").body),
      scannerCapsule: Buffer.from(committed.get("scanner-capsule.v1.json").body),
      databaseCapsule: Buffer.from(committed.get("scanner-database-capsule.v1.json").body),
      sourceBundle: Buffer.from(committed.get("scanner-source-bundle.v1.json").body),
      licenseCapsule: Buffer.from(committed.get("license-capsule.v1.json").body),
    },
    rawResults: Object.fromEntries(SCANNER_ORDER.map((name) => [name, rawResult(name)])),
    verifiedLicenseContract,
    securityExpectations,
  };
  const closedCandidate = committed.get("closed-scanner-evidence.v1.json").value;
  const verifiedClosed = verifyClosedScannerEvidence(closedCandidate, context);
  const canonicalSbom = canonicalizeSyftSpdx(context.rawResults.syft.stdout, {
    expectedDocumentName: "aend",
    expectedBinarySha256: buildA.binarySha256,
  });
  if (
    !committed
      .get("binary.sbom.spdx.json")
      .body.equals(Buffer.from(canonicalSbom.canonicalJson, "utf8")) ||
    JSON.stringify(committed.get("license-closure.v1.json").value) !==
      JSON.stringify(verifiedClosed.license.closure) ||
    JSON.stringify(committed.get("scanner-security-evidence.v1.json").value) !==
      JSON.stringify(verifiedClosed.security)
  ) {
    fail(
      "AEN_D1A_COMMITTED_SCANNER_PROJECTION_DRIFT",
      "canonical SBOM, license, or security projection differs from exact private raw inputs",
    );
  }
  const helperContext = {
    helpers: RELEASE_HELPER_BINARIES.map((descriptor) => {
      const record = buildA.binaries.find((entry) => entry.name === descriptor.name);
      const peer = buildB.binaries.find((entry) => entry.name === descriptor.name);
      if (!record || JSON.stringify(record) !== JSON.stringify(peer)) {
        fail(
          "AEN_D1A_HELPER_SCANNER_EVIDENCE_INVALID",
          `${descriptor.name} is not byte-identical across both builds`,
        );
      }
      const syftName = `syft-${descriptor.name}`;
      const govulnName = `govuln-${descriptor.name}`;
      const binary = capturedEntry(captured, `build-a/${descriptor.name}`).body;
      if (sha256(binary) !== record.sha256 || binary.byteLength !== record.bytes) {
        fail(
          "AEN_D1A_HELPER_SCANNER_EVIDENCE_INVALID",
          `${descriptor.name} differs from its build record`,
        );
      }
      return {
        name: descriptor.name,
        binary: Buffer.from(binary),
        graph: scannerBinaryGraph(
          capturedEntry(captured, `build-a/${descriptor.versionFile}`).body,
          capturedEntry(captured, `build-a/${descriptor.packagesFile}`).body,
          descriptor,
        ),
        syft: {
          status: invocationByName[syftName].result.status,
          stdout: Buffer.from(privateByPath.get(PRIVATE_SCANNER_RAW_FILES[syftName]).body),
          stderr: Buffer.alloc(0),
          invocationReceipt: Buffer.from(committed.get(`invocation-${syftName}.v1.json`).body),
        },
        govuln: {
          status: invocationByName[govulnName].result.status,
          stdout: Buffer.from(privateByPath.get(PRIVATE_SCANNER_RAW_FILES[govulnName]).body),
          stderr: Buffer.alloc(0),
          invocationReceipt: Buffer.from(committed.get(`invocation-${govulnName}.v1.json`).body),
        },
      };
    }),
    scannerCapsuleReceipt: Buffer.from(committed.get("scanner-capsule.v1.json").body),
  };
  verifyHelperBinaryScannerEvidence(
    committed.get("helper-binary-scanner-evidence.v1.json").value,
    helperContext,
  );
  return verifiedClosed;
}

export function verifyEvidenceInventory(evidenceDirectory, mandatoryEvidence) {
  if (!evidenceDirectory) {
    fail("AEN_D1A_EVIDENCE_MISSING", "an evidence directory argument is required");
  }
  if (!Array.isArray(mandatoryEvidence)) {
    fail("AEN_D1A_RELEASE_CONTRACT_INVALID", "mandatory evidence contract is missing");
  }
  const evidenceRoot = path.resolve(evidenceDirectory);
  const firstSnapshot = inventoryRegularFilesWithBodies(evidenceRoot);
  const secondSnapshot = inventoryRegularFiles(evidenceRoot);
  const firstProjection = firstSnapshot.map(({ path: filePath, bytes, sha256 }) => ({
    path: filePath,
    bytes,
    sha256,
  }));
  if (JSON.stringify(firstProjection) !== JSON.stringify(secondSnapshot)) {
    fail("AEN_D1A_EVIDENCE_INVENTORY_RACE", "evidence changed during snapshot capture");
  }
  const captured = new Map(firstSnapshot.map((entry) => [entry.path, entry]));
  const expectedPaths = mandatoryEvidence
    .filter((filePath) => filePath !== MANIFEST_NAME)
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  const actual = firstProjection.filter((entry) => entry.path !== MANIFEST_NAME);
  if (JSON.stringify(actual.map((entry) => entry.path)) !== JSON.stringify(expectedPaths)) {
    fail(
      "AEN_D1A_EVIDENCE_INVENTORY_MISMATCH",
      "evidence paths must exactly equal the release contract; manifested extras are forbidden",
    );
  }
  return { evidenceRoot, firstSnapshot, firstProjection, captured, actual };
}

function releaseSecurityClosureInputs(derived) {
  return {
    source: derived.source,
    build: derived.build,
    scannerPolicySha256: derived.scannerPolicySha256,
    databases: derived.databases,
    binaryEvidence: derived.binaryEvidence,
    builderImageEvidence: derived.builderImageEvidence,
    closure: derived.closure,
  };
}

export function verifyEvidence(
  evidenceDirectory,
  {
    repository = process.cwd(),
    buildOutputRoot = null,
    scannerStateRoot = null,
    builderScannerStateRoot = null,
    originalGovulnExecutionCapsuleRoot = process.env[ORIGINAL_GOVULN_EXECUTION_CAPSULE_ROOT_ENV] ??
      null,
  } = {},
) {
  assertNoEvidencePublicationState(evidenceDirectory, "evidence verification start");
  if (scannerStateRoot) verifyCompletedScannerState(path.resolve(scannerStateRoot));
  if (!builderScannerStateRoot) {
    fail(
      "AEN_D1A_PRIVATE_BUILDER_STATE_REQUIRED",
      "owner-private completed builder scanner state is required",
    );
  }
  if (!buildOutputRoot) {
    fail(
      "AEN_D1A_BUILD_OUTPUT_REQUIRED",
      "the exact authoritative build output root is required for builder-state recapture",
    );
  }
  const builderStateOptions = {
    repository: path.resolve(repository),
    buildOutputRoot: path.resolve(buildOutputRoot),
    completedStateRoot: path.resolve(builderScannerStateRoot),
  };
  const releaseRoot = path.join(repository, "aen/release");
  const contract = parseJsonFile(
    path.join(releaseRoot, "contracts/d1a-release-contract.v1.json"),
    "AEN_D1A_RELEASE_CONTRACT_INVALID",
  ).value;
  let builderVerification = verifyCompletedBuilderImageState(builderStateOptions);
  verifyStaticContract(releaseRoot);
  const scannerPolicy = parseJsonFile(
    path.join(releaseRoot, "contracts/scanner-policy.v1.json"),
    "AEN_D1A_SCANNER_POLICY_INVALID",
  ).value;
  const { firstProjection, captured, actual } = verifyEvidenceInventory(
    evidenceDirectory,
    contract.mandatoryEvidence,
  );
  verifyCommittedBuilderImageProjectionCopies(captured, builderVerification);
  const manifest = parseCapturedJson(captured, MANIFEST_NAME);
  const checkoutBinding = verifySourceLock(repository);
  verifyResolvedScannerPolicy(scannerPolicy);
  assertExactKeys(
    manifest,
    [
      "schemaVersion",
      "kind",
      "status",
      "releaseId",
      "sourceCommit",
      "sourceTree",
      "sourceSetSha256",
      "files",
      "activationAuthority",
    ],
    "evidence manifest",
  );
  if (
    manifest.schemaVersion !== 1 ||
    manifest.kind !== "agng.aen.d1a.evidence-manifest.v1" ||
    manifest.status !== "CLOSED_DIRECTORY_INVENTORY_EXCLUDING_SELF" ||
    manifest.activationAuthority !== "NONE_UNTIL_HIGHER_LEVEL_ATTESTATION"
  ) {
    fail("AEN_D1A_EVIDENCE_INVALID", "evidence manifest identity or authority is invalid");
  }
  assertString(manifest.releaseId, /^[a-z0-9][a-z0-9._-]{0,127}$/u, "releaseId");
  assertString(manifest.sourceCommit, GIT_OBJECT_PATTERN, "sourceCommit");
  assertString(manifest.sourceTree, GIT_OBJECT_PATTERN, "sourceTree");
  assertString(manifest.sourceSetSha256, SHA256_PATTERN, "sourceSetSha256");
  if (!Array.isArray(manifest.files)) {
    fail("AEN_D1A_EVIDENCE_INVALID", "evidence files must be an array");
  }
  const inventoried = manifest.files.map((entry, index) => {
    assertExactKeys(entry, ["path", "bytes", "sha256", "kind"], `evidence files[${index}]`);
    validateRelativePath(entry.path, MANIFEST_NAME, `evidence files[${index}].path`);
    assertNonnegativeInteger(entry.bytes, `evidence files[${index}].bytes`);
    assertString(entry.sha256, SHA256_PATTERN, `evidence files[${index}].sha256`);
    assertString(entry.kind, /^[A-Z][A-Z0-9_]+$/u, `evidence files[${index}].kind`);
    return entry;
  });
  const sorted = [...inventoried].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  if (JSON.stringify(inventoried) !== JSON.stringify(sorted)) {
    fail("AEN_D1A_EVIDENCE_INVALID", "evidence inventory is not canonically sorted");
  }
  const projected = inventoried.map(({ path: filePath, bytes, sha256 }) => ({
    path: filePath,
    bytes,
    sha256,
  }));
  if (JSON.stringify(actual) !== JSON.stringify(projected)) {
    fail("AEN_D1A_EVIDENCE_INVENTORY_MISMATCH", "evidence directory is not closed and exact");
  }
  const sourceBinding = parseCapturedJson(captured, "source-binding.v1.json");
  verifySourceBinding(sourceBinding, manifest);
  compareSourceBinding(sourceBinding, checkoutBinding);
  const planEntry = capturedEntry(captured, "build-plan.v1.json");
  const buildPlan = parseCapturedJson(captured, "build-plan.v1.json");
  const planSha256 = planEntry.sha256;
  const currentPlanSource = assertBuildPlanCurrent(buildPlan, repository);
  if (
    JSON.stringify(buildPlan.source) !== JSON.stringify(currentPlanSource) ||
    JSON.stringify(buildPlan.source) !== JSON.stringify(sourceBinding)
  ) {
    fail("AEN_D1A_BUILD_PLAN_STALE", "captured build plan source differs from the evidence source");
  }
  const hostToolchain = verifyHostToolchain();
  if (
    JSON.stringify(parseCapturedJson(captured, "host-toolchain.v1.json")) !==
    JSON.stringify(hostToolchain)
  ) {
    fail("AEN_D1A_HOST_TOOLCHAIN_INVALID", "host-toolchain receipt is not locally reproducible");
  }
  const contextSets = verifyBuildContexts(
    parseCapturedJson(captured, "build-contexts.v1.json"),
    sourceBinding,
    expectedBuildContext(repository, sourceBinding),
    planSha256,
  );
  const buildA = parseCapturedJson(captured, "build-a.v1.json");
  const buildB = parseCapturedJson(captured, "build-b.v1.json");
  const dockerfileBody = readStableRegularFile(path.join(releaseRoot, "Dockerfile.d1a")).body;
  verifyBuild(
    buildA,
    "A",
    contextSets.get("A"),
    sourceBinding,
    captured,
    actual,
    buildPlan.builds[0],
    planSha256,
    dockerfileBody,
  );
  verifyBuild(
    buildB,
    "B",
    contextSets.get("B"),
    sourceBinding,
    captured,
    actual,
    buildPlan.builds[1],
    planSha256,
    dockerfileBody,
  );
  if (buildA.builderIsolationId === buildB.builderIsolationId) {
    fail("AEN_D1A_EVIDENCE_INVALID", "the two builds did not use independent builders");
  }
  verifyComparison(parseCapturedJson(captured, "binary-comparison.v1.json"), buildA, buildB);
  const executionEntry = capturedEntry(captured, "two-build-execution.v1.json");
  const executionValue = parseCapturedJson(captured, "two-build-execution.v1.json");
  verifyExecutionReceipt(
    executionValue,
    sourceBinding,
    hostToolchain,
    actual,
    buildPlan,
    planSha256,
    contextSets,
    new Map([
      ["A", buildA],
      ["B", buildB],
    ]),
  );
  const metadataBodies = ["a", "b"].map(
    (lane) => capturedEntry(captured, `build-${lane}.buildkit-metadata.json`).body,
  );
  const laneInventories = ["a", "b"].map((lane) => {
    const prefix = `build-${lane}/`;
    return actual
      .filter((entry) => entry.path.startsWith(prefix))
      .map((entry) => ({ ...entry, path: entry.path.slice(prefix.length) }));
  });
  const buildLineageSha256 = deriveBuildLineageSha256(
    executionEntry.body,
    laneInventories,
    metadataBodies,
  );

  const closedScannerEvidence = verifyPositiveScannerClosure({
    captured,
    repository,
    scannerStateRoot,
    originalGovulnExecutionCapsuleRoot,
    sourceBinding,
    buildPlanSha256: planSha256,
    buildLineageSha256,
    buildA,
    buildB,
  });
  const derivedReleaseSecurityClosure = deriveReleaseSecurityClosureFromComponents({
    captured,
    builderVerification,
  });
  const releaseSecurityClosure = verifyReleaseSecurityClosure(
    parseCapturedJson(captured, "release-security-closure.v1.json"),
    releaseSecurityClosureInputs(derivedReleaseSecurityClosure),
  );
  if (scannerStateRoot) verifyCompletedScannerState(path.resolve(scannerStateRoot));
  builderVerification = verifyCompletedBuilderImageState(builderStateOptions);
  verifyCommittedBuilderImageProjectionCopies(captured, builderVerification);
  const recapturedReleaseSecurityClosure = verifyReleaseSecurityClosure(
    parseCapturedJson(captured, "release-security-closure.v1.json"),
    releaseSecurityClosureInputs(
      deriveReleaseSecurityClosureFromComponents({ captured, builderVerification }),
    ),
  );
  if (
    recapturedReleaseSecurityClosure.releaseSecurityClosureSha256 !==
    releaseSecurityClosure.releaseSecurityClosureSha256
  ) {
    fail(
      "AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID",
      "release security closure changed across final private-state recapture",
    );
  }
  assertNoEvidencePublicationState(evidenceDirectory, "evidence verification return");
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.release-evidence-verification.v1",
    status: "D1A_BUILD_BINARY_AND_BUILDER_SECURITY_EVIDENCE_VERIFIED_NON_ACTIVATING",
    sourceCommit: sourceBinding.sourceCommit,
    binarySha256: buildA.binarySha256,
    evidenceInventorySha256: sourceSetDigest(firstProjection),
    closedScannerEvidenceSha256: capturedEntry(captured, "closed-scanner-evidence.v1.json").sha256,
    builderImageClosedScannerEvidenceSha256: capturedEntry(
      captured,
      "builder-image-closed-scanner-evidence.v1.json",
    ).sha256,
    releaseSecurityClosureDocumentSha256: capturedEntry(
      captured,
      "release-security-closure.v1.json",
    ).sha256,
    releaseSecurityClosureSha256: releaseSecurityClosure.releaseSecurityClosureSha256,
    scannerStatus: closedScannerEvidence.status,
    builderScannerStatus: builderVerification.status,
    runtimeAuthority: "NONE",
    activationAuthority: "NONE",
  });
}

function canonicalCliPath(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_EVIDENCE_ARGUMENTS_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

export function parseVerifyEvidenceArguments(argv) {
  if (!Array.isArray(argv) || argv.length !== 5) {
    fail(
      "AEN_D1A_EVIDENCE_ARGUMENTS_INVALID",
      "verify-evidence requires evidence, repository, build output, completed binary scanner state, and completed builder scanner state absolute paths",
    );
  }
  return Object.freeze({
    evidenceDirectory: canonicalCliPath(argv[0], "evidence root"),
    repository: canonicalCliPath(argv[1], "repository"),
    buildOutputRoot: canonicalCliPath(argv[2], "build output root"),
    scannerStateRoot: canonicalCliPath(argv[3], "completed binary scanner state root"),
    builderScannerStateRoot: canonicalCliPath(argv[4], "completed builder scanner state root"),
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const { evidenceDirectory, ...options } = parseVerifyEvidenceArguments(process.argv.slice(2));
    process.stdout.write(
      `${JSON.stringify(verifyEvidence(evidenceDirectory, options), null, 2)}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
