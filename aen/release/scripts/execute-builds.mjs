#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  rmSync,
  writeSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import process from "node:process";

import {
  SHA256_PATTERN,
  assertExactKeys,
  assertString,
  fail,
  inventoryRegularFiles,
  printFailureAndExit,
  readStableRegularFile,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";
import { verifyMaterializedContexts } from "./materialize-contexts.mjs";
import { assertBuildPlanCurrent } from "./plan-builds.mjs";
import {
  BUILDKIT_IMAGE,
  prepareVerifiedHostRuntime,
  verifyPreparedHostRuntime,
} from "./verify-host-toolchain.mjs";
import { RELEASE_BINARIES, RELEASE_LANE_SUBJECT_OUTPUTS } from "./release-binaries.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const LANE_SUBJECT_OUTPUTS = RELEASE_LANE_SUBJECT_OUTPUTS;
const PROVENANCE_SIDECAR = "provenance.json";
const LANE_OUTPUTS = [...LANE_SUBJECT_OUTPUTS, PROVENANCE_SIDECAR];
const BUILD_COMPARISON_FIELDS = Object.freeze([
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
]);
const DOCKERFILE_FRONTEND_SHA256 =
  "87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89";
const GO_BUILDER_SHA256 = "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777";

function pathEntryExists(value) {
  try {
    lstatSync(value);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}
const BUILDKIT_VERSION = "v0.31.2";
const BUILDKIT_FLAGS = ["--allow-insecure-entitlement=network.host"];
const BUILDER_LIFECYCLE_TIMEOUT_MS = 120_000;
const BUILDKIT_PLATFORMS = new Set([
  "linux/386",
  "linux/amd64",
  "linux/amd64/v2",
  "linux/arm/v6",
  "linux/arm/v7",
  "linux/arm64",
  "linux/arm64/v8",
  "linux/ppc64le",
  "linux/riscv64",
  "linux/s390x",
]);
const BUILDX_ROW_KEYS = ["Current", "Driver", "Dynamic", "LastActivity", "Name", "Nodes"];
const BUILDX_NODE_KEYS = [
  "DriverOpts",
  "Endpoint",
  "Flags",
  "GCPolicy",
  "IDs",
  "Labels",
  "Name",
  "Platforms",
  "Status",
  "Version",
];
const DOCKERFILE_FRONTEND_URI = `pkg:docker/docker/dockerfile@1?digest=sha256:${DOCKERFILE_FRONTEND_SHA256}`;
const DOCKERFILE_FRONTEND_PLATFORM_URI = `${DOCKERFILE_FRONTEND_URI}&platform=linux%2Farm64`;
const GO_BUILDER_URI = `pkg:docker/golang?digest=sha256:${GO_BUILDER_SHA256}&platform=linux%2Farm64`;
const CONTEXT_MATERIAL_URI = "buildkit-session://context-archive";
const OPAQUE_BUILDKIT_ID_PATTERN = /^[a-z0-9]{25}$/u;
const BUILDKIT_SESSION_URI_PATTERN = /^http:\/\/buildkit-session\/[a-z0-9]{25}$/u;
// BuildKit may omit trailing fractional zeros (1–9 digits). Require a fractional
// second field so timestamps stay ordered and parseable; pad to ns for checks.
const RFC3339_FRACTIONAL_SECONDS_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.(\d{1,9})Z$/u;
const DOCKERFILE_PATH = "aen/release/Dockerfile.d1a";
const FRONTEND_SOURCE = `docker/dockerfile:1@sha256:${DOCKERFILE_FRONTEND_SHA256}`;
const INVOCATION_ARGUMENT_KEYS = [
  "build-arg:AEN_BUILDER_PLATFORM",
  "build-arg:CONTEXT_ARCHIVE_SHA256",
  "build-arg:GO_MOD_SHA256",
  "build-arg:GO_SUM_SHA256",
  "build-arg:RELEASE_CONTRACT_SHA256",
  "build-arg:RELEASE_DOCKERFILE_SHA256",
  "build-arg:RELEASE_VERIFIER_SHA256",
  "build-arg:SCANNER_POLICY_SHA256",
  "build-arg:SOURCE_COMMIT",
  "build-arg:SOURCE_DATE_EPOCH",
  "build-arg:SOURCE_LOCK_SHA256",
  "build-arg:SOURCE_SET_SHA256",
  "build-arg:SOURCE_TREE",
  "cmdline",
  "no-cache",
  "source",
  "target",
];

function jsonDigest(value) {
  return sha256(Buffer.from(JSON.stringify(value), "utf8"));
}

function materialIdentity(material, build, label) {
  assertExactKeys(material, ["uri", "digest"], `build ${build.lane} ${label}`);
  assertExactKeys(material.digest, ["sha256"], `build ${build.lane} ${label} digest`);
  if (typeof material.uri !== "string") {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} URI is invalid`);
  }
  assertString(material.digest.sha256, SHA256_PATTERN, `build ${build.lane} ${label} sha256`);
  return `${material.uri}\0${material.digest.sha256}`;
}

function projectProvenanceMaterials(materials, build, source) {
  if (!Array.isArray(materials) || materials.length !== 5) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} material closure is not exact`);
  }
  const identities = materials.map((material, index) =>
    materialIdentity(material, build, `provenance material ${index}`),
  );
  const expectedIdentities = [
    `${DOCKERFILE_FRONTEND_PLATFORM_URI}\0${DOCKERFILE_FRONTEND_SHA256}`,
    `${DOCKERFILE_FRONTEND_URI}\0${DOCKERFILE_FRONTEND_SHA256}`,
    `${GO_BUILDER_URI}\0${GO_BUILDER_SHA256}`,
    `${GO_BUILDER_URI}\0${GO_BUILDER_SHA256}`,
  ];
  const context = materials.filter(
    (material) =>
      material?.digest?.sha256 === source.contextArchiveSha256 &&
      typeof material?.uri === "string" &&
      BUILDKIT_SESSION_URI_PATTERN.test(material.uri),
  );
  if (context.length !== 1) {
    fail(
      "AEN_D1A_BUILDKIT_LINEAGE_INVALID",
      `build ${build.lane} does not bind one BuildKit context material`,
    );
  }
  expectedIdentities.push(`${context[0].uri}\0${source.contextArchiveSha256}`);
  if (JSON.stringify([...identities].sort()) !== JSON.stringify([...expectedIdentities].sort())) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} material multiset differs`);
  }
  return [
    {
      role: "DOCKERFILE_FRONTEND",
      uri: DOCKERFILE_FRONTEND_PLATFORM_URI,
      sha256: DOCKERFILE_FRONTEND_SHA256,
    },
    {
      role: "DOCKERFILE_FRONTEND",
      uri: DOCKERFILE_FRONTEND_URI,
      sha256: DOCKERFILE_FRONTEND_SHA256,
    },
    { role: "GO_BUILDER", uri: GO_BUILDER_URI, sha256: GO_BUILDER_SHA256 },
    { role: "GO_BUILDER", uri: GO_BUILDER_URI, sha256: GO_BUILDER_SHA256 },
    {
      role: "CONTEXT_ARCHIVE",
      uri: CONTEXT_MATERIAL_URI,
      sha256: source.contextArchiveSha256,
    },
  ];
}

/**
 * Derive the only builder-image subject that the separate image scanner may consume. The
 * identity comes from the already-verified dual BuildKit provenance surfaces, never from a
 * caller-authored image name or a mutable Docker tag. Each independent lane must contain the two
 * GO_BUILDER occurrences emitted by the pinned two-stage Dockerfile.
 */
export function deriveBuilderImageSubject(lanes) {
  if (
    !Array.isArray(lanes) ||
    lanes.length !== 2 ||
    lanes[0]?.lane !== "A" ||
    lanes[1]?.lane !== "B"
  ) {
    fail("AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID", "two ordered build lanes are required");
  }
  if (
    lanes.some((lane) => !SHA256_PATTERN.test(lane?.provenanceSha256 ?? "")) ||
    lanes[0].provenanceSha256 === lanes[1].provenanceSha256
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
      "two distinct verified BuildKit provenance identities are required",
    );
  }
  const laneOccurrences = lanes.map((lane) => {
    if (!Array.isArray(lane.provenanceMaterials) || lane.provenanceMaterials.length !== 5) {
      fail(
        "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
        `build ${lane.lane} provenance material cardinality is not exact`,
      );
    }
    for (const [index, material] of lane.provenanceMaterials.entries()) {
      assertExactKeys(material, ["role", "uri", "sha256"], `build ${lane.lane} material ${index}`);
      if (
        !["CONTEXT_ARCHIVE", "DOCKERFILE_FRONTEND", "GO_BUILDER"].includes(material.role) ||
        typeof material.uri !== "string"
      ) {
        fail(
          "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
          `build ${lane.lane} provenance material ${index} has an unknown role or URI`,
        );
      }
      assertString(
        material.sha256,
        SHA256_PATTERN,
        `build ${lane.lane} provenance material ${index} SHA-256`,
      );
    }
    const builders = lane.provenanceMaterials.filter((material) => material?.role === "GO_BUILDER");
    const frontends = lane.provenanceMaterials.filter(
      (material) => material.role === "DOCKERFILE_FRONTEND",
    );
    const contexts = lane.provenanceMaterials.filter(
      (material) => material.role === "CONTEXT_ARCHIVE",
    );
    if (
      builders.length !== 2 ||
      builders.some(
        (material) => material.uri !== GO_BUILDER_URI || material.sha256 !== GO_BUILDER_SHA256,
      ) ||
      frontends.length !== 2 ||
      JSON.stringify(frontends.map((material) => `${material.uri}\0${material.sha256}`).sort()) !==
        JSON.stringify(
          [
            `${DOCKERFILE_FRONTEND_PLATFORM_URI}\0${DOCKERFILE_FRONTEND_SHA256}`,
            `${DOCKERFILE_FRONTEND_URI}\0${DOCKERFILE_FRONTEND_SHA256}`,
          ].sort(),
        ) ||
      contexts.length !== 1 ||
      contexts[0].uri !== CONTEXT_MATERIAL_URI
    ) {
      fail(
        "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
        `build ${lane.lane} does not bind the exact frontend, builder, and context roles`,
      );
    }
    assertString(
      lane.provenanceMaterialsSha256,
      SHA256_PATTERN,
      `build ${lane.lane} provenance material-set SHA-256`,
    );
    const derivedMaterialsSha256 = jsonDigest(lane.provenanceMaterials);
    if (lane.provenanceMaterialsSha256 !== derivedMaterialsSha256) {
      fail(
        "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
        `build ${lane.lane} provenance material-set identity is not derived from its exact materials`,
      );
    }
    return Object.freeze({
      lane: lane.lane,
      count: builders.length,
      provenanceMaterialsSha256: jsonDigest({
        lane: lane.lane,
        provenanceSha256: lane.provenanceSha256,
        provenanceMaterials: lane.provenanceMaterials,
      }),
    });
  });
  if (
    laneOccurrences[0].provenanceMaterialsSha256 === laneOccurrences[1].provenanceMaterialsSha256
  ) {
    fail(
      "AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID",
      "A/B builder material-set identities are not independently lane-bound",
    );
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-provenance-subject.v1",
    status: "BUILDER_IMAGE_PROVENANCE_BOUND",
    repository: "docker.io/library/golang",
    digestAlgorithm: "sha256",
    digest: GO_BUILDER_SHA256,
    reference: `docker.io/library/golang@sha256:${GO_BUILDER_SHA256}`,
    platform: "linux/arm64/v8",
    provenanceUri: GO_BUILDER_URI,
    occurrenceCount: laneOccurrences.reduce((sum, lane) => sum + lane.count, 0),
    lanes: laneOccurrences,
    activationAuthority: "NONE",
  });
}

function projectProvenanceSubjects(subjects, build, outputFiles) {
  if (
    !Array.isArray(outputFiles) ||
    JSON.stringify(outputFiles.map((entry) => entry.path)) !==
      JSON.stringify(LANE_SUBJECT_OUTPUTS) ||
    !Array.isArray(subjects) ||
    subjects.length !== outputFiles.length
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} subjects are not output-bound`);
  }
  const projected = subjects.map((subject, index) => {
    assertExactKeys(subject, ["name", "digest"], `build ${build.lane} subject ${index}`);
    assertExactKeys(subject.digest, ["sha256"], `build ${build.lane} subject ${index} digest`);
    if (typeof subject.name !== "string" || subject.name.length === 0) {
      fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} subject name is invalid`);
    }
    assertString(
      subject.digest.sha256,
      SHA256_PATTERN,
      `build ${build.lane} subject ${index} sha256`,
    );
    return { name: subject.name, sha256: subject.digest.sha256 };
  });
  projected.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  if (new Set(projected.map((entry) => entry.name)).size !== projected.length) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} repeats an output subject`);
  }
  const expected = outputFiles.map((entry) => ({ name: entry.path, sha256: entry.sha256 }));
  if (JSON.stringify(projected) !== JSON.stringify(expected)) {
    fail(
      "AEN_D1A_BUILDKIT_LINEAGE_INVALID",
      `build ${build.lane} provenance subjects differ from exported bytes`,
    );
  }
  return projected;
}

