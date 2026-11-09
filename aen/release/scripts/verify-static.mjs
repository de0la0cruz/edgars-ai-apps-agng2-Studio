#!/usr/bin/env node

import { fileURLToPath } from "node:url";
import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";
import {
  assertExactKeys,
  fail,
  parseJsonFile,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
} from "./lib.mjs";
import { verifyResolvedScannerPolicy } from "./verify-scanner-policy.mjs";

const RELEASE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_FRONTEND =
  "# syntax=docker/dockerfile:1@sha256:87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89";
const EXPECTED_BUILDER =
  "docker.io/library/golang@sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777";
const EXPECTED_INSTRUCTION_SHA256 =
  "502936faf4dab7c86caca443fb4deb8cd861ba2376c4105508c7d32b6a1018a2";
const EXPECTED_DOCKERIGNORE_SHA256 =
  "8669927c109dea3802f241a6d0d4ff9a9de1d612e066d8beaac9e289fd19eaa3";
const EXPECTED_RELEASE_CONTRACT_SHA256 =
  "8803372c53c2337848057d3f427018afe9b8386d0e6b2d97d53853b44641d865";
const EXPECTED_SCANNER_POLICY_SHA256 =
  "c8886ca3f36dab85a17a1051b572bc16db9fbd3aca1b1338788bada0a2649abc";
const EXPECTED_SCHEMA_SHA256 = new Map([
  [
    "source-lock.v1.schema.json",
    "7f4a57fea9dbd6434fd2828785371a070cf3a0fec328f46a838777cb96e63205",
  ],
  [
    "evidence-manifest.v1.schema.json",
    "2867e17038331baa7e6325b1477655ceb38037c867f597609dda62678dff0b3d",
  ],
]);

export function instructions(block) {
  if (block.includes("\0") || block.includes("\r")) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile contains forbidden control encoding");
  }
  const result = [];
  let current = "";
  for (const physical of block.split("\n")) {
    const trimmed = physical.trim();
    if (current === "" && (trimmed === "" || trimmed.startsWith("#"))) continue;
    if (trimmed.startsWith("#")) {
      fail(
        "AEN_RELEASE_DOCKERFILE_INVALID",
        "comments inside continued instructions are forbidden",
      );
    }
    const continued = trimmed.endsWith("\\");
    const fragment = continued ? trimmed.slice(0, -1).trimEnd() : trimmed;
    current = current === "" ? fragment : `${current} ${fragment}`;
    if (!continued) {
      const match = /^(\S+)(?:\s+(.*))?$/u.exec(current);
      if (!match) fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile instruction is invalid");
      result.push(
        `${match[1].toUpperCase()}${match[2] ? ` ${match[2].replace(/\s+/gu, " ")}` : ""}`,
      );
      current = "";
    }
  }
  if (current !== "") {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile ends inside a continued instruction");
  }
  return result;
}

