#!/usr/bin/env node

import { Buffer } from "node:buffer";
import {
  constants,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  canonicalContextArchive,
  fail,
  inventoryRegularFiles,
  inventoryRegularFilesWithBodies,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";
import { assertBuildPlanCurrent } from "./plan-builds.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const RELEASE_FILES = [
  "aen/release/Dockerfile.d1a",
  "aen/release/Dockerfile.d1a.dockerignore",
  "aen/release/cmd/source-verify/main.go",
  "aen/release/contracts/d1a-release-contract.v1.json",
  "aen/release/contracts/scanner-policy.v1.json",
];
const DOCKERFILE_BINDING_COPY = "aen/release/contracts/Dockerfile.d1a.bound";

export { canonicalContextArchive } from "./lib.mjs";

function writeExclusive(filePath, body, mode = 0o600) {
  mkdirSync(path.dirname(filePath), { mode: 0o700, recursive: true });
  const descriptor = openSync(
    filePath,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
    mode,
  );
  try {
    let offset = 0;
    while (offset < body.length) {
      const written = writeSync(descriptor, body, offset, body.length - offset);
      if (written <= 0) fail("AEN_D1A_BUILD_CONTEXT_INVALID", `could not write ${filePath}`);
      offset += written;
    }
  } finally {
    closeSync(descriptor);
  }
}

function captureContextInputs(repository, source) {
  const nodeRoot = path.join(repository, "aen/node");
  const node = inventoryRegularFilesWithBodies(nodeRoot);
  const sourceFiles = node
    .filter((entry) => entry.path !== "source-lock.v1.json")
    .map(({ path: filePath, bytes, sha256: digest }) => ({
      path: filePath,
      bytes,
      sha256: digest,
    }));
  if (sourceSetDigest(sourceFiles) !== source.sourceSetSha256) {
    fail("AEN_D1A_BUILD_PLAN_STALE", "captured node source differs from the planned source set");
  }
  const release = RELEASE_FILES.map((relative) => {
    const { body } = readStableRegularFile(path.join(repository, relative));
    return { relative, body, sha256: sha256(body) };
  });
  const expected = new Map([
    ["aen/release/Dockerfile.d1a", source.dockerfileSha256],
    ["aen/release/cmd/source-verify/main.go", source.releaseVerifierSha256],
    ["aen/release/contracts/d1a-release-contract.v1.json", source.releaseContractSha256],
    ["aen/release/contracts/scanner-policy.v1.json", source.scannerPolicySha256],
  ]);
  for (const entry of release) {
    const expectedDigest = expected.get(entry.relative);
    if (expectedDigest && entry.sha256 !== expectedDigest) {
      fail("AEN_D1A_BUILD_PLAN_STALE", `${entry.relative} differs from the planned binding`);
    }
  }
  return { node, release };
}

function expectedContextFiles(captured) {
  const files = [
    ...captured.node.map(({ path: filePath, bytes, sha256: digest }) => ({
      path: `aen/node/${filePath}`,
      bytes,
      sha256: digest,
    })),
    ...captured.release.map(({ relative, body, sha256: digest }) => ({
      path: relative,
      bytes: body.byteLength,
      sha256: digest,
    })),
  ];
  const dockerfile = files.find((entry) => entry.path === "aen/release/Dockerfile.d1a");
  if (!dockerfile) fail("AEN_D1A_BUILD_CONTEXT_INVALID", "Dockerfile input is missing");
  files.push({ ...dockerfile, path: DOCKERFILE_BINDING_COPY });
  return files.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}

function planBody(plan) {
  return Buffer.from(`${JSON.stringify(plan, null, 2)}\n`, "utf8");
}

function expectedReceipt(plan, source, files, archive) {
  const contextSetSha256 = sourceSetDigest(files);
  const archiveSha256 = sha256(archive);
  if (archiveSha256 !== source.contextArchiveSha256) {
    fail(
      "AEN_D1A_BUILD_CONTEXT_INVALID",
      "canonical context archive differs from the source binding",
    );
  }
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.build-contexts.v1",
    status: "TWO_CLOSED_CONTEXTS_MATERIALIZED_NOT_BUILT",
    sourceCommit: source.sourceCommit,
    sourceTree: source.sourceTree,
    sourceSetSha256: source.sourceSetSha256,
    planSha256: sha256(planBody(plan)),
    contexts: plan.builds.map((build) => ({
      lane: build.lane,
      path: path.basename(build.context),
      contextSetSha256,
      archivePath: path.basename(build.archive),
      archiveBytes: archive.byteLength,
      archiveSha256,
      files,
    })),
    activationAuthority: "NONE",
  };
}