function parseProvenanceJson(body, build, label) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is empty`);
  }
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is not JSON`);
  }
}

function sourceInfoDockerfile(sourceMetadata, build, dockerfileBody, label) {
  const source = sourceMetadata?.source;
  assertExactKeys(source, ["infos", "locations"], `build ${build.lane} ${label} source`);
  if (
    !source.locations ||
    typeof source.locations !== "object" ||
    Array.isArray(source.locations)
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} locations are invalid`);
  }
  const infos = source.infos;
  if (!Array.isArray(infos) || infos.length !== 1) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} lacks source info`);
  }
  const dockerfile = infos[0];
  assertExactKeys(
    dockerfile,
    ["data", "digestMapping", "filename", "language", "llbDefinition"],
    `build ${build.lane} ${label} Dockerfile source`,
  );
  if (
    dockerfile?.filename !== DOCKERFILE_PATH ||
    dockerfile?.language !== "Dockerfile" ||
    typeof dockerfile?.data !== "string" ||
    !dockerfile.digestMapping ||
    typeof dockerfile.digestMapping !== "object" ||
    Array.isArray(dockerfile.digestMapping) ||
    !Array.isArray(dockerfile.llbDefinition) ||
    dockerfile.llbDefinition.length === 0
  ) {
    fail(
      "AEN_D1A_BUILDKIT_LINEAGE_INVALID",
      `build ${build.lane} ${label} Dockerfile source is not exact`,
    );
  }
  const decoded = Buffer.from(dockerfile.data, "base64");
  if (decoded.toString("base64") !== dockerfile.data || !decoded.equals(dockerfileBody)) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} Dockerfile provenance differs`);
  }
  return infos;
}

function comparableMetadataBuildConfig(value, build, label) {
  assertExactKeys(value, ["digestMapping", "llbDefinition"], `build ${build.lane} ${label}`);
  if (
    !value.digestMapping ||
    typeof value.digestMapping !== "object" ||
    Array.isArray(value.digestMapping) ||
    !Array.isArray(value.llbDefinition) ||
    value.llbDefinition.length === 0
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is empty`);
  }
  return {
    digestMapping: value.digestMapping,
    llbDefinition: value.llbDefinition.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} entry is invalid`);
      }
      const stable = { ...entry };
      delete stable.resourceUsage;
      return stable;
    }),
  };
}

function comparableStatementBuildConfig(value, build, label) {
  assertExactKeys(value, ["digestMapping", "llbDefinition"], `build ${build.lane} ${label}`);
  if (
    !value.digestMapping ||
    typeof value.digestMapping !== "object" ||
    Array.isArray(value.digestMapping) ||
    !Array.isArray(value.llbDefinition) ||
    value.llbDefinition.length === 0
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is empty`);
  }
  for (const entry of value.llbDefinition) {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      Object.hasOwn(entry, "resourceUsage")
    ) {
      fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} entry is invalid`);
    }
  }
  return value;
}

function comparableMetadataBuildkitDetails(value, build, label) {
  assertExactKeys(value, ["layers", "source", "sysUsage"], `build ${build.lane} ${label}`);
  if (
    !value.layers ||
    typeof value.layers !== "object" ||
    Array.isArray(value.layers) ||
    !Array.isArray(value.sysUsage)
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is invalid`);
  }
  const stable = { ...value };
  delete stable.sysUsage;
  return stable;
}

