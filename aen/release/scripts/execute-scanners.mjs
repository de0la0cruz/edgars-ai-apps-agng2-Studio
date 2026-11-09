#!/usr/bin/env node

import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import {
  PINNED_DATABASE_ARCHIVES,
  PINNED_SCANNER_TOOLS,
  SCANNER_EXECUTION_ORDER,
  SCANNER_ORDER,
  canonicalReceipt,
  gitleaksInvocation,
  govulnInvocation,
  invocationReceipt,
  materializePinnedScannerCapsule,
  osvInvocation,
  runClaimedScannerPlan,
  syftInvocation,
} from "./scanner-capsule.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  deriveOsvAlpineCommittedPolicyAdoption,
  prepareScannerDatabaseCapsule,
  reviewOsvEcosystemArchiveCandidate,
  verifyScannerDatabaseCapsule,
} from "./scanner-database-capsule.mjs";
import {
  D1A_LICENSE_INPUT_CONTRACT_BODY,
  deriveLicenseClosureEvidence,
  loadLicenseInputContract,
  verifyLicenseCapsule,
} from "./license-capsule.mjs";
import { canonicalizeSyftSpdx } from "./scanner-projections.mjs";
import { buildCanonicalScannerSourceBundle } from "./scanner-subjects.mjs";
import {
  deriveClosedScannerEvidence,
  verifyClosedScannerEvidence,
} from "./verify-scanner-evidence.mjs";
import {
  assertExactKeys,
  fail,
  inventoryRegularFilesWithBodies,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";
import { assertBuildPlanCurrent } from "./plan-builds.mjs";
import {
  assertNoActiveBuildExecutionClaim,
  deriveBuilderImageSubject,
  deriveBuildLineageSha256,
  verifyBuilderNodeInspect,
  verifyBuildkitMetadata,
  verifyBuildxProjection,
  verifyIndependentBuildLineage,
} from "./execute-builds.mjs";
import { canonicalBuilderImageSubjectSha256 } from "./builder-image-archive.mjs";
import { readGoBuildIdFromMachO, verifyMachO } from "./verify-evidence.mjs";
import { verifyHostToolchain } from "./verify-host-toolchain.mjs";
import { verifySourceLock } from "./verify-source-lock.mjs";
import { deriveHelperBinaryScannerEvidence } from "./helper-binary-evidence.mjs";
import {
  RELEASE_BINARIES,
  RELEASE_HELPER_BINARIES,
  RELEASE_LANE_SUBJECT_OUTPUTS,
} from "./release-binaries.mjs";

const SCRIPT_URL = pathToFileURL(process.argv[1] ?? "").href;
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const CLAIM_BASENAME = ".aen-d1a-scanner-claim.v1.json";
const RESULT_DIRECTORY = "scanner-results";
const LANE_FILES = Object.freeze([...RELEASE_LANE_SUBJECT_OUTPUTS, "provenance.json"]);
const PREPARATION_OPTION_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "scannerStateRoot",
  "osvGoArchivePath",
  "osvAlpineArchivePath",
  "goVulndbArchivePath",
  "goVulndbStoreRoot",
  "licenseModuleCacheRoot",
  "stdlibLicensePath",
  "stdlibPatentsPath",
]);
const EXECUTION_OPTION_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "scannerStateRoot",
  "readOnlyCapsuleRoot",
]);
const READ_ONLY_MOUNT_EXECUTABLE = "/sbin/mount";
const SECURITY_TOOL_EXPECTATIONS = Object.freeze({
  osv: Object.freeze({
    id: "osv-scanner",
    distributionVersion: "2.4.0",
    selfReportedVersion: "2.4.0",
    binary: Object.freeze({
      bytes: PINNED_SCANNER_TOOLS.osv.binaryBytes,
      sha256: PINNED_SCANNER_TOOLS.osv.binarySha256,
    }),
  }),
  govuln: Object.freeze({
    id: "govulncheck",
    distributionVersion: "1.6.0",
    selfReportedVersion: "v0.0.0",
    binary: Object.freeze({
      bytes: PINNED_SCANNER_TOOLS.govuln.binaryBytes,
      sha256: PINNED_SCANNER_TOOLS.govuln.binarySha256,
    }),
  }),
  gitleaks: Object.freeze({
    id: "gitleaks",
    distributionVersion: "8.30.1",
    selfReportedVersion: "8.30.1",
    binary: Object.freeze({
      bytes: PINNED_SCANNER_TOOLS.gitleaks.binaryBytes,
      sha256: PINNED_SCANNER_TOOLS.gitleaks.binarySha256,
    }),
  }),
});

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function jsonSha256(value) {
  return sha256(Buffer.from(JSON.stringify(value), "utf8"));
}

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_SCANNER_COORDINATOR_OWNER_INVALID", "scanner execution requires POSIX ownership");
  }
  return BigInt(process.getuid());
}

function canonicalAbsolute(value, label) {
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    !path.isAbsolute(value) ||
    path.resolve(value) !== value
  ) {
    fail("AEN_D1A_SCANNER_COORDINATOR_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
  return value;
}

function ownerDirectory(value, label, { empty = false } = {}) {
  const directory = canonicalAbsolute(value, label);
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_DIRECTORY_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    modeOf(stat) !== OWNER_DIRECTORY_MODE ||
    (empty && readdirSync(directory).length !== 0)
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_DIRECTORY_INVALID",
      `${label} must be an owner-owned non-symlink 700${empty ? " empty" : ""} directory`,
    );
  }
  return directory;
}

function createOwnerDirectory(parent, basename) {
  ownerDirectory(parent, "scanner state root");
  if (!/^[a-z][a-z0-9-]{0,63}$/u.test(basename)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_PATH_INVALID", "generated directory name is invalid");
  }
  const directory = path.join(parent, basename);
  try {
    mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
    chmodSync(directory, OWNER_DIRECTORY_MODE);
  } catch (error) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_STATE_EXISTS",
      `${basename} could not be exclusively created (${error.code ?? "unknown error"})`,
    );
  }
  return ownerDirectory(directory, basename);
}

function createScannerScratchRoot(stateRoot) {
  const scratchRoot = createOwnerDirectory(stateRoot, "scratch");
  for (const category of ["home", "tmp"]) {
    const categoryRoot = createOwnerDirectory(scratchRoot, category);
    for (const tool of SCANNER_EXECUTION_ORDER) {
      createOwnerDirectory(categoryRoot, tool);
    }
  }
  return scratchRoot;
}

function parseReadOnlyMountTable(body, capsuleRoot) {
  if (
    !Buffer.isBuffer(body) ||
    body.byteLength === 0 ||
    body.byteLength > 1024 * 1024 ||
    !/^\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/u.test(capsuleRoot)
  ) {
    fail(
      "AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID",
      "read-only capsule mount proof or mount point is invalid",
    );
  }
  const text = body.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(body) || text.includes("\0") || text.includes("\r")) {
    fail("AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID", "mount table must be bounded canonical UTF-8");
  }
  const marker = ` on ${capsuleRoot} (`;
  const matches = text
    .trimEnd()
    .split("\n")
    .filter((line) => line.includes(marker));
  if (matches.length !== 1 || !matches[0].endsWith(")")) {
    fail(
      "AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID",
      "capsule root must be exactly one dedicated mount point",
    );
  }
  const line = matches[0];
  const markerIndex = line.indexOf(marker);
  const source = line.slice(0, markerIndex);
  const options = line.slice(markerIndex + marker.length, -1).split(", ");
  if (
    !/^\/dev\/disk[0-9]+(?:s[0-9]+)*$/u.test(source) ||
    options.length < 3 ||
    new Set(options).size !== options.length ||
    options[0] !== "apfs" ||
    !options.includes("local") ||
    !options.includes("read-only") ||
    !options.includes("nodev") ||
    !options.includes("nosuid") ||
    options.includes("read-write") ||
    options.includes("dev") ||
    options.includes("suid") ||
    options.includes("noowners") ||
    options.includes("noexec") ||
    options.includes("union")
  ) {
    fail(
      "AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID",
      "capsule must be an executable local APFS device mounted read-only",
    );
  }
  return Object.freeze({
    filesystem: "apfs",
    source,
    options: Object.freeze([...options]),
    mountLineSha256: sha256(Buffer.from(`${line}\n`, "utf8")),
  });
}

function captureReadOnlyCapsuleMount(capsuleRoot) {
  const root = realpathSync(canonicalAbsolute(capsuleRoot, "read-only capsule root"));
  ownerDirectory(root, "read-only capsule root");
  const observed = spawnSync(READ_ONLY_MOUNT_EXECUTABLE, [], {
    encoding: null,
    env: { LANG: "C", LC_ALL: "C", PATH: "/usr/bin:/bin:/sbin" },
    maxBuffer: 1024 * 1024,
    shell: false,
    timeout: 10_000,
    windowsHide: true,
  });
  if (
    observed.error ||
    observed.status !== 0 ||
    observed.signal !== null ||
    !Buffer.isBuffer(observed.stdout) ||
    !Buffer.isBuffer(observed.stderr) ||
    observed.stderr.byteLength !== 0
  ) {
    fail(
      "AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID",
      "could not obtain an exact local mount-table proof",
    );
  }
  const mount = parseReadOnlyMountTable(observed.stdout, root);
  const stat = lstatSync(root, { bigint: true });
  return Object.freeze({
    root,
    filesystem: mount.filesystem,
    source: mount.source,
    options: mount.options,
    mountLineSha256: mount.mountLineSha256,
    device: stat.dev.toString(10),
    inode: stat.ino.toString(10),
  });
}