export function verifyMaterializedContexts(plan, repository = process.cwd()) {
  const source = assertBuildPlanCurrent(plan, repository);
  const topLevel = readdirSync(plan.outputRoot).sort();
  const expectedTopLevel = [
    "build-contexts.v1.json",
    "build-plan.v1.json",
    "context-a",
    "context-a.tar",
    "context-b",
    "context-b.tar",
  ];
  if (JSON.stringify(topLevel) !== JSON.stringify(expectedTopLevel)) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", "materialized output inventory is not exact");
  }
  const captured = captureContextInputs(repository, source);
  const files = expectedContextFiles(captured);
  const archive = canonicalContextArchive(
    [
      ...captured.node.map((entry) => ({ path: `aen/node/${entry.path}`, body: entry.body })),
      ...captured.release.map((entry) => ({ path: entry.relative, body: entry.body })),
      {
        path: DOCKERFILE_BINDING_COPY,
        body: captured.release.find((entry) => entry.relative === "aen/release/Dockerfile.d1a")
          .body,
      },
    ].sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
  );
  const expected = expectedReceipt(plan, source, files, archive);
  const capturedPlan = readStableRegularFile(
    path.join(plan.outputRoot, "build-plan.v1.json"),
    "AEN_D1A_BUILD_PLAN_INVALID",
  ).body;
  if (!capturedPlan.equals(planBody(plan))) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "materialized build plan differs from canonical bytes");
  }
  let actual;
  try {
    actual = JSON.parse(
      readStableRegularFile(path.join(plan.outputRoot, "build-contexts.v1.json")).body.toString(
        "utf8",
      ),
    );
  } catch {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", "build-context receipt is not valid JSON");
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", "build-context receipt differs from the exact checkout");
  }
  for (const build of plan.builds) {
    if (JSON.stringify(inventoryRegularFiles(build.context)) !== JSON.stringify(files)) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `context ${build.lane} differs from its receipt`);
    }
    if (!readStableRegularFile(build.archive).body.equals(archive)) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `context archive ${build.lane} differs from checkout`);
    }
  }
  assertBuildPlanCurrent(plan, repository);
  return actual;
}

export function materializeContexts(plan, repository = process.cwd()) {
  const source = assertBuildPlanCurrent(plan, repository);
  if (existsSync(plan.outputRoot)) {
    if (readdirSync(plan.outputRoot).length !== 0) {
      fail("AEN_D1A_CONTEXT_OUTPUT_NOT_EMPTY", "context output root must be empty");
    }
  } else {
    mkdirSync(plan.outputRoot, { mode: 0o700 });
  }
  writeExclusive(path.join(plan.outputRoot, "build-plan.v1.json"), planBody(plan));
  const captured = captureContextInputs(repository, source);
  const dockerfileBody = captured.release.find(
    (entry) => entry.relative === "aen/release/Dockerfile.d1a",
  ).body;
  const contexts = [];
  for (const build of plan.builds) {
    mkdirSync(build.context, { mode: 0o700 });
    for (const entry of captured.node) {
      writeExclusive(path.join(build.context, "aen/node", entry.path), entry.body);
    }
    for (const entry of captured.release) {
      writeExclusive(path.join(build.context, entry.relative), entry.body);
    }
    writeExclusive(path.join(build.context, DOCKERFILE_BINDING_COPY), dockerfileBody);
    const files = inventoryRegularFiles(build.context);
    const archiveEntries = inventoryRegularFilesWithBodies(build.context).map((entry) => ({
      path: entry.path,
      body: entry.body,
    }));
    const archive = canonicalContextArchive(archiveEntries);
    if (sha256(archive) !== source.contextArchiveSha256) {
      fail("AEN_D1A_BUILD_CONTEXT_INVALID", `context ${build.lane} archive is not source-bound`);
    }
    writeExclusive(build.archive, archive);
    contexts.push({
      lane: build.lane,
      path: path.basename(build.context),
      contextSetSha256: sourceSetDigest(files),
      archivePath: path.basename(build.archive),
      archiveBytes: archive.byteLength,
      archiveSha256: sha256(archive),
      files,
    });
  }
  assertBuildPlanCurrent(plan, repository);
  const receipt = expectedReceipt(
    plan,
    source,
    contexts[0].files,
    readStableRegularFile(plan.builds[0].archive).body,
  );
  writeExclusive(
    path.join(plan.outputRoot, "build-contexts.v1.json"),
    Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, "utf8"),
  );
  return verifyMaterializedContexts(plan, repository);
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const planPath = process.argv[2];
    if (!planPath) fail("AEN_D1A_BUILD_PLAN_INVALID", "plan JSON path is required");
    const plan = JSON.parse(readStableRegularFile(planPath).body.toString("utf8"));
    process.stdout.write(
      `${JSON.stringify(materializeContexts(plan, process.argv[3] ?? process.cwd()), null, 2)}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
