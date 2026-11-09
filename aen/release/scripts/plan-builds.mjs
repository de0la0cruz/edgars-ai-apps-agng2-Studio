#!/usr/bin/env node

import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { fail, printFailureAndExit } from "./lib.mjs";
import { BUILDKIT_IMAGE, hostRuntimePaths, verifyHostToolchain } from "./verify-host-toolchain.mjs";
import { verifySourceLock } from "./verify-source-lock.mjs";
import { verifyStaticContract } from "./verify-static.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const BUILDER_RUN_ID_PATTERN = /^[a-f0-9]{32}$/u;

export function newBuilderRunId() {
  return randomBytes(16).toString("hex");
}

export function canonicalBuilderName(sourceCommit, lane, builderRunId) {
  if (
    typeof sourceCommit !== "string" ||
    !/^[a-f0-9]{40}$/u.test(sourceCommit) ||
    !["a", "b"].includes(lane) ||
    typeof builderRunId !== "string" ||
    !BUILDER_RUN_ID_PATTERN.test(builderRunId)
  ) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "builder identity inputs are invalid");
  }
  return `agng-aen-d1a-${lane}-${sourceCommit.slice(0, 12)}-${builderRunId}`;
}

function isInside(candidate, parent) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function canonicalProspectivePath(candidate) {
  let existing = candidate;
  while (!existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) {
      fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output has no resolvable ancestor");
    }
    existing = parent;
  }
  const canonicalAncestor = realpathSync(existing);
  return path.join(canonicalAncestor, path.relative(existing, candidate));
}

function validateOutputRoot(outputRoot, repositoryRoot, { requireFresh }) {
  if (typeof outputRoot !== "string" || !path.isAbsolute(outputRoot)) {
    fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output root must be an absolute path");
  }
  const resolved = canonicalProspectivePath(path.resolve(outputRoot));
  const repo = realpathSync(repositoryRoot);
  if (resolved === path.parse(resolved).root || isInside(resolved, repo)) {
    fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output must remain outside the repository");
  }
  const synchronizedMarkers = [
    "/Library/Mobile Documents/",
    "/Dropbox/",
    "/Google Drive/",
    "/OneDrive/",
  ];
  if (synchronizedMarkers.some((marker) => resolved.includes(marker))) {
    fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output must remain outside synchronized storage");
  }
  if (existsSync(resolved)) {
    const stat = lstatSync(resolved);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output must be a non-symlink directory");
    }
    if (requireFresh && readdirSync(resolved).length !== 0) {
      fail("AEN_D1A_OUTPUT_ROOT_INVALID", "build output directory must be completely empty");
    }
  }
  return resolved;
}