function comparableStatementBuildkitDetails(value, build, label) {
  assertExactKeys(value, ["layers", "source"], `build ${build.lane} ${label}`);
  if (!value.layers || typeof value.layers !== "object" || Array.isArray(value.layers)) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} ${label} is invalid`);
  }
  return value;
}

function isCanonicalTimestamp(value) {
  const match = RFC3339_FRACTIONAL_SECONDS_PATTERN.exec(value ?? "");
  if (!match) return false;
  const padded = (value ?? "").replace(/\.\d{1,9}Z$/u, `.${match[1].padEnd(9, "0")}Z`);
  const millisecondTimestamp = padded.replace(/\.(\d{3})\d{6}Z$/u, ".$1Z");
  const instant = new Date(millisecondTimestamp);
  return !Number.isNaN(instant.valueOf()) && instant.toISOString() === millisecondTimestamp;
}

export function verifyBuildkitMetadata(
  metadataBody,
  provenanceBody,
  build,
  source,
  dockerfileBody,
  outputFiles,
) {
  const metadata = parseProvenanceJson(metadataBody, build, "metadata");
  const statement = parseProvenanceJson(provenanceBody, build, "provenance sidecar");
  assertExactKeys(
    metadata,
    ["buildx.build.provenance", "buildx.build.ref"],
    `build ${build.lane} metadata`,
  );
  const provenance = metadata["buildx.build.provenance"];
  const buildRef = metadata["buildx.build.ref"];
  assertExactKeys(
    provenance,
    ["builder", "buildType", "materials", "invocation", "buildConfig", "metadata"],
    `build ${build.lane} metadata provenance`,
  );
  assertExactKeys(
    statement,
    ["_type", "predicateType", "subject", "predicate"],
    `build ${build.lane} provenance statement`,
  );
  const predicate = statement?.predicate;
  assertExactKeys(
    predicate,
    ["buildDefinition", "runDetails"],
    `build ${build.lane} provenance predicate`,
  );
  const definition = predicate?.buildDefinition;
  const runDetails = predicate?.runDetails;
  assertExactKeys(
    definition,
    ["buildType", "externalParameters", "internalParameters", "resolvedDependencies"],
    `build ${build.lane} provenance build definition`,
  );
  assertExactKeys(
    runDetails,
    ["builder", "metadata"],
    `build ${build.lane} provenance run details`,
  );
  assertExactKeys(provenance?.builder, ["id"], `build ${build.lane} metadata builder`);
  assertExactKeys(
    provenance?.buildConfig,
    ["digestMapping", "llbDefinition"],
    `build ${build.lane} metadata build config`,
  );
  assertExactKeys(
    provenance?.metadata,
    [
      "buildFinishedOn",
      "buildInvocationID",
      "buildStartedOn",
      "completeness",
      "https://mobyproject.org/buildkit@v1#metadata",
      "reproducible",
    ],
    `build ${build.lane} metadata run details`,
  );
  assertExactKeys(
    provenance?.metadata?.completeness,
    ["environment", "materials", "parameters"],
    `build ${build.lane} metadata completeness`,
  );
  assertExactKeys(
    definition?.externalParameters,
    ["configSource", "request"],
    `build ${build.lane} external parameters`,
  );
  assertExactKeys(
    definition?.internalParameters,
    ["buildConfig", "builderPlatform"],
    `build ${build.lane} internal parameters`,
  );
  assertExactKeys(runDetails?.builder, ["id"], `build ${build.lane} statement builder`);
  assertExactKeys(
    runDetails?.metadata,
    ["buildkit_completeness", "buildkit_metadata", "finishedOn", "invocationId", "startedOn"],
    `build ${build.lane} statement run metadata`,
  );
  assertExactKeys(
    runDetails?.metadata?.buildkit_completeness,
    ["request", "resolvedDependencies"],
    `build ${build.lane} statement completeness`,
  );
  if (
    statement?._type !== "https://in-toto.io/Statement/v1" ||
    statement?.predicateType !== "https://slsa.dev/provenance/v1" ||
    definition?.buildType !==
      "https://github.com/moby/buildkit/blob/master/docs/attestations/slsa-definitions.md" ||
    provenance?.buildType !== "https://mobyproject.org/buildkit@v1" ||
    !Array.isArray(provenance?.materials) ||
    !Array.isArray(provenance?.buildConfig?.llbDefinition) ||
    provenance.buildConfig.llbDefinition.length === 0 ||
    !Array.isArray(definition?.internalParameters?.buildConfig?.llbDefinition) ||
    definition.internalParameters.buildConfig.llbDefinition.length === 0 ||
    provenance?.metadata?.completeness?.parameters !== true ||
    provenance?.metadata?.completeness?.environment !== true ||
    provenance?.metadata?.completeness?.materials !== true ||
    provenance?.metadata?.reproducible !== false ||
    runDetails?.metadata?.buildkit_completeness?.request !== true ||
    runDetails?.metadata?.buildkit_completeness?.resolvedDependencies !== true ||
    definition?.internalParameters?.builderPlatform !== "linux/arm64" ||
    JSON.stringify(provenance?.builder) !== JSON.stringify({ id: "" }) ||
    JSON.stringify(runDetails?.builder) !== JSON.stringify(provenance.builder) ||
    typeof buildRef !== "string"
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} lacks max provenance`);
  }
  const metadataMaterials = projectProvenanceMaterials(provenance.materials, build, source);
  const statementMaterials = projectProvenanceMaterials(
    definition.resolvedDependencies,
    build,
    source,
  );
  if (
    JSON.stringify(metadataMaterials) !== JSON.stringify(statementMaterials) ||
    JSON.stringify(
      provenance.materials
        .map((material, index) => materialIdentity(material, build, `metadata material ${index}`))
        .sort(),
    ) !==
      JSON.stringify(
        definition.resolvedDependencies
          .map((material, index) =>
            materialIdentity(material, build, `statement material ${index}`),
          )
          .sort(),
      )
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} provenance surfaces differ`);
  }
  const provenanceMaterials = metadataMaterials;
  const provenanceSubjects = projectProvenanceSubjects(statement.subject, build, outputFiles);
  const metadataSource = provenance.metadata?.["https://mobyproject.org/buildkit@v1#metadata"];
  const statementSource = runDetails?.metadata?.buildkit_metadata;
  const metadataInfos = sourceInfoDockerfile(
    metadataSource,
    build,
    dockerfileBody,
    "metadata provenance",
  );
  const statementInfos = sourceInfoDockerfile(
    statementSource,
    build,
    dockerfileBody,
    "sidecar provenance",
  );
  if (
    !isDeepStrictEqual(metadataInfos, statementInfos) ||
    !isDeepStrictEqual(
      comparableMetadataBuildConfig(provenance.buildConfig, build, "metadata build config"),
      comparableStatementBuildConfig(
        definition.internalParameters.buildConfig,
        build,
        "statement build config",
      ),
    ) ||
    !isDeepStrictEqual(
      comparableMetadataBuildkitDetails(metadataSource, build, "metadata BuildKit details"),
      comparableStatementBuildkitDetails(statementSource, build, "statement BuildKit details"),
    )
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} internal lineage differs`);
  }
  const invocation = provenance.invocation;
  const parameters = invocation?.parameters;
  const argumentsMap = parameters?.args;
  assertExactKeys(
    invocation,
    ["configSource", "environment", "parameters"],
    `build ${build.lane} invocation`,
  );
  assertExactKeys(
    parameters,
    ["args", "compatibilityVersion", "frontend", "root"],
    `build ${build.lane} invocation parameters`,
  );
  assertExactKeys(
    argumentsMap,
    INVOCATION_ARGUMENT_KEYS,
    `build ${build.lane} invocation arguments`,
  );
  if (
    parameters?.frontend !== "gateway.v0" ||
    parameters?.compatibilityVersion !== 30 ||
    !argumentsMap ||
    typeof argumentsMap !== "object" ||
    Array.isArray(argumentsMap) ||
    argumentsMap.target !== "artifact" ||
    argumentsMap["no-cache"] !== "" ||
    argumentsMap.cmdline !== FRONTEND_SOURCE ||
    argumentsMap.source !== FRONTEND_SOURCE ||
    argumentsMap["build-arg:AEN_BUILDER_PLATFORM"] !== "linux/arm64/v8" ||
    argumentsMap["build-arg:SOURCE_DATE_EPOCH"] !== "0" ||
    argumentsMap["build-arg:CONTEXT_ARCHIVE_SHA256"] !== source.contextArchiveSha256 ||
    JSON.stringify(invocation.environment) !== JSON.stringify({ platform: "linux/arm64" }) ||
    definition.internalParameters.builderPlatform !== invocation.environment.platform ||
    !isDeepStrictEqual(definition.externalParameters?.request, parameters)
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} invocation is not canonical`);
  }
  const sourceArguments = {
    SOURCE_COMMIT: "sourceCommit",
    SOURCE_TREE: "sourceTree",
    SOURCE_SET_SHA256: "sourceSetSha256",
    SOURCE_LOCK_SHA256: "sourceLockSha256",
    RELEASE_DOCKERFILE_SHA256: "dockerfileSha256",
    RELEASE_CONTRACT_SHA256: "releaseContractSha256",
    RELEASE_VERIFIER_SHA256: "releaseVerifierSha256",
    SCANNER_POLICY_SHA256: "scannerPolicySha256",
    GO_MOD_SHA256: "goModSha256",
    GO_SUM_SHA256: "goSumSha256",
  };
  for (const [argument, field] of Object.entries(sourceArguments)) {
    if (argumentsMap[`build-arg:${argument}`] !== source[field]) {
      fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} omits ${argument}`);
    }
  }
  const metadataConfig = invocation.configSource;
  const statementConfig = definition.externalParameters?.configSource;
  const root = parameters.root;
  const rootArguments = root?.request?.args;
  const rootExpected = Object.fromEntries(
    Object.entries(argumentsMap).filter(([key]) => !["cmdline", "source"].includes(key)),
  );
  assertExactKeys(
    metadataConfig,
    ["digest", "entryPoint", "uri"],
    `build ${build.lane} metadata config source`,
  );
  assertExactKeys(metadataConfig?.digest, ["sha256"], `build ${build.lane} metadata config digest`);
  assertExactKeys(
    statementConfig,
    ["digest", "path", "uri"],
    `build ${build.lane} statement config source`,
  );
  assertExactKeys(
    statementConfig?.digest,
    ["sha256"],
    `build ${build.lane} statement config digest`,
  );
  assertExactKeys(root, ["configSource", "request"], `build ${build.lane} root request`);
  assertExactKeys(root?.request, ["args"], `build ${build.lane} root request body`);
  assertExactKeys(rootArguments, Object.keys(rootExpected), `build ${build.lane} root arguments`);
  const buildRefParts = buildRef.split("/");
  const sessionId = metadataConfig?.uri?.slice("http://buildkit-session/".length);
  const invocationId = provenance.metadata.buildInvocationID;
  const startedOn = provenance.metadata.buildStartedOn;
  const finishedOn = provenance.metadata.buildFinishedOn;
  const contextMaterial = provenance.materials.find(
    (material) => material?.digest?.sha256 === source.contextArchiveSha256,
  );
  if (
    metadataConfig?.digest?.sha256 !== source.contextArchiveSha256 ||
    metadataConfig?.entryPoint !== DOCKERFILE_PATH ||
    !BUILDKIT_SESSION_URI_PATTERN.test(metadataConfig?.uri ?? "") ||
    statementConfig?.uri !== metadataConfig.uri ||
    statementConfig?.digest?.sha256 !== source.contextArchiveSha256 ||
    statementConfig?.path !== DOCKERFILE_PATH ||
    contextMaterial?.uri !== metadataConfig.uri ||
    !isDeepStrictEqual(root?.configSource, statementConfig) ||
    Object.entries(rootExpected).some(([key, value]) => rootArguments?.[key] !== value) ||
    runDetails.metadata.invocationId !== provenance.metadata.buildInvocationID ||
    runDetails.metadata.startedOn !== provenance.metadata.buildStartedOn ||
    runDetails.metadata.finishedOn !== finishedOn ||
    buildRefParts.length !== 3 ||
    buildRefParts[0] !== build.builder ||
    buildRefParts[1] !== `${build.builder}0` ||
    !OPAQUE_BUILDKIT_ID_PATTERN.test(buildRefParts[2] ?? "") ||
    !OPAQUE_BUILDKIT_ID_PATTERN.test(sessionId ?? "") ||
    !OPAQUE_BUILDKIT_ID_PATTERN.test(invocationId ?? "") ||
    new Set([buildRefParts[2], sessionId, invocationId]).size !== 3 ||
    !isCanonicalTimestamp(startedOn) ||
    !isCanonicalTimestamp(finishedOn) ||
    startedOn >= finishedOn
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} cross-surface lineage differs`);
  }
  return {
    buildRef,
    metadataSha256: sha256(metadataBody),
    provenanceSha256: jsonDigest(provenance),
    provenanceSidecarSha256: sha256(provenanceBody),
    provenanceMaterials,
    provenanceMaterialsSha256: jsonDigest(provenanceMaterials),
    provenanceSubjects,
    provenanceSubjectsSha256: jsonDigest(provenanceSubjects),
  };
}

export function verifyIndependentBuildLineage(lanes) {
  const digestFields = [
    "outputSetSha256",
    "metadataSha256",
    "provenanceSha256",
    "provenanceSidecarSha256",
  ];
  if (
    !Array.isArray(lanes) ||
    lanes.length !== 2 ||
    lanes[0]?.lane !== "A" ||
    lanes[1]?.lane !== "B" ||
    lanes.some(
      (lane) =>
        typeof lane?.buildRef !== "string" ||
        lane.buildRef.length === 0 ||
        digestFields.some((field) => !SHA256_PATTERN.test(lane?.[field] ?? "")),
    ) ||
    lanes[0]?.outputSetSha256 !== lanes[1]?.outputSetSha256 ||
    lanes[0].buildRef === lanes[1]?.buildRef ||
    lanes[0].metadataSha256 === lanes[1]?.metadataSha256 ||
    lanes[0].provenanceSha256 === lanes[1]?.provenanceSha256 ||
    lanes[0].provenanceSidecarSha256 === lanes[1]?.provenanceSidecarSha256
  ) {
    fail(
      "AEN_D1A_BUILD_LINEAGE_REPLAY",
      "the two lanes do not prove distinct metadata and provenance executions over one output set",
    );
  }
  return lanes;
}

export function deriveBuildLineageSha256(executionReceiptBody, lanes, metadataBodies) {
  if (
    !Buffer.isBuffer(executionReceiptBody) ||
    executionReceiptBody.byteLength === 0 ||
    !Array.isArray(lanes) ||
    lanes.length !== 2 ||
    !Array.isArray(metadataBodies) ||
    metadataBodies.length !== 2
  ) {
    fail("AEN_D1A_BUILD_LINEAGE_INVALID", "build-lineage inputs are incomplete");
  }
  let execution;
  try {
    execution = JSON.parse(executionReceiptBody.toString("utf8"));
  } catch {
    fail("AEN_D1A_BUILD_LINEAGE_INVALID", "two-build execution receipt is not JSON");
  }
  if (!Array.isArray(execution?.lanes) || execution.lanes.length !== 2) {
    fail("AEN_D1A_BUILD_LINEAGE_INVALID", "two-build execution lanes are incomplete");
  }
  const projectedLanes = lanes.map((files, index) => {
    const lane = execution.lanes[index];
    const laneName = index === 0 ? "A" : "B";
    if (
      lane?.lane !== laneName ||
      !Array.isArray(files) ||
      JSON.stringify(files.map((entry) => entry?.path)) !== JSON.stringify(LANE_OUTPUTS) ||
      files.some(
        (entry) =>
          !Number.isSafeInteger(entry?.bytes) ||
          entry.bytes < 0 ||
          !SHA256_PATTERN.test(entry?.sha256 ?? ""),
      ) ||
      JSON.stringify(lane.files) !== JSON.stringify(files) ||
      !Buffer.isBuffer(metadataBodies[index])
    ) {
      fail("AEN_D1A_BUILD_LINEAGE_INVALID", `build ${laneName} lineage inventory differs`);
    }
    let metadata;
    try {
      metadata = JSON.parse(metadataBodies[index].toString("utf8"));
    } catch {
      fail("AEN_D1A_BUILD_LINEAGE_INVALID", `build ${laneName} metadata is not JSON`);
    }
    const metadataProvenance = metadata?.["buildx.build.provenance"];
    if (
      !metadataProvenance ||
      typeof metadataProvenance !== "object" ||
      Array.isArray(metadataProvenance)
    ) {
      fail("AEN_D1A_BUILD_LINEAGE_INVALID", `build ${laneName} metadata provenance is invalid`);
    }
    const metadataSha256 = sha256(metadataBodies[index]);
    const metadataProvenanceSha256 = jsonDigest(metadataProvenance);
    const provenanceSidecarSha256 = files.find(
      (entry) => entry.path === PROVENANCE_SIDECAR,
    )?.sha256;
    if (
      lane.buildRef !== metadata?.["buildx.build.ref"] ||
      lane.metadataSha256 !== metadataSha256 ||
      lane.provenanceSha256 !== metadataProvenanceSha256 ||
      lane.provenanceSidecarSha256 !== provenanceSidecarSha256
    ) {
      fail("AEN_D1A_BUILD_LINEAGE_INVALID", `build ${laneName} lineage identities differ`);
    }
    return {
      buildRef: lane.buildRef,
      files,
      lane: laneName,
      metadataProvenanceSha256,
      metadataSha256,
      provenanceSidecarSha256,
    };
  });
  return jsonDigest({
    executionReceiptSha256: sha256(executionReceiptBody),
    lanes: projectedLanes,
  });
}

function normalizedPlatforms(value, build) {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((entry) => typeof entry !== "string" || !BUILDKIT_PLATFORMS.has(entry)) ||
    new Set(value).size !== value.length
  ) {
    fail("AEN_D1A_BUILDER_BOOTSTRAP_INVALID", `build ${build.lane} platforms are invalid`);
  }
  const canonical = [...value].sort();
  if (!canonical.some((entry) => entry === "linux/arm64" || entry === "linux/arm64/v8")) {
    fail("AEN_D1A_BUILDER_BOOTSTRAP_INVALID", `build ${build.lane} lacks arm64 execution`);
  }
  return canonical;
}

export function verifyBuildxProjection(value, build) {
  assertExactKeys(value, ["name", "driver", "nodes"], `build ${build.lane} bootstrap projection`);
  if (
    value?.name !== build.builder ||
    value?.driver !== "docker-container" ||
    !Array.isArray(value?.nodes) ||
    value.nodes.length !== 1
  ) {
    fail("AEN_D1A_BUILDER_BOOTSTRAP_INVALID", `build ${build.lane} inspect identity is invalid`);
  }
  const node = value.nodes[0];
  assertExactKeys(
    node,
    ["name", "endpoint", "driverOpts", "status", "buildkit", "platforms", "flags"],
    `build ${build.lane} bootstrap node`,
  );
  if (
    node?.name !== `${build.builder}0` ||
    node?.endpoint !== "desktop-linux" ||
    JSON.stringify(node?.driverOpts) !== JSON.stringify({ image: BUILDKIT_IMAGE }) ||
    node?.status !== "running" ||
    node?.buildkit !== BUILDKIT_VERSION ||
    !Array.isArray(node?.platforms) ||
    JSON.stringify(node.platforms) !== JSON.stringify(normalizedPlatforms(node.platforms, build)) ||
    JSON.stringify(node?.flags) !== JSON.stringify(BUILDKIT_FLAGS)
  ) {
    fail("AEN_D1A_BUILDER_BOOTSTRAP_INVALID", `build ${build.lane} node is not canonical`);
  }
  return value;
}

export function verifyBuilderNodeInspect(output, build) {
  let value;
  try {
    value = JSON.parse(output.toString("utf8"));
  } catch {
    fail("AEN_D1A_BUILDER_NODE_INVALID", `build ${build.lane} node image output is not JSON`);
  }
  assertExactKeys(
    value,
    ["name", "containerId", "imageId", "configuredImage"],
    `build ${build.lane} node image`,
  );
  if (
    value.name !== `/buildx_buildkit_${build.builder}0` ||
    !/^[a-f0-9]{64}$/u.test(value.containerId) ||
    value.imageId !== "sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783" ||
    value.configuredImage !==
      "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783"
  ) {
    fail("AEN_D1A_BUILDER_NODE_INVALID", `build ${build.lane} node image is not pinned`);
  }
  return value;
}

function parseJsonLines(output, build, label) {
  if (!Buffer.isBuffer(output)) {
    fail("AEN_D1A_BUILDER_PREFLIGHT_INVALID", `build ${build.lane} ${label} was not captured`);
  }
  const body = output.toString("utf8");
  if (body.includes("\0") || body.includes("\r")) {
    fail("AEN_D1A_BUILDER_PREFLIGHT_INVALID", `build ${build.lane} ${label} is malformed`);
  }
  const lines = body.endsWith("\n") ? body.slice(0, -1).split("\n") : body.split("\n");
  if (lines.length === 1 && lines[0] === "") return [];
  if (lines.some((line) => line.length === 0)) {
    fail("AEN_D1A_BUILDER_PREFLIGHT_INVALID", `build ${build.lane} ${label} is malformed`);
  }
  try {
    return lines.map((line) => JSON.parse(line));
  } catch {
    fail("AEN_D1A_BUILDER_PREFLIGHT_INVALID", `build ${build.lane} ${label} is not JSON lines`);
  }
}

function parseBuildxInventory(output, build, label) {
  const rows = parseJsonLines(output, build, label);
  for (const [rowIndex, row] of rows.entries()) {
    if (
      !row ||
      typeof row !== "object" ||
      Array.isArray(row) ||
      typeof row.Name !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(row.Name)
    ) {
      fail(
        "AEN_D1A_BUILDER_PREFLIGHT_INVALID",
        `build ${build.lane} ${label} row ${rowIndex} is not canonical`,
      );
    }
    if (Object.hasOwn(row, "Err") && (typeof row.Err !== "string" || row.Err.length !== 0)) {
      fail(
        "AEN_D1A_BUILDER_PREFLIGHT_INVALID",
        `build ${build.lane} ${label} row ${rowIndex} reports an error`,
      );
    }
  }
  return rows;
}

function projectBuildxInventoryRow(row, build) {
  assertExactKeys(
    row,
    Object.hasOwn(row, "Err") ? [...BUILDX_ROW_KEYS, "Err"] : BUILDX_ROW_KEYS,
    `build ${build.lane} target inventory row`,
  );
  if (
    typeof row.Current !== "boolean" ||
    typeof row.Driver !== "string" ||
    row.Driver.length === 0 ||
    row.Dynamic !== false ||
    typeof row.LastActivity !== "string" ||
    !Array.isArray(row.Nodes)
  ) {
    fail(
      "AEN_D1A_BUILDER_BOOTSTRAP_INVALID",
      `build ${build.lane} target inventory row is not canonical`,
    );
  }
  if (!Array.isArray(row.Nodes) || row.Nodes.length !== 1) {
    fail(
      "AEN_D1A_BUILDER_BOOTSTRAP_INVALID",
      `build ${build.lane} inventory node count is invalid`,
    );
  }
  const node = row.Nodes[0];
  assertExactKeys(node, BUILDX_NODE_KEYS, `build ${build.lane} target inventory node`);
  if (
    !node.DriverOpts ||
    typeof node.DriverOpts !== "object" ||
    Array.isArray(node.DriverOpts) ||
    Object.values(node.DriverOpts).some((entry) => typeof entry !== "string") ||
    typeof node.Endpoint !== "string" ||
    !Array.isArray(node.Flags) ||
    node.Flags.some((entry) => typeof entry !== "string") ||
    !Array.isArray(node.GCPolicy) ||
    !Array.isArray(node.IDs) ||
    node.IDs.some((entry) => typeof entry !== "string") ||
    !node.Labels ||
    typeof node.Labels !== "object" ||
    Array.isArray(node.Labels) ||
    Object.values(node.Labels).some((entry) => typeof entry !== "string") ||
    !Array.isArray(node.Platforms) ||
    node.Platforms.some((entry) => typeof entry !== "string") ||
    typeof node.Status !== "string" ||
    typeof node.Version !== "string"
  ) {
    fail(
      "AEN_D1A_BUILDER_BOOTSTRAP_INVALID",
      `build ${build.lane} target inventory node is not canonical`,
    );
  }
  return verifyBuildxProjection(
    {
      name: row.Name,
      driver: row.Driver,
      nodes: [
        {
          name: node.Name,
          endpoint: node.Endpoint,
          driverOpts: node.DriverOpts,
          status: node.Status,
          buildkit: node.Version,
          platforms: normalizedPlatforms(node.Platforms, build),
          flags: node.Flags,
        },
      ],
    },
    build,
  );
}

export function verifyBuildxInspect(output, build) {
  const matching = parseBuildxInventory(output, build, "builder inventory")
    .filter((row) => row.Name === build.builder)
    .map((row) => projectBuildxInventoryRow(row, build));
  if (matching.length === 0) {
    fail("AEN_D1A_BUILDER_BOOTSTRAP_INVALID", `build ${build.lane} inventory omits its builder`);
  }
  const projection = matching[0];
  if (matching.some((candidate) => JSON.stringify(candidate) !== JSON.stringify(projection))) {
    fail(
      "AEN_D1A_BUILDER_BOOTSTRAP_INVALID",
      `build ${build.lane} inventory repeats a conflicting builder projection`,
    );
  }
  return projection;
}

export function verifyBuilderNameAbsent(builderListOutput, nodeListOutput, build) {
  const builderNames = parseJsonLines(builderListOutput, build, "builder inventory");
  if (
    builderNames.some(
      (name) => typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(name),
    )
  ) {
    fail(
      "AEN_D1A_BUILDER_PREFLIGHT_INVALID",
      `build ${build.lane} builder inventory is not canonical`,
    );
  }
  const nodeName = `buildx_buildkit_${build.builder}0`;
  if (builderNames.includes(build.builder) || builderNames.includes(`${build.builder}0`)) {
    fail("AEN_D1A_BUILDER_ALREADY_EXISTS", `build ${build.lane} builder name is not fresh`);
  }

  const containers = parseJsonLines(nodeListOutput, build, "builder container inventory");
  for (const container of containers) {
    if (
      !container ||
      typeof container !== "object" ||
      Array.isArray(container) ||
      JSON.stringify(Object.keys(container).sort()) !== JSON.stringify(["containerId", "name"]) ||
      typeof container.name !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u.test(container.name) ||
      typeof container.containerId !== "string" ||
      !/^[a-f0-9]{64}$/u.test(container.containerId)
    ) {
      fail(
        "AEN_D1A_BUILDER_PREFLIGHT_INVALID",
        `build ${build.lane} builder container inventory is not canonical`,
      );
    }
    if (container.name === nodeName) {
      fail(
        "AEN_D1A_BUILDER_ALREADY_EXISTS",
        `build ${build.lane} builder container name is not fresh`,
      );
    }
  }
}

export function runWithFreshBuilder(build, invokeCommand, action) {
  if (
    !build ||
    typeof build !== "object" ||
    typeof invokeCommand !== "function" ||
    typeof action !== "function"
  ) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "builder lifecycle inputs are invalid");
  }
  verifyBuilderNameAbsent(
    invokeCommand(build.builderPreflightArgv, {
      capture: true,
      timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
    }),
    invokeCommand(build.nodePreflightArgv, {
      capture: true,
      timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
    }),
    build,
  );

  invokeCommand(build.createArgv, { timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS });
  let buildxInspect;
  let builderNode;
  let value;
  let actionError;
  try {
    invokeCommand(build.bootstrapArgv, { timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS });
    buildxInspect = verifyBuildxInspect(
      invokeCommand(build.inventoryArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      build,
    );
    builderNode = verifyBuilderNodeInspect(
      invokeCommand(build.nodeInspectArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      build,
    );
    value = action({ buildxInspect, builderNode });
  } catch (error) {
    actionError = error;
  }

  let cleanupError;
  try {
    const currentBuildxInspect = verifyBuildxInspect(
      invokeCommand(build.inventoryArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      build,
    );
    const currentBuilderNode = verifyBuilderNodeInspect(
      invokeCommand(build.nodeInspectArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      build,
    );
    if (buildxInspect === undefined || builderNode === undefined) {
      fail(
        "AEN_D1A_BUILDER_OWNERSHIP_DRIFT",
        `build ${build.lane} initial ownership identity was not completely captured`,
      );
    }
    if (
      JSON.stringify(currentBuildxInspect) !== JSON.stringify(buildxInspect) ||
      JSON.stringify(currentBuilderNode) !== JSON.stringify(builderNode)
    ) {
      fail(
        "AEN_D1A_BUILDER_OWNERSHIP_DRIFT",
        `build ${build.lane} builder identity changed before cleanup`,
      );
    }
    invokeCommand(build.removeArgv, { timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS });
    verifyBuilderNameAbsent(
      invokeCommand(build.builderPreflightArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      invokeCommand(build.nodePreflightArgv, {
        capture: true,
        timeoutMs: BUILDER_LIFECYCLE_TIMEOUT_MS,
      }),
      build,
    );
  } catch (error) {
    cleanupError = error;
  }

  if (cleanupError) throw cleanupError;
  if (actionError) throw actionError;
  return { value, buildxInspect, builderNode };
}

function writeExclusive(filePath, body) {
  const descriptor = openSync(
    filePath,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
    0o600,
  );
  try {
    let offset = 0;
    while (offset < body.length) {
      const written = writeSync(descriptor, body, offset, body.length - offset);
      if (written <= 0) fail("AEN_D1A_BUILD_OUTPUT_INVALID", `could not write ${filePath}`);
      offset += written;
    }
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function syncDirectory(directory) {
  const descriptor = openSync(
    directory,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function laneFile(lane, filePath) {
  const entry = lane.files.find((candidate) => candidate.path === filePath);
  if (!entry) {
    fail("AEN_D1A_BUILD_OUTPUT_INVALID", `build ${lane.lane} omits ${filePath}`);
  }
  return entry;
}

/**
 * Derives the mandatory release records solely from the canonical plan, the exact context
 * receipt, and the already verified two-build execution result. It grants no runtime authority.
 */
export function deriveMandatoryBuildEvidence(plan, contextReceipt, execution) {
  if (
    !plan ||
    !contextReceipt ||
    !execution ||
    !Array.isArray(contextReceipt.contexts) ||
    contextReceipt.contexts.length !== 2 ||
    !Array.isArray(execution.lanes) ||
    execution.lanes.length !== 2
  ) {
    fail("AEN_D1A_BUILD_EVIDENCE_INVALID", "mandatory build-evidence inputs are incomplete");
  }
  const planSha256 = sha256(Buffer.from(`${JSON.stringify(plan, null, 2)}\n`, "utf8"));
  if (
    execution.planSha256 !== planSha256 ||
    contextReceipt.planSha256 !== planSha256 ||
    plan.source?.kind !== "agng.aen.d1a.source-binding.v1" ||
    plan.source?.status !== "CLEAN_COMMITTED_SOURCE_BOUND" ||
    plan.source?.activationAuthority !== "NONE" ||
    execution.sourceCommit !== plan.source.sourceCommit ||
    execution.sourceTree !== plan.source.sourceTree ||
    execution.sourceSetSha256 !== plan.source.sourceSetSha256 ||
    contextReceipt.sourceCommit !== plan.source.sourceCommit ||
    contextReceipt.sourceTree !== plan.source.sourceTree ||
    contextReceipt.sourceSetSha256 !== plan.source.sourceSetSha256
  ) {
    fail("AEN_D1A_BUILD_EVIDENCE_INVALID", "mandatory build-evidence binding differs");
  }
  const records = execution.lanes.map((lane, index) => {
    const buildId = index === 0 ? "A" : "B";
    const planned = plan.builds[index];
    const context = contextReceipt.contexts[index];
    if (
      lane.lane !== buildId ||
      planned?.lane !== buildId ||
      context?.lane !== buildId ||
      lane.builder !== planned.builder ||
      lane.contextArchiveSha256 !== context.archiveSha256
    ) {
      fail("AEN_D1A_BUILD_EVIDENCE_INVALID", `build ${buildId} binding differs`);
    }
    if (
      !Array.isArray(lane.files) ||
      JSON.stringify(lane.files.map((entry) => entry?.path)) !== JSON.stringify(LANE_OUTPUTS)
    ) {
      fail(
        "AEN_D1A_BUILD_OUTPUT_INVALID",
        `build ${buildId} must contain the exact three-binary output inventory`,
      );
    }
    const binary = laneFile(lane, "aend");
    const binaries = RELEASE_BINARIES.map((descriptor) => {
      const artifact = laneFile(lane, descriptor.name);
      return Object.freeze({
        name: descriptor.name,
        package: descriptor.package,
        bytes: artifact.bytes,
        sha256: artifact.sha256,
        sha256FileSha256: laneFile(lane, `${descriptor.name}.sha256`).sha256,
        goBuildIdSha256: laneFile(lane, descriptor.buildIdFile).sha256,
        goPackagesSha256: laneFile(lane, descriptor.packagesFile).sha256,
        goVersionMSha256: laneFile(lane, descriptor.versionFile).sha256,
      });
    });
    const record = {
      schemaVersion: 1,
      kind: "agng.aen.d1a.build-record.v1",
      status: "BUILD_COMPLETED_EVIDENCE_ONLY",
      buildId,
      builderIsolationId: lane.builder,
      buildkitImage: lane.builderNode?.configuredImage,
      sourceCommit: plan.source.sourceCommit,
      sourceTree: plan.source.sourceTree,
      sourceSetSha256: plan.source.sourceSetSha256,
      planSha256,
      contextSetSha256: context.contextSetSha256,
      contextArchiveSha256: context.archiveSha256,
      builderPlatform: "linux/arm64/v8",
      runtimePlatform: "darwin/arm64",
      artifactKind: "NATIVE_MACH_O_BINARY",
      cgoEnabled: false,
      dependencyNetwork: "default",
      compileNetwork: "none",
      sharedCache: false,
      binarySha256: binary.sha256,
      binaryBytes: binary.bytes,
      binaries,
      binarySetSha256: jsonDigest(binaries),
      aendSha256FileSha256: laneFile(lane, "aend.sha256").sha256,
      goBuildIdSha256: laneFile(lane, "go-build-id.txt").sha256,
      compileBindingSha256: laneFile(lane, "compile-binding.v1.json").sha256,
      goModEditSha256: laneFile(lane, "go-mod-edit.json").sha256,
      goModulesSha256: laneFile(lane, "go-modules.json").sha256,
      goPackagesSha256: laneFile(lane, "go-packages.json").sha256,
      goVersionMSha256: laneFile(lane, "go-version-m.txt").sha256,
      buildkitMetadataSha256: lane.metadataSha256,
      buildkitProvenanceSha256: lane.provenanceSha256,
      provenanceSidecarSha256: lane.provenanceSidecarSha256,
      provenanceMaterialsSha256: lane.provenanceMaterialsSha256,
      provenanceSubjectsSha256: lane.provenanceSubjectsSha256,
      buildkitRef: lane.buildRef,
      createArgvSha256: lane.createArgvSha256,
      bootstrapArgvSha256: lane.bootstrapArgvSha256,
      inventoryArgvSha256: lane.inventoryArgvSha256,
      nodeInspectArgvSha256: lane.nodeInspectArgvSha256,
      buildArgvSha256: lane.buildArgvSha256,
      removeArgvSha256: lane.removeArgvSha256,
      buildxInspectSha256: lane.buildxInspectSha256,
      builderNodeSha256: lane.builderNodeSha256,
      outputSetSha256: lane.outputSetSha256,
      outputSubjectSha256: lane.outputSubjectSha256,
      activationAuthority: "NONE",
    };
    if (
      typeof record.buildkitImage !== "string" ||
      !Number.isSafeInteger(record.binaryBytes) ||
      record.binaryBytes <= 0
    ) {
      fail("AEN_D1A_BUILD_EVIDENCE_INVALID", `build ${buildId} record is incomplete`);
    }
    return Object.freeze(record);
  });
  const comparison = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.binary-comparison.v1",
    status: "BYTE_IDENTICAL",
    buildAId: "A",
    buildBId: "B",
    ...Object.fromEntries(
      BUILD_COMPARISON_FIELDS.map((field) => {
        if (records[0][field] !== records[1][field]) {
          fail("AEN_D1A_BUILD_OUTPUT_MISMATCH", `${field} differs across independent builds`);
        }
        return [field, records[0][field]];
      }),
    ),
    activationAuthority: "NONE",
  };
  return Object.freeze({
    sourceBinding: Object.freeze({ ...plan.source }),
    buildA: records[0],
    buildB: records[1],
    comparison: Object.freeze(comparison),
  });
}

function writeMandatoryBuildEvidence(outputRoot, evidence) {
  for (const [basename, value] of [
    ["source-binding.v1.json", evidence.sourceBinding],
    ["build-a.v1.json", evidence.buildA],
    ["build-b.v1.json", evidence.buildB],
    ["binary-comparison.v1.json", evidence.comparison],
  ]) {
    writeExclusive(
      path.join(outputRoot, basename),
      Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8"),
    );
  }
}

export function acquireExecutionClaim(plan, materializedPlan) {
  const claimPath = path.join(plan.outputRoot, ".aen-d1a-execution-claim.v1.json");
  const body = Buffer.from(
    `${JSON.stringify(
      {
        schemaVersion: 1,
        kind: "agng.aen.d1a.execution-claim.v1",
        status: "ACTIVE_FAIL_CLOSED_ON_INTERRUPTION",
        builderRunId: plan.builderRunId,
        sourceCommit: plan.source.sourceCommit,
        sourceTree: plan.source.sourceTree,
        sourceSetSha256: plan.source.sourceSetSha256,
        planSha256: sha256(materializedPlan),
        activationAuthority: "NONE",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  try {
    writeExclusive(claimPath, body);
  } catch {
    fail(
      "AEN_D1A_EXECUTION_ALREADY_CLAIMED",
      "the materialized build plan already has an execution claim",
    );
  }
  return { path: claimPath, body };
}

export function releaseExecutionClaim(claim) {
  const observed = readStableRegularFile(claim.path, "AEN_D1A_EXECUTION_CLAIM_INVALID").body;
  if (!observed.equals(claim.body)) {
    fail("AEN_D1A_EXECUTION_CLAIM_INVALID", "the execution claim changed before completion");
  }
  rmSync(claim.path);
  syncDirectory(path.dirname(claim.path));
  if (pathEntryExists(claim.path)) {
    fail("AEN_D1A_EXECUTION_CLAIM_INVALID", "the completed execution claim remains present");
  }
}

export function assertNoActiveBuildExecutionClaim(outputRoot, stage = "downstream acceptance") {
  const claimPath = path.join(outputRoot, ".aen-d1a-execution-claim.v1.json");
  if (pathEntryExists(claimPath)) {
    fail("AEN_D1A_BUILD_EXECUTION_ACTIVE", `an active build execution claim blocks ${stage}`);
  }
}

export function cleanupCompletedHostRuntime(prepared, executionCompleted) {
  if (executionCompleted === true && prepared?.paths?.root && existsSync(prepared.paths.root)) {
    rmSync(prepared.paths.root, { force: true, recursive: true });
  }
}

function invoke(argv, environment, { input = null, capture = false, timeoutMs } = {}) {
  if (
    !Array.isArray(argv) ||
    argv.length === 0 ||
    argv.some((argument) => typeof argument !== "string" || argument.includes("\0"))
  ) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "executor received an invalid argument array");
  }
  if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "executor received an invalid command timeout");
  }
  return execFileSync(argv[0], argv.slice(1), {
    env: environment,
    input: input ?? undefined,
    stdio: [input === null ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"],
    timeout: timeoutMs,
  });
}