/**
 * Captures the production mount proof without exposing a caller-controlled executor. This is used
 * by the reviewed APFS image workflow before scanner execution and grants no execution authority.
 */
export function verifyProductionReadOnlyCapsuleMount(capsuleRoot) {
  const mount = captureReadOnlyCapsuleMount(capsuleRoot);
  return Object.freeze({
    ...mount,
    executionAuthority: "NONE_MOUNT_PROOF_ONLY",
    activationAuthority: "NONE",
  });
}

function sameMount(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function verifyOpenMountDescriptor(descriptor, mount) {
  const stat = fstatSync(descriptor, { bigint: true });
  if (
    !stat.isDirectory() ||
    stat.dev.toString(10) !== mount.device ||
    stat.ino.toString(10) !== mount.inode
  ) {
    fail(
      "AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID",
      "open capsule root descriptor differs from the verified read-only mount",
    );
  }
}

function writeExclusive(filePath, body, mode = PRIVATE_FILE_MODE) {
  if (!Buffer.isBuffer(body)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_OUTPUT_INVALID", "generated output must be a Buffer");
  }
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      mode,
    );
    let offset = 0;
    while (offset < body.byteLength) {
      const written = writeSync(descriptor, body, offset, body.byteLength - offset);
      if (written <= 0) {
        fail("AEN_D1A_SCANNER_COORDINATOR_OUTPUT_INVALID", `could not write ${filePath}`);
      }
      offset += written;
    }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
  const observed = readStableRegularFile(filePath, "AEN_D1A_SCANNER_COORDINATOR_OUTPUT_INVALID");
  if (!observed.body.equals(body) || modeOf(observed.stat) !== mode) {
    fail("AEN_D1A_SCANNER_COORDINATOR_OUTPUT_INVALID", `${filePath} differs after write`);
  }
  return Object.freeze({
    path: filePath,
    bytes: body.byteLength,
    sha256: sha256(body),
  });
}

function canonicalJsonBody(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function isPinnedScannerPathEnv(value) {
  // Scanner sandboxes intentionally pin PATH to a tiny set of system tool directories
  // (/usr/bin:/bin[:/sbin]). Those absolute components are not host-local subject paths and
  // appear in durable invocation receipts after ${CAPSULE}/${SCRATCH} rewriting.
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return false;
  return value
    .split(":")
    .every((part) => part === "/usr/bin" || part === "/bin" || part === "/sbin");
}

function assertPathNeutralReceipt(body, label) {
  let value;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    fail("AEN_D1A_SCANNER_COORDINATOR_RECEIPT_INVALID", `${label} is not JSON`);
  }
  const visit = (entry, pointer) => {
    if (typeof entry === "string") {
      if (isPinnedScannerPathEnv(entry)) return;
      if (
        entry.startsWith("/") ||
        /^file:\/\/(?:\/|localhost\/)/u.test(entry) ||
        /(?:^|\s)\/(?:Users|private|tmp|opt|var)\//u.test(entry)
      ) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_RECEIPT_INVALID",
          `${label} contains a host-local absolute path at ${pointer}`,
        );
      }
      return;
    }
    if (Array.isArray(entry)) {
      entry.forEach((child, index) => visit(child, `${pointer}[${index}]`));
      return;
    }
    if (entry && typeof entry === "object") {
      for (const [key, child] of Object.entries(entry)) visit(child, `${pointer}.${key}`);
    }
  };
  visit(value, label);
}

function parseJsonStream(body, label) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `${label} must be nonempty JSON output`);
  }
  const text = body.toString("utf8");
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
        fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `${label} has text outside JSON`);
      }
      quoted = true;
    } else if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth < 0) {
        fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `${label} has an unmatched brace`);
      }
      if (depth === 0) {
        try {
          values.push(JSON.parse(text.slice(start, index + 1)));
        } catch {
          fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `${label} contains invalid JSON`);
        }
      }
    } else if (depth === 0 && !/\s/u.test(character)) {
      fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `${label} has text outside JSON`);
    }
  }
  if (quoted || depth !== 0 || values.length === 0 || values.length > 100_000) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      `${label} is empty, incomplete, or oversized`,
    );
  }
  return values;
}

function projectedFiles(entries) {
  return entries.map(({ path: filePath, bytes, sha256: digest }) => ({
    path: filePath,
    bytes,
    sha256: digest,
  }));
}

function requireExactLaneInventory(entries, label) {
  const projection = projectedFiles(entries);
  if (JSON.stringify(projection.map((entry) => entry.path)) !== JSON.stringify(LANE_FILES)) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      `${label} must contain the exact closed D1A build output inventory`,
    );
  }
  return projection;
}

function validateExecutionReceipt(execution, plan, planBody, source, lanes, metadataBodies) {
  assertExactKeys(
    execution,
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
    "scanner two-build execution receipt",
  );
  if (
    execution.schemaVersion !== 1 ||
    execution.kind !== "agng.aen.d1a.two-build-execution.v1" ||
    execution.status !== "TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED" ||
    execution.activationAuthority !== "NONE" ||
    execution.planSha256 !== sha256(planBody) ||
    !Array.isArray(execution.lanes) ||
    execution.lanes.length !== 2
  ) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "two-build receipt is not exact");
  }
  for (const field of ["sourceCommit", "sourceTree", "sourceSetSha256"]) {
    if (execution[field] !== source[field]) {
      fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", `two-build ${field} differs from source`);
    }
  }
  if (JSON.stringify(execution.toolchain) !== JSON.stringify(verifyHostToolchain())) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      "two-build toolchain differs from the owner-Mac pinned toolchain",
    );
  }

  for (const [index, [laneName, laneEntries]] of lanes.entries()) {
    const record = execution.lanes[index];
    const planBuild = plan.builds[index];
    const metadataBody = metadataBodies[index];
    assertExactKeys(
      record,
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
      `scanner two-build lane ${laneName}`,
    );
    const files = projectedFiles(laneEntries);
    const subjectFiles = files.filter((entry) => entry.path !== "provenance.json");
    const provenanceSidecar = laneEntries.find((entry) => entry.path === "provenance.json");
    const outputSetSha256 = sourceSetDigest(subjectFiles);
    const outputSubject = {
      kind: "agng.aen.d1a.local-output-subject.v1",
      name: `build-${laneName.toLowerCase()}`,
      sha256: outputSetSha256,
      files: subjectFiles,
    };
    const lineage = verifyBuildkitMetadata(
      metadataBody,
      provenanceSidecar?.body,
      planBuild,
      source,
      readStableRegularFile(
        path.join(realpathSync(plan.repositoryRoot), "aen/release/Dockerfile.d1a"),
      ).body,
      subjectFiles,
    );
    const expected = {
      lane: laneName,
      builder: planBuild.builder,
      createArgvSha256: jsonSha256(planBuild.createArgv),
      bootstrapArgvSha256: jsonSha256(planBuild.bootstrapArgv),
      inventoryArgvSha256: jsonSha256(planBuild.inventoryArgv),
      nodeInspectArgvSha256: jsonSha256(planBuild.nodeInspectArgv),
      buildArgvSha256: jsonSha256(planBuild.buildArgv),
      removeArgvSha256: jsonSha256(planBuild.removeArgv),
      contextArchiveSha256: source.contextArchiveSha256,
      files,
      outputSetSha256,
      outputSubject,
      outputSubjectSha256: jsonSha256(outputSubject),
      buildRef: lineage.buildRef,
      metadataSha256: lineage.metadataSha256,
      provenanceSha256: lineage.provenanceSha256,
      provenanceSidecarSha256: lineage.provenanceSidecarSha256,
      provenanceMaterials: lineage.provenanceMaterials,
      provenanceMaterialsSha256: lineage.provenanceMaterialsSha256,
      provenanceSubjects: lineage.provenanceSubjects,
      provenanceSubjectsSha256: lineage.provenanceSubjectsSha256,
    };
    for (const [field, value] of Object.entries(expected)) {
      if (JSON.stringify(record?.[field]) !== JSON.stringify(value)) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
          `two-build lane ${laneName} ${field} is not plan/output-bound`,
        );
      }
    }
    if (
      record.buildxInspectSha256 !== jsonSha256(record.buildxInspect) ||
      record.builderNodeSha256 !== jsonSha256(record.builderNode)
    ) {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
        `two-build lane ${laneName} host projections are not digest-bound`,
      );
    }
    verifyBuildxProjection(record.buildxInspect, planBuild);
    verifyBuilderNodeInspect(Buffer.from(JSON.stringify(record.builderNode), "utf8"), planBuild);
  }
  verifyIndependentBuildLineage(execution.lanes);
}

function validateLaneBinary(laneEntries, label) {
  const byPath = new Map(laneEntries.map((entry) => [entry.path, entry]));
  for (const descriptor of RELEASE_BINARIES) {
    const binary = byPath.get(descriptor.name);
    verifyMachO(binary.body, { mode: binary.mode }, `${label}/${descriptor.name}`);
    if (
      byPath.get(descriptor.buildIdFile).body.byteLength !== 0 ||
      readGoBuildIdFromMachO(binary.body, `${label}/${descriptor.name}`) !== ""
    ) {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
        `${label}/${descriptor.name} has a nonempty Go build ID`,
      );
    }
    if (
      byPath.get(`${descriptor.name}.sha256`).body.toString("utf8") !==
      `${binary.sha256}  /out/${descriptor.name}\n`
    ) {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
        `${label}/${descriptor.name} has invalid sha256sum output`,
      );
    }
  }
  return byPath;
}