export function verifyStaticContract(releaseRoot = RELEASE_ROOT) {
  const dockerfilePath = path.join(releaseRoot, "Dockerfile.d1a");
  const dockerfile = readStableRegularFile(dockerfilePath).body.toString("utf8");
  const lines = dockerfile.split("\n");
  if (lines[0] !== EXPECTED_FRONTEND) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile frontend digest is not exact");
  }
  const parsedInstructions = instructions(dockerfile);
  const instructionSha256 = sha256(Buffer.from(JSON.stringify(parsedInstructions), "utf8"));
  if (instructionSha256 !== EXPECTED_INSTRUCTION_SHA256) {
    fail(
      "AEN_RELEASE_DOCKERFILE_INVALID",
      "normalized Dockerfile instruction contract differs from the reviewed release lane",
    );
  }
  const dockerignore = readStableRegularFile(path.join(releaseRoot, "Dockerfile.d1a.dockerignore"));
  if (sha256(dockerignore.body) !== EXPECTED_DOCKERIGNORE_SHA256) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Docker build-context allowlist differs from policy");
  }

  const fromLines = parsedInstructions.filter((line) => /^FROM\s/u.test(line));
  const expectedFromLines = [
    `FROM --platform=$AEN_BUILDER_PLATFORM ${EXPECTED_BUILDER} AS dependency-acquisition`,
    `FROM --platform=$AEN_BUILDER_PLATFORM ${EXPECTED_BUILDER} AS compile`,
    "FROM scratch AS artifact",
  ];
  if (JSON.stringify(fromLines) !== JSON.stringify(expectedFromLines)) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile stage/base inventory is not exact");
  }
  if (/^ADD\s/imu.test(dockerfile)) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "ADD is forbidden in this release Dockerfile");
  }

  const dependencyStart = dockerfile.indexOf(" AS dependency-acquisition");
  const compileStart = dockerfile.indexOf(" AS compile", dependencyStart + 1);
  const artifactStart = dockerfile.indexOf("FROM scratch AS artifact", compileStart + 1);
  if (!(dependencyStart >= 0 && compileStart > dependencyStart && artifactStart > compileStart)) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "Dockerfile stages are incomplete or out of order");
  }
  const dependencyBlock = dockerfile.slice(dependencyStart, compileStart);
  const compileBlock = dockerfile.slice(compileStart, artifactStart);
  const artifactBlock = dockerfile.slice(artifactStart);

  if (/--mount=type=(?:secret|ssh)\b/u.test(dockerfile)) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "secret and SSH mounts are forbidden in the build");
  }

  for (const required of [
    "ARG AEN_BUILDER_PLATFORM=linux/arm64/v8",
    "ARG SOURCE_DATE_EPOCH=0",
    "ARG SOURCE_COMMIT",
    "ARG SOURCE_TREE",
    "ARG SOURCE_SET_SHA256",
    "ARG SOURCE_LOCK_SHA256",
    "ARG CONTEXT_ARCHIVE_SHA256",
    "ARG RELEASE_DOCKERFILE_SHA256",
    "ARG RELEASE_CONTRACT_SHA256",
    "ARG RELEASE_VERIFIER_SHA256",
    "ARG SCANNER_POLICY_SHA256",
    "ARG GO_MOD_SHA256",
    "ARG GO_SUM_SHA256",
  ]) {
    if (!dockerfile.slice(0, dependencyStart).includes(required)) {
      fail("AEN_RELEASE_DOCKERFILE_INVALID", `global build binding is missing ${required}`);
    }
  }
  if (instructions(dependencyBlock).filter((line) => /^RUN\s/u.test(line)).length !== 2) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "dependency stage must contain exactly two RUNs");
  }

  for (const required of [
    "COPY aen/node/ ./",
    "COPY aen/release/contracts/Dockerfile.d1a.bound /opt/aen/release/Dockerfile.d1a",
    "COPY aen/release/cmd/source-verify/main.go /opt/aen/release/source-verify.go",
    "RUN --network=none",
    "go1.25.12",
    "-o /opt/aen/bin/buildid cmd/buildid",
    "/opt/aen/bin/source-verify",
    "sha256sum /opt/aen/release/source-verify.go",
    "--expected-source-set",
    "--expected-source-lock",
    "--expected-context-archive",
    "--expected-dockerfile",
    "--expected-release-contract",
    "--expected-release-verifier",
    "--expected-scanner-policy",
    "--expected-go-mod",
    "--expected-go-sum",
    "RUN --network=default",
    "go mod download",
    "go mod verify",
    "go mod tidy -diff",
    "GOENV=off",
    "GOFLAGS=-mod=readonly",
    "GOWORK=off",
  ]) {
    if (!dependencyBlock.includes(required)) {
      fail("AEN_RELEASE_DOCKERFILE_INVALID", `dependency stage is missing ${required}`);
    }
  }
  for (const required of [
    "CGO_ENABLED=0",
    "GOOS=darwin",
    "GOARCH=arm64",
    "GOENV=off",
    "GOFLAGS=-mod=readonly",
    "GOWORK=off",
    "GOPROXY=off",
    "COPY aen/node/ ./",
    "COPY --from=dependency-acquisition /opt/aen/bin/buildid /opt/aen/bin/buildid",
    "COPY aen/release/contracts/Dockerfile.d1a.bound /opt/aen/release/Dockerfile.d1a",
    "RUN --network=none",
    'test "${AEN_BUILDER_PLATFORM}" = "linux/arm64/v8"',
    'test "${SOURCE_DATE_EPOCH}" = "0"',
    'test "${#SOURCE_COMMIT}" = "40"',
    'test "${#SOURCE_TREE}" = "40"',
    'test "${#SOURCE_SET_SHA256}" = "64"',
    "*[!0-9a-f]*) exit 93",
    "go list -mod=readonly -deps -json ./cmd/aend",
    "go list -mod=readonly -deps -json ./cmd/aen-process-probe",
    "go list -mod=readonly -deps -json ./cmd/aen-provision",
    "go mod tidy -diff",
    "go mod edit -json > /out/go-mod-edit.json",
    "/opt/aen/bin/source-verify",
    "--output /out/compile-binding.v1.json",
    "-buildmode=exe",
    "-buildvcs=false",
    "-trimpath",
    "-ldflags=-buildid=",
    "./cmd/aend",
    "./cmd/aen-process-probe",
    "./cmd/aen-provision",
    'test -z "$(/opt/aen/bin/buildid /out/aend)"',
    'test -z "$(/opt/aen/bin/buildid /out/aen-process-probe)"',
    'test -z "$(/opt/aen/bin/buildid /out/aen-provision)"',
    ": > /out/go-build-id.txt",
    ": > /out/aen-process-probe.go-build-id.txt",
    ": > /out/aen-provision.go-build-id.txt",
  ]) {
    if (!compileBlock.includes(required)) {
      fail("AEN_RELEASE_DOCKERFILE_INVALID", `compile stage is missing ${required}`);
    }
  }
  if (dockerfile.includes("go tool buildid")) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "the unavailable go tool buildid command is forbidden");
  }
  if (/RUN\s+--network=(?!none\b)/u.test(compileBlock)) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "compile stage contains a network-enabled RUN");
  }
  if (instructions(compileBlock).filter((line) => /^RUN\s/u.test(line)).length !== 1) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "compile stage must contain exactly one RUN");
  }
  if (
    /ARG\s+(?:SOURCE_COMMIT|SOURCE_TREE|SOURCE_SET_SHA256|SOURCE_LOCK_SHA256|CONTEXT_ARCHIVE_SHA256|RELEASE_DOCKERFILE_SHA256|RELEASE_CONTRACT_SHA256|RELEASE_VERIFIER_SHA256|SCANNER_POLICY_SHA256|GO_MOD_SHA256|GO_SUM_SHA256)=/u.test(
      dockerfile,
    )
  ) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "source binding arguments must have no fallback value");
  }

  const artifactInstructions = instructions(artifactBlock);
  if (
    artifactInstructions.some((line) => /^(RUN|ADD|SHELL|ENTRYPOINT|CMD|USER)\s/u.test(line)) ||
    artifactInstructions.filter((line) => /^COPY\s/u.test(line)).length !== 1 ||
    !artifactBlock.includes("COPY --from=compile /out/ /")
  ) {
    fail("AEN_RELEASE_DOCKERFILE_INVALID", "artifact target must only export compiler outputs");
  }

  const contractPath = path.join(releaseRoot, "contracts/d1a-release-contract.v1.json");
  const { value: contract, body: contractBody } = parseJsonFile(contractPath);
  if (sha256(contractBody) !== EXPECTED_RELEASE_CONTRACT_SHA256) {
    fail("AEN_RELEASE_CONTRACT_INVALID", "release contract differs from the reviewed policy");
  }
  assertExactKeys(
    contract,
    [
      "$schema",
      "schemaVersion",
      "kind",
      "status",
      "activationAuthority",
      "composition",
      "toolchain",
      "buildIsolation",
      "mandatorySourceInputs",
      "independentBuilds",
      "mandatoryEvidence",
      "evidenceRules",
      "currentGaps",
    ],
    "release contract",
  );
  if (
    contract.schemaVersion !== 1 ||
    contract.kind !== "agng.aen.d1a.release-contract.v1" ||
    contract.status !== "SPECIFIED_NOT_EXECUTED" ||
    contract.activationAuthority !== "NONE"
  ) {
    fail("AEN_RELEASE_CONTRACT_INVALID", "release contract overstates execution or authority");
  }
  if (
    contract.independentBuilds.requiredCount !== 2 ||
    JSON.stringify(contract.composition.entrypointPackages) !==
      JSON.stringify(["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"]) ||
    JSON.stringify(contract.composition.binaryNames) !==
      JSON.stringify(["aend", "aen-process-probe", "aen-provision"]) ||
    contract.independentBuilds.allBinarySha256ValuesMustMatch !== true ||
    contract.independentBuilds.allBinaryByteCountsMustMatch !== true ||
    contract.independentBuilds.sharedBuildCacheAllowed !== false ||
    contract.independentBuilds.digestPinnedBuildkitImageRequired !== true ||
    contract.toolchain.buildkitImage !==
      "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783" ||
    contract.toolchain.hostRuntimeUidPolicy !== "SAME_AS_EFFECTIVE_OWNER_AT_ACTIVATION" ||
    contract.toolchain.dockerContextPolicy !== "EXPLICIT_DESKTOP_LINUX_ON_EVERY_BUILDER_COMMAND" ||
    contract.buildIsolation.buildkitReproducibleTimestampArg !== "SOURCE_DATE_EPOCH=0" ||
    contract.buildIsolation.unboundSourceArgumentsFailCompile !== true ||
    contract.buildIsolation.repositoryRootAllowedAsDockerContext !== false ||
    contract.buildIsolation.twoClosedMaterializedContextsRequired !== true ||
    contract.buildIsolation.canonicalContextArchivesPassedOnStdin !== true ||
    contract.buildIsolation.maxBuildkitProvenanceRequired !== true ||
    contract.buildIsolation.copiedVerifierSha256CheckedBeforeCompile !== true ||
    contract.buildIsolation.ownerPrivateExecutorCopiesRequired !== true ||
    contract.buildIsolation.canonicalPlanRevalidationRequiredBeforeAndAfterMaterialization !==
      true ||
    contract.buildIsolation.dockerHostIdentityCheckedAroundEveryInvocation !== true ||
    contract.buildIsolation.buildxBootstrapProjectionRequired !== true ||
    contract.buildIsolation.builderNodeImageIdentityRequired !== true ||
    contract.evidenceRules.extraFilesAllowed !== false ||
    contract.evidenceRules.buildContextReceiptMustMatchExactReleaseCheckout !== true ||
    contract.evidenceRules.gitObjectBodiesMustIndependentlyMatchSha1Names !== true ||
    contract.evidenceRules.stageZeroIndexClosureMustMatchHead !== true ||
    contract.evidenceRules.buildPlanArgvAndOutputSubjectsMustMatchExecution !== true ||
    contract.evidenceRules.buildkitProvenanceMustBindMaterialsDockerfileAndSourceArguments !==
      true ||
    contract.evidenceRules.buildkitProvenanceMustBindCanonicalContextArchive !== true ||
    contract.evidenceRules.buildkitProvenanceMaterialMappingMustBeExact !== true ||
    contract.evidenceRules.buildkitProvenanceOutputSubjectsMustBeClosed !== true ||
    contract.evidenceRules.buildkitMetadataProvenancePredicateV02Required !== true ||
    contract.evidenceRules.localExporterProvenanceStatementV1Required !== true ||
    contract.evidenceRules.dualProvenanceSurfacesMustCrossBindExactly !== true ||
    contract.evidenceRules.provenanceMaterialMultiplicityMustBeTwoDockerfileTwoGoOneContext !==
      true ||
    contract.evidenceRules.provenanceStatementSubjectsMustBijectivelyBindExactPayloadOutputCount !==
      18 ||
    contract.evidenceRules.provenanceSidecarExcludedFromDeterministicOutputSet !== true ||
    contract.evidenceRules
      .helperBinarySbomAndAdvisoryEvidenceMustBeRecomputedFromPrivateRawOutputs !== true ||
    contract.evidenceRules.helperScannerInvocationsMustBindExactCapsuleBinaryBytes !== true ||
    contract.evidenceRules.helperEvidenceMustRemainNonActivating !== true ||
    contract.evidenceRules.scannerRecaptureMustBindCompleteBuildLineage !== true ||
    contract.evidenceRules.scannerExecutionReceiptMustBindCompleteBuildLineage !== true ||
    contract.evidenceRules.builderNodeImageMustMatchPinnedBuildkit !== true ||
    contract.evidenceRules.buildRecordsMustBindContextSetSha256 !== true ||
    contract.evidenceRules.builderImageLicenseInputSetMustBindExactFinalFilesystem !== true ||
    contract.evidenceRules.builderImageLicenseInputCountMustEqual !== 35 ||
    contract.evidenceRules.builderImageLicenseInputBytesMustEqual !== 67_124 ||
    contract.evidenceRules.builderImageLicenseInputSetSha256 !==
      "ae22947fda273c9c469a6b33ffbb68f234f1fc4100595b9b9c8dad5119f42f42" ||
    contract.evidenceRules.builderImageSingleSpdxExpressionClaimAllowed !== false ||
    contract.evidenceRules.builderImageArtifactSpdxConjunctionClaimAllowed !== false ||
    contract.evidenceRules.builderImageLegalConclusionAllowed !== false ||
    contract.evidenceRules.builderImageDistributionAuthorizationAllowed !== false ||
    contract.evidenceRules.secretsAllowed !== false
  ) {
    fail("AEN_RELEASE_CONTRACT_INVALID", "release/evidence closure is weaker than required");
  }
  const { value: scannerPolicy, body: scannerPolicyBody } = parseJsonFile(
    path.join(releaseRoot, "contracts/scanner-policy.v1.json"),
  );
  if (sha256(scannerPolicyBody) !== EXPECTED_SCANNER_POLICY_SHA256) {
    fail("AEN_D1A_SCANNER_POLICY_INVALID", "scanner policy differs from the reviewed allowlist");
  }
  verifyResolvedScannerPolicy(scannerPolicy);
  for (const [schemaName, expectedDigest] of EXPECTED_SCHEMA_SHA256) {
    const { body } = parseJsonFile(path.join(releaseRoot, "schemas", schemaName));
    if (sha256(body) !== expectedDigest) {
      fail("AEN_RELEASE_SCHEMA_INVALID", `${schemaName} differs from the reviewed schema`);
    }
  }

  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.static-release-verification.v1",
    status: "STATIC_CONTRACT_VALID_EXECUTION_NOT_CLAIMED",
    dockerfile: "aen/release/Dockerfile.d1a",
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    artifactKind: "NATIVE_MACH_O_BINARY",
    activationAuthority: "NONE",
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${JSON.stringify(verifyStaticContract(), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