function invokeWithStableHost(prepared, argv, options) {
  const before = verifyPreparedHostRuntime(prepared);
  let result;
  let invocationError;
  try {
    result = invoke(argv, prepared.environment, options);
  } catch (error) {
    invocationError = error;
  }
  const after = verifyPreparedHostRuntime(prepared);
  if (JSON.stringify(before) !== JSON.stringify(after)) {
    fail("AEN_D1A_HOST_RUNTIME_INVALID", "Docker host identity changed across an invocation");
  }
  if (invocationError) throw invocationError;
  return result;
}

function assertContextUnchanged(build, receipt) {
  const expectedContext = receipt.contexts.find((context) => context.lane === build.lane);
  if (
    !expectedContext ||
    JSON.stringify(inventoryRegularFiles(build.context)) !== JSON.stringify(expectedContext.files)
  ) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", `context ${build.lane} changed across execution`);
  }
  const archive = readStableRegularFile(build.archive, "AEN_D1A_BUILD_CONTEXT_INVALID").body;
  if (
    archive.byteLength !== expectedContext.archiveBytes ||
    expectedContext.archiveSha256 !== sha256(archive)
  ) {
    fail("AEN_D1A_BUILD_CONTEXT_INVALID", `context archive ${build.lane} changed`);
  }
  return archive;
}