function identicalLaneOutputs(laneA, laneB) {
  const reproducibleA = laneA.filter((entry) => entry.path !== "provenance.json");
  const reproducibleB = laneB.filter((entry) => entry.path !== "provenance.json");
  for (let index = 0; index < reproducibleA.length; index += 1) {
    if (
      reproducibleA[index].path !== reproducibleB[index].path ||
      reproducibleA[index].bytes !== reproducibleB[index].bytes ||
      reproducibleA[index].sha256 !== reproducibleB[index].sha256 ||
      !reproducibleA[index].body.equals(reproducibleB[index].body)
    ) {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_MISMATCH",
        `independent build output ${reproducibleA[index]?.path ?? index} is not byte-identical`,
      );
    }
  }
}

export function captureProductionBuildBinding(repository, buildOutputRoot) {
  const repositoryRoot = realpathSync(canonicalAbsolute(repository, "repository"));
  const outputRoot = realpathSync(canonicalAbsolute(buildOutputRoot, "build output root"));
  assertNoActiveBuildExecutionClaim(outputRoot, "scanner build capture");
  const source = verifySourceLock(repositoryRoot);
  const planEntry = readStableRegularFile(
    path.join(outputRoot, "build-plan.v1.json"),
    "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
  );
  let plan;
  try {
    plan = JSON.parse(planEntry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "build plan is not JSON");
  }
  const current = assertBuildPlanCurrent(plan, repositoryRoot);
  if (
    path.resolve(plan.outputRoot) !== outputRoot ||
    JSON.stringify(current) !== JSON.stringify(source) ||
    JSON.stringify(plan.source) !== JSON.stringify(source)
  ) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "build plan is not current and source-bound");
  }
  Object.defineProperty(plan, "repositoryRoot", {
    value: repositoryRoot,
    enumerable: false,
    configurable: false,
  });
  const laneA = inventoryRegularFilesWithBodies(path.join(outputRoot, "build-a"));
  const laneB = inventoryRegularFilesWithBodies(path.join(outputRoot, "build-b"));
  requireExactLaneInventory(laneA, "build A");
  requireExactLaneInventory(laneB, "build B");
  identicalLaneOutputs(laneA, laneB);
  const buildA = validateLaneBinary(laneA, "build-a");
  validateLaneBinary(laneB, "build-b");
  const metadataBodies = ["a", "b"].map(
    (lane) =>
      readStableRegularFile(
        path.join(outputRoot, `build-${lane}.buildkit-metadata.json`),
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      ).body,
  );
  const executionEntry = readStableRegularFile(
    path.join(outputRoot, "two-build-execution.v1.json"),
    "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
  );
  let execution;
  try {
    execution = JSON.parse(executionEntry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "two-build receipt is not JSON");
  }
  validateExecutionReceipt(
    execution,
    plan,
    planEntry.body,
    source,
    [
      ["A", laneA],
      ["B", laneB],
    ],
    metadataBodies,
  );
  const buildLineageSha256 = deriveBuildLineageSha256(
    executionEntry.body,
    [laneA, laneB].map(projectedFiles),
    metadataBodies,
  );
  const builderImageSubject = deriveBuilderImageSubject(execution.lanes);

  const goModEntry = readStableRegularFile(
    path.join(repositoryRoot, "aen/node/go.mod"),
    "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
  );
  if (sha256(goModEntry.body) !== source.goModSha256) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "go.mod differs from committed source");
  }
  const bundle = buildCanonicalScannerSourceBundle(repositoryRoot);
  const binaries = RELEASE_BINARIES.map((descriptor) => {
    const binary = buildA.get(descriptor.name);
    const packages = buildA.get(descriptor.packagesFile);
    const version = buildA.get(descriptor.versionFile);
    return Object.freeze({
      descriptor,
      identity: Object.freeze({ bytes: binary.bytes, sha256: binary.sha256 }),
      body: Buffer.from(binary.body),
      packagesBody: Buffer.from(packages.body),
      packagesSha256: packages.sha256,
      versionBody: Buffer.from(version.body),
      versionSha256: version.sha256,
      graph: binaryGraphFromVersionMetadata(version.body, packages.body, descriptor),
    });
  });
  const primary = binaries[0];
  const binary = buildA.get("aend");
  const goModules = buildA.get("go-modules.json");
  const goPackages = buildA.get("go-packages.json");
  const goVersionM = buildA.get("go-version-m.txt");
  const licenseContract = readStableRegularFile(
    path.join(repositoryRoot, "aen/release/contracts/d1a-license-inputs.v1.json"),
    "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
  ).body;
  const captured = Object.freeze({
    repositoryRoot,
    outputRoot,
    source: Object.freeze({ ...source }),
    sourceSha256: jsonSha256(source),
    planSha256: sha256(planEntry.body),
    buildLineageSha256,
    builderImageSubject,
    builderImageSubjectSha256: canonicalBuilderImageSubjectSha256(builderImageSubject),
    binary: Object.freeze({ bytes: binary.bytes, sha256: binary.sha256 }),
    binaryBody: Buffer.from(binary.body),
    releaseBinaries: Object.freeze(binaries),
    goMod: Object.freeze({ bytes: goModEntry.body.byteLength, sha256: sha256(goModEntry.body) }),
    goModBody: Buffer.from(goModEntry.body),
    sourceBundle: bundle,
    goModulesBody: Buffer.from(goModules.body),
    goPackagesBody: Buffer.from(goPackages.body),
    goVersionMBody: Buffer.from(goVersionM.body),
    goModulesSha256: goModules.sha256,
    goPackagesSha256: goPackages.sha256,
    goVersionMSha256: goVersionM.sha256,
    licenseContractBody: Buffer.from(licenseContract),
    licenseContractSha256: sha256(licenseContract),
    binaryGraph: primary.graph,
  });
  assertNoActiveBuildExecutionClaim(outputRoot, "completed scanner build capture");
  return captured;
}

export function sameProductionBuildBinding(left, right) {
  const releaseProjection = (value) =>
    value.releaseBinaries === undefined
      ? null
      : value.releaseBinaries.map(
          ({ descriptor, identity, packagesSha256, versionSha256, graph }) => ({
            name: descriptor.name,
            identity,
            packagesSha256,
            versionSha256,
            graph,
          }),
        );
  return (
    left.repositoryRoot === right.repositoryRoot &&
    left.outputRoot === right.outputRoot &&
    left.sourceSha256 === right.sourceSha256 &&
    left.planSha256 === right.planSha256 &&
    left.buildLineageSha256 === right.buildLineageSha256 &&
    left.builderImageSubjectSha256 === right.builderImageSubjectSha256 &&
    JSON.stringify(left.builderImageSubject) === JSON.stringify(right.builderImageSubject) &&
    JSON.stringify(releaseProjection(left)) === JSON.stringify(releaseProjection(right)) &&
    left.binary.sha256 === right.binary.sha256 &&
    left.binary.bytes === right.binary.bytes &&
    left.goMod.sha256 === right.goMod.sha256 &&
    left.goMod.bytes === right.goMod.bytes &&
    left.sourceBundle.sha256 === right.sourceBundle.sha256 &&
    left.sourceBundle.bytes === right.sourceBundle.bytes &&
    left.sourceBundle.sourceSetSha256 === right.sourceBundle.sourceSetSha256 &&
    left.goModulesSha256 === right.goModulesSha256 &&
    left.goPackagesSha256 === right.goPackagesSha256 &&
    left.goVersionMSha256 === right.goVersionMSha256 &&
    left.licenseContractSha256 === right.licenseContractSha256 &&
    JSON.stringify(left.binaryGraph) === JSON.stringify(right.binaryGraph)
  );
}

const sameBinding = sameProductionBuildBinding;

function trackedCapsuleIdentity(root, entry) {
  const absolutePath = path.join(root, ...entry.path.split("/"));
  const observed = readStableRegularFile(
    absolutePath,
    "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
  );
  const destinationMode = modeOf(observed.stat);
  if (
    observed.stat.uid !== currentUid() ||
    ![PRIVATE_FILE_MODE, 0o700].includes(destinationMode) ||
    observed.body.byteLength !== entry.bytes ||
    sha256(observed.body) !== entry.sha256
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      `${entry.path} is not an exact owner-owned capsule file`,
    );
  }
  return Object.freeze({
    absolutePath,
    relativePath: entry.path,
    bytes: entry.bytes,
    sha256: entry.sha256,
    sourceMode: null,
    destinationMode,
  });
}

function assertCapsuleDirectoryTree(root) {
  const visit = (directory) => {
    ownerDirectory(directory, "read-only capsule directory");
    for (const name of readdirSync(directory).sort()) {
      const child = path.join(directory, name);
      const stat = lstatSync(child, { bigint: true });
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        visit(child);
      } else if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
          "read-only capsule contains a link or special filesystem entry",
        );
      }
    }
  };
  visit(root);
}

function exactCanonicalReceiptFile(root, relativePath, label) {
  const entry = readStableRegularFile(
    path.join(root, ...relativePath.split("/")),
    "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
  );
  let value;
  try {
    value = JSON.parse(entry.body.toString("utf8"));
  } catch {
    fail("AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID", `${label} is not JSON`);
  }
  const receipt = canonicalReceipt(value);
  if (!receipt.body.equals(entry.body)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID", `${label} is not canonical`);
  }
  return receipt;
}