function createPlan(source, destination, builderRunId) {
  const runtime = hostRuntimePaths(path.join(destination, "host-runtime"));

  const commonBuildArguments = [
    "--platform",
    "linux/arm64/v8",
    "--build-arg",
    "AEN_BUILDER_PLATFORM=linux/arm64/v8",
    "--build-arg",
    "SOURCE_DATE_EPOCH=0",
    "--build-arg",
    `SOURCE_COMMIT=${source.sourceCommit}`,
    "--build-arg",
    `SOURCE_TREE=${source.sourceTree}`,
    "--build-arg",
    `SOURCE_SET_SHA256=${source.sourceSetSha256}`,
    "--build-arg",
    `SOURCE_LOCK_SHA256=${source.sourceLockSha256}`,
    "--build-arg",
    `CONTEXT_ARCHIVE_SHA256=${source.contextArchiveSha256}`,
    "--build-arg",
    `RELEASE_DOCKERFILE_SHA256=${source.dockerfileSha256}`,
    "--build-arg",
    `RELEASE_CONTRACT_SHA256=${source.releaseContractSha256}`,
    "--build-arg",
    `RELEASE_VERIFIER_SHA256=${source.releaseVerifierSha256}`,
    "--build-arg",
    `SCANNER_POLICY_SHA256=${source.scannerPolicySha256}`,
    "--build-arg",
    `GO_MOD_SHA256=${source.goModSha256}`,
    "--build-arg",
    `GO_SUM_SHA256=${source.goSumSha256}`,
    "--target",
    "artifact",
    "--no-cache",
    "--provenance=mode=max,version=v1",
    "--sbom=false",
  ];
  const builds = ["a", "b"].map((lane) => {
    const builder = canonicalBuilderName(source.sourceCommit, lane, builderRunId);
    const output = path.join(destination, `build-${lane}`);
    const context = path.join(destination, `context-${lane}`);
    const nodeName = `buildx_buildkit_${builder}0`;
    return {
      lane: lane.toUpperCase(),
      builder,
      output,
      context,
      archive: `${context}.tar`,
      builderPreflightArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "buildx",
        "ls",
        "--format",
        "{{json .Name}}",
      ],
      nodePreflightArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "container",
        "ls",
        "--all",
        "--no-trunc",
        "--filter",
        `name=^/${nodeName}$`,
        "--format",
        '{"name":{{json .Names}},"containerId":{{json .ID}}}',
      ],
      createArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "buildx",
        "create",
        "--name",
        builder,
        "--driver",
        "docker-container",
        "--driver-opt",
        `image=${BUILDKIT_IMAGE}`,
        "--platform",
        "linux/arm64/v8",
      ],
      bootstrapArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "buildx",
        "inspect",
        builder,
        "--bootstrap",
      ],
      inventoryArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "buildx",
        "ls",
        "--format",
        "{{json .}}",
      ],
      nodeInspectArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "container",
        "inspect",
        "--format",
        '{"name":{{json .Name}},"containerId":{{json .Id}},"imageId":{{json .Image}},"configuredImage":{{json .Config.Image}}}',
        nodeName,
      ],
      buildArgv: [
        runtime.dockerCli,
        "--context",
        "desktop-linux",
        "buildx",
        "build",
        "--builder",
        builder,
        ...commonBuildArguments,
        "--file",
        "aen/release/Dockerfile.d1a",
        "--output",
        `type=local,dest=${output}`,
        "--metadata-file",
        path.join(destination, `build-${lane}.buildkit-metadata.json`),
        "-",
      ],
      removeArgv: [runtime.dockerCli, "--context", "desktop-linux", "buildx", "rm", builder],
    };
  });

  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.two-build-plan.v1",
    status: "PLAN_ONLY_NOT_EXECUTED",
    builderRunId,
    source,
    outputRoot: destination,
    builds,
    invariants: {
      distinctBuilders: builds[0].builder !== builds[1].builder,
      distinctOutputs: builds[0].output !== builds[1].output,
      distinctContexts: builds[0].context !== builds[1].context,
      distinctArchives: builds[0].archive !== builds[1].archive,
      cacheSharingAllowed: false,
      repositoryRootUsedAsDockerContext: false,
      canonicalArchivePassedOnStdin: true,
      ownerPrivateExecutorCopies: true,
      contextArchiveSha256: source.contextArchiveSha256,
      dockerIdentityComparedBeforeAndAfterEveryInvocation: true,
      closedBuildxBootstrapProjection: true,
      builderNodeImageInspected: true,
      builderNameAbsenceProvedBeforeCreate: true,
      builderOwnershipVerifiedBeforeCleanup: true,
      runtimePlatform: "darwin/arm64",
      buildxEnvironment: {
        BUILDX_METADATA_PROVENANCE: "max",
        BUILDX_METADATA_WARNINGS: "true",
      },
      buildkitImage: BUILDKIT_IMAGE,
      activationAuthority: "NONE",
    },
  };
}

export function planBuilds(repository = process.cwd(), outputRoot) {
  const repoRoot = realpathSync(path.resolve(repository));
  verifyStaticContract(path.join(repoRoot, "aen/release"));
  verifyHostToolchain();
  const source = verifySourceLock(repoRoot);
  const destination = validateOutputRoot(outputRoot, repoRoot, { requireFresh: true });
  return createPlan(source, destination, newBuilderRunId());
}

export function assertBuildPlanCurrent(plan, repository = process.cwd()) {
  if (
    !plan ||
    plan.kind !== "agng.aen.d1a.two-build-plan.v1" ||
    plan.status !== "PLAN_ONLY_NOT_EXECUTED" ||
    typeof plan.builderRunId !== "string" ||
    !BUILDER_RUN_ID_PATTERN.test(plan.builderRunId)
  ) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "build plan identity is invalid");
  }
  const repoRoot = realpathSync(path.resolve(repository));
  verifyStaticContract(path.join(repoRoot, "aen/release"));
  verifyHostToolchain();
  const current = verifySourceLock(repoRoot);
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
  ]) {
    if (plan.source[field] !== current[field]) {
      fail("AEN_D1A_BUILD_PLAN_STALE", `build plan ${field} no longer matches the checkout`);
    }
  }
  const destination = validateOutputRoot(plan.outputRoot, repoRoot, { requireFresh: false });
  const expected = createPlan(current, destination, plan.builderRunId);
  if (JSON.stringify(plan) !== JSON.stringify(expected)) {
    fail(
      "AEN_D1A_BUILD_PLAN_TAMPERED",
      "build plan paths, builders, arguments, or invariants differ from the canonical plan",
    );
  }
  return current;
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    process.stdout.write(
      `${JSON.stringify(planBuilds(process.argv[2] ?? process.cwd(), process.argv[3]), null, 2)}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