function verifyLaneOutput(build, source, dockerfileBody) {
  const actual = inventoryRegularFiles(build.output);
  if (JSON.stringify(actual.map((entry) => entry.path)) !== JSON.stringify(LANE_OUTPUTS)) {
    fail("AEN_D1A_BUILD_OUTPUT_INVALID", `build ${build.lane} output inventory is not exact`);
  }
  const metadata = readStableRegularFile(
    path.join(
      path.dirname(build.output),
      `build-${build.lane.toLowerCase()}.buildkit-metadata.json`,
    ),
    "AEN_D1A_BUILDKIT_LINEAGE_INVALID",
  );
  const subjectFiles = actual.filter((entry) => entry.path !== PROVENANCE_SIDECAR);
  const provenanceSidecar = readStableRegularFile(
    path.join(build.output, PROVENANCE_SIDECAR),
    "AEN_D1A_BUILDKIT_LINEAGE_INVALID",
  );
  if (
    JSON.stringify(subjectFiles.map((entry) => entry.path)) !==
      JSON.stringify(LANE_SUBJECT_OUTPUTS) ||
    sha256(provenanceSidecar.body) !==
      actual.find((entry) => entry.path === PROVENANCE_SIDECAR)?.sha256
  ) {
    fail("AEN_D1A_BUILDKIT_LINEAGE_INVALID", `build ${build.lane} sidecar inventory drifted`);
  }
  const outputSetSha256 = sourceSetDigest(subjectFiles);
  const outputSubject = {
    kind: "agng.aen.d1a.local-output-subject.v1",
    name: `build-${build.lane.toLowerCase()}`,
    sha256: outputSetSha256,
    files: subjectFiles,
  };
  const lineage = verifyBuildkitMetadata(
    metadata.body,
    provenanceSidecar.body,
    build,
    source,
    dockerfileBody,
    subjectFiles,
  );
  return {
    files: actual,
    outputSetSha256,
    outputSubject,
    outputSubjectSha256: jsonDigest(outputSubject),
    ...lineage,
  };
}