function rehydrateReadOnlyCapsule(root, binding) {
  assertCapsuleDirectoryTree(root);
  const inventory = inventoryRegularFilesWithBodies(root);
  const entries = Object.freeze(inventory.map((entry) => trackedCapsuleIdentity(root, entry)));
  const byPath = new Map(entries.map((entry) => [entry.relativePath, entry]));
  if (byPath.size !== entries.length) {
    fail("AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID", "capsule paths are not unique");
  }
  const requireEntry = (relativePath, label) => {
    const entry = byPath.get(relativePath);
    if (!entry) {
      fail("AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID", `${label} is missing`);
    }
    return entry;
  };
  const receipt = exactCanonicalReceiptFile(
    root,
    "evidence/scanner-capsule.v1.json",
    "scanner capsule receipt",
  );
  assertExactKeys(
    receipt.value,
    [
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
    "read-only scanner capsule receipt",
  );
  const receiptEntry = requireEntry("evidence/scanner-capsule.v1.json", "scanner capsule receipt");
  const sealed = entries
    .filter((entry) => entry !== receiptEntry)
    .map(({ relativePath, bytes, sha256: digest, destinationMode }) => ({
      bytes,
      destinationMode,
      relativePath,
      sha256: digest,
    }))
    .sort((left, right) =>
      left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
    );
  if (
    receipt.value.schemaVersion !== 1 ||
    receipt.value.kind !== "agng.aen.d1a.scanner-capsule.v1" ||
    receipt.value.status !== "PINNED_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN" ||
    receipt.value.activationAuthority !== "NONE" ||
    JSON.stringify(receipt.value.sealedFiles) !== JSON.stringify(sealed)
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "scanner capsule receipt does not bind its exact sealed inventory",
    );
  }

  const expectedSubjects = [
    ...binding.releaseBinaries.map((entry) => [`subjects/${entry.descriptor.name}`, entry.body]),
    ["subjects/aen/node/go.mod", binding.goModBody],
    ["subjects/canonical-source-text-bundle.tar", binding.sourceBundle.body],
  ];
  const subjects = Object.freeze(
    expectedSubjects.map(([relativePath, body]) => {
      const identity = requireEntry(relativePath, relativePath);
      if (identity.bytes !== body.byteLength || identity.sha256 !== sha256(body)) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
          `${relativePath} differs from the current source/build binding`,
        );
      }
      return identity;
    }),
  );
  const tools = Object.freeze(
    Object.fromEntries(
      Object.entries(PINNED_SCANNER_TOOLS).map(([role, pin]) => [
        role,
        Object.freeze({
          binary: requireEntry(`tools/${pin.name}`, `${role} executable`),
          receipt: requireEntry(
            `tools/receipts/${pin.name}.INSTALL_RECEIPT.json`,
            `${role} install receipt`,
          ),
          bottleSha256: pin.bottleSha256,
          sourceIdentity: pin,
        }),
      ]),
    ),
  );
  const databases = Object.freeze({
    osvGo: requireEntry(PINNED_DATABASE_ARCHIVES.osvGo.relativePath, "OSV database archive"),
    osvAlpine: requireEntry(
      PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
      "Alpine OSV database archive",
    ),
    goVulndb: requireEntry(
      PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
      "Go vulnerability database archive",
    ),
  });
  const databaseFiles = Object.freeze(
    entries.filter((entry) => entry.relativePath.startsWith("databases/govuln/db/")),
  );
  const verifiedDatabase = verifyScannerDatabaseCapsule({
    directory: path.join(root, "databases/govuln/db"),
    expectedTree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
  });
  if (verifiedDatabase.files.length !== databaseFiles.length) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "expanded vulnerability database identity count differs",
    );
  }
  const databaseReceipt = exactCanonicalReceiptFile(
    root,
    "evidence/scanner-database-capsule.v1.json",
    "scanner database receipt",
  );
  const databaseReceiptEntry = requireEntry(
    "evidence/scanner-database-capsule.v1.json",
    "scanner database receipt",
  );
  const alpineReview = reviewOsvEcosystemArchiveCandidate({
    archivePath: databases.osvAlpine.absolutePath,
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
  });
  const alpineReviewReceipt = canonicalReceipt(alpineReview);
  const alpineReviewReceiptEntry = requireEntry(
    "evidence/osv-alpine-archive-review.v1.json",
    "Alpine OSV archive review receipt",
  );
  if (
    alpineReviewReceiptEntry.bytes !== alpineReviewReceipt.bytes ||
    alpineReviewReceiptEntry.sha256 !== alpineReviewReceipt.sha256 ||
    !readStableRegularFile(alpineReviewReceiptEntry.absolutePath).body.equals(
      alpineReviewReceipt.body,
    ) ||
    JSON.stringify(canonicalReceipt(receipt.value.reviewedDatabaseCandidates).value) !==
      JSON.stringify(
        canonicalReceipt({
          osvAlpine: {
            receipt: {
              bytes: alpineReviewReceiptEntry.bytes,
              relativePath: alpineReviewReceiptEntry.relativePath,
              sha256: alpineReviewReceiptEntry.sha256,
            },
            status: alpineReview.status,
            trustedProductionPin: false,
          },
        }).value,
      )
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "Alpine OSV archive review differs from the sealed candidate receipt",
    );
  }
  const alpineCommittedPolicyAdoption = deriveOsvAlpineCommittedPolicyAdoption({
    candidateReview: alpineReview,
    candidateReviewReceipt: {
      bytes: alpineReviewReceipt.bytes,
      sha256: alpineReviewReceipt.sha256,
    },
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    scannerPolicySha256: binding.source.scannerPolicySha256,
    sourceCommit: binding.source.sourceCommit,
    sourceTree: binding.source.sourceTree,
    sourceSetSha256: binding.source.sourceSetSha256,
  });
  const alpineCommittedPolicyAdoptionReceipt = canonicalReceipt(alpineCommittedPolicyAdoption);
  const alpineCommittedPolicyAdoptionReceiptEntry = requireEntry(
    OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
    "Alpine OSV committed-policy adoption receipt",
  );
  if (
    alpineCommittedPolicyAdoptionReceiptEntry.bytes !==
      alpineCommittedPolicyAdoptionReceipt.bytes ||
    alpineCommittedPolicyAdoptionReceiptEntry.sha256 !==
      alpineCommittedPolicyAdoptionReceipt.sha256 ||
    !readStableRegularFile(alpineCommittedPolicyAdoptionReceiptEntry.absolutePath).body.equals(
      alpineCommittedPolicyAdoptionReceipt.body,
    ) ||
    JSON.stringify(canonicalReceipt(receipt.value.adoptedDatabaseSnapshots).value) !==
      JSON.stringify(
        canonicalReceipt({
          osvAlpine: {
            receipt: {
              bytes: alpineCommittedPolicyAdoptionReceiptEntry.bytes,
              relativePath: alpineCommittedPolicyAdoptionReceiptEntry.relativePath,
              sha256: alpineCommittedPolicyAdoptionReceiptEntry.sha256,
            },
            status: alpineCommittedPolicyAdoption.status,
            purpose: alpineCommittedPolicyAdoption.purpose,
            eligibleForBoundedD1aSnapshotScan: true,
            globalZeroAdvisoryClaim: false,
            activationAuthority: "NONE",
          },
        }).value,
      )
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "Alpine OSV committed-policy adoption differs from the exact sealed receipt",
    );
  }

  const contractPath = path.join(root, "contracts/d1a-license-inputs.v1.json");
  const contractEntry = requireEntry(
    "contracts/d1a-license-inputs.v1.json",
    "license input contract",
  );
  if (
    contractEntry.bytes !== D1A_LICENSE_INPUT_CONTRACT_BODY.bytes ||
    contractEntry.sha256 !== D1A_LICENSE_INPUT_CONTRACT_BODY.sha256
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "license input contract differs from its reviewed identity",
    );
  }
  const verifiedContract = loadLicenseInputContract(contractPath);
  const verifiedLicense = verifyLicenseCapsule({ capsuleRoot: root, verifiedContract });
  const licenseEntries = Object.freeze(
    verifiedLicense.runtime.entries.map((entry) =>
      requireEntry(entry.relativePath, `license input ${entry.relativePath}`),
    ),
  );
  const licenseReceipt = canonicalReceipt(verifiedLicense.evidence);
  const licenseReceiptEntry = requireEntry(
    "evidence/license-capsule.v1.json",
    "license capsule receipt",
  );
  if (
    licenseReceiptEntry.bytes !== licenseReceipt.bytes ||
    licenseReceiptEntry.sha256 !== licenseReceipt.sha256 ||
    !readStableRegularFile(licenseReceiptEntry.absolutePath).body.equals(licenseReceipt.body)
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "license capsule receipt differs from reverified inputs",
    );
  }
  const license = Object.freeze({
    verifiedContract,
    runtime: verifiedLicense.runtime,
    evidence: verifiedLicense.evidence,
    entries: licenseEntries,
    contractEntry,
    receipt: licenseReceipt,
    receiptEntry: licenseReceiptEntry,
    deriveClosure: (options) => deriveLicenseClosureEvidence({ ...options, verifiedContract }),
  });
  const layout = Object.freeze({
    root,
    subjects: path.join(root, "subjects"),
    tools: path.join(root, "tools"),
    osvRoot: path.join(root, "databases/osv-root"),
    govulnArchive: path.join(root, PINNED_DATABASE_ARCHIVES.goVulndb.relativePath),
    govulnDbRoot: path.join(root, "databases/govuln/db"),
    home: path.join(root, "home"),
    tmp: path.join(root, "tmp"),
    evidence: path.join(root, "evidence"),
  });
  return Object.freeze({
    layout,
    tools,
    databases,
    reviewedDatabaseCandidates: Object.freeze({
      osvAlpine: Object.freeze({
        review: alpineReview,
        receipt: alpineReviewReceipt,
        receiptEntry: alpineReviewReceiptEntry,
      }),
    }),
    adoptedDatabaseSnapshots: Object.freeze({
      osvAlpine: Object.freeze({
        adoption: alpineCommittedPolicyAdoption,
        receipt: alpineCommittedPolicyAdoptionReceipt,
        receiptEntry: alpineCommittedPolicyAdoptionReceiptEntry,
      }),
    }),
    databaseFiles,
    databaseReceipt,
    databaseReceiptEntry,
    subjects,
    license,
    entries,
    receipt,
    receiptEntry,
  });
}