export function executeBuilds(plan, repository = process.cwd()) {
  assertBuildPlanCurrent(plan, repository);
  const receipt = verifyMaterializedContexts(plan, repository);
  const materializedPlan = readStableRegularFile(
    path.join(plan.outputRoot, "build-plan.v1.json"),
    "AEN_D1A_BUILD_PLAN_INVALID",
  ).body;
  const expectedPlan = Buffer.from(`${JSON.stringify(plan, null, 2)}\n`, "utf8");
  if (!materializedPlan.equals(expectedPlan) || receipt.planSha256 !== sha256(materializedPlan)) {
    fail("AEN_D1A_BUILD_PLAN_INVALID", "execution plan differs from materialized canonical bytes");
  }
  const dockerfileBody = readStableRegularFile(
    path.join(repository, "aen/release/Dockerfile.d1a"),
    "AEN_RELEASE_DOCKERFILE_INVALID",
  ).body;
  const executionClaim = acquireExecutionClaim(plan, materializedPlan);
  let prepared;
  let result;
  let buildArtifactsCompleted = false;
  try {
    prepared = prepareVerifiedHostRuntime(plan.outputRoot);
    const toolchain = prepared.receipt;
    writeExclusive(
      path.join(plan.outputRoot, "host-toolchain.v1.json"),
      Buffer.from(`${JSON.stringify(toolchain, null, 2)}\n`, "utf8"),
    );
    const outputs = [];

    for (const build of plan.builds) {
      assertBuildPlanCurrent(plan, repository);
      const archive = assertContextUnchanged(build, receipt);
      const {
        value: laneOutput,
        buildxInspect,
        builderNode,
      } = runWithFreshBuilder(
        build,
        (argv, options) => invokeWithStableHost(prepared, argv, options),
        () => {
          invokeWithStableHost(prepared, build.buildArgv, { input: archive });
          assertContextUnchanged(build, receipt);
          return verifyLaneOutput(build, plan.source, dockerfileBody);
        },
      );
      outputs.push({
        lane: build.lane,
        builder: build.builder,
        createArgvSha256: jsonDigest(build.createArgv),
        bootstrapArgvSha256: jsonDigest(build.bootstrapArgv),
        inventoryArgvSha256: jsonDigest(build.inventoryArgv),
        nodeInspectArgvSha256: jsonDigest(build.nodeInspectArgv),
        buildArgvSha256: jsonDigest(build.buildArgv),
        removeArgvSha256: jsonDigest(build.removeArgv),
        contextArchiveSha256: sha256(archive),
        buildxInspect,
        buildxInspectSha256: jsonDigest(buildxInspect),
        builderNode,
        builderNodeSha256: jsonDigest(builderNode),
        ...laneOutput,
      });
    }

    assertBuildPlanCurrent(plan, repository);
    if (outputs.length !== 2) {
      fail("AEN_D1A_BUILD_OUTPUT_INVALID", "exactly two independent build outputs are required");
    }
    verifyIndependentBuildLineage(outputs);
    result = {
      schemaVersion: 1,
      kind: "agng.aen.d1a.two-build-execution.v1",
      status: "TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED",
      sourceCommit: plan.source.sourceCommit,
      sourceTree: plan.source.sourceTree,
      sourceSetSha256: plan.source.sourceSetSha256,
      planSha256: sha256(materializedPlan),
      toolchain,
      lanes: outputs,
      activationAuthority: "NONE",
    };
    const mandatoryEvidence = deriveMandatoryBuildEvidence(plan, receipt, result);
    writeMandatoryBuildEvidence(plan.outputRoot, mandatoryEvidence);
    buildArtifactsCompleted = true;
  } finally {
    cleanupCompletedHostRuntime(prepared, buildArtifactsCompleted);
    if (buildArtifactsCompleted) releaseExecutionClaim(executionClaim);
  }
  assertNoActiveBuildExecutionClaim(plan.outputRoot, "two-build completion publication");
  syncDirectory(plan.outputRoot);
  writeExclusive(
    path.join(plan.outputRoot, "two-build-execution.v1.json"),
    Buffer.from(`${JSON.stringify(result, null, 2)}\n`, "utf8"),
  );
  syncDirectory(plan.outputRoot);
  assertNoActiveBuildExecutionClaim(plan.outputRoot, "completed two-build return");
  return result;
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const planPath = process.argv[2];
    if (!planPath) fail("AEN_D1A_BUILD_PLAN_INVALID", "plan JSON path is required");
    const plan = JSON.parse(readStableRegularFile(planPath).body.toString("utf8"));
    process.stdout.write(
      `${JSON.stringify(executeBuilds(plan, process.argv[3] ?? process.cwd()), null, 2)}\n`,
    );
  } catch (error) {
    printFailureAndExit(error);
  }
}