function exactSubject(capsule, relativePath, label) {
  const matches = capsule.subjects.filter((entry) => entry.relativePath === relativePath);
  if (matches.length !== 1) {
    fail("AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID", `${label} is not present exactly once`);
  }
  return matches[0];
}

function assertIntegratedLicenseCapsule(capsule) {
  const license = capsule.license;
  if (
    !license ||
    typeof license !== "object" ||
    !license.verifiedContract ||
    !license.runtime ||
    !license.evidence ||
    !license.receipt ||
    !Buffer.isBuffer(license.receipt.body) ||
    !Array.isArray(license.entries) ||
    license.entries.length !== 84 ||
    !license.receiptEntry ||
    !Array.isArray(capsule.entries) ||
    !license.entries.every((entry) => capsule.entries.includes(entry)) ||
    !capsule.entries.includes(license.receiptEntry)
  ) {
    fail(
      "AEN_D1A_SCANNER_LICENSE_CAPSULE_INTEGRATION_REQUIRED",
      "scanner capsule must seal and track all 84 license inputs and their receipt before execution",
    );
  }
  return license;
}

function exactCapsuleInventory(capsule) {
  const actual = projectedFiles(inventoryRegularFilesWithBodies(capsule.layout.root));
  const expected = capsule.entries
    .map(({ relativePath, bytes, sha256: digest }) => ({
      path: relativePath,
      bytes,
      sha256: digest,
    }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
      "materialized scanner input capsule has untracked, missing, or changed files",
    );
  }
}

function exactInvocations(capsule, scratchRoot) {
  const binaries = Object.freeze(
    Object.fromEntries(
      RELEASE_BINARIES.map((descriptor) => [
        descriptor.name,
        exactSubject(capsule, `subjects/${descriptor.name}`, `${descriptor.name} binary`),
      ]),
    ),
  );
  const binary = binaries.aend;
  const goMod = exactSubject(capsule, "subjects/aen/node/go.mod", "committed go.mod");
  const sourceBundle = exactSubject(
    capsule,
    "subjects/canonical-source-text-bundle.tar",
    "canonical source bundle",
  );
  const license = assertIntegratedLicenseCapsule(capsule);
  const syftInvocations = RELEASE_BINARIES.map((descriptor) =>
    syftInvocation({
      name: descriptor.name === "aend" ? "syft" : `syft-${descriptor.name}`,
      capsuleRoot: capsule.layout.root,
      scratchRoot,
      tool: capsule.tools.syft.binary,
      toolReceipt: capsule.tools.syft.receipt,
      binary: binaries[descriptor.name],
      capsuleReceipt: capsule.receiptEntry,
      license,
    }),
  );
  const govulnInvocations = RELEASE_BINARIES.map((descriptor) =>
    govulnInvocation({
      name: descriptor.name === "aend" ? "govuln" : `govuln-${descriptor.name}`,
      capsuleRoot: capsule.layout.root,
      scratchRoot,
      tool: capsule.tools.govuln.binary,
      toolReceipt: capsule.tools.govuln.receipt,
      binary: binaries[descriptor.name],
      databaseArchive: capsule.databases.goVulndb,
      databaseFiles: capsule.databaseFiles,
      databaseReceipt: capsule.databaseReceiptEntry,
      capsuleReceipt: capsule.receiptEntry,
    }),
  );
  const invocations = Object.freeze([
    ...syftInvocations,
    osvInvocation({
      capsuleRoot: capsule.layout.root,
      scratchRoot,
      tool: capsule.tools.osv.binary,
      toolReceipt: capsule.tools.osv.receipt,
      goMod,
      databaseArchive: capsule.databases.osvGo,
      capsuleReceipt: capsule.receiptEntry,
    }),
    ...govulnInvocations,
    gitleaksInvocation({
      capsuleRoot: capsule.layout.root,
      scratchRoot,
      tool: capsule.tools.gitleaks.binary,
      toolReceipt: capsule.tools.gitleaks.receipt,
      sourceBundle,
      capsuleReceipt: capsule.receiptEntry,
    }),
  ]);
  const tracked = new Set(invocations.flatMap((entry) => entry.trackedFiles));
  // Alpine OSV archive + adoption/review receipts are sealed in the shared capsule for the
  // builder-image scanner lane; binary invocations do not consume them.
  const builderImageOnlySealed = new Set(
    [
      capsule.databases?.osvAlpine,
      capsule.reviewedDatabaseCandidates?.osvAlpine?.receiptEntry,
      capsule.adoptedDatabaseSnapshots?.osvAlpine?.receiptEntry,
    ].filter(Boolean),
  );
  for (const entry of capsule.entries) {
    if (!tracked.has(entry) && !builderImageOnlySealed.has(entry)) {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_CAPSULE_INVALID",
        `sealed capsule input ${entry.relativePath} is not tracked by any invocation`,
      );
    }
  }
  return { invocations, binary, binaries, goMod, sourceBundle, license };
}

/** Direct + retained-indirect requires from committed go.mod (OSV lockfile inventory). */
function packagesFromGoModBody(goModBody) {
  const text = goModBody.toString("utf8");
  if (text.includes("\0") || text.includes("\r")) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "go.mod encoding is not canonical");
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
      fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "go.mod contains an unrecognized require");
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
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "go.mod dependency inventory is empty");
  }
  return packages;
}

function compiledPackages(goPackagesBody) {
  return parseJsonStream(goPackagesBody, "go-packages.json")
    .map((entry) => entry?.ImportPath)
    .filter((entry) => typeof entry === "string");
}

function binaryGraphFromVersionMetadata(
  goVersionMBody,
  goPackagesBody,
  descriptor = RELEASE_BINARIES[0],
) {
  const text = goVersionMBody.toString("utf8");
  if (text.includes("\0") || text.includes("\r") || !text.endsWith("\n")) {
    fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "go-version-m.txt encoding is invalid");
  }
  const lines = text.trimEnd().split("\n");
  const escapedName = descriptor.name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const versionMatch = new RegExp(`(?:^|/)${escapedName}: (go[0-9]+\\.[0-9]+\\.[0-9]+)$`, "u").exec(
    lines[0] ?? "",
  );
  if (!versionMatch || versionMatch[1] !== "go1.25.12") {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      "binary metadata does not identify Go 1.25.12",
    );
  }
  let root = null;
  let mainModuleCount = 0;
  const modules = [];
  for (const [index, line] of lines.slice(1).entries()) {
    const fields = line.replace(/^\t/u, "").split("\t");
    if (fields[0] === "path") {
      if (fields.length !== 2 || root !== null) {
        fail("AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID", "binary metadata repeats its root");
      }
      root = fields[1];
    } else if (fields[0] === "mod") {
      if (
        fields.length < 3 ||
        fields[1] !== "github.com/de0la0cruz/agng-corpus-architect/aen/node" ||
        fields[2] !== "(devel)"
      ) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
          `binary metadata row ${index + 1} has an unexpected main module`,
        );
      }
      mainModuleCount += 1;
      modules.push({ path: fields[1], version: fields[2] });
    } else if (fields[0] === "dep") {
      if (fields.length < 3 || fields[1].length === 0 || !/^v[0-9]/u.test(fields[2])) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
          `binary metadata row ${index + 1} has an invalid dependency`,
        );
      }
      modules.push({ path: fields[1], version: fields[2] });
    } else if (fields[0] === "=>") {
      fail(
        "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
        "binary metadata contains a replacement dependency",
      );
    }
  }
  const expectedRoot = descriptor.root;
  modules.sort((left, right) =>
    `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
  );
  if (
    root !== expectedRoot ||
    mainModuleCount !== 1 ||
    modules.length === 0 ||
    new Set(modules.map((entry) => `${entry.path}\0${entry.version}`)).size !== modules.length
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      "binary metadata has an invalid root or compiled module inventory",
    );
  }
  const packages = [...new Set(compiledPackages(goPackagesBody))].sort();
  if (!packages.includes(expectedRoot)) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID",
      `compiled package graph omits ${descriptor.name}`,
    );
  }
  return Object.freeze({
    goVersion: versionMatch[1],
    modules: Object.freeze(modules.map((entry) => Object.freeze(entry))),
    roots: Object.freeze([expectedRoot]),
    packages: Object.freeze(packages),
  });
}

function securityExpectations(binding, subjects, capsule, completed) {
  const status = Object.fromEntries(
    completed.map((entry) => [entry.invocation.value.name, entry.result.status]),
  );
  return {
    statuses: { osv: status.osv, govuln: status.govuln, gitleaks: status.gitleaks },
    tools: SECURITY_TOOL_EXPECTATIONS,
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
        uri: pathToFileURL(capsule.layout.govulnDbRoot).href,
      },
    },
    subjects: {
      binary: { sha256: subjects.binary.sha256 },
      goMod: { sha256: subjects.goMod.sha256 },
      sourceBundle: { sha256: subjects.sourceBundle.sha256 },
    },
    goMod: {
      sourcePath: subjects.goMod.relativePath,
      // OSV lockfile scan inventory matches go.mod requires (not full go list -m all).
      packages: packagesFromGoModBody(binding.goModBody),
    },
    binary: {
      goVersion: binding.binaryGraph.goVersion,
      modules: binding.binaryGraph.modules.map((entry) => ({ ...entry })),
      roots: [...binding.binaryGraph.roots],
      packages: [...binding.binaryGraph.packages],
    },
  };
}

function scannerResult(completed, name) {
  const matches = completed.filter((entry) => entry.invocation.value.name === name);
  if (matches.length !== 1) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_RESULT_INVALID",
      `${name} result is not present exactly once`,
    );
  }
  if (matches[0].result.stderr.byteLength !== 0) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_RESULT_INVALID",
      `${name} emitted stderr; the unreviewed diagnostic is not release evidence`,
    );
  }
  return matches[0];
}

function closedScannerContext(binding, prepared, completed, securityExpectationsValue) {
  const build = (buildId) => ({
    buildId,
    binaryBytes: binding.binary.bytes,
    binarySha256: binding.binary.sha256,
    goModulesSha256: binding.goModulesSha256,
    goPackagesSha256: binding.goPackagesSha256,
    goVersionMSha256: binding.goVersionMSha256,
    sourceCommit: binding.source.sourceCommit,
    sourceTree: binding.source.sourceTree,
    sourceSetSha256: binding.source.sourceSetSha256,
    binaryGraph: {
      goVersion: binding.binaryGraph.goVersion,
      modules: binding.binaryGraph.modules.map((entry) => ({ ...entry })),
      roots: [...binding.binaryGraph.roots],
      packages: [...binding.binaryGraph.packages],
    },
    activationAuthority: "NONE",
  });
  const results = Object.fromEntries(
    completed
      .filter((entry) => SCANNER_ORDER.includes(entry.invocation.value.name))
      .map((entry) => {
        const name = entry.invocation.value.name;
        return [
          name,
          {
            status: entry.result.status,
            stdout: Buffer.from(entry.result.stdout),
            stderr: Buffer.from(entry.result.stderr),
            invocationReceipt: Buffer.from(entry.invocation.body),
          },
        ];
      }),
  );
  return {
    builds: { A: build("A"), B: build("B") },
    subjects: {
      binary: Buffer.from(binding.binaryBody),
      goMod: Buffer.from(binding.goModBody),
      goModules: Buffer.from(binding.goModulesBody),
      goPackages: Buffer.from(binding.goPackagesBody),
      goVersionM: Buffer.from(binding.goVersionMBody),
      sourceBundle: Buffer.from(binding.sourceBundle.body),
      licenseContract: Buffer.from(binding.licenseContractBody),
    },
    receipts: {
      osvAlpinePolicyAdoption: Buffer.from(
        prepared.capsule.adoptedDatabaseSnapshots.osvAlpine.receipt.body,
      ),
      osvAlpineReview: Buffer.from(
        prepared.capsule.reviewedDatabaseCandidates.osvAlpine.receipt.body,
      ),
      scannerCapsule: Buffer.from(prepared.capsule.receipt.body),
      databaseCapsule: Buffer.from(prepared.capsule.databaseReceipt.body),
      sourceBundle: canonicalReceipt(binding.sourceBundle.receipt).body,
      licenseCapsule: Buffer.from(prepared.capsule.license.receipt.body),
    },
    rawResults: results,
    verifiedLicenseContract: prepared.capsule.license.verifiedContract,
    securityExpectations: securityExpectationsValue,
  };
}

function persistClosure({ stateRoot, binding, capsule, invocations, completed, closure }) {
  const pending = createOwnerDirectory(stateRoot, `${RESULT_DIRECTORY}-pending`);
  const sourceReceiptBody = canonicalReceipt(binding.sourceBundle.receipt).body;
  const licenseReceiptBody = capsule.license.receipt.body;
  const osvAlpineReviewReceiptBody = capsule.reviewedDatabaseCandidates.osvAlpine.receipt.body;
  const osvAlpinePolicyAdoptionReceiptBody =
    capsule.adoptedDatabaseSnapshots.osvAlpine.receipt.body;
  for (const [label, body] of [
    ["Alpine committed-policy adoption receipt", osvAlpinePolicyAdoptionReceiptBody],
    ["Alpine database review receipt", osvAlpineReviewReceiptBody],
    ["scanner capsule receipt", capsule.receipt.body],
    ["database capsule receipt", capsule.databaseReceipt.body],
    ["source-bundle receipt", sourceReceiptBody],
    ["license-capsule receipt", licenseReceiptBody],
    ...invocations.map((invocation) => [
      `${invocation.name} invocation receipt`,
      invocationReceipt(invocation).body,
    ]),
  ]) {
    assertPathNeutralReceipt(body, label);
  }
  const outputs = [
    ["raw-syft-spdx.json", closure.raw.syft],
    ["raw-osv.json", closure.raw.osv],
    ["raw-govuln.json", closure.raw.govuln],
    ["raw-gitleaks.json", closure.raw.gitleaks],
    ...RELEASE_HELPER_BINARIES.flatMap((descriptor) => [
      [`raw-syft-${descriptor.name}-spdx.json`, closure.helperRaw[descriptor.name].syft],
      [`raw-govuln-${descriptor.name}.json`, closure.helperRaw[descriptor.name].govuln],
    ]),
    ["binary.sbom.spdx.json", Buffer.from(closure.sbom.canonicalJson, "utf8")],
    ["license-closure.v1.json", canonicalJsonBody(closure.closed.license.closure)],
    ["scanner-security-evidence.v1.json", canonicalJsonBody(closure.closed.security)],
    ["closed-scanner-evidence.v1.json", canonicalJsonBody(closure.closed)],
    ["helper-binary-scanner-evidence.v1.json", canonicalJsonBody(closure.helperEvidence)],
    ["scanner-capsule.v1.json", capsule.receipt.body],
    ["scanner-database-capsule.v1.json", capsule.databaseReceipt.body],
    ["scanner-source-bundle.v1.json", sourceReceiptBody],
    ["license-capsule.v1.json", licenseReceiptBody],
    ["osv-alpine-archive-review.v1.json", osvAlpineReviewReceiptBody],
  ];
  for (const invocation of invocations) {
    outputs.push([`invocation-${invocation.name}.v1.json`, invocationReceipt(invocation).body]);
  }
  const written = outputs.map(([basename, body]) => {
    if (!/^[a-z][a-z0-9.-]{0,127}$/u.test(basename)) {
      fail("AEN_D1A_SCANNER_COORDINATOR_OUTPUT_INVALID", "result basename is invalid");
    }
    return {
      basename,
      ...writeExclusive(path.join(pending, basename), body),
    };
  });
  const execution = canonicalReceipt({
    activationAuthority: "NONE",
    binarySha256: binding.binary.sha256,
    buildLineageSha256: binding.buildLineageSha256,
    buildPlanSha256: binding.planSha256,
    capsuleReceiptSha256: capsule.receipt.sha256,
    invocations: completed.map((entry) => ({
      name: entry.invocation.value.name,
      invocationSha256: entry.invocation.sha256,
      result: entry.resultIdentity,
    })),
    kind: "agng.aen.d1a.scanner-execution.v1",
    outputs: written
      .map(({ basename, bytes, sha256: digest }) => ({ basename, bytes, sha256: digest }))
      .sort((left, right) => left.basename.localeCompare(right.basename)),
    schemaVersion: 1,
    sourceBindingSha256: binding.sourceSha256,
    sourceBundleSha256: binding.sourceBundle.sha256,
    status: "SCANNERS_EXECUTED_SEMANTICALLY_CLOSED_NON_ACTIVATING",
  });
  writeExclusive(path.join(pending, "scanner-execution.v1.json"), execution.body);
  const pendingInventory = resultDirectoryInventory(pending);
  const finalRoot = path.join(stateRoot, RESULT_DIRECTORY);
  if (existsSync(finalRoot)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_STATE_EXISTS", "scanner results already exist");
  }
  return Object.freeze({
    pendingRoot: pending,
    finalRoot,
    receipt: execution.value,
    receiptSha256: execution.sha256,
    pendingInventory,
    activationAuthority: "NONE",
  });
}

function resultDirectoryInventory(root) {
  const files = projectedFiles(inventoryRegularFilesWithBodies(root));
  return Object.freeze({
    fileCount: files.length,
    totalBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
    sourceSetSha256: sourceSetDigest(files),
    files: Object.freeze(files.map((entry) => Object.freeze({ ...entry }))),
  });
}

function sameResultInventory(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function finalizeResultDirectory({ pendingRoot, finalRoot, expectedInventory, afterRename }) {
  ownerDirectory(pendingRoot, "pending scanner results");
  if (
    existsSync(finalRoot) ||
    !sameResultInventory(expectedInventory, resultDirectoryInventory(pendingRoot))
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_RESULT_DRIFT",
      "pending scanner result inventory changed before publication",
    );
  }
  renameSync(pendingRoot, finalRoot);
  if (afterRename !== undefined) await afterRename(finalRoot);
  ownerDirectory(finalRoot, "published scanner results");
  const published = resultDirectoryInventory(finalRoot);
  if (!sameResultInventory(expectedInventory, published)) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_RESULT_DRIFT",
      "published scanner result inventory differs after atomic rename",
    );
  }
  return published;
}

function isWithin(candidate, parent) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function overlaps(left, right) {
  return isWithin(left, right) || isWithin(right, left);
}

function isSynchronizedPath(value) {
  return ["/Library/Mobile Documents/", "/Dropbox/", "/Google Drive/", "/OneDrive/"].some(
    (marker) => value.includes(marker),
  );
}

function exactPathOptions(value, keys, label) {
  assertExactKeys(value, keys, label);
  return Object.fromEntries(keys.map((key) => [key, canonicalAbsolute(value[key], key)]));
}

function preparationOptions(value) {
  const options = exactPathOptions(
    value,
    PREPARATION_OPTION_KEYS,
    "production scanner preparation options",
  );
  const repository = realpathSync(options.repository);
  const buildOutputRoot = realpathSync(options.buildOutputRoot);
  const scannerStateRoot = realpathSync(
    ownerDirectory(options.scannerStateRoot, "scanner preparation state root", { empty: true }),
  );
  const goVulndbStoreRoot = realpathSync(
    ownerDirectory(options.goVulndbStoreRoot, "Go vulnerability database store"),
  );
  if (
    overlaps(scannerStateRoot, repository) ||
    overlaps(scannerStateRoot, buildOutputRoot) ||
    overlaps(scannerStateRoot, goVulndbStoreRoot) ||
    overlaps(goVulndbStoreRoot, repository) ||
    overlaps(goVulndbStoreRoot, buildOutputRoot) ||
    isSynchronizedPath(scannerStateRoot) ||
    isSynchronizedPath(goVulndbStoreRoot)
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_PATH_INVALID",
      "preparation state and database stores must be disjoint and outside source, build output, and synchronized storage",
    );
  }
  return { ...options, repository, buildOutputRoot, scannerStateRoot, goVulndbStoreRoot };
}

function executionOptions(value) {
  const options = exactPathOptions(
    value,
    EXECUTION_OPTION_KEYS,
    "production scanner execution options",
  );
  const repository = realpathSync(options.repository);
  const buildOutputRoot = realpathSync(options.buildOutputRoot);
  const scannerStateRoot = realpathSync(
    ownerDirectory(options.scannerStateRoot, "scanner execution state root", { empty: true }),
  );
  const readOnlyCapsuleRoot = realpathSync(
    ownerDirectory(options.readOnlyCapsuleRoot, "read-only scanner capsule root"),
  );
  if (
    overlaps(scannerStateRoot, repository) ||
    overlaps(scannerStateRoot, buildOutputRoot) ||
    overlaps(scannerStateRoot, readOnlyCapsuleRoot) ||
    overlaps(readOnlyCapsuleRoot, repository) ||
    overlaps(readOnlyCapsuleRoot, buildOutputRoot) ||
    isSynchronizedPath(scannerStateRoot) ||
    isSynchronizedPath(readOnlyCapsuleRoot)
  ) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_PATH_INVALID",
      "execution state and read-only capsule must be disjoint and outside source, build output, and synchronized storage",
    );
  }
  return { ...options, repository, buildOutputRoot, scannerStateRoot, readOnlyCapsuleRoot };
}

export function prepareProductionScannerCapsule(value) {
  const options = preparationOptions(value);
  const initial = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
  const staging = createOwnerDirectory(options.scannerStateRoot, "staging");
  const sourceBundlePath = path.join(staging, "canonical-source-text-bundle.tar");
  writeExclusive(sourceBundlePath, initial.sourceBundle.body);
  const goVulndbPrepared = prepareScannerDatabaseCapsule({
    archivePath: options.goVulndbArchivePath,
    storeRoot: options.goVulndbStoreRoot,
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
  });
  const sourcePaths = {
    ...Object.fromEntries(
      initial.releaseBinaries.map((entry) => [
        entry.descriptor.name,
        path.join(initial.outputRoot, `build-a/${entry.descriptor.name}`),
      ]),
    ),
    goMod: path.join(initial.repositoryRoot, "aen/node/go.mod"),
    sourceBundle: sourceBundlePath,
  };
  const sourceModes = Object.fromEntries(
    Object.entries(sourcePaths).map(([key, filePath]) => [
      key,
      modeOf(readStableRegularFile(filePath).stat),
    ]),
  );
  const capsule = materializePinnedScannerCapsule({
    capsuleRoot: path.join(options.scannerStateRoot, "capsule"),
    osvGoArchivePath: options.osvGoArchivePath,
    osvGoArchiveMode: modeOf(readStableRegularFile(options.osvGoArchivePath).stat),
    osvAlpineArchivePath: options.osvAlpineArchivePath,
    osvAlpineArchiveMode: modeOf(readStableRegularFile(options.osvAlpineArchivePath).stat),
    goVulndbArchivePath: options.goVulndbArchivePath,
    goVulndbArchiveMode: modeOf(readStableRegularFile(options.goVulndbArchivePath).stat),
    goVulndbPrepared,
    osvAlpineCommittedPolicyBinding: {
      scannerPolicySha256: initial.source.scannerPolicySha256,
      sourceCommit: initial.source.sourceCommit,
      sourceTree: initial.source.sourceTree,
      sourceSetSha256: initial.source.sourceSetSha256,
    },
    licenseInputs: {
      contractPath: path.join(
        initial.repositoryRoot,
        "aen/release/contracts/d1a-license-inputs.v1.json",
      ),
      moduleCacheRoot: options.licenseModuleCacheRoot,
      stdlibLicensePath: options.stdlibLicensePath,
      stdlibPatentsPath: options.stdlibPatentsPath,
    },
    subjects: [
      ...initial.releaseBinaries.map((entry) => ({
        name: entry.descriptor.name,
        sourcePath: sourcePaths[entry.descriptor.name],
        bytes: entry.identity.bytes,
        sha256: entry.identity.sha256,
        sourceMode: sourceModes[entry.descriptor.name],
        executable: true,
      })),
      {
        name: "aen/node/go.mod",
        sourcePath: sourcePaths.goMod,
        bytes: initial.goMod.bytes,
        sha256: initial.goMod.sha256,
        sourceMode: sourceModes.goMod,
      },
      {
        name: "canonical-source-text-bundle.tar",
        sourcePath: sourcePaths.sourceBundle,
        bytes: initial.sourceBundle.bytes,
        sha256: initial.sourceBundle.sha256,
        sourceMode: sourceModes.sourceBundle,
      },
    ],
  });
  exactCapsuleInventory(capsule);
  const after = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
  if (!sameBinding(initial, after)) {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT",
      "build/source binding changed during capsule preparation",
    );
  }
  const capsuleInventory = resultDirectoryInventory(capsule.layout.root);
  const preparation = canonicalReceipt({
    activationAuthority: "NONE",
    binarySha256: initial.binary.sha256,
    capsuleInventory,
    capsuleReceiptSha256: capsule.receipt.sha256,
    kind: "agng.aen.d1a.production-scanner-capsule-preparation.v1",
    schemaVersion: 1,
    sourceBindingSha256: initial.sourceSha256,
    status: "CAPSULE_PREPARED_EXECUTION_REQUIRES_VERIFIED_READ_ONLY_MOUNT",
  });
  writeExclusive(
    path.join(options.scannerStateRoot, "scanner-capsule-preparation.v1.json"),
    preparation.body,
  );
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.production-scanner-capsule-preparation.v1",
    status: "CAPSULE_PREPARED_EXECUTION_REQUIRES_VERIFIED_READ_ONLY_MOUNT",
    capsuleRoot: capsule.layout.root,
    capsuleReceiptSha256: capsule.receipt.sha256,
    capsuleInventorySha256: jsonSha256(capsuleInventory),
    preparationReceiptSha256: preparation.sha256,
    activationAuthority: "NONE",
    executionAuthority: "NONE_UNTIL_SEPARATELY_MOUNTED_READ_ONLY",
  });
}

/**
 * Runs the reviewed scanners only from a separately mounted read-only capsule after exact current
 * committed source and byte-identical independent build outputs are rebound. This path-only API
 * accepts neither subject bytes nor caller-provided preparation/execution/closure callbacks.
 */
export async function executeProductionScanners(value) {
  const options = executionOptions(value);
  const initialMount = captureReadOnlyCapsuleMount(options.readOnlyCapsuleRoot);
  const descriptor = openSync(
    initialMount.root,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    verifyOpenMountDescriptor(descriptor, initialMount);
    const initial = captureProductionBuildBinding(options.repository, options.buildOutputRoot);
    const capsule = rehydrateReadOnlyCapsule(initialMount.root, initial);
    exactCapsuleInventory(capsule);
    const capsuleInventory = resultDirectoryInventory(initialMount.root);
    const scratchRoot = createScannerScratchRoot(options.scannerStateRoot);
    const exact = exactInvocations(capsule, scratchRoot);
    const capsuleIdentitySha256 = jsonSha256({
      inventory: capsuleInventory,
      mount: initialMount,
      receiptSha256: capsule.receipt.sha256,
    });
    const binding = {
      buildSubjectsSha256: jsonSha256({
        binaries: initial.releaseBinaries.map((entry) => ({
          name: entry.descriptor.name,
          identity: entry.identity,
          packagesSha256: entry.packagesSha256,
          versionSha256: entry.versionSha256,
        })),
        buildLineageSha256: initial.buildLineageSha256,
        goModulesSha256: initial.goModulesSha256,
        goPackagesSha256: initial.goPackagesSha256,
        goVersionMSha256: initial.goVersionMSha256,
      }),
      buildPlanSha256: initial.planSha256,
      buildLineageSha256: initial.buildLineageSha256,
      capsuleIdentitySha256,
      goModSha256: initial.goMod.sha256,
      scannerPolicySha256: initial.source.scannerPolicySha256,
      sourceBindingSha256: initial.sourceSha256,
      sourceBundleSha256: initial.sourceBundle.sha256,
      runId: sha256(
        Buffer.from(
          `${initial.sourceSha256}\0${initial.binary.sha256}\0${initial.buildLineageSha256}\0${capsuleIdentitySha256}`,
        ),
      ).slice(0, 32),
    };
    const recaptureInputs = (stage) => {
      const currentBinding = captureProductionBuildBinding(
        options.repository,
        options.buildOutputRoot,
      );
      const currentMount = captureReadOnlyCapsuleMount(initialMount.root);
      verifyOpenMountDescriptor(descriptor, initialMount);
      exactCapsuleInventory(capsule);
      const currentInventory = resultDirectoryInventory(initialMount.root);
      if (
        !sameBinding(initial, currentBinding) ||
        !sameMount(initialMount, currentMount) ||
        !sameResultInventory(capsuleInventory, currentInventory)
      ) {
        fail(
          "AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT",
          `source/build/read-only capsule binding changed ${stage}`,
        );
      }
    };
    let persisted;
    const result = await runClaimedScannerPlan({
      claimPath: path.join(options.scannerStateRoot, CLAIM_BASENAME),
      binding,
      prepare: async () => {
        recaptureInputs("before scanner execution");
        return Object.freeze({
          capsuleRoot: capsule.layout.root,
          scratchRoot,
          invocations: exact.invocations,
          capsule,
          subjects: Object.freeze({
            binary: exact.binary,
            binaries: exact.binaries,
            goMod: exact.goMod,
            sourceBundle: exact.sourceBundle,
          }),
        });
      },
      closure: async ({ prepared, completed, runnerAuthority }) => {
        if (runnerAuthority !== "EXECUTION_ONLY_SEMANTIC_SCANNER_CLOSURE_NOT_CLAIMED") {
          fail("AEN_D1A_SCANNER_COORDINATOR_RESULT_INVALID", "runner claimed semantic authority");
        }
        const syft = scannerResult(completed, "syft");
        const osv = scannerResult(completed, "osv");
        const govuln = scannerResult(completed, "govuln");
        const gitleaks = scannerResult(completed, "gitleaks");
        const sbom = canonicalizeSyftSpdx(syft.result.stdout, {
          expectedDocumentName: "aend",
          expectedBinarySha256: initial.binary.sha256,
        });
        const expectations = securityExpectations(
          initial,
          prepared.subjects,
          prepared.capsule,
          completed,
        );
        const context = closedScannerContext(initial, prepared, completed, expectations);
        const closed = deriveClosedScannerEvidence(context);
        verifyClosedScannerEvidence(closed, context);
        const helperRaw = Object.fromEntries(
          RELEASE_HELPER_BINARIES.map((descriptor) => {
            const syftHelper = scannerResult(completed, `syft-${descriptor.name}`);
            const govulnHelper = scannerResult(completed, `govuln-${descriptor.name}`);
            return [
              descriptor.name,
              {
                syft: Buffer.from(syftHelper.result.stdout),
                govuln: Buffer.from(govulnHelper.result.stdout),
              },
            ];
          }),
        );
        const helperEvidence = deriveHelperBinaryScannerEvidence({
          helpers: RELEASE_HELPER_BINARIES.map((descriptor) => {
            const captured = initial.releaseBinaries.find(
              (entry) => entry.descriptor.name === descriptor.name,
            );
            const syftHelper = scannerResult(completed, `syft-${descriptor.name}`);
            const govulnHelper = scannerResult(completed, `govuln-${descriptor.name}`);
            return {
              name: descriptor.name,
              binary: Buffer.from(captured.body),
              graph: captured.graph,
              syft: {
                status: syftHelper.result.status,
                stdout: Buffer.from(syftHelper.result.stdout),
                stderr: Buffer.from(syftHelper.result.stderr),
                invocationReceipt: Buffer.from(syftHelper.invocation.body),
              },
              govuln: {
                status: govulnHelper.result.status,
                stdout: Buffer.from(govulnHelper.result.stdout),
                stderr: Buffer.from(govulnHelper.result.stderr),
                invocationReceipt: Buffer.from(govulnHelper.invocation.body),
              },
            };
          }),
          executionDatabaseUri: pathToFileURL(prepared.capsule.layout.govulnDbRoot).href,
          scannerCapsuleReceipt: Buffer.from(prepared.capsule.receipt.body),
        });
        recaptureInputs("during semantic closure");
        persisted = persistClosure({
          stateRoot: options.scannerStateRoot,
          binding: initial,
          capsule: prepared.capsule,
          invocations: prepared.invocations,
          completed,
          closure: {
            raw: {
              syft: Buffer.from(syft.result.stdout),
              osv: Buffer.from(osv.result.stdout),
              govuln: Buffer.from(govuln.result.stdout),
              gitleaks: Buffer.from(gitleaks.result.stdout),
            },
            sbom,
            closed,
            helperRaw,
            helperEvidence,
          },
        });
      },
    });
    if (!persisted || result.executionMode !== "PRODUCTION_SANDBOX_EXEC") {
      fail("AEN_D1A_SCANNER_COORDINATOR_RESULT_INVALID", "scanner closure did not persist exactly");
    }
    recaptureInputs("after scanner claim release");
    const publishedInventory = await finalizeResultDirectory({
      pendingRoot: persisted.pendingRoot,
      finalRoot: persisted.finalRoot,
      expectedInventory: persisted.pendingInventory,
    });
    recaptureInputs("after final result publication");
    return Object.freeze({
      schemaVersion: 1,
      kind: "agng.aen.d1a.production-scanner-coordination.v1",
      status: "SCANNERS_EXECUTED_SEMANTICALLY_CLOSED_NON_ACTIVATING",
      sourceCommit: initial.source.sourceCommit,
      binarySha256: initial.binary.sha256,
      resultRoot: persisted.finalRoot,
      scannerExecutionSha256: persisted.receiptSha256,
      publishedInventory,
      readOnlyCapsuleIdentitySha256: capsuleIdentitySha256,
      activationAuthority: "NONE",
      networkAuthority: "SCANNER_SUBPROCESSES_NETWORK_DENIED_ONLY",
    });
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Pure hostile-test surface. This deliberately cannot produce production evidence and exists so
 * race/drift/mismatch behavior can be tested without scanner executables or provider/network use.
 */
export async function executeScannerCoordinatorForTestOnly({
  binding,
  recapture,
  materialize,
  run,
  close,
}) {
  if (
    !binding ||
    typeof recapture !== "function" ||
    typeof materialize !== "function" ||
    typeof run !== "function" ||
    typeof close !== "function"
  ) {
    fail("AEN_D1A_SCANNER_COORDINATOR_TEST_INVALID", "test-only coordinator inputs are invalid");
  }
  const before = await recapture();
  if (!sameBinding(binding, before)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT", "test binding changed before materialization");
  }
  const prepared = await materialize();
  const afterPrepare = await recapture();
  if (!sameBinding(binding, afterPrepare)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT", "test binding changed during materialization");
  }
  const completed = await run(prepared);
  await close({ prepared, completed });
  const afterClose = await recapture();
  if (!sameBinding(binding, afterClose)) {
    fail("AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT", "test binding changed during closure");
  }
  return Object.freeze({
    status: "TEST_ONLY_COORDINATOR_EXERCISED_NO_EVIDENCE",
    evidenceAuthority: "NONE_TEST_ONLY_INJECTED_PRIMITIVES",
    activationAuthority: "NONE",
  });
}

export function deriveScannerBinaryGraphForTestOnly(goVersionMBody, goPackagesBody) {
  const binaryGraph = binaryGraphFromVersionMetadata(goVersionMBody, goPackagesBody);
  return Object.freeze({
    binaryGraph,
    evidenceAuthority: "NONE_TEST_ONLY_PARSER_PROJECTION",
    activationAuthority: "NONE",
  });
}

export function verifyPathNeutralScannerReceiptForTestOnly(value) {
  const receipt = canonicalReceipt(value);
  assertPathNeutralReceipt(receipt.body, "test-only scanner receipt");
  return Object.freeze({
    bytes: receipt.bytes,
    sha256: receipt.sha256,
    evidenceAuthority: "NONE_TEST_ONLY_RECEIPT_CHECK",
    activationAuthority: "NONE",
  });
}

export function parseReadOnlyCapsuleMountForTestOnly(body, capsuleRoot) {
  const mount = parseReadOnlyMountTable(body, capsuleRoot);
  return Object.freeze({
    mount,
    evidenceAuthority: "NONE_TEST_ONLY_MOUNT_PARSER",
    activationAuthority: "NONE",
  });
}

export async function finalizeScannerResultsForTestOnly({ pendingRoot, finalRoot, afterRename }) {
  if (typeof afterRename !== "function") {
    fail(
      "AEN_D1A_SCANNER_COORDINATOR_TEST_INVALID",
      "test-only finalizer requires an explicit hostile-test callback",
    );
  }
  const expectedInventory = resultDirectoryInventory(pendingRoot);
  await finalizeResultDirectory({ pendingRoot, finalRoot, expectedInventory, afterRename });
  return Object.freeze({
    status: "TEST_ONLY_FINALIZER_EXERCISED_NO_EVIDENCE",
    evidenceAuthority: "NONE_TEST_ONLY_RESULT_FINALIZER",
    activationAuthority: "NONE",
  });
}

if (import.meta.url === SCRIPT_URL) {
  fail(
    "AEN_D1A_SCANNER_COORDINATOR_API_REQUIRED",
    "use the reviewed in-process production coordinator; no free-form CLI is exposed",
  );
}
